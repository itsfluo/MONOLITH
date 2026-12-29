import { CANVAS_WIDTH, LAYOUT, PALETTE } from '../constants';
import { sampleOscilloscopeAt } from '../audio/analyzer';
import { getGlowColorForTheme, hexToRgba, normalizeHexColor } from '../utils/color';
import type { ReactiveEnvelopes, SampledAudioFrame, VisualSettings } from '../types';

/**
 * Compact Sample / Beat Waveform (Module C) — v2 High Dynamic:
 * - Two display modes:
 *   1. `enhanced`: applies pow(peak, dynamicPunch) (default 2.2) to stop solid-block look on crushed beats
 *   2. `oscilloscope`: deterministic time-domain live trace lighting up in accentColor on peaks
 * - Supports optional 1px border, side fade mask, bars/curve style, and INVERT THEME
 */
export class WaveformLayerRenderer {
  private offscreen: HTMLCanvasElement;
  private oCtx: CanvasRenderingContext2D;
  private padding = 96;
  private oscScratch = new Float32Array(128);

  constructor() {
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = CANVAS_WIDTH;
    this.offscreen.height = LAYOUT.waveform.height + this.padding * 2;
    const ctx = this.offscreen.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D context for waveform layer.');
    this.oCtx = ctx;
  }

  private sampleRangePeak(peaks: Float32Array, norm0: number, norm1: number): number {
    if (peaks.length === 0) return 0;
    if (norm1 <= 0 || norm0 >= 1) return 0;
    const a = Math.max(0, norm0) * (peaks.length - 1);
    const b = Math.min(1, norm1) * (peaks.length - 1);
    const i0 = Math.floor(a);
    const i1 = Math.min(peaks.length - 1, Math.ceil(b));
    let maxV = 0;
    for (let i = i0; i <= i1; i++) {
      if (peaks[i] > maxV) maxV = peaks[i];
    }
    return maxV;
  }

  render(
    targetCtx: CanvasRenderingContext2D,
    peaks: Float32Array | null,
    envelopes: ReactiveEnvelopes | null,
    audio: SampledAudioFrame,
    durationSec: number,
    visualSettings: VisualSettings,
    timeSec: number,
    opacity: number,
    scale: number,
    offsetY: number,
    bassGlowSurge: number,
    effectiveBpm = 120,
    midiOffsetSec = 0
  ): void {
    if (opacity <= 0.002) return;

    const inverted = Boolean(visualSettings.invertTheme);
    const fgHex = inverted ? '#000000' : PALETTE.white;
    const accent = normalizeHexColor(visualSettings.accentColor || PALETTE.yellow);
    const glowColor = getGlowColorForTheme(accent, inverted);

    const w = visualSettings.moduleWidth;
    const h = LAYOUT.waveform.height;
    const pad = this.padding;
    const leftX = (CANVAS_WIDTH - w) * 0.5;
    const topY = pad;
    const midY = topY + h * 0.5;
    const maxAmp = h * 0.42;

    const ctx = this.oCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.offscreen.width, this.offscreen.height);

    const safeDur = Math.max(0.1, durationSec || 1);
    const isScroll = visualSettings.waveformMode === 'scroll';
    const scrollWin = Math.max(1.5, visualSettings.waveformScrollWindowSec);
    const barCount = Math.max(120, Math.min(260, Math.round(visualSettings.waveformBarCount)));
    const punchExp = Math.max(1.0, Math.min(3.5, visualSettings.waveformDynamicPunch ?? 2.2));

    const padInnerX = visualSettings.waveformBorder ? 14 : 0;
    const innerLeft = leftX + padInnerX;
    const innerW = w - padInnerX * 2;
    const radiusScale = Math.max(0.2, Math.min(1.4, visualSettings.bassGlow.glowRadius));
    const activeGlow =
      (6 + visualSettings.bloomBase * 10 + bassGlowSurge * 22) *
      radiusScale *
      (inverted ? 1.15 : 1);

    // 1. Center axis hairline + subtle BPM-synced beat markers
    ctx.save();
    ctx.strokeStyle = inverted ? 'rgba(0, 0, 0, 0.16)' : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(innerLeft, Math.round(midY) + 0.5);
    ctx.lineTo(innerLeft + innerW, Math.round(midY) + 0.5);
    ctx.stroke();

