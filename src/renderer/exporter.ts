import type { MasterCompositor, RenderFrameInput } from './masterCompositor';
import type { ExportConfig, ExportProgress } from '../types';

/**
 * In Vite dev mode (port 5173), bypass the dev proxy and talk directly to
 * the local Node export server (port 3001) so hundreds of sequential PNG frames
 * never exhaust proxy sockets or hit ETIMEDOUT.
 */
function getExportApiBase(): string {
  if (typeof window !== 'undefined' && window.location.port === '5173') {
    return `http://${window.location.hostname || '127.0.0.1'}:3001`;
  }
  return '';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function canvasToFrameBlob(canvas: HTMLCanvasElement, format: 'jpeg' | 'png'): Promise<Blob> {
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const quality = format === 'png' ? undefined : 0.95;
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob && blob.size > 0) resolve(blob);
        else reject(new Error(`Canvas ${format.toUpperCase()} encode returned empty buffer.`));
      },
      mime,
      quality
    );
  });
}

async function encodeFrameWithRetry(
  compositor: MasterCompositor,
  renderInput: RenderFrameInput,
  format: 'jpeg' | 'png',
  maxAttempts = 3
): Promise<Blob> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (compositor.isWebGLContextLost) {
      throw new Error('WebGL context lost during export. Close heavy GPU apps or lower Wireframe Density / try again.');
    }
    try {
      compositor.renderFrame(renderInput);
      const blob = await canvasToFrameBlob(compositor.masterCanvas, format);
      return blob;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await sleep(60 * attempt);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function uploadFrameWithRetry(
  url: string,
  frameIndex: number,
  pngBlob: Blob,
  abortSignal: AbortSignal,
  maxAttempts = 4
): Promise<void> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (abortSignal.aborted) {
      throw new DOMException('Export cancelled by user', 'AbortError');
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Frame-Index': String(frameIndex),
        },
        body: pngBlob,
        signal: abortSignal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        let msg = `Frame ${frameIndex + 1} failed (${res.status})`;
        try {
          const parsed = JSON.parse(errText);
          if (parsed?.error) msg = parsed.error;
        } catch {
          // keep fallback
        }
        // Only retry transient 5xx proxy/server hiccups
        if (res.status >= 500 && res.status < 600 && attempt < maxAttempts) {
          lastErr = new Error(msg);
          await sleep(120 * attempt);
          continue;
        }
        throw new Error(msg);
      }
      return;
    } catch (err) {
      if (abortSignal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err;
      }
      lastErr = err;
      if (attempt < maxAttempts) {
        await sleep(150 * attempt);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function getFileExtension(file: File): string {
  const idx = file.name.lastIndexOf('.');
  return idx >= 0 ? file.name.slice(idx).toLowerCase() : '.mp3';
}

export interface RunOfflineExportParams {
  compositor: MasterCompositor;
  config: ExportConfig;
  beatFile: File | null;
  baseRenderInput: Omit<RenderFrameInput, 'timeSec' | 'showSafeZones'>;
  abortSignal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}

/**
 * Deterministic Offline Frame-by-Frame Exporter:
 * - Zero dropped frames, idempotent frame retries, direct port-3001 streaming in dev
 * - Throttled UI updates so React never contends with WebGL/PNG encoding
 */
export async function runOfflineExport({
  compositor,
  config,
  beatFile,
  baseRenderInput,
  abortSignal,
  onProgress,
}: RunOfflineExportParams): Promise<ExportProgress> {
  const apiBase = getExportApiBase();
  const startWall = performance.now();
  const fps = Math.max(15, Math.min(60, Math.round(config.fps || 60)));
  const exportStart = Math.max(0, config.exportStart);
  const exportEnd = Math.max(exportStart + 0.2, config.exportEnd);
  const duration = exportEnd - exportStart;
  const totalFrames = Math.max(1, Math.round(duration * fps));

  let sessionId: string | null = null;

  const cancelServerSession = async () => {
    if (!sessionId) return;
    try {
      await fetch(`${apiBase}/api/export/${encodeURIComponent(sessionId)}/cancel`, { method: 'POST' });
    } catch {
      // ignore network error during cancel
    }
  };

  const throwIfAborted = () => {
    if (abortSignal.aborted) {
      throw new DOMException('Export cancelled by user', 'AbortError');
    }
  };

  try {
    onProgress({
      running: true,
      phase: 'preparing',
      currentFrame: 0,
      totalFrames,
      percent: 0,
      etaSec: null,
      elapsedSec: 0,
      message: 'Initializing FFmpeg export session...',
    });

    const startRes = await fetch(`${apiBase}/api/export/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        exportStart,
        exportEnd,
        fps,
        width: config.width,
        height: config.height,
        bitrateMbps: config.bitrateMbps,
        preset: config.preset,
        codec: config.codec || 'h264',
        encoder: config.encoder || 'auto',
        bitDepth: config.bitDepth === 10 ? 10 : 8,
        twoPass: Boolean(config.twoPass),
        frameFormat: config.frameFormat || 'jpeg',
        filename: config.filename || 'monolith_reel',
        outputDir: config.outputDir || '',
        audioExt: beatFile ? getFileExtension(beatFile) : '.mp3',
        hasAudio: Boolean(beatFile),
      }),
    });
    const startJson = await startRes.json();
    if (!startRes.ok || !startJson.ok) {
      throw new Error(startJson.error || 'Failed to start export session.');
    }
    sessionId = startJson.id as string;

    throwIfAborted();

    if (beatFile) {
      onProgress({
        running: true,
        phase: 'uploading-audio',
        currentFrame: 0,
        totalFrames,
        percent: 0,
        etaSec: null,
        elapsedSec: (performance.now() - startWall) / 1000,
        message: `Uploading original audio (${(beatFile.size / 1024 / 1024).toFixed(1)} MB)...`,
      });

      const audioBuf = await beatFile.arrayBuffer();
      const audioRes = await fetch(`${apiBase}/api/export/${encodeURIComponent(sessionId)}/audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: audioBuf,
        signal: abortSignal,
      });
      const audioJson = await audioRes.json();
      if (!audioRes.ok || !audioJson.ok) {
        throw new Error(audioJson.error || 'Audio upload failed.');
      }
    }

    throwIfAborted();

    const beginRes = await fetch(`${apiBase}/api/export/${encodeURIComponent(sessionId)}/begin`, {
      method: 'POST',
      signal: abortSignal,
    });
    const beginJson = await beginRes.json();
    if (!beginRes.ok || !beginJson.ok) {
      throw new Error(beginJson.error || 'Failed to launch FFmpeg encoder.');
    }
    const encoderLabels: Record<string, string> = {
      h264_videotoolbox: 'Apple H.264 GPU',
      hevc_videotoolbox: 'Apple H.265 GPU',
      h264_amf: 'AMD H.264 GPU',
      hevc_amf: 'AMD H.265 GPU',
      libx264: 'x264 CPU',
      libx265: 'x265 CPU',
    };
    const activeEncoderLabel = encoderLabels[beginJson.encoder] || String(beginJson.encoder || 'H.264');
    const activeBitLabel = beginJson.bitDepth === 10 ? '10b' : '8b';
    const activePassLabel = beginJson.twoPass ? ' · 2-PASS' : '';
    const frameFormat = config.frameFormat === 'png' ? 'png' : 'jpeg';

    const frameUrl = `${apiBase}/api/export/${encodeURIComponent(sessionId)}/frame`;
    const renderLoopStart = performance.now();
    let lastUiUpdate = 0;

    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted();
      const t = exportStart + i / fps;

      // Render + encode with WebGL context safety & retry
      const frameBlob = await encodeFrameWithRetry(
        compositor,
        {
          ...baseRenderInput,
          timeSec: t,
          showSafeZones: false,
        },
        frameFormat
      );

      // Stream frame directly to backend with idempotent retry
      await uploadFrameWithRetry(frameUrl, i, frameBlob, abortSignal);

      const done = i + 1;
      const now = performance.now();
      // Throttle UI updates (~10Hz) so React stays lightweight during heavy export
      if (done === 1 || done === totalFrames || now - lastUiUpdate >= 100) {
        lastUiUpdate = now;
        const elapsedRender = (now - renderLoopStart) / 1000;
        const avgPerFrame = elapsedRender / done;
        const etaSec = Math.max(0, (totalFrames - done) * avgPerFrame);
        const pct = Math.min(99, (done / totalFrames) * 100);

        onProgress({
          running: true,
          phase: 'rendering',
          currentFrame: done,
          totalFrames,
          percent: pct,
          etaSec,
          elapsedSec: (now - startWall) / 1000,
          message: `[${activeEncoderLabel} ${activeBitLabel}${activePassLabel} · ${frameFormat.toUpperCase()}] Frame ${done}/${totalFrames} — t=${t.toFixed(2)}s`,
        });
      }

      // Brief yield every 30 frames to keep browser event loop & GC healthy on long exports
      if (done % 30 === 0) {
        await sleep(0);
      }
    }

    onProgress({
      running: true,
      phase: 'encoding',
      currentFrame: totalFrames,
      totalFrames,
      percent: 99,
      etaSec: 1,
      elapsedSec: (performance.now() - startWall) / 1000,
      message: beginJson.twoPass
        ? `Running 2-pass ${activeEncoderLabel} (${activeBitLabel}) & muxing original audio...`
        : `Finalizing ${activeEncoderLabel} (${activeBitLabel}) MP4 & muxing original audio...`,
    });

    const finishRes = await fetch(`${apiBase}/api/export/${encodeURIComponent(sessionId)}/finish`, {
      method: 'POST',
    });
    const finishJson = await finishRes.json();
    if (!finishRes.ok || !finishJson.ok) {
      throw new Error(finishJson.error || 'FFmpeg failed while finalizing MP4.');
    }

    const doneProgress: ExportProgress = {
      running: false,
      phase: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
      etaSec: 0,
      elapsedSec: (performance.now() - startWall) / 1000,
      message: `Export complete: ${finishJson.filename}`,
      resultFilename: finishJson.filename,
      downloadUrl: finishJson.downloadUrl,
      outputPath: finishJson.outputPath,
      sizeBytes: finishJson.sizeBytes,
    };
    onProgress(doneProgress);
    return doneProgress;
  } catch (err) {
    await cancelServerSession();
    const isAbort =
      abortSignal.aborted ||
      (err instanceof DOMException && err.name === 'AbortError');
    const finalProgress: ExportProgress = {
      running: false,
      phase: isAbort ? 'cancelled' : 'error',
      currentFrame: 0,
      totalFrames,
      percent: 0,
      etaSec: null,
      elapsedSec: (performance.now() - startWall) / 1000,
      message: isAbort
        ? 'Export cancelled.'
        : err instanceof Error
          ? err.message
          : String(err),
    };
    onProgress(finalProgress);
    return finalProgress;
  }
}
