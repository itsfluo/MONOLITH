export type EasingType = 'linear' | 'easeInOutCubic' | 'exponential';
export type EntranceStyle = 'opacity' | 'opacityScaleSlide';
export type BassGlowMode = 'both' | 'bloom' | 'aura';
export type WaveformStyle = 'bars' | 'curve';
export type WaveformMode = 'full' | 'scroll';
export type WaveformDisplayMode = 'enhanced' | 'oscilloscope';
export type ModuleId = 'midi' | 'monolith' | 'waveform';
export type InspectorTab = 'files' | 'visual' | 'automation' | 'export';

export interface MidiNoteItem {
  midi: number;
  name: string;
  time: number;
  duration: number;
  velocity: number;
  trackIndex: number;
}

export interface MidiTrackInfo {
  index: number;
  name: string;
  noteCount: number;
  minPitch: number;
  maxPitch: number;
  notes: MidiNoteItem[];
}

export interface MidiData {
  fileName: string;
  bpm: number;
  timeSignature: [number, number];
  duration: number;
  tracks: MidiTrackInfo[];
  allNotes: MidiNoteItem[];
}

export interface MidiSettings {
  selectedTrack: 'all' | number;
  offsetSec: number; // positive shifts MIDI later in time
  loopEnabled: boolean;
  loopBars: number; // e.g., 4 or 8 bars
  visibleBars: number; // 1 to 4 bars visible across width
  bpmOverride: number | null;
  syncNotesToBpm: boolean; // time-stretch note timestamps when BPM differs from MIDI file header
}

export interface BassGlowSettings {
  enabled: boolean;
  mode: BassGlowMode;
  threshold: number; // 0.05..0.95
  intensity: number; // 0.0..1.5
  releaseMs: number; // 120..400 (supports 60..600)
  attackMs: number; // 5..15
  auraMaxOpacity: number; // 0.0..0.35 (default 0.16)
  auraSize: number; // 0.25..1.25 spatial extent of ambient aura (keeps clear of safe zones)
  glowRadius: number; // 0.20..1.40 bloom & 2D glow spread multiplier
}

export interface FilmGrainSettings {
  enabled: boolean;
  intensity: number; // 0.0..1.0 (maps smoothly to tasteful cinema grain alpha)
  fps: number; // 1..60 grain update cadence independent from video 60fps
  size: number; // 1.0..3.0 texel scale (1.0 fine 35mm, 2.5+ chunky 16mm/Super 8)
  soft: boolean; // true = smooth analog interpolation, false = crisp raw pixel grain
}

export interface DynamicCameraSettings {
  slowOrbitEnabled: boolean;
  orbitRangeDeg: number; // 0..18 (default 7)
  fovPunchEnabled: boolean;
  fovPunchDeg: number; // 0..6 (default 2.5 => 40 -> 37.5 equiv)
  fovPunchThreshold: number; // 0.1..0.9 (default 0.32)
  microShakeEnabled: boolean;
  microShakePx: number; // 0..5 (default 2.5)
}

export interface ReactiveFxSettings {
  transientMix: number; // 0..1 blend between sustained subKick and sharp bassTransient
  ridgeSharpening: number; // 1.0..3.5 pow exponent (default 2.3)
  rgbShiftEnabled: boolean;
  rgbShiftAmount: number; // 0..0.008 (default 0.0035)
}

