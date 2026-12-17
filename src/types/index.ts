export type UserRole = 'student' | 'teacher' | 'admin';

export interface AccessibilityPreferences {
  fontSize: 'sm' | 'md' | 'lg' | 'xl';
  dyslexiaFont: boolean;
  highContrast: boolean;
  reducedMotion: boolean;
  ttsEnabled: boolean;
  ttsRate: number;
  sttEnabled: boolean;
  extraTimePercent: number;
  keyboardHints: boolean;
  accommodationNote: string;
}

export interface UserProfile {
  id: string;
  institutionId: string;
  institutionName: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  emailVerified: boolean;
  department: string;
  studentIdNumber: string | null;
  createdAt: string;
  unreadNotifications: number;
  accessibility: AccessibilityPreferences | null;
}

export interface QuizStudentMeta {
  attemptsUsed: number;
  completedAttempts: number;
  inProgressAttemptId: string | null;
  bestPercentage: number | null;
  latestAttemptId: string | null;
  availability: 'available' | 'upcoming' | 'closed';
}

export interface QuizSummary {
  id: string;
  teacherId: string;
  teacherName: string;
  title: string;
  subject: string;
  description: string;
  instructions: string;
  durationMinutes: number;
  maxAttempts: number;
  passPercentage: number;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  proctoringEnabled: boolean;
  allowAlternativePath: boolean;
  releaseResultsImmediately: boolean;
  status: 'draft' | 'published' | 'archived';
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  sourceType: 'manual' | 'gemini' | 'fallback';
  questionCount: number;
  totalPoints: number;
  submissionCount: number;
  availability: 'available' | 'upcoming' | 'closed';
  createdAt: string;
  updatedAt: string;
  studentMeta?: QuizStudentMeta;
}

export interface EditableQuestion {
  id?: string;
  prompt: string;
  explanation: string;
  difficulty: 'easy' | 'medium' | 'hard';
  topic: string;
  points: number;
  options: Array<{ text: string; isCorrect: boolean }>;
}

export interface ExamQuestionView {
  id: string;
  displayNumber: number;
  prompt: string;
  difficulty: 'easy' | 'medium' | 'hard';
  topic: string;
  points: number;
  options: Array<{
    id: string;
    displayLabel: string;
    text: string;
  }>;
  savedAnswer: {
    selectedOptionId: string | null;
    dictationNote: string;
    markedForReview: boolean;
    clientUpdatedAt: number;
    serverUpdatedAt: string;
  } | null;
}

export interface ActiveAttemptPayload {
  attempt: {
    id: string;
    quizId: string;
    title: string;
    subject: string;
    instructions: string;
    attemptNumber: number;
    status: 'in_progress' | 'submitted' | 'expired';
    startedAt: string;
    serverDeadlineAt: string;
    serverTimeNow: string;
    remainingSeconds: number;
    baseDurationMinutes: number;
    extraTimeMinutes: number;
    proctoringEnabled: boolean;
    proctoringConsentGiven: boolean;
    alternativePathUsed: boolean;
    cameraStatus: string;
    lastHeartbeatAt: string;
    trustScore: number;
  };
  questions: ExamQuestionView[];
}

export interface AttemptResultPayload {
  attempt: {
    id: string;
    quizId: string;
    title: string;
    subject: string;
    studentName: string;
    studentEmail: string;
    attemptNumber: number;
    status: string;
    startedAt: string;
    submittedAt: string | null;
    durationSeconds: number | null;
    extraTimeMinutes: number;
    totalPoints: number;
    earnedPoints: number | null;
    percentage: number | null;
    passPercentage: number;
    passed: boolean | null;
    resultsReleased: boolean;
    trustScore: number;
    alternativePathUsed: boolean;
    studentAppealNote: string | null;
    studentAppealStatus: 'none' | 'pending' | 'approved' | 'resolved';
  };
  proctoringEvents: Array<{
    id: string;
    event_type: string;
    category: string;
    severity: string;
    description: string;
    trust_delta: number;
    review_status: string;
    review_note: string;
    created_at: string;
  }>;
  questionReview: Array<{
    id: string;
    position: number;
    prompt: string;
    explanation: string;
    difficulty: string;
    topic: string;
    points: number;
    selectedOptionId: string | null;
    dictationNote: string;
    isCorrect: boolean;
    pointsAwarded: number;
    options: Array<{
      id: string;
      label: string;
      text: string;
      isCorrect: boolean;
    }>;
  }>;
}

