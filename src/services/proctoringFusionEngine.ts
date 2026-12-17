export interface NormalizedPoint {
  x: number;
  y: number;
  z?: number;
}

export interface BlendshapeCategory {
  categoryName: string;
  score: number;
}

export type FusionTriggerType =
  | 'rapid_eye_movement'
  | 'suspicious_expression'
  | 'head_turn'
  | 'tab_switch'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'copy_paste_attempt'
  | 'face_absent_extended'
  | 'multiple_faces_detected';

export type EmittedAlertType = FusionTriggerType | 'compound_alert';

export interface GazeMetrics {
  gazeX: number; // -1 (left) .. 0 (center) .. +1 (right)
  gazeY: number; // -1 (up) .. 0 (center) .. +1 (down)
  offScreen: boolean;
  directionLabel: 'Centered' | 'Looking Left' | 'Looking Right' | 'Looking Up' | 'Looking Down';
}

export interface HeadPoseMetrics {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  turnedAway: boolean;
}

export interface ExpressionMetrics {
  browDown: number;
  jawOpen: number;
  mouthPress: number;
  eyeSquint: number;
  anomalyScore: number;
  suspiciousShift: boolean;
  reason: string | null;
}

export interface TriggerBreakdown {
  rapid_eye_movement: number;
  suspicious_expression: number;
  head_turn: number;
  tab_switch: number;
  window_blur: number;
  fullscreen_exit: number;
  compound_alert: number;
}

export interface FusionAccessibilityContext {
  accommodatedBaseline?: boolean;
  ttsSpeaking?: boolean;
  dictating?: boolean;
}

export interface ProctoringAlertSignal {
  eventType: EmittedAlertType;
  severity: 'low' | 'medium' | 'high';
  description: string;
  correlationFlags: FusionTriggerType[];
  evidenceSummary: Record<string, string | number | boolean>;
  timestampMs: number;
}

export interface VisionFrameSnapshot {
  timestampMs: number;
  faceCount: number;
  landmarks?: NormalizedPoint[];
  blendshapes?: BlendshapeCategory[];
  transformationMatrix?: number[];
  accessibility?: FusionAccessibilityContext;
}

