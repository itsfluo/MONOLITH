import type { AutomationConfig, ExportConfig, MidiSettings, VisualSettings } from './types';

export const CANVAS_WIDTH = 1080;
export const CANVAS_HEIGHT = 1920;

export const PALETTE = {
  bg: '#000000',
  white: '#FFFFFF',
  yellow: '#E6FF00',
  gridLine: 'rgba(255, 255, 255, 0.09)',
} as const;

// Instagram Reels / TikTok Safe Zones
export const SAFE_ZONES = {
  top: 280,
  bottom: 400, // bottom clear zone -> y: 1520..1920
  right: 140, // right action bar -> x: 940..1080
} as const;

// Layout bands on the 1080x1920 master canvas
export const LAYOUT = {
  midi: {
    top: 380,
    bottom: 620,
    height: 240,
    centerY: 500,
  },
  monolith: {
    top: 660,
    bottom: 1260,
    height: 600,
    centerY: 960,
  },
  waveform: {
    top: 1330,
    bottom: 1480,
    height: 150,
    centerY: 1405,
  },
} as const;

export const ANALYSIS_FPS = 60;
export const SPECTRUM_BANDS = 32;

export const DEFAULT_MIDI_SETTINGS: MidiSettings = {
  selectedTrack: 'all',
  offsetSec: 0,
  loopEnabled: true,
  loopBars: 4,
  visibleBars: 2,
  bpmOverride: null,
  syncNotesToBpm: true,
};

export const DEFAULT_VISUAL_SETTINGS: VisualSettings = {
  accentColor: '#E6FF00',
  invertTheme: false,
  uiScale: 1.0,
  bloomBase: 0.55,
  wireframeDensity: 44,
  kickReactivity: 1.25,
  smoothing: 0.38,
  moduleWidth: 740, // ~68.5% of 1080
  monolithWidthRatio: 0.84, // ~907px
  monolithRotationDeg: 45,
  monolithTiltDeg: 33,
  monolithZoom: 1.0,
  monolithRidgeHeight: 1.15,
  ridgeRotationDeg: 0,
  spectrogramMode: false,
  spectrogramWindowSec: 4.0,
  spectrogramFlipFreq: false,
  waveformBorder: true,
  waveformDisplayMode: 'enhanced',
  waveformDynamicPunch: 2.2,
  waveformStyle: 'bars',
  waveformBarCount: 200,
  waveformMode: 'full',
  waveformScrollWindowSec: 6,
  waveformSource: 'auto',
  midiFadeMaskRatio: 0.12,
  waveformFadeMaskRatio: 0.0,
  showBandFrames: false,
  showBandLabels: false,
  showTechHud: true,
  techHudLabel: '',
  techHudFontSize: 13,
  showProgressBar: true,
  progressBarFadeMaskRatio: 0.0,
  bassGlow: {
    enabled: true,
    mode: 'both',
    threshold: 0.42,
    intensity: 0.85,
    releaseMs: 220,
    attackMs: 10,
    auraMaxOpacity: 0.14,
    auraSize: 0.82,
    glowRadius: 0.85,
  },
  filmGrain: {
    enabled: false,
    intensity: 0.32,
    fps: 18,
    size: 1.5,
    soft: true,
  },
  dynamicCamera: {
    slowOrbitEnabled: true,
    orbitRangeDeg: 7,
    fovPunchEnabled: true,
    fovPunchDeg: 2.5,
    fovPunchThreshold: 0.30,
    microShakeEnabled: true,
    microShakePx: 2.5,
  },
  reactiveFx: {
    transientMix: 0.72,
    ridgeSharpening: 2.3,
    rgbShiftEnabled: true,
    rgbShiftAmount: 0.0032,
  },
};

export const ACCENT_SWATCHES = [
  { hex: '#E6FF00', name: 'Fluo Yellow' },
  { hex: '#00F0FF', name: 'Cyber Cyan' },
  { hex: '#FF2A5F', name: 'Acid Red' },
  { hex: '#00FF88', name: 'Matrix Green' },
  { hex: '#FF6B00', name: 'Hazard Orange' },
  { hex: '#B44CFF', name: 'UV Violet' },
] as const;

export function createDefaultAutomation(duration = 30): AutomationConfig {
  const safeDur = Math.max(4, duration);
  return {
    master: {
      enabled: true,
      fadeInStart: 0,
      fadeInDuration: 0.35,
      fadeOutStart: Math.max(0.5, Number((safeDur - 1.5).toFixed(2))),
      fadeOutDuration: 1.5,
      easing: 'easeInOutCubic',
    },
    tracks: {
      waveform: [
        {
          id: 'wave-main',
          inTime: 0,
          fadeInDuration: 0.6,
          outTime: Number(safeDur.toFixed(2)),
          fadeOutDuration: 1.2,
          easing: 'easeInOutCubic',
          style: 'opacity',
        },
      ],
      midi: [
        {
          id: 'midi-main',
          inTime: 0,
          fadeInDuration: 0.8,
          outTime: Number(safeDur.toFixed(2)),
          fadeOutDuration: 1.2,
          easing: 'easeInOutCubic',
          style: 'opacity',
        },
      ],
      monolith: [
        {
          id: 'mono-main',
          inTime: 0,
          fadeInDuration: 0.8,
          outTime: Number(safeDur.toFixed(2)),
          fadeOutDuration: 1.2,
          easing: 'easeInOutCubic',
          style: 'opacityScaleSlide',
        },
      ],
    },
  };
}

export function createDropIntroAutomation(duration = 30): AutomationConfig {
  const safeDur = Math.max(10, duration);
  const tailStart = Math.max(safeDur - 4, 12);
  return {
    master: {
      enabled: true,
      fadeInStart: 0,
      fadeInDuration: 0.2,
      fadeOutStart: Number((safeDur - 1.2).toFixed(2)),
      fadeOutDuration: 1.2,
      easing: 'easeInOutCubic',
    },
    tracks: {
      waveform: [
        {
          id: 'wave-drop',
          inTime: 0,
          fadeInDuration: 1.0,
          outTime: Number(tailStart.toFixed(2)),
          fadeOutDuration: 2.2,
          easing: 'easeInOutCubic',
          style: 'opacity',
        },
      ],
      midi: [
        {
          id: 'midi-drop',
          inTime: Math.min(4.0, safeDur * 0.15),
          fadeInDuration: 1.5,
          outTime: Number((tailStart + 0.5).toFixed(2)),
          fadeOutDuration: 2.0,
          easing: 'easeInOutCubic',
          style: 'opacityScaleSlide',
        },
      ],
      monolith: [
        {
          id: 'mono-drop',
          inTime: Math.min(8.0, safeDur * 0.3),
          fadeInDuration: 0.3,
          outTime: Number((tailStart + 1.0).toFixed(2)),
          fadeOutDuration: 2.0,
          easing: 'exponential',
          style: 'opacityScaleSlide',
        },
      ],
    },
  };
}

export const DEFAULT_EXPORT_CONFIG: ExportConfig = {
  exportStart: 0,
  exportEnd: 15,
  fps: 60,
  width: CANVAS_WIDTH,
  height: CANVAS_HEIGHT,
  bitrateMbps: 18,
  preset: 'medium',
  codec: 'h264',
  encoder: 'auto',
  bitDepth: 8,
  twoPass: false,
  frameFormat: 'jpeg',
  filename: 'monolith_reel',
  outputDir: '',
};
