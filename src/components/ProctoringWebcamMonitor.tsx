import React, { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, CheckCircle2, Eye, AlertTriangle } from 'lucide-react';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import {
  smoothLandmarks,
  type BlendshapeCategory,
  type NormalizedPoint,
  type ProctoringFusionEngine,
  type TriggerBreakdown,
  type VisionEvaluationResult,
} from '../services/proctoringFusionEngine';

interface ProctoringWebcamMonitorProps {
  active: boolean;
  cameraActive: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  fusionEngine: ProctoringFusionEngine;
  accommodatedBaseline: boolean;
  ttsSpeaking: boolean;
  dictating: boolean;
  onAlerts: (result: VisionEvaluationResult) => void;
  breakdown: TriggerBreakdown;
  liveWarning?: {
    severity: 'low' | 'medium' | 'high';
    description: string;
  } | null;
}

const WASM_BASE_PATH = '/mediapipe/wasm';
const MODEL_LOCAL_PATH = '/mediapipe/face_landmarker.task';

let originalConsoleError: typeof console.error | null = null;
let logFilterRefCount = 0;

/**
 * MediaPipe's Emscripten WASM runtime writes benign C++ INFO lines
 * (e.g. "INFO: Created TensorFlow Lite XNNPACK delegate for CPU.") to stderr,
 * which Emscripten binds to console.error at WASM module load time.
 * Filtering those informational notices prevents false runtime error reports
 * while forwarding all genuine errors untouched.
 */
function acquireMediaPipeLogFilter(): () => void {
  if (logFilterRefCount === 0) {
    originalConsoleError = console.error;
    const orig = originalConsoleError;
    console.error = (...args: unknown[]) => {
      const text = args.map((a) => (typeof a === 'string' ? a : '')).join(' ').trim();
      if (
        text.includes('Created TensorFlow Lite XNNPACK delegate for CPU') ||
        text.includes('Feedback manager requires a model with a single signature inference') ||
        /^INFO:\s/i.test(text)
      ) {
        return;
      }
      orig.apply(console, args);
    };
  }
  logFilterRefCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    logFilterRefCount = Math.max(0, logFilterRefCount - 1);
    if (logFilterRefCount === 0 && originalConsoleError) {
      console.error = originalConsoleError;
      originalConsoleError = null;
    }
  };
}