export interface VisionEvaluationResult {
  gaze: GazeMetrics;
  headPose: HeadPoseMetrics;
  expression: ExpressionMetrics;
  saccadesIn5s: number;
  offScreenDurationMs: number;
  alerts: ProctoringAlertSignal[];
  breakdown: TriggerBreakdown;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Exponential Moving Average smoother for landmark coordinates across video frames
 * so facial mesh contours and iris reticles stay steady even under slight sensor noise.
 */
export function smoothLandmarks(
  prev: NormalizedPoint[] | null,
  next: NormalizedPoint[],
  alpha = 0.45
): NormalizedPoint[] {
  if (!prev || prev.length !== next.length) {
    return next.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  }
  const inv = 1 - alpha;
  return next.map((p, i) => ({
    x: prev[i].x * inv + p.x * alpha,
    y: prev[i].y * inv + p.y * alpha,
    z: p.z !== undefined && prev[i].z !== undefined ? prev[i].z * inv + p.z * alpha : p.z,
  }));
}

function getBlendshapeScore(categories: BlendshapeCategory[] | undefined, name: string): number {
  if (!categories || categories.length === 0) return 0;
  const found = categories.find((c) => c.categoryName === name);
  return found ? found.score : 0;
}

function averagePoint(landmarks: NormalizedPoint[], indices: number[]): NormalizedPoint | null {
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (const idx of indices) {
    const pt = landmarks[idx];
    if (!pt) continue;
    sx += pt.x;
    sy += pt.y;
    count++;
  }
  if (count === 0) return null;
  return { x: sx / count, y: sy / count };
}

/**
 * Computes normalized horizontal (-1..+1) and vertical (-1..+1) iris gaze ratios
 * by fusing MediaPipe iris landmarks (468-477) with eye-look blendshapes.
 */
export function computeIrisGaze(
  landmarks: NormalizedPoint[] | undefined,
  blendshapes: BlendshapeCategory[] | undefined,
  accommodated = false
): GazeMetrics {
  let landmarkGazeX = 0;
  let landmarkGazeY = 0;
  let hasIris = false;

  if (landmarks && landmarks.length >= 478) {
    const leftIris = averagePoint(landmarks, [468, 469, 470, 471, 472]);
    const rightIris = averagePoint(landmarks, [473, 474, 475, 476, 477]);

    const lOuter = landmarks[33];
    const lInner = landmarks[133];
    const lTop = landmarks[159];
    const lBottom = landmarks[145];

    const rInner = landmarks[362];
    const rOuter = landmarks[263];
    const rTop = landmarks[386];
    const rBottom = landmarks[374];

    const xRatios: number[] = [];
    const yRatios: number[] = [];

    if (leftIris && lOuter && lInner && Math.abs(lInner.x - lOuter.x) > 0.004) {
      const minX = Math.min(lOuter.x, lInner.x);
      const maxX = Math.max(lOuter.x, lInner.x);
      const normX = ((leftIris.x - minX) / (maxX - minX) - 0.5) * 2;
      xRatios.push(clamp(normX, -1, 1));
    }
    if (rightIris && rInner && rOuter && Math.abs(rOuter.x - rInner.x) > 0.004) {
      const minX = Math.min(rInner.x, rOuter.x);
      const maxX = Math.max(rInner.x, rOuter.x);
      const normX = ((rightIris.x - minX) / (maxX - minX) - 0.5) * 2;
      xRatios.push(clamp(normX, -1, 1));
    }
    if (leftIris && lTop && lBottom && Math.abs(lBottom.y - lTop.y) > 0.002) {
      const normY = ((leftIris.y - lTop.y) / (lBottom.y - lTop.y) - 0.5) * 2;
      yRatios.push(clamp(normY, -1, 1));
    }
    if (rightIris && rTop && rBottom && Math.abs(rBottom.y - rTop.y) > 0.002) {
      const normY = ((rightIris.y - rTop.y) / (rBottom.y - rTop.y) - 0.5) * 2;
      yRatios.push(clamp(normY, -1, 1));
    }

    if (xRatios.length > 0 || yRatios.length > 0) {
      hasIris = true;
      if (xRatios.length > 0) {
        landmarkGazeX = xRatios.reduce((a, b) => a + b, 0) / xRatios.length;
      }
      if (yRatios.length > 0) {
        landmarkGazeY = yRatios.reduce((a, b) => a + b, 0) / yRatios.length;
      }
    }
  }

  const lookOutL = getBlendshapeScore(blendshapes, 'eyeLookOutLeft');
  const lookInL = getBlendshapeScore(blendshapes, 'eyeLookInLeft');
  const lookInR = getBlendshapeScore(blendshapes, 'eyeLookInRight');
  const lookOutR = getBlendshapeScore(blendshapes, 'eyeLookOutRight');
  const lookUpL = getBlendshapeScore(blendshapes, 'eyeLookUpLeft');
  const lookUpR = getBlendshapeScore(blendshapes, 'eyeLookUpRight');
  const lookDownL = getBlendshapeScore(blendshapes, 'eyeLookDownLeft');
  const lookDownR = getBlendshapeScore(blendshapes, 'eyeLookDownRight');

  const blendX = ((lookInL + lookOutR) - (lookOutL + lookInR)) * 0.65;
  const blendY = ((lookDownL + lookDownR) - (lookUpL + lookUpR)) * 0.65;

  const gazeX = clamp(hasIris ? landmarkGazeX * 0.6 + blendX * 0.4 : blendX, -1, 1);
  const gazeY = clamp(hasIris ? landmarkGazeY * 0.55 + blendY * 0.45 : blendY, -1, 1);

  const xLimit = accommodated ? 0.46 : 0.36;
  const yLimit = accommodated ? 0.44 : 0.34;
  const offScreen = Math.abs(gazeX) > xLimit || Math.abs(gazeY) > yLimit;

  let directionLabel: GazeMetrics['directionLabel'] = 'Centered';
  if (Math.abs(gazeX) >= Math.abs(gazeY) && Math.abs(gazeX) > xLimit * 0.78) {
    directionLabel = gazeX < 0 ? 'Looking Left' : 'Looking Right';
  } else if (Math.abs(gazeY) > yLimit * 0.78) {
    directionLabel = gazeY < 0 ? 'Looking Up' : 'Looking Down';
  }

  return {
    gazeX: Number(gazeX.toFixed(3)),
    gazeY: Number(gazeY.toFixed(3)),
    offScreen,
    directionLabel,
  };
}

/**
 * Estimates head yaw, pitch, and roll angles (degrees) from MediaPipe's 4x4 transformation
 * matrix, with geometric landmark fallback when matrix output is unavailable.
 */
export function computeHeadPose(
  matrixData: number[] | undefined,
  landmarks: NormalizedPoint[] | undefined,
  accommodated = false
): HeadPoseMetrics {
  let yawDeg = 0;
  let pitchDeg = 0;
  let rollDeg = 0;

  if (matrixData && matrixData.length >= 16) {
    // Column-major 4x4 rotation matrix
    const r00 = matrixData[0];
    const r10 = matrixData[1];
    const r20 = matrixData[2];
    const r21 = matrixData[6];
    const r22 = matrixData[10];

    const sy = Math.sqrt(r00 * r00 + r10 * r10);
    const singular = sy < 1e-6;

    if (!singular) {
      pitchDeg = (Math.atan2(r21, r22) * 180) / Math.PI;
      yawDeg = (Math.atan2(-r20, sy) * 180) / Math.PI;
      rollDeg = (Math.atan2(r10, r00) * 180) / Math.PI;
    } else {
      pitchDeg = (Math.atan2(-matrixData[9], matrixData[5]) * 180) / Math.PI;
      yawDeg = (Math.atan2(-r20, sy) * 180) / Math.PI;
    }
  } else if (landmarks && landmarks.length > 454) {
    const nose = landmarks[1];
    const leftCheek = landmarks[234];
    const rightCheek = landmarks[454];
    const forehead = landmarks[10];
    const chin = landmarks[152];
    if (nose && leftCheek && rightCheek && forehead && chin) {
      const faceWidth = Math.max(0.05, Math.abs(rightCheek.x - leftCheek.x));
      const faceCenterX = (leftCheek.x + rightCheek.x) / 2;
      yawDeg = ((nose.x - faceCenterX) / (faceWidth / 2)) * 45;

      const faceHeight = Math.max(0.05, Math.abs(chin.y - forehead.y));
      const faceCenterY = (forehead.y + chin.y) / 2;
      pitchDeg = ((nose.y - faceCenterY) / (faceHeight / 2)) * 35;

      rollDeg =
        (Math.atan2(rightCheek.y - leftCheek.y, rightCheek.x - leftCheek.x) * 180) / Math.PI;
    }
  }

  const yawLimit = accommodated ? 34 : 24;
  const pitchLimit = accommodated ? 28 : 20;
  const turnedAway = Math.abs(yawDeg) > yawLimit || Math.abs(pitchDeg) > pitchLimit;

  return {
    yawDeg: Number(yawDeg.toFixed(1)),
    pitchDeg: Number(pitchDeg.toFixed(1)),
    rollDeg: Number(rollDeg.toFixed(1)),
    turnedAway,
  };
}

/**
 * Computes expression anomaly scores from MediaPipe face blendshapes,
 * respecting active TTS / speech-to-text dictation and accommodation profiles.
 */
export function computeExpressionMetrics(
  blendshapes: BlendshapeCategory[] | undefined,
  accessibility: FusionAccessibilityContext = {}
): ExpressionMetrics {
  const browDown =
    (getBlendshapeScore(blendshapes, 'browDownLeft') +
      getBlendshapeScore(blendshapes, 'browDownRight')) /
    2;
  const jawOpen = getBlendshapeScore(blendshapes, 'jawOpen');
  const mouthPress =
    (getBlendshapeScore(blendshapes, 'mouthPressLeft') +
      getBlendshapeScore(blendshapes, 'mouthPressRight')) /
    2;
  const eyeSquint =
    (getBlendshapeScore(blendshapes, 'eyeSquintLeft') +
      getBlendshapeScore(blendshapes, 'eyeSquintRight')) /
    2;

  // Pause mouth-movement / whispering scoring while Speech-to-Text dictation or Continuous Voice Mode is active
  const effectiveJaw = accessibility.dictating ? 0 : jawOpen;
  const effectiveMouthPress = accessibility.dictating ? 0 : mouthPress;
  const rawScore = clamp(
    effectiveJaw * 0.42 + effectiveMouthPress * 0.28 + browDown * 0.18 + eyeSquint * 0.12,
    0,
    1
  );
  const sensitivityMultiplier = accessibility.accommodatedBaseline ? 0.72 : 1;
  const anomalyScore = Number((rawScore * sensitivityMultiplier).toFixed(3));

  const threshold = accessibility.accommodatedBaseline ? 0.56 : 0.44;
  let suspiciousShift = anomalyScore >= threshold;
  let reason: string | null = null;

  if (suspiciousShift) {
    if (!accessibility.dictating && effectiveJaw >= 0.34) {
      reason = 'Sustained speaking or whispering mouth movement detected while dictation is off';
    } else if (browDown >= 0.45 && eyeSquint >= 0.4) {
      reason = 'Pronounced squinting / facial tension shift detected';
    } else {
      reason = 'Significant facial expression shift detected during active examination';
    }
  } else {
    suspiciousShift = false;
  }

  return {
    browDown: Number(browDown.toFixed(3)),
    jawOpen: Number(jawOpen.toFixed(3)),
    mouthPress: Number(mouthPress.toFixed(3)),
    eyeSquint: Number(eyeSquint.toFixed(3)),
    anomalyScore,
    suspiciousShift,
    reason,
  };
}

interface RecentTrigger {
  type: FusionTriggerType;
  timestampMs: number;
  summary: string;
}

const FOCUS_TRIGGERS = new Set<FusionTriggerType>([
  'tab_switch',
  'window_blur',
  'fullscreen_exit',
]);
const VISION_TRIGGERS = new Set<FusionTriggerType>([
  'rapid_eye_movement',
  'suspicious_expression',
  'head_turn',
]);

/**
 * Unified Multi-Signal Proctoring Fusion Engine combining:
 * - Iris saccade frequency & sustained off-screen gaze
 * - Facial expression shifts & head-pose turns
 * - Browser tab switching, window blur, fullscreen exit & clipboard attempts
 * - 15-second correlation escalation to High Risk / Compound Alert
 */
export class ProctoringFusionEngine {
  private readonly saccadeWindowMs = 5_000;
  private readonly offScreenThresholdMs = 2_500;
  private readonly headTurnThresholdMs = 2_000;
  private readonly expressionThresholdMs = 2_200;
  private readonly faceAbsentThresholdMs = 3_500;
  private readonly correlationWindowMs = 15_000;
  private readonly visionCooldownMs = 8_500;
  private readonly compoundCooldownMs = 12_000;