export interface VisualSettings {
  accentColor: string; // Hex color replacing default #E6FF00 across all modules & glow
  invertTheme: boolean; // Inverts primary/secondary colors (#000000 <-> #FFFFFF)
  uiScale: number; // 0.70..1.35 uniform scale of all visual modules inside the 1080x1920 frame
  bloomBase: number; // 0.0..1.5
  wireframeDensity: number; // 20..80 (default 44)
  kickReactivity: number; // 0.2..2.2
  smoothing: number; // 0.0..1.0
  moduleWidth: number; // 600..860 (default 740, ~68.5% of 1080)
  monolithWidthRatio: number; // 0.72..0.90 (default 0.84)
  monolithRotationDeg: number; // 0..90 (default 45)
  monolithTiltDeg: number; // 24..44 (default 33)
  monolithZoom: number; // 0.75..1.35 (default 1.0)
  monolithRidgeHeight: number; // 0.4..1.8 (default 1.0)
  ridgeRotationDeg: number; // 0..180 rotation of the active color band relative to the wireframe
  spectrogramMode: boolean; // Switches monolith into a live 3D waterfall spectrogram (t0 on right -> time flow left)
  spectrogramWindowSec: number; // 1.5..8.0 seconds of spectral history visible across the monolith
  spectrogramFlipFreq: boolean; // false = bass on left (default), true = bass on right (flipped)
  waveformBorder: boolean;
  waveformDisplayMode: WaveformDisplayMode; // 'enhanced' | 'oscilloscope'
  waveformDynamicPunch: number; // 1.0..3.5 pow curve (default 2.2)
  waveformStyle: WaveformStyle;
  waveformBarCount: number; // 120..260 (default 200)
  waveformMode: WaveformMode;
  waveformScrollWindowSec: number; // 2..16 (default 6)
  waveformSource: 'auto' | 'beat' | 'sample';
  midiFadeMaskRatio: number; // 0.05..0.22 (default 0.12)
  waveformFadeMaskRatio: number; // 0.0..0.24 (default 0.0)
  showBandFrames: boolean; // Architectural dashed frames around MIDI / Monolith / Waveform
  showBandLabels: boolean; // Monospace accent labels above each module band
  showTechHud: boolean; // Minimal monospace timecode + label + flashing square above MIDI
  techHudLabel: string; // Optional custom label (defaults to BPM if empty)
  techHudFontSize: number; // 10..42px font size for top Micro-HUD (timecode & label)
  showProgressBar: boolean; // Subtle IN -> OUT progress bar below bottom safe-zone line
  progressBarFadeMaskRatio: number; // 0.0..0.45 horizontal side fade mask for progress bar
  bassGlow: BassGlowSettings;
  filmGrain: FilmGrainSettings;
  dynamicCamera: DynamicCameraSettings;
  reactiveFx: ReactiveFxSettings;
}

export interface MasterFadeConfig {
  enabled: boolean;
  fadeInStart: number;
  fadeInDuration: number;
  fadeOutStart: number;
  fadeOutDuration: number;
  easing: EasingType;
}

export interface ModuleCue {
  id: string;
  inTime: number;
  fadeInDuration: number;
  outTime: number;
  fadeOutDuration: number;
  easing: EasingType;
  style: EntranceStyle;
}

export interface AutomationConfig {
  master: MasterFadeConfig;
  tracks: Record<ModuleId, ModuleCue[]>;
}

export interface ModuleEvalState {
  opacity: number;
  scale: number;
  offsetY: number;
  easedVisibility: number;
}

export interface AutomationEvalResult {
  masterOpacity: number;
  midi: ModuleEvalState;
  monolith: ModuleEvalState;
  waveform: ModuleEvalState;
}

export interface AudioAnalysisData {
  fileName: string;
  duration: number;
  sampleRate: number;
  analysisFps: number;
  frameCount: number;
  estimatedBpm: number;
  bpmSource: 'filename' | 'audio';
  // Raw normalized 0..1 arrays at analysisFps
  subKickRaw: Float32Array; // 20-120 Hz
  bassPeakRaw: Float32Array; // 20-100 Hz (transient+peak weighted)
  bassTransientRaw: Float32Array; // max(0, bassEnergy - rollingAvg(0.35s))
  snareRaw: Float32Array; // 1.5-4.5 kHz
  snareTransientRaw: Float32Array; // max(0, snare - rollingAvg(0.25s))
  bassLowMidRaw: Float32Array; // 120-350 Hz
  midHighRaw: Float32Array; // 350-8000 Hz
  spectrumBands: Float32Array; // frameCount * 32 log-spaced FFT magnitudes (0..1)
  spectrumBandCount: number;
  oscSamples: Int8Array; // frameCount * oscFrameSize compact time-domain samples (-127..127)
  oscFrameSize: number;
  waveformOverview: Float32Array; // ~1200 buckets for timeline
  waveformHighRes: Float32Array; // ~4096 buckets for compact waveform
}