    if (visualSettings.waveformDisplayMode !== 'oscilloscope') {
      const barSec = (60 / Math.max(40, Math.min(260, effectiveBpm))) * 4;
      ctx.strokeStyle = inverted ? 'rgba(0, 0, 0, 0.10)' : 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      if (isScroll) {
        const startB = Math.floor((timeSec - midiOffsetSec - scrollWin * 0.5) / barSec) - 1;
        const endB = Math.ceil((timeSec - midiOffsetSec + scrollWin * 0.5) / barSec) + 1;
        for (let bi = startB; bi <= endB; bi++) {
          const bt = bi * barSec + midiOffsetSec;
          const u = 0.5 + (bt - timeSec) / scrollWin;
          if (u < 0 || u > 1) continue;
          const x = Math.round(innerLeft + u * innerW) + 0.5;
          ctx.moveTo(x, topY + 6);
          ctx.lineTo(x, topY + 14);
          ctx.moveTo(x, topY + h - 14);
          ctx.lineTo(x, topY + h - 6);
        }
      } else {
        const maxBars = Math.min(64, Math.ceil(safeDur / barSec));
        for (let bi = 1; bi < maxBars; bi++) {
          const bt = bi * barSec + midiOffsetSec;
          if (bt <= 0 || bt >= safeDur) continue;
          const x = Math.round(innerLeft + (bt / safeDur) * innerW) + 0.5;
          ctx.moveTo(x, topY + 6);
          ctx.lineTo(x, topY + 12);
          ctx.moveTo(x, topY + h - 12);
          ctx.lineTo(x, topY + h - 6);
        }
      }
      ctx.stroke();
    }
    ctx.restore();

    const wfFade = Math.max(0, Math.min(0.24, visualSettings.waveformFadeMaskRatio ?? 0));
    const applySideFade = () => {
      if (wfFade <= 0.002) return;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      const maskGrad = ctx.createLinearGradient(innerLeft, 0, innerLeft + innerW, 0);
      maskGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
      maskGrad.addColorStop(wfFade, 'rgba(0, 0, 0, 1)');
      maskGrad.addColorStop(1.0 - wfFade, 'rgba(0, 0, 0, 1)');
      maskGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = maskGrad;
      ctx.fillRect(0, 0, this.offscreen.width, this.offscreen.height);
      ctx.restore();
    };

