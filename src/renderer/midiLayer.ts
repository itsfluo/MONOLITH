import { CANVAS_WIDTH, LAYOUT, PALETTE } from '../constants';
import {
  getAutoPitchRange,
  getBarDurationSec,
  getEffectiveBpm,
  getSelectedNotes,
  getWindowedMidiNotes,
} from '../midi/parser';
import { getGlowColorForTheme, hexToRgb, hexToRgba, normalizeHexColor } from '../utils/color';
import type { MidiData, MidiSettings, VisualSettings } from '../types';

function lerpColorHex(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(a.r + (b.r - a.r) * k);
  const g = Math.round(a.g + (b.g - a.g) * k);
  const bl = Math.round(a.b + (b.b - a.b) * k);
  return `rgb(${r}, ${g}, ${bl})`;
}

/**
 * Borderless Scrolling MIDI Player (Module A) — v2 Reactive:
 * - Fixed vertical playhead at horizontal center with NoteOn Impact & Playhead Pulse (~100ms)
 * - Notes & faint grid scroll right-to-left seamlessly
 * - Active notes glow in accentColor; passed notes fade smoothly accent -> fgColor (~180ms afterglow)
 * - Supports INVERT THEME (#FFFFFF bg / #000000 inactive notes)
 * - Smooth left/right alpha mask (~12% each side)
 */
export class MidiLayerRenderer {
  private offscreen: HTMLCanvasElement;
  private oCtx: CanvasRenderingContext2D;
  private paddingY = 96;

  constructor() {
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = CANVAS_WIDTH;
    this.offscreen.height = LAYOUT.midi.height + this.paddingY * 2;
    const ctx = this.offscreen.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D context for MIDI layer.');
    this.oCtx = ctx;
  }

  render(
    targetCtx: CanvasRenderingContext2D,
    midiData: MidiData | null,
    midiSettings: MidiSettings,
    visualSettings: VisualSettings,
    timeSec: number,
    opacity: number,
    scale: number,
    offsetY: number,
    bassGlowSurge: number,
    fallbackBpm = 120
  ): void {
    if (opacity <= 0.002) return;

    const inverted = Boolean(visualSettings.invertTheme);
    const fgHex = inverted ? '#000000' : PALETTE.white;
    const accent = normalizeHexColor(visualSettings.accentColor || PALETTE.yellow);
    const glowColor = getGlowColorForTheme(accent, inverted);

    const w = visualSettings.moduleWidth;
    const h = LAYOUT.midi.height;
    const padY = this.paddingY;
    const leftX = (CANVAS_WIDTH - w) * 0.5;
    const centerX = CANVAS_WIDTH * 0.5;
    const topY = padY;

    const ctx = this.oCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.offscreen.width, this.offscreen.height);

    const barSec = getBarDurationSec(midiData, midiSettings, fallbackBpm);
    const bpm = getEffectiveBpm(midiData, midiSettings, fallbackBpm);
    const beatSec = 60 / bpm;
    const visibleSec = Math.max(beatSec, barSec * Math.max(0.5, midiSettings.visibleBars));
    const pxPerSec = w / visibleSec;
    const halfSec = visibleSec * 0.5;

    const selectedNotes = getSelectedNotes(midiData, midiSettings.selectedTrack);
    const { minPitch, maxPitch } = getAutoPitchRange(selectedNotes);
    const pitchSpan = Math.max(12, maxPitch - minPitch + 1);
    const rowH = h / pitchSpan;
    const noteHeight = Math.max(4, Math.min(18, rowH * 0.68));

    // 1. Faint horizontal pitch reference lines
    ctx.save();
    ctx.strokeStyle = inverted ? 'rgba(0, 0, 0, 0.055)' : 'rgba(255, 255, 255, 0.038)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const rowStep = pitchSpan > 24 ? 2 : 1;
    for (let p = minPitch; p <= maxPitch; p += rowStep) {
      const y = topY + h - ((p - minPitch + 0.5) / pitchSpan) * h;
      const py = Math.round(y) + 0.5;
      ctx.moveTo(leftX, py);
      ctx.lineTo(leftX + w, py);
    }
    ctx.stroke();