export interface ImprovementMetrics {
  groupingLabel: string;
  attemptCount: number;
  firstPercentage: number | null;
  previousPercentage: number | null;
  currentPercentage: number | null;
  stepImprovement: number | null;
  overallImprovementPercent: number | null;
  overallDeltaPoints: number | null;
  note: string;
}

export interface StudentAnalyticsData {
  summary: {
    totalCompleted: number;
    averageScore: number;
    highestScore: number;
    lowestScore: number;
    avgTrustScore: number;
    primaryImprovement: ImprovementMetrics;
  };
  subjectPerformance: Array<{
    subject: string;
    attempts: number;
    averagePercentage: number;
    highestPercentage: number;
    improvement: ImprovementMetrics;
  }>;
  quizProgression: Array<{
    quizId: string;
    quizTitle: string;
    subject: string;
    improvement: ImprovementMetrics;
  }>;
  timeline: Array<{
    attemptId: string;
    quizId: string;
    quizTitle: string;
    subject: string;
    attemptNumber: number;
    submittedAt: string;
    percentage: number;
    earnedPoints: number;
    totalPoints: number;
    passed: boolean;
    trustScore: number;
    durationSeconds: number;
  }>;
}

export interface TeacherAnalyticsData {
  summary: {
    totalStudents: number;
    totalAssessments: number;
    totalSubmittedAttempts: number;
    averageMarks: number;
    highestScore: number;
    lowestScore: number;
    completionRate: number;
    averageDurationSeconds: number;
  };
  scoreDistribution: Array<{ range: string; count: number }>;
  subjectBreakdown: Array<{
    subject: string;
    attempts: number;
    averagePercentage: number;
    averageTrustScore: number;
  }>;
  studentProgress: Array<{
    studentId: string;
    studentName: string;
    studentEmail: string;
    studentIdNumber: string | null;
    subject: string;
    quizTitle: string;
    quizId: string;
    scores: number[];
    latestSubmittedAt: string;
    latestTrustScore: number;
    pendingFlags: number;
    improvement: ImprovementMetrics;
  }>;
  attempts: Array<{
    attempt_id: string;
    quiz_id: string;
    quiz_title: string;
    subject: string;
    student_id: string;
    student_name: string;
    student_email: string;
    student_id_number: string | null;
    attempt_number: number;
    submitted_at: string;
    duration_seconds: number | null;
    total_points: number;
    earned_points: number;
    percentage: number;
    trust_score: number;
    extra_time_minutes: number;
    pass_percentage: number;
    pending_flags: number;
  }>;
}

export interface ProctoringReportData {
  summary: {
    totalEvents: number;
    systemEvents: number;
    potentialIrregularities: number;
    highRiskAlerts?: number;
    hardwareConnectivity: number;
    humanReviewed: number;
    pendingReview: number;
  };
  events: Array<{
    id: string;
    attemptId: string;
    eventType: string;
    category: 'system_event' | 'potential_irregularity' | 'hardware_connectivity' | 'human_review';
    severity: 'info' | 'low' | 'medium' | 'high';
    description: string;
    trustDelta: number;
    metadata: Record<string, unknown>;
    reviewStatus: 'unreviewed' | 'cleared' | 'confirmed' | 'accommodated';
    reviewNote: string;
    reviewedByName: string | null;
    createdAt: string;
    attemptTrustScore: number;
    attemptPercentage: number | null;
    attemptNumber: number;
    alternativePathUsed: boolean;
    quizId: string;
    quizTitle: string;
    subject: string;
    studentId: string;
    studentName: string;
    studentEmail: string;
  }>;
  pendingAppeals: Array<{
    attempt_id: string;
    student_appeal_note: string;
    student_appeal_status: string;
    trust_score: number;
    percentage: number | null;
    quiz_title: string;
    student_name: string;
    student_email: string;
  }>;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: string;
  isRead: boolean;
  createdAt: string;
}
