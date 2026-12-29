import { evaluateAutomation } from '../automation/engine';
import { sampleEnvelopesAt } from '../audio/analyzer';
import { getEffectiveBpm } from '../midi/parser';
import { getGlowColorForTheme, hexToRgba, normalizeHexColor } from '../utils/color';
import { CANVAS_HEIGHT, CANVAS_WIDTH, LAYOUT, PALETTE, SAFE_ZONES, SPECTRUM_BANDS } from '../constants';
import { AmbientGlowRenderer } from './ambientGlow';
import { FilmGrainRenderer } from './filmGrain';
import { MidiLayerRenderer } from './midiLayer';
import { MonolithScene } from './monolithScene';
import { WaveformLayerRenderer } from './waveformLayer';
import type {
  AutomationConfig,
  MidiData,
  MidiSettings,
  ReactiveEnvelopes,
  SampledAudioFrame,
  VisualSettings,
} from '../types';

export interface RenderFrameInput {
  timeSec: number;
  durationSec: number;
  exportStart: number;
  exportEnd: number;
  envelopes: ReactiveEnvelopes | null;
  waveformPeaks: Float32Array | null;
  midiData: MidiData | null;
  midiSettings: MidiSettings;
  visualSettings: VisualSettings;
  automation: AutomationConfig;
  estimatedBpm: number;
  showSafeZones: boolean; // NEVER true during export
}

export interface RenderFrameTelemetry {
  bassPeak: number;
  bassPeakRaw: number;
  bassTriggered: boolean;
  subKick: number;
  masterOpacity: number;
  midiOpacity: number;
  monolithOpacity: number;
  waveformOpacity: number;
}

function formatHudTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const s = Math.floor(rem);
  const cs = Math.floor((rem - s) * 100);
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Orchestrates synchronous rendering of the entire 1080x1920 Master Canvas (v2).
 * Identical deterministic execution path for live preview AND offline 60fps export.
 */
export class MasterCompositor {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private ambientGlow: AmbientGlowRenderer;
  private filmGrain: FilmGrainRenderer;
  private monolithScene: MonolithScene;
  private midiLayer: MidiLayerRenderer;
  private waveformLayer: WaveformLayerRenderer;
  private progressCanvas: HTMLCanvasElement;
  private progressCtx: CanvasRenderingContext2D;
  private spectrumScratch = new Float32Array(SPECTRUM_BANDS);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to acquire Master 2D Canvas context.');
    this.ctx = ctx;

    this.ambientGlow = new AmbientGlowRenderer();
    this.filmGrain = new FilmGrainRenderer();
    this.monolithScene = new MonolithScene();
    this.midiLayer = new MidiLayerRenderer();
    this.waveformLayer = new WaveformLayerRenderer();