    // 2. Scrolling vertical beat & bar grid lines
    const beatsPerBar = midiData?.timeSignature?.[0] ?? 4;
    const firstBeatIdx = Math.floor((timeSec - midiSettings.offsetSec - halfSec) / beatSec) - 1;
    const lastBeatIdx = Math.ceil((timeSec - midiSettings.offsetSec + halfSec) / beatSec) + 1;

    ctx.lineWidth = 1;
    ctx.strokeStyle = inverted ? 'rgba(0, 0, 0, 0.11)' : PALETTE.gridLine;
    ctx.beginPath();
    for (let bi = firstBeatIdx; bi <= lastBeatIdx; bi++) {
      if (((bi % beatsPerBar) + beatsPerBar) % beatsPerBar === 0) continue;
      const beatTime = bi * beatSec + midiSettings.offsetSec;
      const x = Math.round(centerX + (beatTime - timeSec) * pxPerSec) + 0.5;
      if (x >= leftX - 2 && x <= leftX + w + 2) {
        ctx.moveTo(x, topY);
        ctx.lineTo(x, topY + h);
      }
    }
    ctx.stroke();

    ctx.strokeStyle = inverted ? 'rgba(0, 0, 0, 0.20)' : 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    for (let bi = firstBeatIdx; bi <= lastBeatIdx; bi++) {
      if (((bi % beatsPerBar) + beatsPerBar) % beatsPerBar !== 0) continue;
      const beatTime = bi * beatSec + midiSettings.offsetSec;
      const x = Math.round(centerX + (beatTime - timeSec) * pxPerSec) + 0.5;
      if (x >= leftX - 2 && x <= leftX + w + 2) {
        ctx.moveTo(x, topY);
        ctx.lineTo(x, topY + h);
      }
    }
    ctx.stroke();
    ctx.restore();

    // 3. Draw scrolling MIDI notes (inactive, afterglow 180ms, active, and NoteOn impact flashes)
    const windowed = getWindowedMidiNotes(
      midiData,
      midiSettings,
      timeSec,
      halfSec + 0.5,
      halfSec + 0.5,
      fallbackBpm
    );

    const radiusScale = Math.max(0.2, Math.min(1.4, visualSettings.bassGlow.glowRadius));
    const activeNotes = [];
    const afterglowNotes: Array<{ x0: number; y: number; w: number; h: number; k: number }> = [];
    const impactPoints: Array<{ y: number; intensity: number }> = [];
    let maxPlayheadPulse = 0;

    ctx.save();
    ctx.beginPath();
    ctx.rect(leftX, topY - 24, w, h + 48);
    ctx.clip();

    // Batch inactive notes
    ctx.fillStyle = fgHex;
    ctx.beginPath();
    for (const n of windowed) {
      if (n.isActive) {
        activeNotes.push(n);
        const dtOn = timeSec - n.startSec;
        if (dtOn >= 0 && dtOn <= 0.12) {
          const imp = Math.exp(-dtOn / 0.036); // snappy ~100ms pulse
          if (imp > maxPlayheadPulse) maxPlayheadPulse = imp;
          const yCenter = topY + h - ((n.midi - minPitch + 0.5) / pitchSpan) * h;
          impactPoints.push({ y: yCenter, intensity: imp });
        }
        continue;
      }

      const x0 = centerX + (n.startSec - timeSec) * pxPerSec;
      const x1 = centerX + (n.endSec - timeSec) * pxPerSec - 2;
      const noteW = Math.max(4, x1 - x0);
      if (x0 + noteW < leftX || x0 > leftX + w) continue;

      const yCenter = topY + h - ((n.midi - minPitch + 0.5) / pitchSpan) * h;
      const y = yCenter - noteHeight * 0.5;

      // 180ms afterglow fade from accentColor -> fgHex after note leaves playhead
      const dtOff = timeSec - n.endSec;
      if (dtOff > 0 && dtOff <= 0.18) {
        const k = Math.pow(1 - dtOff / 0.18, 1.6);
        afterglowNotes.push({ x0, y, w: noteW, h: noteHeight, k });
      } else {
        ctx.rect(x0, y, noteW, noteHeight);
      }
    }
    ctx.fill();

    // Afterglow notes fading smoothly accent -> fgHex
    for (const ag of afterglowNotes) {
      ctx.save();
      const col = lerpColorHex(fgHex, accent, ag.k);
      ctx.fillStyle = col;
      if (ag.k > 0.12) {
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = ag.k * (inverted ? 14 : 12) * radiusScale;
      }
      ctx.fillRect(ag.x0, ag.y, ag.w, ag.h);
      ctx.restore();
    }