  private lastGaze: { x: number; y: number } | null = null;
  private saccadeTimestamps: number[] = [];
  private offScreenSinceMs: number | null = null;
  private headTurnSinceMs: number | null = null;
  private expressionShiftSinceMs: number | null = null;
  private faceAbsentSinceMs: number | null = null;

  private lastEmittedByType: Partial<Record<EmittedAlertType, number>> = {};
  private recentTriggers: RecentTrigger[] = [];

  private breakdown: TriggerBreakdown = {
    rapid_eye_movement: 0,
    suspicious_expression: 0,
    head_turn: 0,
    tab_switch: 0,
    window_blur: 0,
    fullscreen_exit: 0,
    compound_alert: 0,
  };

  getBreakdown(): TriggerBreakdown {
    return { ...this.breakdown };
  }

  private canEmit(type: EmittedAlertType, timestampMs: number, cooldownMs: number): boolean {
    const last = this.lastEmittedByType[type];
    return last === undefined || timestampMs - last >= cooldownMs;
  }

  private recordEmission(type: EmittedAlertType, timestampMs: number): void {
    this.lastEmittedByType[type] = timestampMs;
    if (type in this.breakdown) {
      this.breakdown[type as keyof TriggerBreakdown] += 1;
    }
  }

  private checkCorrelationAndMaybeEscalate(
    newType: FusionTriggerType,
    summary: string,
    timestampMs: number,
    evidence: Record<string, string | number | boolean>
  ): ProctoringAlertSignal | null {
    this.recentTriggers = this.recentTriggers.filter(
      (t) => timestampMs - t.timestampMs <= this.correlationWindowMs
    );

    const isFocus = FOCUS_TRIGGERS.has(newType);
    const isVision = VISION_TRIGGERS.has(newType);

    let correlatedPartner: RecentTrigger | undefined;
    if (isFocus) {
      correlatedPartner = [...this.recentTriggers]
        .reverse()
        .find((t) => VISION_TRIGGERS.has(t.type));
    } else if (isVision) {
      correlatedPartner = [...this.recentTriggers]
        .reverse()
        .find((t) => FOCUS_TRIGGERS.has(t.type));
    }

    this.recentTriggers.push({ type: newType, timestampMs, summary });

    if (!correlatedPartner || !this.canEmit('compound_alert', timestampMs, this.compoundCooldownMs)) {
      return null;
    }

    this.recordEmission('compound_alert', timestampMs);
    const pair: FusionTriggerType[] = [correlatedPartner.type, newType];
    const readablePair = pair
      .map((p) => {
        if (p === 'tab_switch') return 'Tab switch';
        if (p === 'window_blur') return 'Window focus loss';
        if (p === 'fullscreen_exit') return 'Fullscreen exit';
        if (p === 'rapid_eye_movement') return 'rapid off-screen gaze';
        if (p === 'suspicious_expression') return 'suspicious expression shift';
        if (p === 'head_turn') return 'sustained head turn';
        return p;
      })
      .join(' + ');

    return {
      eventType: 'compound_alert',
      severity: 'high',
      description: `Warning: ${readablePair} detected within 15 seconds.`,
      correlationFlags: pair,
      evidenceSummary: {
        ...evidence,
        correlatedWith: correlatedPartner.type,
        correlationDeltaMs: timestampMs - correlatedPartner.timestampMs,
        compoundSeverity: 'high',
      },
      timestampMs,
    };
  }

