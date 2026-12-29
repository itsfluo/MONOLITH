import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../constants';
import type { FilmGrainSettings } from '../types';

/**
 * Deterministic procedural Film Grain overlay generator.
 * - Steps cleanly at configurable `fps` (1..60) derived directly from `timeSec`,
 *   ensuring identical grain frames in live preview AND offline 60fps export.
 * - Dual bright/dark silver-halide noise shows visibly on pure #000000 black
 *   as well as breaking up flat digital #FFFFFF and neon accent surfaces.
 */
export class FilmGrainRenderer {
  private grainCanvas: HTMLCanvasElement;
  private gCtx: CanvasRenderingContext2D;
  private cachedStep = -1;
  private cachedW = -1;
  private cachedH = -1;
  private imgData: ImageData | null = null;

  constructor() {
    this.grainCanvas = document.createElement('canvas');
    const ctx = this.grainCanvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D context for FilmGrain overlay.');
    this.gCtx = ctx;
  }

  private regenerateFrame(step: number, w: number, h: number): void {
    if (this.cachedW !== w || this.cachedH !== h || !this.imgData) {
      this.grainCanvas.width = w;
      this.grainCanvas.height = h;
      this.cachedW = w;
      this.cachedH = h;
      this.imgData = this.gCtx.createImageData(w, h);
    }

    const data = this.imgData.data;
    // Fast deterministic hash-seeded PRNG (Mulberry32-style mix per frame step)
    let state = (Math.imul(step + 1, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
    const len = data.length;

    for (let i = 0; i < len; i += 4) {
      // Inline xorshift32 for maximum throughput at 60fps
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const u1 = (state >>> 0) / 4294967296;

      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const u2 = (state >>> 0) / 4294967296;

      // Triangular distribution centered at 0 (-1..1) mimics organic film grain density
      const n = u1 + u2 - 1.0;

      if (n >= 0) {
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = (n * 255) | 0;
      } else {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = (-n * 255) | 0;
      }
    }

    this.gCtx.putImageData(this.imgData, 0, 0);
    this.cachedStep = step;
  }

  render(
    targetCtx: CanvasRenderingContext2D,
    settings: FilmGrainSettings,
    timeSec: number,
    masterOpacity: number
  ): void {
    if (!settings.enabled || settings.intensity <= 0.005 || masterOpacity <= 0.002) return;

    const grainFps = Math.max(1, Math.min(60, Math.round(settings.fps || 18)));
    const size = Math.max(1.0, Math.min(3.5, settings.size || 1.5));
    const step = Math.floor(Math.max(0, timeSec) * grainFps);

    // Cap internal buffer to half-res at size 2.0 (crisp + super fast)
    const w = Math.max(180, Math.round(CANVAS_WIDTH / (size * 1.45)));
    const h = Math.max(320, Math.round(CANVAS_HEIGHT / (size * 1.45)));

    if (step !== this.cachedStep || w !== this.cachedW || h !== this.cachedH) {
      this.regenerateFrame(step, w, h);
    }

    // Calibrated cinematic alpha (max ~0.26 at 100% intensity so black stays deep & Swiss-clean)
    const alpha = Math.max(0, Math.min(0.32, settings.intensity * 0.26)) * masterOpacity;

    targetCtx.save();
    targetCtx.globalCompositeOperation = 'source-over';
    targetCtx.globalAlpha = alpha;
    targetCtx.imageSmoothingEnabled = Boolean(settings.soft);
    targetCtx.drawImage(this.grainCanvas, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    targetCtx.restore();
  }
}