    if (visualSettings.waveformDisplayMode === 'oscilloscope') {
      // Live deterministic time-domain Oscilloscope mode
      sampleOscilloscopeAt(envelopes, timeSec, this.oscScratch);
      const hotLevel = Math.max(audio.bassPeak, audio.bassTransient * 0.9, audio.snareTransient * 0.7);
      const isHot = hotLevel > 0.16;

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < this.oscScratch.length; i++) {
        const u = i / (this.oscScratch.length - 1);
        const x = innerLeft + u * innerW;
        // Gentle window taper on ends so trace meets center axis cleanly
        const env = Math.sin(u * Math.PI);
        const raw = this.oscScratch[i];
        const amp = Math.sign(raw) * Math.pow(Math.abs(raw), Math.max(0.85, punchExp * 0.52));
        const y = midY - amp * maxAmp * (0.2 + 0.8 * env);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      if (isHot) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6 + hotLevel * 1.9;
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = (8 + hotLevel * 22 + bassGlowSurge * 18) * radiusScale * (inverted ? 1.15 : 1);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = inverted ? glowColor : (hotLevel > 0.65 ? '#FFFFFF' : accent);
        ctx.lineWidth = 1.2 + hotLevel * 0.9;
        ctx.stroke();
      } else {
        ctx.strokeStyle = fgHex;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
    } else {
      // Enhanced Peaks mode: pow(peak, dynamicPunch) separates transients cleanly
      const progress = Math.max(0, Math.min(1, timeSec / safeDur));
      const playheadX = isScroll ? innerLeft + innerW * 0.5 : innerLeft + innerW * progress;

      const getAmp = (u0: number, u1: number): number => {
        if (!peaks || peaks.length === 0) return 0.015;
        const raw = isScroll
          ? this.sampleRangePeak(peaks, (timeSec + (u0 - 0.5) * scrollWin) / safeDur, (timeSec + (u1 - 0.5) * scrollWin) / safeDur)
          : this.sampleRangePeak(peaks, u0, u1);
        return Math.pow(Math.max(0, raw), punchExp);
      };

      if (visualSettings.waveformStyle === 'curve') {
        const stepCount = barCount;
        const drawHalfCurve = (color: string, glowBlur: number, clipLeft: number, clipW: number) => {
          if (clipW <= 0) return;
          ctx.save();
          ctx.beginPath();
          ctx.rect(clipLeft, topY, clipW, h);
          ctx.clip();

          ctx.beginPath();
          for (let i = 0; i <= stepCount; i++) {
            const u = i / stepCount;
            const x = innerLeft + u * innerW;
            const amp = Math.max(0.01, getAmp(Math.max(0, u - 0.5 / stepCount), Math.min(1, u + 0.5 / stepCount)));
            const y = midY - amp * maxAmp;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          for (let i = stepCount; i >= 0; i--) {
            const u = i / stepCount;
            const x = innerLeft + u * innerW;
            const amp = Math.max(0.01, getAmp(Math.max(0, u - 0.5 / stepCount), Math.min(1, u + 0.5 / stepCount)));
            const y = midY + amp * maxAmp;
            ctx.lineTo(x, y);
          }
          ctx.closePath();

          if (glowBlur > 0) {
            ctx.shadowColor = color;
            ctx.shadowBlur = glowBlur;
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6;
          ctx.fillStyle = color === accent
            ? hexToRgba(accent, 0.2)
            : inverted
              ? 'rgba(0, 0, 0, 0.08)'
              : 'rgba(255, 255, 255, 0.08)';
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        };

        drawHalfCurve(fgHex, 0, playheadX, innerLeft + innerW - playheadX);
        drawHalfCurve(accent, activeGlow, innerLeft, playheadX - innerLeft);
      } else {
        const slotW = innerW / barCount;
        const barW = Math.max(1.2, Math.min(2.6, slotW * 0.52));

        // Unplayed batched fill
        ctx.save();
        ctx.fillStyle = fgHex;
        ctx.beginPath();
        for (let i = 0; i < barCount; i++) {
          const u0 = i / barCount;
          const u1 = (i + 1) / barCount;
          const xCenter = innerLeft + (u0 + 0.5 / barCount) * innerW;
          if (xCenter < playheadX) continue;
          const amp = Math.max(0.015, getAmp(u0, u1));
          const halfH = Math.max(1.4, amp * maxAmp);
          ctx.rect(xCenter - barW * 0.5, midY - halfH, barW, halfH * 2);
        }
        ctx.fill();
        ctx.restore();

        // Played batched fill (single Gaussian blur pass!)
        ctx.save();
        ctx.fillStyle = accent;
        ctx.beginPath();
        for (let i = 0; i < barCount; i++) {
          const u0 = i / barCount;
          const u1 = (i + 1) / barCount;
          const xCenter = innerLeft + (u0 + 0.5 / barCount) * innerW;
          if (xCenter >= playheadX) continue;
          const amp = Math.max(0.015, getAmp(u0, u1));
          const halfH = Math.max(1.4, amp * maxAmp);
          ctx.rect(xCenter - barW * 0.5, midY - halfH, barW, halfH * 2);
        }
        if (activeGlow > 0) {
          ctx.shadowColor = glowColor;
          ctx.shadowBlur = activeGlow;
        }
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fill();
        ctx.restore();
      }

      // Optional smooth horizontal side fade mask
      applySideFade();

      // Playhead line
      ctx.save();
      ctx.fillStyle = accent;
      const phBlur =
        (8 + visualSettings.bloomBase * 12 + bassGlowSurge * 24) *
        radiusScale *
        (inverted ? 1.15 : 1);
      if (phBlur > 0) {
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = phBlur;
      }
      ctx.fillRect(playheadX - 1.1, topY + 2, 2.2, h - 4);
      ctx.shadowBlur = 0;
      ctx.fillRect(playheadX - 1.1, topY + 2, 2.2, h - 4);
      ctx.restore();
    }

    // Oscilloscope side fade mask if requested
    if (visualSettings.waveformDisplayMode === 'oscilloscope') {
      applySideFade();
    }

    // Optional razor-thin 1px border
    if (visualSettings.waveformBorder) {
      ctx.save();
      ctx.strokeStyle = fgHex;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(leftX) + 0.5, Math.round(topY) + 0.5, Math.round(w) - 1, Math.round(h) - 1);
      ctx.restore();
    }

    // Composite onto Master 1080x1920 Canvas
    targetCtx.save();
    targetCtx.globalAlpha = opacity;
    if (Math.abs(scale - 1) > 0.0005 || Math.abs(offsetY) > 0.05) {
      targetCtx.translate(CANVAS_WIDTH * 0.5, LAYOUT.waveform.centerY + offsetY);
      targetCtx.scale(scale, scale);
      targetCtx.drawImage(this.offscreen, -CANVAS_WIDTH * 0.5, -(h * 0.5 + pad));
    } else {
      targetCtx.drawImage(this.offscreen, 0, LAYOUT.waveform.top - pad);
    }
    targetCtx.restore();
  }
}