function hasWebGL2Support(): boolean {
  try {
    const testCanvas = document.createElement('canvas');
    return Boolean(testCanvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

/**
 * Normalizes lighting & contrast on an offscreen small canvas so MediaPipe
 * detects landmarks reliably in low-light or high-backlit rooms.
 */
function preprocessNormalizedFrame(
  video: HTMLVideoElement,
  offscreen: HTMLCanvasElement
): HTMLCanvasElement {
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  if (!ctx) return offscreen;
  ctx.drawImage(video, 0, 0, offscreen.width, offscreen.height);

  const img = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
  const data = img.data;

  // Sample average luminance & min/max spread across every 4th pixel for low CPU overhead
  let sumLuma = 0;
  let sampleCount = 0;
  let minLuma = 255;
  let maxLuma = 0;

  for (let i = 0; i < data.length; i += 16) {
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sumLuma += luma;
    if (luma < minLuma) minLuma = luma;
    if (luma > maxLuma) maxLuma = luma;
    sampleCount++;
  }

  const meanLuma = sampleCount > 0 ? sumLuma / sampleCount : 128;
  const spread = Math.max(40, maxLuma - minLuma);

  // Only adjust pixels when lighting is noticeably dim (< 88) or flat contrast (< 95)
  if (meanLuma < 88 || spread < 95) {
    const gain = Math.min(2.1, 180 / spread);
    const brightnessLift = meanLuma < 88 ? (95 - meanLuma) * 0.65 : 0;

    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.min(255, Math.max(0, (data[i] - minLuma) * gain + brightnessLift));
      data[i + 1] = Math.min(255, Math.max(0, (data[i + 1] - minLuma) * gain + brightnessLift));
      data[i + 2] = Math.min(255, Math.max(0, (data[i + 2] - minLuma) * gain + brightnessLift));
    }
    ctx.putImageData(img, 0, 0);
  }

  return offscreen;
}

function drawConnections(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedPoint[],
  connections: Array<{ start: number; end: number }>,
  width: number,
  height: number,
  strokeStyle: string,
  lineWidth: number
) {
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  for (const conn of connections) {
    const a = landmarks[conn.start];
    const b = landmarks[conn.end];
    if (!a || !b) continue;
    ctx.moveTo(a.x * width, a.y * height);
    ctx.lineTo(b.x * width, b.y * height);
  }
  ctx.stroke();
}

export function ProctoringWebcamMonitor({
  active,
  cameraActive,
  videoRef,
  fusionEngine,
  accommodatedBaseline,
  ttsSpeaking,
  dictating,
  onAlerts,
  breakdown,
  liveWarning,
}: ProctoringWebcamMonitorProps) {
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const smoothedRef = useRef<NormalizedPoint[] | null>(null);

  const [modelState, setModelState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [liveSnapshot, setLiveSnapshot] = useState<{
    faceDetected: boolean;
    landmarkCount: number;
    direction: string;
    yawDeg: number;
    pitchDeg: number;
    offScreenSec: number;
    saccades5s: number;
    suspiciousExp: boolean;
  }>({
    faceDetected: false,
    landmarkCount: 0,
    direction: 'Initializing',
    yawDeg: 0,
    pitchDeg: 0,
    offScreenSec: 0,
    saccades5s: 0,
    suspiciousExp: false,
  });

  const latestPropsRef = useRef({
    accommodatedBaseline,
    ttsSpeaking,
    dictating,
    onAlerts,
  });
  latestPropsRef.current = {
    accommodatedBaseline,
    ttsSpeaking,
    dictating,
    onAlerts,
  };

  // Initialize MediaPipe FaceLandmarker in VIDEO mode with blendshapes enabled
  useEffect(() => {
    if (!active || !cameraActive) return;
    let cancelled = false;

    async function initLandmarker() {
      setModelState('loading');
      const releaseLogFilter = acquireMediaPipeLogFilter();
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);
        let landmarker: FaceLandmarker | null = null;

        if (hasWebGL2Support()) {
          try {
            landmarker = await FaceLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: MODEL_LOCAL_PATH,
                delegate: 'GPU',
              },
              outputFaceBlendshapes: true,
              outputFacialTransformationMatrixes: true,
              runningMode: 'VIDEO',
              numFaces: 2,
              minFaceDetectionConfidence: 0.45,
              minFacePresenceConfidence: 0.45,
              minTrackingConfidence: 0.45,
            });
          } catch {
            landmarker = null;
          }
        }

        if (!landmarker) {
          // Graceful CPU XNNPACK delegate fallback when WebGL2 GPU delegate is unavailable
          landmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: MODEL_LOCAL_PATH,
              delegate: 'CPU',
            },
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
            runningMode: 'VIDEO',
            numFaces: 2,
            minFaceDetectionConfidence: 0.45,
            minFacePresenceConfidence: 0.45,
            minTrackingConfidence: 0.45,
          });
        }

        if (cancelled) {
          landmarker.close();
          return;
        }
        landmarkerRef.current = landmarker;
        setModelState('ready');
      } catch {
        if (!cancelled) setModelState('unavailable');
      } finally {
        releaseLogFilter();
      }
    }

    void initLandmarker();

    return () => {
      cancelled = true;
      if (landmarkerRef.current) {
        try {
          landmarkerRef.current.close();
        } catch {
          // ignore
        }
        landmarkerRef.current = null;
      }
    };
  }, [active, cameraActive]);

  // Synchronized detection & transparent canvas overlay loop (~12 FPS to stay lightweight)
  useEffect(() => {
    if (!active || !cameraActive || modelState !== 'ready') return;

    if (!offscreenCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 192;
      offscreenCanvasRef.current = c;
    }

    let timerId: number | null = null;
    let lastTimestamp = -1;
    let disposed = false;

    const tick = () => {
      if (disposed) return;
      const video = videoRef.current;
      const overlay = overlayCanvasRef.current;
      const landmarker = landmarkerRef.current;
      const offscreen = offscreenCanvasRef.current;

      if (
        video &&
        overlay &&
        landmarker &&
        offscreen &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        if (overlay.width !== video.videoWidth || overlay.height !== video.videoHeight) {
          overlay.width = video.videoWidth;
          overlay.height = video.videoHeight;
        }

        const nowMs = Math.max(lastTimestamp + 1, performance.now());
        lastTimestamp = nowMs;

        const normalizedCanvas = preprocessNormalizedFrame(video, offscreen);
        const result = landmarker.detectForVideo(normalizedCanvas, nowMs);

        const ctx = overlay.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, overlay.width, overlay.height);
        }

        const faceCount = result.faceLandmarks?.length ?? 0;
        const rawLandmarks = faceCount > 0 ? result.faceLandmarks[0] : undefined;
        const smoothed = rawLandmarks
          ? smoothLandmarks(smoothedRef.current, rawLandmarks, 0.45)
          : undefined;
        if (smoothed) {
          smoothedRef.current = smoothed;
        } else {
          smoothedRef.current = null;
        }

        const blendshapes: BlendshapeCategory[] | undefined =
          result.faceBlendshapes?.[0]?.categories?.map((c) => ({
            categoryName: c.categoryName,
            score: c.score,
          }));
        const matrixData = result.facialTransformationMatrixes?.[0]?.data
          ? Array.from(result.facialTransformationMatrixes[0].data)
          : undefined;

        const evaluation = fusionEngine.ingestVisionFrame({
          timestampMs: Date.now(),
          faceCount,
          landmarks: smoothed,
          blendshapes,
          transformationMatrix: matrixData,
          accessibility: {
            accommodatedBaseline: latestPropsRef.current.accommodatedBaseline,
            ttsSpeaking: latestPropsRef.current.ttsSpeaking,
            dictating: latestPropsRef.current.dictating,
          },
        });

        if (evaluation.alerts.length > 0) {
          latestPropsRef.current.onAlerts(evaluation);
        }

        setLiveSnapshot({
          faceDetected: faceCount > 0,
          landmarkCount: smoothed?.length ?? 0,
          direction: evaluation.gaze.directionLabel,
          yawDeg: evaluation.headPose.yawDeg,
          pitchDeg: evaluation.headPose.pitchDeg,
          offScreenSec: Number((evaluation.offScreenDurationMs / 1000).toFixed(1)),
          saccades5s: evaluation.saccadesIn5s,
          suspiciousExp: evaluation.expression.suspiciousShift,
        });

        // Draw synchronized face mesh, eye/iris tracking, and head pose vector
        if (ctx && smoothed && smoothed.length > 0) {
          const w = overlay.width;
          const h = overlay.height;

          // Subtle facial tesselation mesh
          drawConnections(
            ctx,
            smoothed,
            FaceLandmarker.FACE_LANDMARKS_TESSELATION,
            w,
            h,
            'rgba(99, 102, 241, 0.16)',
            0.6
          );
          // Crisp oval, eyebrows, lips, and eyes
          drawConnections(
            ctx,
            smoothed,
            FaceLandmarker.FACE_LANDMARKS_FACE_OVAL,
            w,
            h,
            'rgba(129, 140, 248, 0.65)',
            1.4
          );
          drawConnections(
            ctx,
            smoothed,
            FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW,
            w,
            h,
            'rgba(165, 180, 252, 0.7)',
            1.2
          );
          drawConnections(
            ctx,
            smoothed,
            FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW,
            w,
            h,
            'rgba(165, 180, 252, 0.7)',
            1.2
          );
          drawConnections(
            ctx,
            smoothed,
            FaceLandmarker.FACE_LANDMARKS_LIPS,
            w,
            h,
            evaluation.expression.suspiciousShift
              ? 'rgba(245, 158, 11, 0.88)'
              : 'rgba(56, 189, 248, 0.6)',
            1.4
          );

          const eyeColor = evaluation.gaze.offScreen
            ? 'rgba(245, 158, 11, 0.95)'
            : 'rgba(16, 185, 129, 0.9)';
          drawConnections(
            ctx,
            smoothed,
            FaceLandmarker.FACE_LANDMARKS_LEFT_EYE,
            w,
            h,
            eyeColor,
            1.4
          );
          drawConnections(
            ctx,
            smoothed,
            FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE,
            w,
            h,
            eyeColor,
            1.4
          );

          // Iris rings & tracking center dots (landmarks 468 & 473)
          if (smoothed.length >= 478) {
            drawConnections(
              ctx,
              smoothed,
              FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS,
              w,
              h,
              'rgba(34, 211, 238, 0.95)',
              1.6
            );
            drawConnections(
              ctx,
              smoothed,
              FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS,
              w,
              h,
              'rgba(34, 211, 238, 0.95)',
              1.6
            );

            for (const irisCenterIdx of [468, 473]) {
              const pt = smoothed[irisCenterIdx];
              if (!pt) continue;
              ctx.fillStyle = evaluation.gaze.offScreen ? '#f59e0b' : '#38bdf8';
              ctx.beginPath();
              ctx.arc(pt.x * w, pt.y * h, 3.2, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Visible facial mesh dots (emerald) & iris points (sky-cyan) for clear real-time detection
          for (let idx = 0; idx < smoothed.length; idx++) {
            const pt = smoothed[idx];
            if (!pt) continue;
            const isIris = idx >= 468 && idx <= 477;
            if (!isIris && idx % 2 !== 0) continue; // draw crisp 234 facial key vertices + all 10 iris points
            ctx.fillStyle = isIris
              ? evaluation.gaze.offScreen
                ? '#f59e0b'
                : '#38bdf8'
              : 'rgba(52, 211, 153, 0.78)';
            ctx.beginPath();
            ctx.arc(pt.x * w, pt.y * h, isIris ? 2.6 : 1.3, 0, Math.PI * 2);
            ctx.fill();
          }

          // Head-pose orientation vector from nose bridge (landmark 1)
          const nose = smoothed[1];
          if (nose) {
            const startX = nose.x * w;
            const startY = nose.y * h;
            const vecLen = Math.min(w, h) * 0.16;
            const endX = startX + Math.sin((evaluation.headPose.yawDeg * Math.PI) / 180) * vecLen;
            const endY = startY + Math.sin((evaluation.headPose.pitchDeg * Math.PI) / 180) * vecLen;

            ctx.strokeStyle = evaluation.headPose.turnedAway
              ? '#f59e0b'
              : 'rgba(16, 185, 129, 0.92)';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(endX, endY);
            ctx.stroke();

            ctx.fillStyle = evaluation.headPose.turnedAway ? '#f59e0b' : '#10b981';
            ctx.beginPath();
            ctx.arc(endX, endY, 3.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      timerId = window.setTimeout(tick, 85);
    };

    timerId = window.setTimeout(tick, 120);

    return () => {
      disposed = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [active, cameraActive, modelState, videoRef, fusionEngine]);

  return (
    <div className="space-y-3">
      {/* Unboxed Live Face & Iris Detection Status Row */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span
          className={`inline-flex items-center gap-1.5 font-semibold ${
            !cameraActive
              ? 'text-slate-600 dark:text-slate-400'
              : modelState === 'ready' && liveSnapshot.faceDetected
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-amber-700 dark:text-amber-400'
          }`}
        >
          {modelState === 'ready' && liveSnapshot.faceDetected && cameraActive ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {!cameraActive
              ? 'Camera Offline'
              : modelState === 'loading'
              ? 'Loading Face Mesh…'
              : modelState === 'unavailable'
              ? 'Local Preview Only'
              : liveSnapshot.faceDetected
              ? 'Face & Iris Tracking Active'
              : 'Align Face in Camera'}
          </span>
        </span>
        {dictating && (
          <span className="font-mono text-[11px] text-indigo-700 dark:text-indigo-300">
            Voice Mode Fair-Pause
          </span>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-950 aspect-video overflow-hidden flex items-center justify-center relative">
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className={`w-full h-full object-contain ${cameraActive ? 'block' : 'hidden'}`}
        />
        <canvas
          ref={overlayCanvasRef}
          aria-hidden="true"
          className={`absolute inset-0 w-full h-full object-contain pointer-events-none ${
            cameraActive ? 'block' : 'hidden'
          }`}
        />

        {!cameraActive && (
          <div className="text-center px-3">
            <CameraOff className="w-5 h-5 mx-auto text-slate-400 mb-1" aria-hidden="true" />
            <p className="text-[11px] text-slate-300">
              Camera offline (zero hardware penalty)
            </p>
          </div>
        )}

        {cameraActive && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-transparent px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] text-white">
            <span className="inline-flex items-center gap-1 truncate">
              <Camera className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {modelState === 'ready' && liveSnapshot.faceDetected
                  ? `${liveSnapshot.landmarkCount} landmarks · ${liveSnapshot.direction}`
                  : modelState === 'loading'
                  ? 'Loading face mesh…'
                  : modelState === 'unavailable'
                  ? 'Local preview only'
                  : 'Position face in frame'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-slate-200 shrink-0">
              {liveSnapshot.yawDeg}° / {liveSnapshot.pitchDeg}°
            </span>
          </div>
        )}
      </div>

      {/* Live Multi-Signal Telemetry Breakdown (unboxed typographic rows) */}
      <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
            <span>Eye & Gaze</span>
          </span>
          <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
            {liveSnapshot.saccades5s} shifts/5s · {liveSnapshot.offScreenSec}s off
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 font-mono tabular-nums">
          <span>
            Eye {breakdown.rapid_eye_movement} · Exp {breakdown.suspicious_expression} · Head{' '}
            {breakdown.head_turn} · Tab {breakdown.tab_switch}
          </span>
          {breakdown.compound_alert > 0 && (
            <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-400">
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              {breakdown.compound_alert} high-risk
            </span>
          )}
        </div>
      </div>

      {liveWarning && (
        <div
          role="alert"
          className={`rounded-lg border px-3 py-2 text-xs flex items-start gap-2 ${
            liveWarning.severity === 'high'
              ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200'
              : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{liveWarning.description}</span>
        </div>
      )}
    </div>
  );
}