export interface ReactiveEnvelopes {
  analysisFps: number;
  frameCount: number;
  spectrumBandCount: number;
  oscSamples: Int8Array;
  oscFrameSize: number;
  subKick: Float32Array;
  bassTransient: Float32Array; // sharp punchy bass transients
  snareTransient: Float32Array; // crisp 1.5-4.5kHz snare transients
  bassPeak: Float32Array; // post-threshold, fast attack + soft release
  bassPeakRaw: Float32Array;
  bassTriggered: Uint8Array;
  fovPunch: Float32Array; // 0..1 elastic FOV kick punch (~150ms decay)
  shakeX: Float32Array; // -1..1 deterministic snare shake X (2-3 frames)
  shakeY: Float32Array; // -1..1 deterministic snare shake Y
  rgbShift: Float32Array; // 0..1 rapid chromatic aberration impulse (~90ms decay)
  bassLowMid: Float32Array;
  midHigh: Float32Array;
  spectrum: Float32Array; // smoothed frameCount * 32
}

export interface SampledAudioFrame {
  subKick: number;
  bassTransient: number;
  snareTransient: number;
  bassPeak: number;
  bassPeakRaw: number;
  bassTriggered: boolean;
  fovPunch: number;
  shakeX: number;
  shakeY: number;
  rgbShift: number;
  bassLowMid: number;
  midHigh: number;
  spectrum: Float32Array; // length 32
}

export type VideoCodecId = 'h264' | 'h265';
export type VideoEncoderId =
  | 'auto'
  | 'h264_amf'
  | 'hevc_amf'
  | 'h264_videotoolbox'
  | 'hevc_videotoolbox'
  | 'libx264'
  | 'libx265';
export type FramePipeFormat = 'jpeg' | 'png';

export interface ExportConfig {
  exportStart: number;
  exportEnd: number;
  fps: number;
  width: number;
  height: number;
  bitrateMbps: number;
  preset: 'fast' | 'medium' | 'slow';
  codec: VideoCodecId;
  encoder: VideoEncoderId;
  bitDepth: 8 | 10; // 10-bit Main10 supported on H.265 (libx265 & hevc_amf)
  twoPass: boolean; // 2-pass VBR for CPU encoders (libx264 / libx265); AMF uses hardware preanalysis
  frameFormat: FramePipeFormat;
  filename: string;
  outputDir: string; // empty string = server default exports/ folder
}

export interface ExportProgress {
  running: boolean;
  phase: 'idle' | 'preparing' | 'uploading-audio' | 'rendering' | 'encoding' | 'done' | 'cancelled' | 'error';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  etaSec: number | null;
  elapsedSec: number;
  message: string;
  resultFilename?: string;
  downloadUrl?: string;
  outputPath?: string;
  sizeBytes?: number;
}

export interface PresetFile {
  app: 'MONOLITH // Beat Visualizer';
  version: 1;
  name?: string;
  description?: string;
  savedAt: string;
  visual?: VisualSettings;
  midi?: MidiSettings;
  automation?: AutomationConfig;
  exportConfig?: Partial<ExportConfig>;
}

export interface StoredPresetEntry extends PresetFile {
  id: string;
  name: string;
}

export interface ServerHealth {
  online: boolean;
  ffmpegAvailable: boolean;
  ffmpegSource: string;
  ffmpegPath: string | null;
  ffmpegVersion: string | null;
  exportsDir: string | null;
  hwEncoders: {
    h264_amf: boolean;
    hevc_amf: boolean;
    h264_nvenc: boolean;
    hevc_nvenc: boolean;
    h264_videotoolbox?: boolean;
    hevc_videotoolbox?: boolean;
  };
}

export interface ExportedFileItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  downloadUrl: string;
}