  /**
   * Process browser-level focus/tab/fullscreen/clipboard events inside the fusion engine.
   */
  ingestSystemTrigger(
    triggerType: 'tab_switch' | 'window_blur' | 'fullscreen_exit' | 'copy_paste_attempt',
    description: string,
    timestampMs = Date.now(),
    accessibility: FusionAccessibilityContext = {}
  ): ProctoringAlertSignal[] {
    const alerts: ProctoringAlertSignal[] = [];

    if (triggerType in this.breakdown) {
      this.breakdown[triggerType as keyof TriggerBreakdown] += 1;
    }

    const baseEvidence: Record<string, string | number | boolean> = {
      triggerSource: 'browser_telemetry',
      assistiveToolActive: Boolean(accessibility.ttsSpeaking || accessibility.dictating),
      accommodatedBaseline: Boolean(accessibility.accommodatedBaseline),
    };

    const compound =
      triggerType !== 'copy_paste_attempt'
        ? this.checkCorrelationAndMaybeEscalate(triggerType, description, timestampMs, baseEvidence)
        : null;

    alerts.push({
      eventType: triggerType,
      severity: triggerType === 'tab_switch' ? 'medium' : 'low',
      description,
      correlationFlags: [triggerType],
      evidenceSummary: baseEvidence,
      timestampMs,
    });

    if (compound) {
      alerts.push(compound);
    }

    return alerts;
  }