    this.progressCanvas = document.createElement('canvas');
    this.progressCanvas.width = CANVAS_WIDTH;
    this.progressCanvas.height = 48;
    const pCtx = this.progressCanvas.getContext('2d');
    if (!pCtx) throw new Error('Unable to acquire 2D context for progress bar layer.');
    this.progressCtx = pCtx;
  }

  get masterCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  get isWebGLContextLost(): boolean {
    return this.monolithScene.isContextLost;
  }

  flushGpu(): void {
    this.monolithScene.flush();
  }

  renderFrame(input: RenderFrameInput): RenderFrameTelemetry {
    const ctx = this.ctx;
    const inverted = Boolean(input.visualSettings.invertTheme);
    const bgColor = inverted ? PALETTE.white : PALETTE.bg;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // 1. Absolute OLED black (#000000) or pure white (#FFFFFF when inverted)
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // 2. Deterministic sample of pre-analyzed audio & visual automation
    const audio: SampledAudioFrame = sampleEnvelopesAt(
      input.envelopes,
      input.timeSec,
      this.spectrumScratch
    );
    const auto = evaluateAutomation(input.automation, input.timeSec);
    const masterOp = auto.masterOpacity;
    const midiOp = masterOp * auto.midi.opacity;
    const monoOp = masterOp * auto.monolith.opacity;
    const waveOp = masterOp * auto.waveform.opacity;

    const bgCfg = input.visualSettings.bassGlow;
    const glowActive = bgCfg.enabled && bgCfg.intensity > 0.001;
    const enableBloomSurge = glowActive && (bgCfg.mode === 'both' || bgCfg.mode === 'bloom');
    const enableAura = glowActive && (bgCfg.mode === 'both' || bgCfg.mode === 'aura');

    // Coherence with automations: multiply glow strictly by active module & master opacity
    const basePeak = audio.bassPeak * bgCfg.intensity;
    const monoBloomSurge = enableBloomSurge ? basePeak * monoOp : 0;
    const midiBloomSurge = enableBloomSurge ? basePeak * midiOp : 0;
    const waveBloomSurge = enableBloomSurge ? basePeak * waveOp : 0;
    const effectiveAuraOpacity = enableAura ? basePeak * bgCfg.auraMaxOpacity * monoOp : 0;

    // Uniform frame scale (70%..135%) pivoted at geometric center (540, 950)
    const uiScale = Math.max(0.7, Math.min(1.35, input.visualSettings.uiScale ?? 1.0));
    const hasUiScale = Math.abs(uiScale - 1.0) > 0.001;

    // 3. Ambient Bass Aura (elliptical soft fade -> zero box edge at any scale)
    if (effectiveAuraOpacity > 0.001) {
      this.ambientGlow.render(
        ctx,
        effectiveAuraOpacity,
        input.visualSettings.accentColor,
        bgCfg.auraSize,
        auto.monolith.scale * uiScale,
        (LAYOUT.monolith.centerY - 12 + auto.monolith.offsetY - 950) * uiScale + (950 - (LAYOUT.monolith.centerY - 12)),
        inverted
      );
    }

    const effectiveBpm = getEffectiveBpm(input.midiData, input.midiSettings, input.estimatedBpm);

    // 4. Module B — Three.js Isometric 3D Monolith (ALWAYS full unscaled 1080x1920 buffer;
    // scale applied in 3D projection space so peak bloom has ZERO rectangular boundaries!)
    if (monoOp > 0.002) {
      this.monolithScene.render(
        input.timeSec,
        audio,
        input.envelopes,
        input.visualSettings,
        monoBloomSurge,
        effectiveBpm,
        input.midiSettings.offsetSec,
        monoOp,
        uiScale,
        auto.monolith.scale,
        auto.monolith.offsetY
      );

      ctx.save();
      if (inverted) {
        const glowEl = this.monolithScene.invertedGlowElement;
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = monoOp;
        if (glowEl) ctx.drawImage(glowEl, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        ctx.drawImage(this.monolithScene.domElement, 0, 0);
      } else {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = monoOp;
        ctx.drawImage(this.monolithScene.domElement, 0, 0);
      }
      ctx.restore();
    }

    // Apply uniform 2D scale transform for 2D modules (MIDI, Waveform, Micro-HUD, Progress Bar, Guides)
    if (hasUiScale) {
      ctx.save();
      ctx.translate(CANVAS_WIDTH * 0.5, 950);
      ctx.scale(uiScale, uiScale);
      ctx.translate(-CANVAS_WIDTH * 0.5, -950);
    }

    // 5. Module A — Borderless Scrolling MIDI Player (NoteOn Impact + Playhead Pulse + 180ms Afterglow)
    this.midiLayer.render(
      ctx,
      input.midiData,
      input.midiSettings,
      input.visualSettings,
      input.timeSec,
      midiOp,
      auto.midi.scale,
      auto.midi.offsetY,
      midiBloomSurge,
      input.estimatedBpm
    );

    // 6. Module C — High-Dynamic Waveform (Enhanced Peaks / Live Oscilloscope)
    this.waveformLayer.render(
      ctx,
      input.waveformPeaks,
      input.envelopes,
      audio,
      input.durationSec,
      input.visualSettings,
      input.timeSec,
      waveOp,
      auto.waveform.scale,
      auto.waveform.offsetY,
      waveBloomSurge,
      effectiveBpm,
      input.midiSettings.offsetSec
    );

    // 6.4 Technical Micro-HUD above MIDI (default ON, inside Safe Zones, timecode starts from IN)
    if (input.visualSettings.showTechHud && masterOp > 0.002) {
      this.drawTechnicalHud(
        ctx,
        input.visualSettings,
        input.timeSec,
        input.exportStart,
        effectiveBpm,
        audio.bassPeak,
        audio.bassTriggered,
        masterOp
      );
    }

    // 6.5 Subtle IN -> OUT Progress Bar slightly below the bottom safe-zone upper line (y = 1520 + 18 = 1538)
    if (input.visualSettings.showProgressBar && masterOp > 0.002) {
      this.drawExportProgressBar(
        ctx,
        input.visualSettings,
        input.timeSec,
        input.exportStart,
        input.exportEnd,
        masterOp
      );
    }

    // 6.6 Optional architectural HUD dashed frames & monospace labels (preview & export)
    const showFrames = Boolean(input.visualSettings.showBandFrames);
    const showLabels = Boolean(input.visualSettings.showBandLabels);
    if ((showFrames || showLabels) && masterOp > 0.002) {
      this.drawModuleGuides(
        ctx,
        input.visualSettings.accentColor,
        showFrames,
        showLabels,
        masterOp
      );
    }

    if (hasUiScale) {
      ctx.restore();
    }

    // 6.8 Optional procedural FILMGRAIN overlay (off by default to keep OLED black pure)
    if (input.visualSettings.filmGrain?.enabled && masterOp > 0.002) {
      this.filmGrain.render(
        ctx,
        input.visualSettings.filmGrain,
        input.timeSec,
        masterOp
      );
    }

    // 7. Preview-ONLY Reels/TikTok Safe Zone Guide (NEVER rendered in offline export)
    if (input.showSafeZones) {
      this.drawSafeZonesOverlay(
        ctx,
        input.visualSettings.accentColor,
        !showFrames,
        !showLabels
      );
    }

    return {
      bassPeak: audio.bassPeak,
      bassPeakRaw: audio.bassPeakRaw,
      bassTriggered: audio.bassTriggered,
      subKick: audio.subKick,
      masterOpacity: masterOp,
      midiOpacity: midiOp,
      monolithOpacity: monoOp,
      waveformOpacity: waveOp,
    };
  }

  private drawTechnicalHud(
    ctx: CanvasRenderingContext2D,
    settings: VisualSettings,
    timeSec: number,
    exportStart: number,
    effectiveBpm: number,
    bassPeak: number,
    bassTriggered: boolean,
    masterOp: number
  ): void {
    const inverted = Boolean(settings.invertTheme);
    const fgHex = inverted ? '#000000' : PALETTE.white;
    const accent = normalizeHexColor(settings.accentColor || PALETTE.yellow);
    const w = settings.moduleWidth;
    const leftX = (CANVAS_WIDTH - w) * 0.5;
    const rightX = leftX + w;
    const y = LAYOUT.midi.top - 18; // 362px — safely inside top 280px Safe Zone

    const fontSize = Math.max(10, Math.min(42, Math.round(settings.techHudFontSize ?? 13)));
    const sqSize = Math.max(6, Math.round(fontSize * 0.62));
    const sqGap = Math.max(8, Math.round(fontSize * 0.7));
    const relTimeSec = Math.max(0, timeSec - exportStart);

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = masterOp;

    // Micro flashing square indicator synced to bassPeak (centered vertically to cap height)
    const sqTop = y - sqSize - Math.max(0, Math.round((fontSize * 0.72 - sqSize) * 0.5));
    const isHot = bassTriggered || bassPeak > 0.45;
    if (isHot) {
      ctx.fillStyle = accent;
      ctx.shadowColor = getGlowColorForTheme(accent, inverted);
      ctx.shadowBlur = inverted ? 10 : 8;
      ctx.fillRect(leftX, sqTop, sqSize, sqSize);
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle = hexToRgba(fgHex, 0.25);
      ctx.fillRect(leftX, sqTop, sqSize, sqSize);
    }

    // Minimal monospace micro-type (55% opacity), timecode relative to IN point
    ctx.font = `600 ${fontSize}px Consolas, "Cascadia Mono", monospace`;
    ctx.fillStyle = hexToRgba(fgHex, 0.55);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(formatHudTimecode(relTimeSec), leftX + sqSize + sqGap, y);

    const customLabel = (settings.techHudLabel || '').trim();
    const rightText = customLabel || `${effectiveBpm} BPM`;
    ctx.textAlign = 'right';
    ctx.fillText(rightText, rightX, y);

    ctx.restore();
  }

  private drawExportProgressBar(
    ctx: CanvasRenderingContext2D,
    settings: VisualSettings,
    timeSec: number,
    exportStart: number,
    exportEnd: number,
    masterOp: number
  ): void {
    const inverted = Boolean(settings.invertTheme);
    const fgHex = inverted ? '#000000' : PALETTE.white;
    const accent = normalizeHexColor(settings.accentColor || PALETTE.yellow);
    const w = settings.moduleWidth;
    const leftX = (CANVAS_WIDTH - w) * 0.5;
    // Slightly below the upper boundary of the bottom safe zone (1920 - 400 = 1520 -> y = 1538)
    const y = CANVAS_HEIGHT - SAFE_ZONES.bottom + 18;
    const h = 3;

    const span = Math.max(0.05, exportEnd - exportStart);
    const progress = Math.max(0, Math.min(1, (timeSec - exportStart) / span));
    const pbFade = Math.max(0, Math.min(0.45, settings.progressBarFadeMaskRatio ?? 0));
    const fillW = w * progress;

    if (pbFade > 0.002) {
      const pCtx = this.progressCtx;
      const topPad = 22;
      pCtx.setTransform(1, 0, 0, 1, 0, 0);
      pCtx.clearRect(0, 0, CANVAS_WIDTH, this.progressCanvas.height);

      // Hairline background track
      pCtx.fillStyle = hexToRgba(fgHex, 0.18);
      pCtx.fillRect(leftX, topPad, w, h);

      // Active progress fill with glow
      if (fillW > 0.5) {
        pCtx.fillStyle = accent;
        pCtx.shadowColor = getGlowColorForTheme(accent, inverted);
        pCtx.shadowBlur = inverted ? 10 : 8;
        pCtx.fillRect(leftX, topPad, fillW, h);
        pCtx.shadowBlur = 0;
        pCtx.fillRect(leftX, topPad, fillW, h);
      }

      // Smooth horizontal side fade mask matching MIDI / Waveform behavior
      pCtx.save();
      pCtx.globalCompositeOperation = 'destination-in';
      const maskGrad = pCtx.createLinearGradient(leftX, 0, leftX + w, 0);
      maskGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
      maskGrad.addColorStop(pbFade, 'rgba(0, 0, 0, 1)');
      maskGrad.addColorStop(1.0 - pbFade, 'rgba(0, 0, 0, 1)');
      maskGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      pCtx.fillStyle = maskGrad;
      pCtx.fillRect(0, 0, CANVAS_WIDTH, this.progressCanvas.height);
      pCtx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = masterOp;
      ctx.drawImage(this.progressCanvas, 0, y - topPad);
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = masterOp;

    // Hairline background track
    ctx.fillStyle = hexToRgba(fgHex, 0.18);
    ctx.fillRect(leftX, y, w, h);

    // Active progress fill (0% at IN, 100% at OUT)
    if (fillW > 0.5) {
      ctx.fillStyle = accent;
      ctx.shadowColor = getGlowColorForTheme(accent, inverted);
      ctx.shadowBlur = inverted ? 10 : 8;
      ctx.fillRect(leftX, y, fillW, h);
      ctx.shadowBlur = 0;
      ctx.fillRect(leftX, y, fillW, h);
    }

    ctx.restore();
  }

  private drawModuleGuides(
    ctx: CanvasRenderingContext2D,
    accentHex: string,
    drawFrames: boolean,
    drawLabels: boolean,
    opacity: number
  ): void {
    const accent = normalizeHexColor(accentHex || PALETTE.yellow);
    const bands = [
      { y0: LAYOUT.midi.top, y1: LAYOUT.midi.bottom, label: 'MIDI 380–620' },
      { y0: LAYOUT.monolith.top, y1: LAYOUT.monolith.bottom, label: 'MONOLITH 660–1260' },
      { y0: LAYOUT.waveform.top, y1: LAYOUT.waveform.bottom, label: 'WAVE 1330–1480' },
    ];

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = opacity;

    if (drawFrames) {
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = hexToRgba(accent, 0.30);
      ctx.lineWidth = 1;
      for (const b of bands) {
        ctx.strokeRect(16, b.y0, CANVAS_WIDTH - 32, b.y1 - b.y0);
      }
    }

    if (drawLabels) {
      ctx.setLineDash([]);
      ctx.font = '600 18px Consolas, monospace';
      ctx.fillStyle = hexToRgba(accent, 0.65);
      for (const b of bands) {
        ctx.fillText(b.label, 24, b.y0 - 8);
      }
    }

    ctx.restore();
  }

  private drawSafeZonesOverlay(
    ctx: CanvasRenderingContext2D,
    accentHex: string,
    includeFrames: boolean,
    includeLabels: boolean
  ): void {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    ctx.fillStyle = 'rgba(255, 60, 60, 0.14)';
    ctx.fillRect(0, 0, CANVAS_WIDTH, SAFE_ZONES.top);
    ctx.fillRect(0, CANVAS_HEIGHT - SAFE_ZONES.bottom, CANVAS_WIDTH, SAFE_ZONES.bottom);
    ctx.fillRect(
      CANVAS_WIDTH - SAFE_ZONES.right,
      SAFE_ZONES.top,
      SAFE_ZONES.right,
      CANVAS_HEIGHT - SAFE_ZONES.top - SAFE_ZONES.bottom
    );

    ctx.strokeStyle = 'rgba(255, 80, 80, 0.65)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.moveTo(0, SAFE_ZONES.top);
    ctx.lineTo(CANVAS_WIDTH, SAFE_ZONES.top);
    ctx.moveTo(0, CANVAS_HEIGHT - SAFE_ZONES.bottom);
    ctx.lineTo(CANVAS_WIDTH, CANVAS_HEIGHT - SAFE_ZONES.bottom);
    ctx.moveTo(CANVAS_WIDTH - SAFE_ZONES.right, 0);
    ctx.lineTo(CANVAS_WIDTH - SAFE_ZONES.right, CANVAS_HEIGHT);
    ctx.stroke();

    if (includeFrames || includeLabels) {
      this.drawModuleGuides(ctx, accentHex, includeFrames, includeLabels, 1);
    }

    ctx.setLineDash([]);
    ctx.font = '700 22px Consolas, monospace';
    ctx.fillStyle = 'rgba(255, 110, 110, 0.85)';
    ctx.fillText('TOP SAFE ZONE (280px)', 32, SAFE_ZONES.top - 24);
    ctx.fillText('BOTTOM SAFE ZONE (400px)', 32, CANVAS_HEIGHT - SAFE_ZONES.bottom + 42);

    ctx.save();
    ctx.translate(CANVAS_WIDTH - 34, CANVAS_HEIGHT * 0.5);
    ctx.rotate(-Math.PI * 0.5);
    ctx.textAlign = 'center';
    ctx.fillText('RIGHT UI BAR (140px)', 0, 0);
    ctx.restore();

    ctx.restore();
  }

  dispose(): void {
    this.monolithScene.dispose();
  }
}