    // Active notes batched into 1 path for single Gaussian blur pass
    if (activeNotes.length > 0) {
      const noteGlow =
        (10 + visualSettings.bloomBase * 12 + bassGlowSurge * 22 + maxPlayheadPulse * 14) *
        radiusScale *
        (inverted ? 1.15 : 1);
      ctx.fillStyle = accent;
      ctx.beginPath();
      for (const n of activeNotes) {
        const x0 = centerX + (n.startSec - timeSec) * pxPerSec;
        const x1 = centerX + (n.endSec - timeSec) * pxPerSec - 1.5;
        const noteW = Math.max(5, x1 - x0);
        const yCenter = topY + h - ((n.midi - minPitch + 0.5) / pitchSpan) * h;
        const y = yCenter - noteHeight * 0.5;
        ctx.rect(x0, y, noteW, noteHeight);
      }
      if (noteGlow > 0) {
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = noteGlow;
      }
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fill();
    }
    ctx.restore();

    // 4. Empty-state dashed line when no MIDI loaded
    if (!midiData) {
      ctx.save();
      ctx.strokeStyle = inverted ? 'rgba(0, 0, 0, 0.25)' : 'rgba(255, 255, 255, 0.22)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(leftX + w * 0.14, topY + h * 0.5);
      ctx.lineTo(leftX + w * 0.86, topY + h * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Smooth horizontal alpha fade masks (~12% per side)
    const fadeRatio = Math.max(0.05, Math.min(0.24, visualSettings.midiFadeMaskRatio));
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    const maskGrad = ctx.createLinearGradient(leftX, 0, leftX + w, 0);
    maskGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
    maskGrad.addColorStop(fadeRatio, 'rgba(0, 0, 0, 1)');
    maskGrad.addColorStop(1.0 - fadeRatio, 'rgba(0, 0, 0, 1)');
    maskGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = maskGrad;
    ctx.fillRect(0, 0, this.offscreen.width, this.offscreen.height);
    ctx.restore();

    // 6. Fixed center vertical playhead with Playhead Pulse (~100ms thickness + bloom boost)
    const hasActive = activeNotes.length > 0 ? 1 : 0;
    const playheadW = 2.5 + maxPlayheadPulse * 2.8;
    const playheadBlur =
      (8 + visualSettings.bloomBase * 12 + hasActive * 8 + bassGlowSurge * 24 + maxPlayheadPulse * 22) *
      radiusScale *
      (inverted ? 1.15 : 1);

    ctx.save();
    ctx.fillStyle = accent;
    if (playheadBlur > 0) {
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = playheadBlur;
    }
    ctx.fillRect(centerX - playheadW * 0.5, topY - 8, playheadW, h + 16);
    ctx.shadowBlur = 0;
    ctx.fillRect(centerX - playheadW * 0.5, topY - 8, playheadW, h + 16);

    // NoteOn impact flashes right where note intersects playhead
    for (const pt of impactPoints) {
      const r = 10 + pt.intensity * 18 * radiusScale;
      const g = ctx.createRadialGradient(centerX, pt.y, 0, centerX, pt.y, r);
      g.addColorStop(0, inverted ? hexToRgba(accent, pt.intensity * 0.85) : `rgba(255,255,255,${pt.intensity * 0.92})`);
      g.addColorStop(0.35, hexToRgba(accent, pt.intensity * 0.72));
      g.addColorStop(1, hexToRgba(accent, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(centerX, pt.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 7. Composite onto Master 1080x1920 Canvas
    targetCtx.save();
    targetCtx.globalAlpha = opacity;
    if (Math.abs(scale - 1) > 0.0005 || Math.abs(offsetY) > 0.05) {
      targetCtx.translate(CANVAS_WIDTH * 0.5, LAYOUT.midi.centerY + offsetY);
      targetCtx.scale(scale, scale);
      targetCtx.drawImage(this.offscreen, -CANVAS_WIDTH * 0.5, -(h * 0.5 + padY));
    } else {
      targetCtx.drawImage(this.offscreen, 0, LAYOUT.midi.top - padY);
    }
    targetCtx.restore();
  }
}
