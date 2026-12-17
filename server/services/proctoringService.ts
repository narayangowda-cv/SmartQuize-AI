import type Database from 'better-sqlite3';

export type ProctoringCategory =
  | 'system_event'
  | 'potential_irregularity'
  | 'hardware_connectivity'
  | 'human_review';

export type ProctoringSeverity = 'info' | 'low' | 'medium' | 'high';

export interface ProctoringRuleOutcome {
  category: ProctoringCategory;
  severity: ProctoringSeverity;
  trustDelta: number;
  defaultDescription: string;
}

/**
 * Documented, transparent, fairness-first scoring rules.
 * - Hardware/connectivity failures NEVER penalize a student's Trust Score.
 * - Accessibility assistive tools (TTS, STT dictation, accommodations) are respected.
 * - Signals are indicators for human review, never automatic disqualification.
 */
export function evaluateProctoringRule(
  eventType: string,
  metadata: Record<string, unknown> = {}
): ProctoringRuleOutcome {
  const evidence =
    metadata.evidenceSummary && typeof metadata.evidenceSummary === 'object'
      ? (metadata.evidenceSummary as Record<string, unknown>)
      : {};
  const assistiveToolActive = Boolean(
    metadata.assistiveToolActive ?? evidence.assistiveToolActive
  );
  const dictatingActive = Boolean(metadata.dictatingActive ?? evidence.dictatingActive);
  const accommodatedBaseline = Boolean(
    metadata.accommodatedBaseline ?? evidence.accommodatedBaseline
  );

  switch (eventType) {
    case 'camera_brief_disconnect':
    case 'camera_unavailable':
    case 'camera_permission_denied':
    case 'network_reconnect':
    case 'alternative_path_selected':
    case 'consent_recorded':
      return {
        category: 'hardware_connectivity',
        severity: 'info',
        trustDelta: 0,
        defaultDescription:
          'Hardware, connectivity, or alternative assessment path logged with zero trust-score penalty.',
      };

    case 'window_blur':
      return {
        category: 'system_event',
        severity: assistiveToolActive ? 'info' : 'low',
        trustDelta: assistiveToolActive ? 0 : -4,
        defaultDescription: assistiveToolActive
          ? 'Window focus shifted while assistive technology was active (no penalty).'
          : 'Examination window briefly lost focus.',
      };

    case 'fullscreen_exit':
      return {
        category: 'system_event',
        severity: 'low',
        trustDelta: assistiveToolActive ? 0 : -6,
        defaultDescription: 'Student exited fullscreen mode during the examination.',
      };

    case 'copy_paste_attempt':
      return {
        category: 'system_event',
        severity: 'low',
        trustDelta: -5,
        defaultDescription: 'Clipboard copy or paste action detected during active examination.',
      };

    case 'tab_switch':
      return {
        category: 'potential_irregularity',
        severity: 'medium',
        trustDelta: -10,
        defaultDescription: 'Browser tab visibility changed to hidden during active examination.',
      };

    case 'rapid_eye_movement':
      return {
        category: 'potential_irregularity',
        severity: accommodatedBaseline ? 'low' : 'medium',
        trustDelta: accommodatedBaseline ? -4 : -8,
        defaultDescription:
          'Rapid saccadic eye movements or sustained off-screen gaze detected for human review.',
      };

    case 'suspicious_expression':
      return {
        category: 'potential_irregularity',
        severity: dictatingActive || assistiveToolActive ? 'info' : 'low',
        trustDelta: dictatingActive || assistiveToolActive ? 0 : accommodatedBaseline ? -3 : -6,
        defaultDescription:
          dictatingActive || assistiveToolActive
            ? 'Facial movement observed while assistive speech tool was active (zero penalty).'
            : 'Significant facial expression shift or whispering movement detected for human review.',
      };

    case 'head_turn':
      return {
        category: 'potential_irregularity',
        severity: 'low',
        trustDelta: accommodatedBaseline ? -2 : -5,
        defaultDescription: 'Sustained head turn away from the screen recorded for human review.',
      };

    case 'compound_alert':
      return {
        category: 'potential_irregularity',
        severity: 'high',
        trustDelta: accommodatedBaseline ? -10 : -16,
        defaultDescription:
          'High-risk compound alert: tab/focus switch occurred alongside rapid off-screen gaze or facial expression shift within 15 seconds.',
      };

    case 'face_absent_extended':
      return {
        category: 'potential_irregularity',
        severity: 'low',
        trustDelta: -6,
        defaultDescription:
          'Temporary lighting or camera-frame absence indicator recorded for human review (not proof of misconduct).',
      };

    case 'multiple_faces_detected':
      return {
        category: 'potential_irregularity',
        severity: 'medium',
        trustDelta: -12,
        defaultDescription:
          'Potential secondary presence signal recorded for human review.',
      };

    default:
      return {
        category: 'system_event',
        severity: 'info',
        trustDelta: 0,
        defaultDescription: `Recorded examination telemetry event: ${eventType}`,
      };
  }
}

/**
 * Recomputes the authoritative 0-100 Integrity Trust Score directly from stored database events.
 * Cleared or accommodated events incur 0 penalty.
 */
export function recalculateAttemptTrustScore(db: Database.Database, attemptId: string): number {
  const rows = db
    .prepare(
      `SELECT trust_delta, category, review_status
       FROM proctoring_events
       WHERE attempt_id = ?`
    )
    .all(attemptId) as Array<{
    trust_delta: number;
    category: string;
    review_status: string;
  }>;

  let score = 100;
  for (const row of rows) {
    if (row.category === 'hardware_connectivity') continue;
    if (row.review_status === 'cleared' || row.review_status === 'accommodated') continue;
    score += row.trust_delta;
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  db.prepare('UPDATE exam_attempts SET trust_score = ? WHERE id = ?').run(clamped, attemptId);
  return clamped;
}
