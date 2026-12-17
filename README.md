# AccessiQuiz AI — Inclusive Examination & Learning Analytics Platform

AccessiQuiz AI is a full-stack inclusive online assessment platform serving **Students**, **Educators**, and **Institution Administrators** with accessibility accommodations, server-side Gemini AI quiz generation, crash-resilient examination autosave, privacy-conscious consent proctoring, and verified learning analytics.

## Architectural Note

To run live as a unified full-stack application inside Node.js container environments on port `3000` (without replacing the backend with browser-only mocks), AccessiQuiz AI uses:
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router, Recharts, Lucide Icons.
- **Backend**: Express + TypeScript (`server.ts`, `server/app.ts`) exposing versioned REST endpoints (`/api/v1/*`), `helmet` security headers, strict origin-checked CORS, rate limiting, `scrypt` password hashing, and HMAC-SHA256 JWT authentication.
- **Database**: Normalized relational SQLite (`better-sqlite3`, WAL mode, `PRAGMA foreign_keys = ON`, transactional migrations in `server/db.ts`). The normalized schema is PostgreSQL-compatible for external cloud scaling.
- **AI**: Server-side `@google/genai` SDK (`gemini-4-hydrogen` default) with strict JSON schema validation, deduplication, and a transparent deterministic offline fallback extractor.

## Local Development Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Add GEMINI_API_KEY and a strong JWT_SECRET in .env

# 3. Run automated backend, security, and lifecycle tests
npm test

# 4. Type-check and verify production frontend bundle
npm run lint
npm run build

# 5. Start full-stack server on http://localhost:3000
npm run dev
```

## Development Seed Accounts (`SEED_DEMO_DATA=true`, non-production only)

Password for seeded evaluation accounts: `AccessiQuiz!2026`
- **Student**: `maya.rivera@northbridge.edu` (+25% extra time accommodation & dyslexia font enabled)
- **Educator**: `prof.patel@northbridge.edu`
- **Administrator**: `admin@northbridge.edu`
- **Active Faculty Invitation Code**: `NB-FACULTY-2026`

> **Production Warning**: Set `NODE_ENV=production`, `SEED_DEMO_DATA=false`, and supply a 64+ character `JWT_SECRET` before deploying externally.

## Docker & Cloud Deployment

```bash
# Build and run with persistent Docker volume
docker compose up --build -d
```

- **Hosting & Cost Transparency**: Render's `starter` web service + persistent disk (`render.yaml`) is a **paid** tier because container root filesystems on free plans are ephemeral and wipe local databases on restart. For multi-replica horizontal scaling, connect a managed PostgreSQL instance (`DATABASE_URL`) with automated daily backups and TLS termination.

## Verified Security & Fairness Controls

- **Zero Client-Side Secrets**: `GEMINI_API_KEY` and `JWT_SECRET` are read strictly on the server.
- **In-Memory Tokens**: Access tokens stay in React memory (`Authorization: Bearer`) and are never written to `localStorage` or `sessionStorage`.
- **Answer-Key Protection**: `is_correct` and `explanation` columns are stripped from all student quiz/exam payloads until after grading and instructor release.
- **Server-Authoritative Timing & Grading**: Exam deadlines (including approved accessibility extra time) and scores are computed exclusively on the server; duplicate submissions are protected by idempotency keys.
- **Fair Proctoring**: Explicit informed consent, zero raw webcam persistence or biometric templates, zero penalty for camera/hardware disconnects, human review workflow, and documented alternative assessment paths.
- **Accessibility Target**: Built toward WCAG 2.2 Level AA (semantic landmarks, skip links, 44px touch targets, visible focus rings, font scaling, Lexend dyslexia mode, high-contrast borders, reduced motion, TTS, STT with keyboard fallback). Manual screen-reader and assistive-device verification is recommended before institutional certification.
