import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword } from './security.ts';

export function initDatabase(dbPath?: string): Database.Database {
  const resolvedPath =
    dbPath ?? process.env.SQLITE_DB_PATH ?? path.resolve(process.cwd(), 'data/accessiquiz.db');

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(resolvedPath);
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  if (resolvedPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }

  runMigrations(db);
  if (process.env.SEED_DEMO_DATA !== 'false' && process.env.NODE_ENV !== 'production') {
    seedDevelopmentData(db);
  }
  return db;
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: string }>).map(
      (r) => r.version
    )
  );

  if (!applied.has('001_initial_schema')) {
    const migrate = db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS institutions (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          domain TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE RESTRICT,
          email TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
          is_active INTEGER NOT NULL DEFAULT 1,
          email_verified INTEGER NOT NULL DEFAULT 1,
          department TEXT NOT NULL DEFAULT 'General Studies',
          student_id_number TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
        CREATE INDEX IF NOT EXISTS idx_users_institution ON users(institution_id);

        CREATE TABLE IF NOT EXISTS teacher_invitations (
          id TEXT PRIMARY KEY,
          institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
          code TEXT NOT NULL UNIQUE,
          email TEXT,
          department TEXT NOT NULL DEFAULT 'Faculty',
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          revoked INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_invitations_code ON teacher_invitations(code);

        CREATE TABLE IF NOT EXISTS accessibility_profiles (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          font_size TEXT NOT NULL DEFAULT 'md' CHECK (font_size IN ('sm', 'md', 'lg', 'xl')),
          dyslexia_font INTEGER NOT NULL DEFAULT 0,
          high_contrast INTEGER NOT NULL DEFAULT 0,
          reduced_motion INTEGER NOT NULL DEFAULT 0,
          tts_enabled INTEGER NOT NULL DEFAULT 1,
          tts_rate REAL NOT NULL DEFAULT 1.0,
          stt_enabled INTEGER NOT NULL DEFAULT 1,
          extra_time_percent INTEGER NOT NULL DEFAULT 0 CHECK (extra_time_percent >= 0 AND extra_time_percent <= 100),
          keyboard_hints INTEGER NOT NULL DEFAULT 1,
          accommodation_note TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS quizzes (
          id TEXT PRIMARY KEY,
          institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
          teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          title TEXT NOT NULL,
          subject TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          instructions TEXT NOT NULL DEFAULT '',
          duration_minutes INTEGER NOT NULL CHECK (duration_minutes >= 5 AND duration_minutes <= 360),
          max_attempts INTEGER NOT NULL DEFAULT 1 CHECK (max_attempts >= 1 AND max_attempts <= 10),
          pass_percentage INTEGER NOT NULL DEFAULT 60 CHECK (pass_percentage >= 0 AND pass_percentage <= 100),
          randomize_questions INTEGER NOT NULL DEFAULT 0,
          randomize_options INTEGER NOT NULL DEFAULT 0,
          proctoring_enabled INTEGER NOT NULL DEFAULT 1,
          allow_alternative_path INTEGER NOT NULL DEFAULT 1,
          release_results_immediately INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
          scheduled_start_at TEXT,
          scheduled_end_at TEXT,
          source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'gemini', 'fallback')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_quizzes_teacher ON quizzes(teacher_id);
        CREATE INDEX IF NOT EXISTS idx_quizzes_status ON quizzes(status);
        CREATE INDEX IF NOT EXISTS idx_quizzes_subject ON quizzes(subject);

        CREATE TABLE IF NOT EXISTS questions (
          id TEXT PRIMARY KEY,
          quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
          position INTEGER NOT NULL,
          prompt TEXT NOT NULL,
          explanation TEXT NOT NULL DEFAULT '',
          difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
          topic TEXT NOT NULL DEFAULT '',
          points INTEGER NOT NULL DEFAULT 1 CHECK (points >= 1 AND points <= 100),
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_questions_quiz ON questions(quiz_id, position);

        CREATE TABLE IF NOT EXISTS answer_options (
          id TEXT PRIMARY KEY,
          question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          text TEXT NOT NULL,
          is_correct INTEGER NOT NULL DEFAULT 0,
          position INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_options_question ON answer_options(question_id, position);

        CREATE TABLE IF NOT EXISTS exam_attempts (
          id TEXT PRIMARY KEY,
          quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          attempt_number INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'expired')),
          started_at TEXT NOT NULL,
          server_deadline_at TEXT NOT NULL,
          extra_time_minutes INTEGER NOT NULL DEFAULT 0,
          submitted_at TEXT,
          duration_seconds INTEGER,
          total_points INTEGER NOT NULL DEFAULT 0,
          earned_points INTEGER NOT NULL DEFAULT 0,
          percentage REAL,
          trust_score INTEGER NOT NULL DEFAULT 100 CHECK (trust_score >= 0 AND trust_score <= 100),
          proctoring_consent_given INTEGER NOT NULL DEFAULT 0,
          alternative_path_used INTEGER NOT NULL DEFAULT 0,
          camera_status TEXT NOT NULL DEFAULT 'not_requested',
          last_heartbeat_at TEXT NOT NULL,
          question_order_json TEXT NOT NULL DEFAULT '[]',
          option_order_json TEXT NOT NULL DEFAULT '{}',
          submission_idempotency_key TEXT UNIQUE,
          student_appeal_note TEXT,
          student_appeal_status TEXT DEFAULT 'none' CHECK (student_appeal_status IN ('none', 'pending', 'approved', 'resolved'))
        );
        CREATE INDEX IF NOT EXISTS idx_attempts_student ON exam_attempts(student_id, started_at);
        CREATE INDEX IF NOT EXISTS idx_attempts_quiz ON exam_attempts(quiz_id, status);

        CREATE TABLE IF NOT EXISTS student_answers (
          id TEXT PRIMARY KEY,
          attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
          question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
          selected_option_id TEXT REFERENCES answer_options(id) ON DELETE SET NULL,
          dictation_note TEXT NOT NULL DEFAULT '',
          marked_for_review INTEGER NOT NULL DEFAULT 0,
          is_correct INTEGER,
          points_awarded INTEGER NOT NULL DEFAULT 0,
          client_updated_at INTEGER NOT NULL DEFAULT 0,
          server_updated_at TEXT NOT NULL,
          UNIQUE(attempt_id, question_id)
        );
        CREATE INDEX IF NOT EXISTS idx_student_answers_attempt ON student_answers(attempt_id);

        CREATE TABLE IF NOT EXISTS proctoring_events (
          id TEXT PRIMARY KEY,
          attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
          event_type TEXT NOT NULL,
          category TEXT NOT NULL CHECK (category IN ('system_event', 'potential_irregularity', 'hardware_connectivity', 'human_review')),
          severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'low', 'medium', 'high')),
          description TEXT NOT NULL,
          trust_delta INTEGER NOT NULL DEFAULT 0,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          review_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK (review_status IN ('unreviewed', 'cleared', 'confirmed', 'accommodated')),
          review_note TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_proctoring_attempt ON proctoring_events(attempt_id, created_at);

        CREATE TABLE IF NOT EXISTS notifications (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'system',
          is_read INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at);

        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          action TEXT NOT NULL,
          resource_type TEXT NOT NULL,
          resource_id TEXT,
          details_json TEXT NOT NULL DEFAULT '{}',
          ip_address TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          created_at TEXT NOT NULL
        );
      `);

      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        '001_initial_schema',
        new Date().toISOString()
      );
    });
    migrate();
  }
}

export function seedDevelopmentData(db: Database.Database): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  if (existingUsers.count > 0) {
    return;
  }

  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();
  const daysFromNow = (d: number) => new Date(now.getTime() + d * 86400_000).toISOString();

  const instId = 'inst-northbridge-001';
  const adminId = 'usr-admin-001';
  const teacher1Id = 'usr-teacher-001';
  const teacher2Id = 'usr-teacher-002';
  const student1Id = 'usr-student-001';
  const student2Id = 'usr-student-002';
  const student3Id = 'usr-student-003';

  // Dev-only demo credentials documented in README for local evaluation
  const demoPasswordHash = hashPassword('AccessiQuiz!2026');

  const seed = db.transaction(() => {
    db.prepare(
      'INSERT INTO institutions (id, name, domain, created_at) VALUES (?, ?, ?, ?)'
    ).run(instId, 'Northbridge Inclusive University', 'northbridge.edu', daysAgo(90));

    const insertUser = db.prepare(
      `INSERT INTO users (id, institution_id, email, full_name, password_hash, role, is_active, email_verified, department, student_id_number, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?)`
    );

    insertUser.run(
      adminId,
      instId,
      'admin@northbridge.edu',
      'Dr. Hannah Lindqvist',
      demoPasswordHash,
      'admin',
      'Academic Technology & Accessibility',
      null,
      daysAgo(90),
      daysAgo(1)
    );
    insertUser.run(
      teacher1Id,
      instId,
      'prof.patel@northbridge.edu',
      'Prof. Arjun Patel',
      demoPasswordHash,
      'teacher',
      'Computer Science',
      null,
      daysAgo(80),
      daysAgo(2)
    );
    insertUser.run(
      teacher2Id,
      instId,
      'dr.chen@northbridge.edu',
      'Dr. Mei-Ling Chen',
      demoPasswordHash,
      'teacher',
      'Molecular Biology',
      null,
      daysAgo(75),
      daysAgo(3)
    );
    insertUser.run(
      student1Id,
      instId,
      'maya.rivera@northbridge.edu',
      'Maya Rivera',
      demoPasswordHash,
      'student',
      'Computer Science',
      'NB-2026-1042',
      daysAgo(60),
      daysAgo(1)
    );
    insertUser.run(
      student2Id,
      instId,
      'liam.okonkwo@northbridge.edu',
      'Liam Okonkwo',
      demoPasswordHash,
      'student',
      'Computer Science',
      'NB-2026-1088',
      daysAgo(58),
      daysAgo(2)
    );
    insertUser.run(
      student3Id,
      instId,
      'sofia.alvarez@northbridge.edu',
      'Sofia Alvarez',
      demoPasswordHash,
      'student',
      'Molecular Biology',
      'NB-2026-1124',
      daysAgo(55),
      daysAgo(2)
    );

    // Accessibility profiles (Maya has +25% extra time accommodation & dyslexia font enabled)
    const insertA11y = db.prepare(
      `INSERT INTO accessibility_profiles
       (user_id, font_size, dyslexia_font, high_contrast, reduced_motion, tts_enabled, tts_rate, stt_enabled, extra_time_percent, keyboard_hints, accommodation_note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertA11y.run(adminId, 'md', 0, 0, 0, 1, 1.0, 1, 0, 1, '', daysAgo(10));
    insertA11y.run(teacher1Id, 'md', 0, 0, 0, 1, 1.0, 1, 0, 1, '', daysAgo(10));
    insertA11y.run(teacher2Id, 'md', 0, 0, 0, 1, 1.0, 1, 0, 1, '', daysAgo(10));
    insertA11y.run(
      student1Id,
      'lg',
      1,
      0,
      0,
      1,
      0.95,
      1,
      25,
      1,
      'Approved +25% extended examination duration and screen-reader/TTS support via Disability Services.',
      daysAgo(5)
    );
    insertA11y.run(student2Id, 'md', 0, 0, 0, 1, 1.0, 1, 0, 1, '', daysAgo(10));
    insertA11y.run(
      student3Id,
      'md',
      0,
      1,
      1,
      1,
      1.0,
      1,
      50,
      1,
      'High-contrast and +50% extended time accommodation approved.',
      daysAgo(8)
    );

    // Active teacher invitation code for registration testing
    db.prepare(
      `INSERT INTO teacher_invitations (id, institution_id, code, email, department, created_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'inv-faculty-2026',
      instId,
      'NB-FACULTY-2026',
      null,
      'Interdisciplinary Sciences',
      adminId,
      daysFromNow(30),
      daysAgo(1)
    );

    // Seed 4 quizzes (3 published, 1 scheduled upcoming, 1 draft)
    const insertQuiz = db.prepare(
      `INSERT INTO quizzes
       (id, institution_id, teacher_id, title, subject, description, instructions, duration_minutes, max_attempts, pass_percentage, randomize_questions, randomize_options, proctoring_enabled, allow_alternative_path, release_results_immediately, status, scheduled_start_at, scheduled_end_at, source_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const quiz1Id = 'quiz-cs-algorithms-1';
    const quiz2Id = 'quiz-cs-web-a11y-2';
    const quiz3Id = 'quiz-bio-genetics-3';
    const quiz4Id = 'quiz-cs-security-upcoming';
    const quiz5Id = 'quiz-cs-draft-5';

    insertQuiz.run(
      quiz1Id,
      instId,
      teacher1Id,
      'Data Structures & Algorithmic Complexity',
      'Computer Science',
      'Evaluates asymptotic complexity, balanced search trees, hash tables, and graph traversal strategies.',
      'Read each question carefully. You may use Text-to-Speech or mark questions for review before final submission. Approved extended time is automatically applied by the server.',
      30,
      3,
      60,
      1,
      1,
      1,
      1,
      1,
      'published',
      daysAgo(30),
      daysFromNow(30),
      'gemini',
      daysAgo(30),
      daysAgo(28)
    );

    insertQuiz.run(
      quiz2Id,
      instId,
      teacher1Id,
      'Web Accessibility & WCAG 2.2 Engineering',
      'Computer Science',
      'Covers semantic landmarks, ARIA live regions, focus management, contrast ratios, and inclusive form design.',
      'Complete all questions within the server-enforced time window. Your answers autosave every 15 seconds and survive page refreshes.',
      25,
      3,
      65,
      0,
      1,
      1,
      1,
      1,
      'published',
      daysAgo(20),
      daysFromNow(45),
      'gemini',
      daysAgo(20),
      daysAgo(19)
    );

    insertQuiz.run(
      quiz3Id,
      instId,
      teacher2Id,
      'Cellular Bioenergetics & Gene Expression',
      'Molecular Biology',
      'Assesses oxidative phosphorylation, transcription regulation, mRNA processing, and CRISPR mechanisms.',
      'Select the single best answer for each question. Proctoring consent is requested before launch; alternative non-camera paths are available if hardware is unavailable.',
      20,
      2,
      60,
      1,
      0,
      1,
      1,
      1,
      'published',
      daysAgo(15),
      daysFromNow(40),
      'manual',
      daysAgo(15),
      daysAgo(14)
    );

    insertQuiz.run(
      quiz4Id,
      instId,
      teacher1Id,
      'Applied Cryptography & Secure Systems Midterm',
      'Computer Science',
      'Scheduled assessment on authenticated encryption, key derivation, RBAC, and threat modeling.',
      'This examination opens automatically at the scheduled start timestamp.',
      45,
      1,
      70,
      1,
      1,
      1,
      1,
      0,
      'published',
      daysFromNow(3),
      daysFromNow(10),
      'gemini',
      daysAgo(5),
      daysAgo(4)
    );

    insertQuiz.run(
      quiz5Id,
      instId,
      teacher1Id,
      'Distributed Consensus & Raft Protocol (Draft)',
      'Computer Science',
      'Working draft covering leader election, log replication, and split-brain mitigation.',
      'Draft instructions pending faculty review.',
      35,
      1,
      65,
      1,
      1,
      1,
      1,
      1,
      'draft',
      null,
      null,
      'manual',
      daysAgo(2),
      daysAgo(1)
    );

    const insertQuestion = db.prepare(
      `INSERT INTO questions (id, quiz_id, position, prompt, explanation, difficulty, topic, points, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertOption = db.prepare(
      `INSERT INTO answer_options (id, question_id, label, text, is_correct, position)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const addMcq = (
      quizId: string,
      pos: number,
      prompt: string,
      explanation: string,
      difficulty: 'easy' | 'medium' | 'hard',
      topic: string,
      points: number,
      options: Array<{ text: string; correct: boolean }>
    ) => {
      const qId = `${quizId}-q${pos}`;
      insertQuestion.run(qId, quizId, pos, prompt, explanation, difficulty, topic, points, daysAgo(15));
      const labels = ['A', 'B', 'C', 'D'];
      const optIds: string[] = [];
      options.forEach((opt, idx) => {
        const optId = `${qId}-opt${idx}`;
        optIds.push(optId);
        insertOption.run(optId, qId, labels[idx], opt.text, opt.correct ? 1 : 0, idx);
      });
      return { qId, optIds };
    };

    // Quiz 1 Questions
    const q1_1 = addMcq(
      quiz1Id,
      1,
      'Which time complexity characterizes searching for an element in a balanced binary search tree (such as an AVL or Red-Black tree) containing n nodes?',
      'Balanced binary search trees maintain a height of O(log n), guaranteeing logarithmic search, insertion, and deletion even in the worst case.',
      'easy',
      'Balanced Trees',
      2,
      [
        { text: 'O(1) constant time in all cases', correct: false },
        { text: 'O(log n) worst-case logarithmic time', correct: true },
        { text: 'O(n) linear worst-case time', correct: false },
        { text: 'O(n log n) linearithmic time', correct: false },
      ]
    );
    const q1_2 = addMcq(
      quiz1Id,
      2,
      'In breadth-first search (BFS) on an unweighted directed graph, which auxiliary data structure guarantees that vertices are visited in order of shortest hop count from the source?',
      'A FIFO queue explores all vertices at distance d before exploring any vertex at distance d + 1, ensuring shortest unweighted paths.',
      'easy',
      'Graph Traversal',
      2,
      [
        { text: 'A first-in, first-out (FIFO) queue', correct: true },
        { text: 'A last-in, first-out (LIFO) stack', correct: false },
        { text: 'A max-heap keyed by vertex degree', correct: false },
        { text: 'A disjoint-set union structure', correct: false },
      ]
    );
    const q1_3 = addMcq(
      quiz1Id,
      3,
      'Why does Merge Sort maintain O(n log n) worst-case time complexity whereas naive Quicksort with a fixed first-element pivot can degrade to O(n²)?',
      'Merge Sort always splits the input into two equal halves regardless of key order, while fixed-pivot Quicksort produces maximally unbalanced partitions on already-sorted inputs.',
      'medium',
      'Sorting Algorithms',
      3,
      [
        { text: 'Merge Sort always divides the array evenly independent of input ordering', correct: true },
        { text: 'Merge Sort operates strictly in-place without extra memory allocation', correct: false },
        { text: 'Quicksort cannot sort arrays containing duplicate values', correct: false },
        { text: 'Merge Sort avoids comparing elements during the merge phase', correct: false },
      ]
    );
    const q1_4 = addMcq(
      quiz1Id,
      4,
      'When using a hash table with separate chaining and a uniform hash function, what happens to the expected lookup time if the load factor α = n/m is kept bounded by a constant via dynamic resizing?',
      'Keeping α bounded by a constant ensures average chain length remains O(1), yielding O(1) expected lookup time.',
      'medium',
      'Hash Tables',
      3,
      [
        { text: 'Expected lookup time remains O(1) amortized constant time', correct: true },
        { text: 'Expected lookup time grows proportionally to O(log n)', correct: false },
        { text: 'Expected lookup time becomes O(m²) due to re-indexing', correct: false },
        { text: 'Collisions become mathematically impossible', correct: false },
      ]
    );

    // Quiz 2 Questions
    const q2_1 = addMcq(
      quiz2Id,
      1,
      'Under WCAG 2.2 Level AA, what is the minimum required luminance contrast ratio for standard body text (smaller than 18pt regular or 14pt bold)?',
      'WCAG 2.2 Success Criterion 1.4.3 requires at least 4.5:1 contrast for normal text and 3:1 for large text at Level AA.',
      'easy',
      'Visual Contrast',
      2,
      [
        { text: '2.5:1', correct: false },
        { text: '3.0:1', correct: false },
        { text: '4.5:1', correct: true },
        { text: '7.0:1', correct: false },
      ]
    );
    const q2_2 = addMcq(
      quiz2Id,
      2,
      'Which ARIA attribute ensures that non-interrupting status updates—such as "Answers saved at 10:14 AM"—are announced by screen readers once the user pauses?',
      'aria-live="polite" queues announcements until the user is idle, avoiding jarring interruptions during reading or typing.',
      'medium',
      'Screen Readers & ARIA',
      3,
      [
        { text: 'aria-hidden="false"', correct: false },
        { text: 'aria-live="polite"', correct: true },
        { text: 'aria-haspopup="dialog"', correct: false },
        { text: 'aria-controls="status"', correct: false },
      ]
    );
    const q2_3 = addMcq(
      quiz2Id,
      3,
      'Why should critical exam feedback (such as flagged errors or saved state) never rely solely on color differences like red versus green?',
      'WCAG 1.4.1 (Use of Color) states that users with color vision deficiency or monochrome displays require accompanying text labels, patterns, or icons.',
      'easy',
      'Inclusive Design',
      2,
      [
        { text: 'Color cues are inaccessible to users with color vision deficiencies unless paired with text or icons', correct: true },
        { text: 'Modern browsers strip background colors during keyboard navigation', correct: false },
        { text: 'Red and green fonts increase page rendering latency', correct: false },
        { text: 'CSS custom properties do not support semantic hues', correct: false },
      ]
    );
    const q2_4 = addMcq(
      quiz2Id,
      4,
      'What is the purpose of a "Skip to main content" link placed as the first focusable element inside a web application?',
      'It enables keyboard-only and switch-device users to bypass repeated navigation bars and jump straight into the primary page landmark.',
      'easy',
      'Keyboard Navigation',
      3,
      [
        { text: 'It hides the sidebar from desktop monitors automatically', correct: false },
        { text: 'It lets keyboard users bypass repetitive navigation menus directly to the main landmark', correct: true },
        { text: 'It disables browser tab-index ordering on form inputs', correct: false },
        { text: 'It replaces the need for semantic heading levels', correct: false },
      ]
    );

    // Quiz 3 Questions
    addMcq(
      quiz3Id,
      1,
      'Where does the proton gradient that drives ATP synthase during aerobic respiration primarily accumulate in eukaryotic cells?',
      'Complexes I, III, and IV pump protons from the mitochondrial matrix into the intermembrane space, establishing the electrochemical gradient.',
      'medium',
      'Bioenergetics',
      2,
      [
        { text: 'Inside the rough endoplasmic reticulum lumen', correct: false },
        { text: 'Across the inner mitochondrial membrane in the intermembrane space', correct: true },
        { text: 'Within the nuclear envelope pores', correct: false },
        { text: 'Along the exterior plasma membrane', correct: false },
      ]
    );
    addMcq(
      quiz3Id,
      2,
      'During eukaryotic mRNA maturation, which process removes non-coding introns and joins exons into a continuous coding sequence?',
      'The spliceosome catalyzes RNA splicing to excise introns and ligate exons prior to nuclear export.',
      'easy',
      'Gene Expression',
      2,
      [
        { text: 'RNA splicing mediated by the spliceosome', correct: true },
        { text: 'DNA ligase Okazaki fragment joining', correct: false },
        { text: 'Ribosomal translocation along the 3′ UTR', correct: false },
        { text: 'Histone methylation at telomeres', correct: false },
      ]
    );
    addMcq(
      quiz3Id,
      3,
      'In CRISPR-Cas9 genome editing, what determines the specific 20-nucleotide DNA target sequence cleaved by the Cas9 endonuclease?',
      'The spacer sequence of the single-guide RNA (sgRNA) hybridizes with the complementary genomic DNA adjacent to a PAM motif.',
      'hard',
      'Molecular Genetics',
      3,
      [
        { text: 'The complementary spacer sequence within the guide RNA adjacent to a PAM site', correct: true },
        { text: 'The ribosomal binding site upstream of Cas9', correct: false },
        { text: 'Random cleavage at any methylated CpG island', correct: false },
        { text: 'The length of the poly-A tail attached to Cas9', correct: false },
      ]
    );

    // Quiz 4 & 5 sample questions
    addMcq(
      quiz4Id,
      1,
      'Why are password-hashing algorithms such as Argon2id or scrypt preferred over plain SHA-256 for storing user credentials?',
      'Memory-hard key derivation functions with per-user salts dramatically increase the cost of offline GPU/ASIC brute-force attacks.',
      'medium',
      'Authentication Security',
      5,
      [
        { text: 'They are memory-hard and computationally expensive to brute-force even with specialized hardware', correct: true },
        { text: 'They allow passwords to be decrypted back into plaintext by administrators', correct: false },
        { text: 'SHA-256 cannot accept strings shorter than 32 characters', correct: false },
        { text: 'They eliminate the need for HTTPS transport encryption', correct: false },
      ]
    );

    addMcq(
      quiz5Id,
      1,
      'In the Raft consensus algorithm, what prevents two candidates from winning an election in the same term?',
      'Each server casts at most one vote per term, and a candidate must obtain a strict majority quorum.',
      'hard',
      'Distributed Systems',
      4,
      [
        { text: 'Each node votes at most once per term and leadership requires a majority quorum', correct: true },
        { text: 'Nodes synchronize via physical GPS clocks', correct: false },
        { text: 'Only the node with the lowest IP address may become a candidate', correct: false },
        { text: 'Raft disables leader elections once logs are created', correct: false },
      ]
    );

    // Seed realistic historical completed attempts so analytics & improvement calculations show real DB trends!
    const insertAttempt = db.prepare(
      `INSERT INTO exam_attempts
       (id, quiz_id, student_id, attempt_number, status, started_at, server_deadline_at, extra_time_minutes, submitted_at, duration_seconds, total_points, earned_points, percentage, trust_score, proctoring_consent_given, alternative_path_used, camera_status, last_heartbeat_at, question_order_json, option_order_json, submission_idempotency_key)
       VALUES (?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, '{}', ?)`
    );
    const insertAnswer = db.prepare(
      `INSERT INTO student_answers
       (id, attempt_id, question_id, selected_option_id, dictation_note, marked_for_review, is_correct, points_awarded, client_updated_at, server_updated_at)
       VALUES (?, ?, ?, ?, '', 0, ?, ?, ?, ?)`
    );

    // Maya Rivera: Quiz 1 Attempt 1 (60% -> 6/10) 12 days ago, then Attempt 2 (90% -> 9/10) 4 days ago, and Quiz 2 Attempt 1 (80% -> 8/10) 2 days ago
    const attMaya1 = 'att-maya-q1-1';
    insertAttempt.run(
      attMaya1,
      quiz1Id,
      student1Id,
      1,
      daysAgo(12),
      new Date(new Date(daysAgo(12)).getTime() + 38 * 60_000).toISOString(),
      8,
      new Date(new Date(daysAgo(12)).getTime() + 26 * 60_000).toISOString(),
      1560,
      10,
      7,
      70,
      96,
      0,
      'active',
      daysAgo(12),
      JSON.stringify([q1_1.qId, q1_2.qId, q1_3.qId, q1_4.qId]),
      'idem-maya-1'
    );
    insertAnswer.run(crypto.randomUUID(), attMaya1, q1_1.qId, q1_1.optIds[1], 1, 2, 1, daysAgo(12));
    insertAnswer.run(crypto.randomUUID(), attMaya1, q1_2.qId, q1_2.optIds[0], 1, 2, 2, daysAgo(12));
    insertAnswer.run(crypto.randomUUID(), attMaya1, q1_3.qId, q1_3.optIds[0], 1, 3, 3, daysAgo(12));
    insertAnswer.run(crypto.randomUUID(), attMaya1, q1_4.qId, q1_4.optIds[1], 0, 0, 4, daysAgo(12));

    const attMaya2 = 'att-maya-q1-2';
    insertAttempt.run(
      attMaya2,
      quiz1Id,
      student1Id,
      2,
      daysAgo(4),
      new Date(new Date(daysAgo(4)).getTime() + 38 * 60_000).toISOString(),
      8,
      new Date(new Date(daysAgo(4)).getTime() + 22 * 60_000).toISOString(),
      1320,
      10,
      10,
      100,
      100,
      0,
      'active',
      daysAgo(4),
      JSON.stringify([q1_1.qId, q1_2.qId, q1_3.qId, q1_4.qId]),
      'idem-maya-2'
    );
    insertAnswer.run(crypto.randomUUID(), attMaya2, q1_1.qId, q1_1.optIds[1], 1, 2, 1, daysAgo(4));
    insertAnswer.run(crypto.randomUUID(), attMaya2, q1_2.qId, q1_2.optIds[0], 1, 2, 2, daysAgo(4));
    insertAnswer.run(crypto.randomUUID(), attMaya2, q1_3.qId, q1_3.optIds[0], 1, 3, 3, daysAgo(4));
    insertAnswer.run(crypto.randomUUID(), attMaya2, q1_4.qId, q1_4.optIds[0], 1, 3, 4, daysAgo(4));

    const attMaya3 = 'att-maya-q2-1';
    insertAttempt.run(
      attMaya3,
      quiz2Id,
      student1Id,
      1,
      daysAgo(2),
      new Date(new Date(daysAgo(2)).getTime() + 32 * 60_000).toISOString(),
      7,
      new Date(new Date(daysAgo(2)).getTime() + 19 * 60_000).toISOString(),
      1140,
      10,
      10,
      100,
      100,
      0,
      'active',
      daysAgo(2),
      JSON.stringify([q2_1.qId, q2_2.qId, q2_3.qId, q2_4.qId]),
      'idem-maya-3'
    );
    insertAnswer.run(crypto.randomUUID(), attMaya3, q2_1.qId, q2_1.optIds[2], 1, 2, 1, daysAgo(2));
    insertAnswer.run(crypto.randomUUID(), attMaya3, q2_2.qId, q2_2.optIds[1], 1, 3, 2, daysAgo(2));
    insertAnswer.run(crypto.randomUUID(), attMaya3, q2_3.qId, q2_3.optIds[0], 1, 2, 3, daysAgo(2));
    insertAnswer.run(crypto.randomUUID(), attMaya3, q2_4.qId, q2_4.optIds[1], 1, 3, 4, daysAgo(2));

    // Liam Okonkwo: Quiz 1 Attempt 1 (50%), Attempt 2 (80%), Quiz 2 Attempt 1 (70%)
    const attLiam1 = 'att-liam-q1-1';
    insertAttempt.run(
      attLiam1,
      quiz1Id,
      student2Id,
      1,
      daysAgo(10),
      new Date(new Date(daysAgo(10)).getTime() + 30 * 60_000).toISOString(),
      0,
      new Date(new Date(daysAgo(10)).getTime() + 24 * 60_000).toISOString(),
      1440,
      10,
      5,
      50,
      82,
      0,
      'active',
      daysAgo(10),
      JSON.stringify([q1_1.qId, q1_2.qId, q1_3.qId, q1_4.qId]),
      'idem-liam-1'
    );
    insertAnswer.run(crypto.randomUUID(), attLiam1, q1_1.qId, q1_1.optIds[1], 1, 2, 1, daysAgo(10));
    insertAnswer.run(crypto.randomUUID(), attLiam1, q1_2.qId, q1_2.optIds[1], 0, 0, 2, daysAgo(10));
    insertAnswer.run(crypto.randomUUID(), attLiam1, q1_3.qId, q1_3.optIds[0], 1, 3, 3, daysAgo(10));
    insertAnswer.run(crypto.randomUUID(), attLiam1, q1_4.qId, q1_4.optIds[2], 0, 0, 4, daysAgo(10));

    const attLiam2 = 'att-liam-q1-2';
    insertAttempt.run(
      attLiam2,
      quiz1Id,
      student2Id,
      2,
      daysAgo(3),
      new Date(new Date(daysAgo(3)).getTime() + 30 * 60_000).toISOString(),
      0,
      new Date(new Date(daysAgo(3)).getTime() + 21 * 60_000).toISOString(),
      1260,
      10,
      8,
      80,
      94,
      0,
      'active',
      daysAgo(3),
      JSON.stringify([q1_1.qId, q1_2.qId, q1_3.qId, q1_4.qId]),
      'idem-liam-2'
    );
    insertAnswer.run(crypto.randomUUID(), attLiam2, q1_1.qId, q1_1.optIds[1], 1, 2, 1, daysAgo(3));
    insertAnswer.run(crypto.randomUUID(), attLiam2, q1_2.qId, q1_2.optIds[0], 1, 2, 2, daysAgo(3));
    insertAnswer.run(crypto.randomUUID(), attLiam2, q1_3.qId, q1_3.optIds[1], 0, 0, 3, daysAgo(3));
    insertAnswer.run(crypto.randomUUID(), attLiam2, q1_4.qId, q1_4.optIds[0], 1, 3, 4, daysAgo(3));

    // Seed categorized proctoring events illustrating fairness & transparent review
    const insertProcEvent = db.prepare(
      `INSERT INTO proctoring_events
       (id, attempt_id, event_type, category, severity, description, trust_delta, metadata_json, reviewed_by, review_status, review_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertProcEvent.run(
      'pe-001',
      attMaya1,
      'camera_brief_disconnect',
      'hardware_connectivity',
      'info',
      'Temporary webcam signal interruption (4s); automatically reconnected. Hardware issues incur zero trust-score penalty.',
      0,
      JSON.stringify({ durationSeconds: 4 }),
      teacher1Id,
      'accommodated',
      'Confirmed USB camera reconnection; no integrity concern.',
      daysAgo(12)
    );
    insertProcEvent.run(
      'pe-002',
      attMaya1,
      'window_blur',
      'system_event',
      'low',
      'Browser window lost focus briefly while screen-reader toolbar opened.',
      -4,
      JSON.stringify({ durationSeconds: 3, assistiveToolActive: true }),
      teacher1Id,
      'cleared',
      'Assistive screen-reader overlay verified; student cleared.',
      daysAgo(12)
    );
    insertProcEvent.run(
      'pe-003',
      attLiam1,
      'tab_switch',
      'potential_irregularity',
      'medium',
      'Browser tab became hidden during active examination (14 seconds).',
      -10,
      JSON.stringify({ durationSeconds: 14 }),
      null,
      'unreviewed',
      '',
      daysAgo(10)
    );
    insertProcEvent.run(
      'pe-004',
      attLiam1,
      'fullscreen_exit',
      'system_event',
      'low',
      'Exited fullscreen assessment mode.',
      -8,
      JSON.stringify({}),
      null,
      'unreviewed',
      '',
      daysAgo(10)
    );
    insertProcEvent.run(
      'pe-005',
      attLiam2,
      'window_blur',
      'system_event',
      'low',
      'Brief OS notification caused window blur (2s).',
      -6,
      JSON.stringify({ durationSeconds: 2 }),
      null,
      'unreviewed',
      '',
      daysAgo(3)
    );

    // Notifications
    const insertNotif = db.prepare(
      `INSERT INTO notifications (id, user_id, title, body, category, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    insertNotif.run(
      crypto.randomUUID(),
      student1Id,
      'Extended Time Accommodation Active',
      'Your +25% examination duration accommodation is automatically applied to all timed assessments.',
      'accessibility',
      0,
      daysAgo(5)
    );
    insertNotif.run(
      crypto.randomUUID(),
      student1Id,
      'Upcoming Assessment Scheduled',
      'Applied Cryptography & Secure Systems Midterm opens in 3 days.',
      'exam',
      0,
      daysAgo(2)
    );
    insertNotif.run(
      crypto.randomUUID(),
      teacher1Id,
      '2 Proctoring Signals Awaiting Human Review',
      'Review pending integrity events for Data Structures & Algorithmic Complexity before finalizing cohort grades.',
      'proctoring',
      0,
      daysAgo(1)
    );
    insertNotif.run(
      crypto.randomUUID(),
      adminId,
      'Active Faculty Invitation Code',
      'Invitation code NB-FACULTY-2026 is active for new faculty onboarding.',
      'system',
      0,
      daysAgo(1)
    );

    // Initial Audit Logs
    const insertAudit = db.prepare(
      `INSERT INTO audit_logs (id, actor_id, action, resource_type, resource_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertAudit.run(
      crypto.randomUUID(),
      adminId,
      'institution.initialized',
      'institution',
      instId,
      JSON.stringify({ name: 'Northbridge Inclusive University' }),
      '127.0.0.1',
      daysAgo(90)
    );
    insertAudit.run(
      crypto.randomUUID(),
      teacher1Id,
      'quiz.published',
      'quiz',
      quiz1Id,
      JSON.stringify({ title: 'Data Structures & Algorithmic Complexity', source: 'gemini' }),
      '127.0.0.1',
      daysAgo(28)
    );
    insertAudit.run(
      crypto.randomUUID(),
      adminId,
      'invitation.created',
      'teacher_invitation',
      'inv-faculty-2026',
      JSON.stringify({ department: 'Interdisciplinary Sciences' }),
      '127.0.0.1',
      daysAgo(1)
    );
  });

  seed();
}
