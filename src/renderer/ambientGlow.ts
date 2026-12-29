import { CANVAS_WIDTH, LAYOUT } from '../constants';
import { hexToRgb, normalizeHexColor } from '../utils/color';

/**
 * Pre-renders a soft elliptical ambient bass aura behind the 3D Monolith.
 * OLED True Black Fix:
 * - Strict zero alpha outside the halo and below a clean floor (0.012) so background
 *   remains absolute #000000 with zero grayish lift on OLED panels.
 * - Micro-dithering capped strictly to ~1.2% inside the active halo mask only.
 */
export class AmbientGlowRenderer {
  private auraCanvas: HTMLCanvasElement;
  private width = 960;
  private height = 700;
  private bakedHex = '';

  constructor() {
    this.auraCanvas = document.createElement('canvas');
    this.auraCanvas.width = this.width;
    this.auraCanvas.height = this.height;
    this.ensureColor('#E6FF00');
  }

  private ensureColor(hex: string): void {
    const norm = normalizeHexColor(hex);
    if (norm === this.bakedHex) return;
    this.bakedHex = norm;

    const ctx = this.auraCanvas.getContext('2d');
    if (!ctx) return;
    const { r, g, b } = hexToRgb(norm);
    const img = ctx.createImageData(this.width, this.height);
    const data = img.data;

    let seed = 0x51a7c3d9;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const rx = this.width * 0.48;
    const ry = this.height * 0.46;

    for (let y = 0; y < this.height; y++) {
      const dy = (y - cy) / ry;
      const dy2 = dy * dy;
      for (let x = 0; x < this.width; x++) {
        const dx = (x - cx) / rx;
        const d = Math.sqrt(dx * dx + dy2);
        const idx = (y * this.width + x) * 4;
        if (d >= 1.0) {
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 0;
          continue;
        }
        const base = Math.pow(1.0 - d, 2.75);
        // Hard OLED true-black floor: zero stray gray pixels near outer rim
        if (base < 0.014) {
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 0;
          continue;
        }
        // Subtle 1.2% max micro-dither strictly inside the active aura mask
        const microDither = (rand() + rand() - 1.0) * 0.012 * Math.min(1, base * 3.0);
        const alphaF = Math.max(0, Math.min(1, base + microDither));
        const aByte = Math.round(alphaF * 255);
        if (aByte <= 0) {
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 0;
        } else {
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = aByte;
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }

  render(
    ctx: CanvasRenderingContext2D,
    effectiveOpacity: number,
    accentColor: string,
    auraSize = 0.85,
    scale = 1.0,
    offsetY = 0,
    invertTheme = false
  ): void {
    const clamped = Math.max(0, Math.min(0.42, effectiveOpacity));
    if (clamped <= 0.001) return;

    this.ensureColor(accentColor);

    const sizeFactor = Math.max(0.25, Math.min(1.3, auraSize));
    const drawW = this.width * sizeFactor * (0.94 + clamped * 0.35) * scale;
    const drawH = this.height * sizeFactor * (0.94 + clamped * 0.32) * scale;
    const x = CANVAS_WIDTH * 0.5 - drawW * 0.5;
    const y = LAYOUT.monolith.centerY - 12 - drawH * 0.5 + offsetY;

    ctx.save();
    if (invertTheme) {
      // On pure #FFFFFF paper, multiply blends colored ink-glow cleanly while keeping edges #FFFFFF
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = Math.min(0.65, clamped * 2.4);
    } else {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamped;
    }
    ctx.drawImage(this.auraCanvas, x, y, drawW, drawH);
    ctx.restore();
  }
}