  /**
   * Evaluate one webcam MediaPipe FaceLandmarker frame and update rolling eye, head, and expression windows.
   */
  ingestVisionFrame(frame: VisionFrameSnapshot): VisionEvaluationResult {
    const ts = frame.timestampMs;
    const acc = frame.accessibility ?? {};
    const alerts: ProctoringAlertSignal[] = [];

    // Handle missing face or multiple faces
    if (frame.faceCount === 0) {
      if (this.faceAbsentSinceMs === null) {
        this.faceAbsentSinceMs = ts;
      }
      const absentMs = ts - this.faceAbsentSinceMs;
      if (
        absentMs >= this.faceAbsentThresholdMs &&
        this.canEmit('face_absent_extended', ts, 15_000)
      ) {
        this.recordEmission('face_absent_extended', ts);
        alerts.push({
          eventType: 'face_absent_extended',
          severity: 'low',
          description: 'Student face not detected in frame for over 3.5 seconds.',
          correlationFlags: ['face_absent_extended'],
          evidenceSummary: { absentDurationMs: absentMs },
          timestampMs: ts,
        });
      }

      this.offScreenSinceMs = null;
      this.headTurnSinceMs = null;
      this.expressionShiftSinceMs = null;

      return {
        gaze: { gazeX: 0, gazeY: 0, offScreen: false, directionLabel: 'Centered' },
        headPose: { yawDeg: 0, pitchDeg: 0, rollDeg: 0, turnedAway: false },
        expression: {
          browDown: 0,
          jawOpen: 0,
          mouthPress: 0,
          eyeSquint: 0,
          anomalyScore: 0,
          suspiciousShift: false,
          reason: null,
        },
        saccadesIn5s: 0,
        offScreenDurationMs: 0,
        alerts,
        breakdown: this.getBreakdown(),
      };
    }

    this.faceAbsentSinceMs = null;

    if (frame.faceCount > 1 && this.canEmit('multiple_faces_detected', ts, 15_000)) {
      this.recordEmission('multiple_faces_detected', ts);
      alerts.push({
        eventType: 'multiple_faces_detected',
        severity: 'medium',
        description: `${frame.faceCount} faces detected in camera frame.`,
        correlationFlags: ['multiple_faces_detected'],
        evidenceSummary: { faceCount: frame.faceCount },
        timestampMs: ts,
      });
    }

    const gaze = computeIrisGaze(
      frame.landmarks,
      frame.blendshapes,
      Boolean(acc.accommodatedBaseline)
    );
    const headPose = computeHeadPose(
      frame.transformationMatrix,
      frame.landmarks,
      Boolean(acc.accommodatedBaseline)
    );
    const expression = computeExpressionMetrics(frame.blendshapes, acc);

    // 1. Saccade & Off-screen gaze evaluation (rolling 5-second window)
    if (this.lastGaze) {
      const dx = Math.abs(gaze.gazeX - this.lastGaze.x);
      const dy = Math.abs(gaze.gazeY - this.lastGaze.y);
      const jump = Math.hypot(dx, dy);
      const jumpThreshold = acc.accommodatedBaseline ? 0.3 : 0.22;
      if (jump >= jumpThreshold) {
        this.saccadeTimestamps.push(ts);
      }
    }
    this.lastGaze = { x: gaze.gazeX, y: gaze.gazeY };
    this.saccadeTimestamps = this.saccadeTimestamps.filter((t) => ts - t <= this.saccadeWindowMs);

    if (gaze.offScreen) {
      if (this.offScreenSinceMs === null) this.offScreenSinceMs = ts;
    } else {
      this.offScreenSinceMs = null;
    }
    const offScreenDurationMs = this.offScreenSinceMs !== null ? ts - this.offScreenSinceMs : 0;

    const saccadeLimit = acc.accommodatedBaseline ? 6 : 4;
    const rapidEyeTriggered =
      this.saccadeTimestamps.length >= saccadeLimit ||
      offScreenDurationMs >= this.offScreenThresholdMs;

    if (rapidEyeTriggered && this.canEmit('rapid_eye_movement', ts, this.visionCooldownMs)) {
      this.recordEmission('rapid_eye_movement', ts);
      const reason =
        offScreenDurationMs >= this.offScreenThresholdMs
          ? `Off-screen gaze (${gaze.directionLabel}) sustained for ${(offScreenDurationMs / 1000).toFixed(1)}s.`
          : `Rapid saccadic eye movements detected (${this.saccadeTimestamps.length} shifts in 5s).`;
      const evidence: Record<string, string | number | boolean> = {
        gazeX: gaze.gazeX,
        gazeY: gaze.gazeY,
        direction: gaze.directionLabel,
        saccadesIn5s: this.saccadeTimestamps.length,
        offScreenDurationMs,
        accommodatedBaseline: Boolean(acc.accommodatedBaseline),
      };
      alerts.push({
        eventType: 'rapid_eye_movement',
        severity: 'medium',
        description: reason,
        correlationFlags: ['rapid_eye_movement'],
        evidenceSummary: evidence,
        timestampMs: ts,
      });

      const compound = this.checkCorrelationAndMaybeEscalate(
        'rapid_eye_movement',
        reason,
        ts,
        evidence
      );
      if (compound) alerts.push(compound);
    }

    // 2. Head turn evaluation
    if (headPose.turnedAway) {
      if (this.headTurnSinceMs === null) this.headTurnSinceMs = ts;
    } else {
      this.headTurnSinceMs = null;
    }
    const headTurnDurationMs = this.headTurnSinceMs !== null ? ts - this.headTurnSinceMs : 0;

    if (
      headTurnDurationMs >= this.headTurnThresholdMs &&
      this.canEmit('head_turn', ts, this.visionCooldownMs)
    ) {
      this.recordEmission('head_turn', ts);
      const reason = `Sustained head turn away from screen (yaw ${headPose.yawDeg}°, pitch ${headPose.pitchDeg}°).`;
      const evidence: Record<string, string | number | boolean> = {
        yawDeg: headPose.yawDeg,
        pitchDeg: headPose.pitchDeg,
        durationMs: headTurnDurationMs,
        accommodatedBaseline: Boolean(acc.accommodatedBaseline),
      };
      alerts.push({
        eventType: 'head_turn',
        severity: 'low',
        description: reason,
        correlationFlags: ['head_turn'],
        evidenceSummary: evidence,
        timestampMs: ts,
      });

      const compound = this.checkCorrelationAndMaybeEscalate('head_turn', reason, ts, evidence);
      if (compound) alerts.push(compound);
    }

    // 3. Facial expression shift / whispering evaluation
    if (expression.suspiciousShift) {
      if (this.expressionShiftSinceMs === null) this.expressionShiftSinceMs = ts;
    } else {
      this.expressionShiftSinceMs = null;
    }
    const expDurationMs =
      this.expressionShiftSinceMs !== null ? ts - this.expressionShiftSinceMs : 0;

    if (
      expDurationMs >= this.expressionThresholdMs &&
      this.canEmit('suspicious_expression', ts, this.visionCooldownMs)
    ) {
      this.recordEmission('suspicious_expression', ts);
      const reason =
        expression.reason || 'Suspicious facial expression or whispering movement detected.';
      const evidence: Record<string, string | number | boolean> = {
        anomalyScore: expression.anomalyScore,
        jawOpen: expression.jawOpen,
        mouthPress: expression.mouthPress,
        browDown: expression.browDown,
        eyeSquint: expression.eyeSquint,
        dictatingActive: Boolean(acc.dictating),
        accommodatedBaseline: Boolean(acc.accommodatedBaseline),
      };
      alerts.push({
        eventType: 'suspicious_expression',
        severity: 'low',
        description: reason,
        correlationFlags: ['suspicious_expression'],
        evidenceSummary: evidence,
        timestampMs: ts,
      });

      const compound = this.checkCorrelationAndMaybeEscalate(
        'suspicious_expression',
        reason,
        ts,
        evidence
      );
      if (compound) alerts.push(compound);
    }

    return {
      gaze,
      headPose,
      expression,
      saccadesIn5s: this.saccadeTimestamps.length,
      offScreenDurationMs,
      alerts,
      breakdown: this.getBreakdown(),
    };
  }
}
