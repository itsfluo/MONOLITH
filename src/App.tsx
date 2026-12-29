import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import {
  DEFAULT_EXPORT_CONFIG,
  DEFAULT_MIDI_SETTINGS,
  DEFAULT_VISUAL_SETTINGS,
  createDefaultAutomation,
  createDropIntroAutomation,
} from './constants';
import {
  analyzeAudioBuffer,
  analyzeWaveformOnly,
  computeReactiveEnvelopes,
  decodeAudioFile,
  detectBpmFromFilename,
} from './audio/analyzer';
import { generateDemoPack } from './audio/demoGenerator';
import { AudioPreviewPlayer } from './audio/player';
import { createNewCue } from './automation/engine';
import type { PresetSections } from './automation/presets';
import { getContrastTextColor, hexToRgba, normalizeHexColor } from './utils/color';
import { parseMidiFile } from './midi/parser';
import { runOfflineExport } from './renderer/exporter';
import { MasterCompositor } from './renderer/masterCompositor';
import { AutomationTab } from './components/AutomationTab';
import { ExportTab } from './components/ExportTab';
import { FilesTab } from './components/FilesTab';
import { FolderBrowserModal } from './components/FolderBrowserModal';
import { PresetModal } from './components/PresetModal';
import { PreviewStage } from './components/PreviewStage';
import { TimelineEditor } from './components/TimelineEditor';
import { TransportBar } from './components/TransportBar';
import { VisualTab } from './components/VisualTab';
import type {
  AudioAnalysisData,
  AutomationConfig,
  BassGlowSettings,
  DynamicCameraSettings,
  ExportConfig,
  ExportedFileItem,
  ExportProgress,
  FilmGrainSettings,
  InspectorTab,
  MasterFadeConfig,
  MidiData,
  MidiSettings,
  ModuleCue,
  ModuleId,
  PresetFile,
  ReactiveFxSettings,
  ServerHealth,
  VisualSettings,
} from './types';

const INITIAL_EXPORT_PROGRESS: ExportProgress = {
  running: false,
  phase: 'idle',
  currentFrame: 0,
  totalFrames: 0,
  percent: 0,
  etaSec: null,
  elapsedSec: 0,
  message: '',
};

const INITIAL_HEALTH: ServerHealth = {
  online: false,
  ffmpegAvailable: false,
  ffmpegSource: 'checking',
  ffmpegPath: null,
  ffmpegVersion: null,
  exportsDir: null,
  hwEncoders: {
    h264_amf: false,
    hevc_amf: false,
    h264_nvenc: false,
    hevc_nvenc: false,
    h264_videotoolbox: false,
    hevc_videotoolbox: false,
  },
};

export const App: React.FC = () => {
  const masterCanvasRef = useRef<HTMLCanvasElement>(null);
  const compositorRef = useRef<MasterCompositor | null>(null);
  const playerRef = useRef<AudioPreviewPlayer | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportLockRef = useRef(false); // Synchronous mutex preventing rAF loop racing with offline export

  const [activeTab, setActiveTab] = useState<InspectorTab>('files');
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(1.0);

  // Loaded media state
  const [beatFile, setBeatFile] = useState<File | null>(null);
  const [beatAnalysis, setBeatAnalysis] = useState<AudioAnalysisData | null>(null);
  const [analyzingMsg, setAnalyzingMsg] = useState<string | null>(null);
  const [sampleFileName, setSampleFileName] = useState<string | null>(null);
  const [samplePeaks, setSamplePeaks] = useState<Float32Array | null>(null);
  const [midiData, setMidiData] = useState<MidiData | null>(null);
  const [loadingDemo, setLoadingDemo] = useState(false);

  // Core studio settings
  const [midiSettings, setMidiSettings] = useState<MidiSettings>(DEFAULT_MIDI_SETTINGS);
  const [visualSettings, setVisualSettings] = useState<VisualSettings>(DEFAULT_VISUAL_SETTINGS);
  const [automation, setAutomation] = useState<AutomationConfig>(() => createDefaultAutomation(30));
  const [exportConfig, setExportConfig] = useState<ExportConfig>(() => {
    let savedDir = '';
    try {
      savedDir = localStorage.getItem('monolith_output_dir') || '';
    } catch {
      savedDir = '';
    }
    return { ...DEFAULT_EXPORT_CONFIG, outputDir: savedDir };
  });
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [selectedCue, setSelectedCue] = useState<{ moduleId: ModuleId; cueId: string } | null>(null);

  // Playback & live telemetry
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [loopPreview, setLoopPreview] = useState(true);
  const [volume, setVolume] = useState(0.85);
  const [telemetry, setTelemetry] = useState({
    bassPeak: 0,
    bassPeakRaw: 0,
    bassTriggered: false,
    masterOpacity: 1,
    midiOpacity: 1,
    monolithOpacity: 1,
    waveformOpacity: 1,
  });

  // Backend & export state
  const [serverHealth, setServerHealth] = useState<ServerHealth>(INITIAL_HEALTH);
  const [recentExports, setRecentExports] = useState<ExportedFileItem[]>([]);
  const [exportProgress, setExportProgress] = useState<ExportProgress>(INITIAL_EXPORT_PROGRESS);
  const [appError, setAppError] = useState<string | null>(null);

  const durationSec = useMemo(() => {
    if (beatAnalysis?.duration) return beatAnalysis.duration;
    if (midiData?.duration) return Math.max(16, midiData.duration);
    return 30;
  }, [beatAnalysis, midiData]);

  // Deterministically recompute smoothed envelopes & v2 transient/camera/FX curves
  const reactiveEnvelopes = useMemo(() => {
    if (!beatAnalysis) return null;
    return computeReactiveEnvelopes(
      beatAnalysis,
      visualSettings.smoothing,
      visualSettings.bassGlow,
      visualSettings.dynamicCamera,
      visualSettings.reactiveFx
    );
  }, [
    beatAnalysis,
    visualSettings.smoothing,
    visualSettings.bassGlow,
    visualSettings.dynamicCamera,
    visualSettings.reactiveFx,
  ]);

  // Active waveform source for Module C
  const activeWaveformPeaks = useMemo(() => {
    if (visualSettings.waveformSource === 'sample') {
      return samplePeaks ?? beatAnalysis?.waveformHighRes ?? null;
    }
    if (visualSettings.waveformSource === 'beat') {
      return beatAnalysis?.waveformHighRes ?? null;
    }
    return samplePeaks ?? beatAnalysis?.waveformHighRes ?? null;
  }, [visualSettings.waveformSource, samplePeaks, beatAnalysis]);

  // Latest refs for 60fps rAF loop without re-creating the loop
  const stateRef = useRef({
    durationSec,
    exportStart: exportConfig.exportStart,
    exportEnd: exportConfig.exportEnd,
    reactiveEnvelopes,
    activeWaveformPeaks,
    midiData,
    midiSettings,
    visualSettings,
    automation,
    showSafeZones,
    estimatedBpm: beatAnalysis?.estimatedBpm ?? 120,
    isExporting: exportProgress.running,
    currentTime,
  });
  stateRef.current = {
    durationSec,
    exportStart: exportConfig.exportStart,
    exportEnd: exportConfig.exportEnd,
    reactiveEnvelopes,
    activeWaveformPeaks,
    midiData,
    midiSettings,
    visualSettings,
    automation,
    showSafeZones,
    estimatedBpm: beatAnalysis?.estimatedBpm ?? 120,
    isExporting: exportProgress.running,
    currentTime,
  };

  // Sync Studio UI CSS variables with the chosen accent color
  useEffect(() => {
    const hex = normalizeHexColor(visualSettings.accentColor);
    const root = document.documentElement;
    root.style.setProperty('--accent', hex);
    root.style.setProperty('--accent-fg', getContrastTextColor(hex));
    root.style.setProperty('--accent-dim', hexToRgba(hex, 0.14));
    root.style.setProperty('--accent-glow', hexToRgba(hex, 0.55));
  }, [visualSettings.accentColor]);

  // Persist preferred export folder in localStorage
  useEffect(() => {
    try {
      localStorage.setItem('monolith_output_dir', exportConfig.outputDir || '');
    } catch {
      // ignore storage errors
    }
  }, [exportConfig.outputDir]);

  // Server health & exports refresh
  const refreshServer = useCallback(async (overrideDir?: string) => {
    try {
      const hRes = await fetch('/api/health');
      if (!hRes.ok) throw new Error('offline');
      const h = await hRes.json();
      setServerHealth({
        online: true,
        ffmpegAvailable: Boolean(h.ffmpeg?.available),
        ffmpegSource: h.ffmpeg?.source ?? 'none',
        ffmpegPath: h.ffmpeg?.path ?? null,
        ffmpegVersion: h.ffmpeg?.version ?? null,
        exportsDir: h.exportsDir ?? null,
        hwEncoders: {
          h264_amf: Boolean(h.hwEncoders?.h264_amf),
          hevc_amf: Boolean(h.hwEncoders?.hevc_amf),
          h264_nvenc: Boolean(h.hwEncoders?.h264_nvenc),
          hevc_nvenc: Boolean(h.hwEncoders?.hevc_nvenc),
          h264_videotoolbox: Boolean(h.hwEncoders?.h264_videotoolbox),
          hevc_videotoolbox: Boolean(h.hwEncoders?.hevc_videotoolbox),
        },
      });

      const dir = (overrideDir ?? exportConfig.outputDir ?? '').trim();
      const query = dir ? `?dir=${encodeURIComponent(dir)}` : '';
      const eRes = await fetch(`/api/exports${query}`);
      if (eRes.ok) {
        const eJson = await eRes.json();
        setRecentExports(Array.isArray(eJson.files) ? eJson.files : []);
      }
    } catch {
      setServerHealth({
        online: false,
        ffmpegAvailable: false,
        ffmpegSource: 'offline',
        ffmpegPath: null,
        ffmpegVersion: null,
        exportsDir: null,
        hwEncoders: { h264_amf: false, hevc_amf: false, h264_nvenc: false, hevc_nvenc: false },
      });
    }
  }, [exportConfig.outputDir]);

  useEffect(() => {
    refreshServer();
  }, [refreshServer]);

  // Initialize MasterCompositor (Three.js + 2D layers) & AudioPreviewPlayer
  useEffect(() => {
    const canvas = masterCanvasRef.current;
    if (!canvas) return;
    try {
      compositorRef.current = new MasterCompositor(canvas);
    } catch (err) {
      setAppError(`WebGL / Renderer init error: ${err instanceof Error ? err.message : String(err)}`);
    }
    const player = new AudioPreviewPlayer();
    player.setVolume(volume);
    playerRef.current = player;

    return () => {
      player.dispose();
      playerRef.current = null;
      compositorRef.current?.dispose();
      compositorRef.current = null;
    };
  }, []);

  // Keep player loop strictly bound to [exportStart, exportEnd] (IN–OUT range)
  useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    p.setFallbackDuration(durationSec);
    p.loopEnabled = loopPreview;
    p.loopStart = Math.max(0, exportConfig.exportStart);
    p.loopEnd = Math.max(p.loopStart + 0.1, Math.min(durationSec, exportConfig.exportEnd));
  }, [durationSec, loopPreview, exportConfig.exportStart, exportConfig.exportEnd]);

  useEffect(() => {
    playerRef.current?.setVolume(volume);
  }, [volume]);

  // Main 60fps preview render loop (pauses live drawing during deterministic offline export)
  useEffect(() => {
    let rafId = 0;
    let lastTelemetryPush = 0;

    const tick = (nowMs: number) => {
      rafId = requestAnimationFrame(tick);
      const comp = compositorRef.current;
      const p = playerRef.current;
      const s = stateRef.current;
      if (!comp || !p || s.isExporting || exportLockRef.current) return;

      const t = p.tickLoopCheck();
      if (p.isPlaying) {
        if (Math.abs(t - s.currentTime) > 0.008) {
          setCurrentTime(t);
        }
      } else if (isPlaying) {
        setIsPlaying(false);
      }

      const renderTime = p.isPlaying ? t : s.currentTime;
      const tel = comp.renderFrame({
        timeSec: renderTime,
        durationSec: s.durationSec,
        exportStart: s.exportStart,
        exportEnd: s.exportEnd,
        envelopes: s.reactiveEnvelopes,
        waveformPeaks: s.activeWaveformPeaks,
        midiData: s.midiData,
        midiSettings: s.midiSettings,
        visualSettings: s.visualSettings,
        automation: s.automation,
        estimatedBpm: s.estimatedBpm,
        showSafeZones: s.showSafeZones,
      });

      if (nowMs - lastTelemetryPush > 45) {
        lastTelemetryPush = nowMs;
        setTelemetry({
          bassPeak: tel.bassPeak,
          bassPeakRaw: tel.bassPeakRaw,
          bassTriggered: tel.bassTriggered,
          masterOpacity: tel.masterOpacity,
          midiOpacity: tel.midiOpacity,
          monolithOpacity: tel.monolithOpacity,
          waveformOpacity: tel.waveformOpacity,
        });
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Keyboard shortcut: Spacebar Play/Pause (when not typing in an input)
  const handleTogglePlay = useCallback(async () => {
    const p = playerRef.current;
    if (!p || exportProgress.running) return;
    if (p.isPlaying) {
      p.pause();
      setIsPlaying(false);
      setCurrentTime(p.getCurrentTime());
    } else {
      try {
        await p.play();
        setIsPlaying(true);
      } catch (err) {
        setAppError(`Playback blocked: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }, [exportProgress.running]);

  const handleSetRangeIn = useCallback((atTime?: number) => {
    const t = Math.max(0, Math.min(durationSec, atTime ?? playerRef.current?.getCurrentTime() ?? stateRef.current.currentTime));
    const snapped = Number(t.toFixed(2));
    setExportConfig((prev) => {
      const nextOut = snapped >= prev.exportEnd - 0.2
        ? Number(Math.min(durationSec, Math.max(snapped + 0.2, prev.exportEnd)).toFixed(2))
        : prev.exportEnd;
      const clampedIn = Number(Math.min(nextOut - 0.2, snapped).toFixed(2));
      return { ...prev, exportStart: Math.max(0, clampedIn), exportEnd: nextOut };
    });
  }, [durationSec]);

  const handleSetRangeOut = useCallback((atTime?: number) => {
    const t = Math.max(0, Math.min(durationSec, atTime ?? playerRef.current?.getCurrentTime() ?? stateRef.current.currentTime));
    const snapped = Number(t.toFixed(2));
    setExportConfig((prev) => {
      const nextIn = snapped <= prev.exportStart + 0.2
        ? Number(Math.max(0, Math.min(snapped - 0.2, prev.exportStart)).toFixed(2))
        : prev.exportStart;
      const clampedOut = Number(Math.max(nextIn + 0.2, snapped).toFixed(2));
      return { ...prev, exportStart: nextIn, exportEnd: Math.min(durationSec, clampedOut) };
    });
  }, [durationSec]);

  const handleZoomStep = useCallback((direction: 1 | -1) => {
    setPreviewZoom((prev) => {
      const next = prev + direction * 0.25;
      return Math.max(0.5, Math.min(4.0, Math.round(next * 20) / 20));
    });
  }, []);

  const handleZoomReset = useCallback(() => {
    setPreviewZoom(1.0);
  }, []);

  // Global keyboard shortcuts: Space, I/O, and Ctrl++ / Ctrl+- / Ctrl+0 (plus Ctrl+Wheel block outside preview)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const hasCtrl = e.ctrlKey || e.metaKey;

      // Intercept browser/Electron page zoom and route to video preview zoom instead
      if (hasCtrl && !e.altKey) {
        const isPlus = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd';
        const isMinus = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract';
        const isZero = e.key === '0' || e.code === 'Numpad0';
        if (isPlus) {
          e.preventDefault();
          handleZoomStep(1);
          return;
        }
        if (isMinus) {
          e.preventDefault();
          handleZoomStep(-1);
          return;
        }
        if (isZero) {
          e.preventDefault();
          handleZoomReset();
          return;
        }
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (hasCtrl || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (!exportLockRef.current && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        handleSetRangeIn();
      } else if (!exportLockRef.current && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleSetRangeOut();
      }
    };

    const onGlobalWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.15 : -0.15;
        setPreviewZoom((prev) => Math.max(0.5, Math.min(4.0, Math.round((prev + delta) * 20) / 20)));
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('wheel', onGlobalWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('wheel', onGlobalWheel);
    };
  }, [handleTogglePlay, handleSetRangeIn, handleSetRangeOut, handleZoomStep, handleZoomReset]);

  // File handlers
  const loadBeatFile = useCallback(async (file: File) => {
    setAppError(null);
    setAnalyzingMsg('Decoding audio...');
    try {
      const audioBuf = await decodeAudioFile(file);
      const analysis = await analyzeAudioBuffer(audioBuf, file.name, (_pct, label) => {
        setAnalyzingMsg(label);
      });
      setBeatFile(file);
      setBeatAnalysis(analysis);
      setAnalyzingMsg(null);
      playerRef.current?.loadFile(file);
      setIsPlaying(false);
      setCurrentTime(0);

      // Automatically sync MIDI / Monolith / Waveform BPM to detected beat BPM
      setMidiSettings((prev) => ({
        ...prev,
        bpmOverride: null,
      }));

      const dur = Number(analysis.duration.toFixed(2));
      setExportConfig((prev) => ({
        ...prev,
        exportStart: 0,
        exportEnd: Number(Math.min(30, dur).toFixed(2)),
        filename: file.name.replace(/\.[^.]+$/, '') + '_monolith',
      }));
      setAutomation(createDefaultAutomation(dur));
    } catch (err) {
      setAnalyzingMsg(null);
      setAppError(`Failed to analyze audio file: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const handleUploadMidi = useCallback(async (file: File) => {
    setAppError(null);
    try {
      const parsed = await parseMidiFile(file, file.name);
      setMidiData(parsed);
      setMidiSettings((prev) => ({
        ...prev,
        selectedTrack: 'all',
        bpmOverride: null,
      }));
    } catch (err) {
      setAppError(`Failed to parse MIDI file: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const handleUploadSample = useCallback(async (file: File) => {
    setAppError(null);
    try {
      const peaks = await analyzeWaveformOnly(file);
      setSampleFileName(file.name);
      setSamplePeaks(peaks);
      setVisualSettings((prev) => ({ ...prev, waveformSource: 'sample' }));
    } catch (err) {
      setAppError(`Failed to load sample waveform: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const handleLoadDemo = useCallback(async () => {
    setAppError(null);
    setLoadingDemo(true);
    setAnalyzingMsg('Synthesizing 120 BPM demo beat...');
    try {
      const { beatFile: demoWav, midiData: demoMidi } = await generateDemoPack();
      const audioBuf = await decodeAudioFile(demoWav);
      const analysis = await analyzeAudioBuffer(audioBuf, demoWav.name, (_pct, label) => {
        setAnalyzingMsg(label);
      });
      setBeatFile(demoWav);
      setBeatAnalysis(analysis);
      setMidiData(demoMidi);
      setMidiSettings({
        ...DEFAULT_MIDI_SETTINGS,
        selectedTrack: 0,
        loopEnabled: true,
        loopBars: 4,
        visibleBars: 2,
      });
      setAnalyzingMsg(null);
      playerRef.current?.loadFile(demoWav);
      setIsPlaying(false);
      // Park preview right in the energetic drop at 9.0s so the monolith crest shines immediately!
      playerRef.current?.seek(9.0);
      setCurrentTime(9.0);
      setAutomation(createDropIntroAutomation(analysis.duration));
      setExportConfig((prev) => ({
        ...prev,
        exportStart: 0,
        exportEnd: 15,
        filename: 'monolith_demo_reel',
      }));
    } catch (err) {
      setAnalyzingMsg(null);
      setAppError(`Demo generation failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingDemo(false);
    }
  }, []);

  // Automation CRUD helpers
  const updateMaster = useCallback((patch: Partial<MasterFadeConfig>) => {
    setAutomation((prev) => ({ ...prev, master: { ...prev.master, ...patch } }));
  }, []);

  const addCue = useCallback(
    (moduleId: ModuleId) => {
      const start = Math.max(0, Math.min(durationSec - 1, currentTime));
      const end = Math.min(durationSec, start + 6);
      const cue = createNewCue(moduleId, start, end);
      setAutomation((prev) => ({
        ...prev,
        tracks: {
          ...prev.tracks,
          [moduleId]: [...prev.tracks[moduleId], cue],
        },
      }));
      setSelectedCue({ moduleId, cueId: cue.id });
    },
    [currentTime, durationSec]
  );

  const updateCue = useCallback(
    (moduleId: ModuleId, cueId: string, patch: Partial<ModuleCue>) => {
      setAutomation((prev) => ({
        ...prev,
        tracks: {
          ...prev.tracks,
          [moduleId]: prev.tracks[moduleId].map((c) => (c.id === cueId ? { ...c, ...patch } : c)),
        },
      }));
    },
    []
  );

  const deleteCue = useCallback((moduleId: ModuleId, cueId: string) => {
    setAutomation((prev) => ({
      ...prev,
      tracks: {
        ...prev.tracks,
        [moduleId]: prev.tracks[moduleId].filter((c) => c.id !== cueId),
      },
    }));
    setSelectedCue((sel) => (sel?.moduleId === moduleId && sel?.cueId === cueId ? null : sel));
  }, []);

  // Offline Export pipeline trigger
  const handleStartExport = useCallback(async () => {
    const comp = compositorRef.current;
    if (!comp || exportProgress.running || exportLockRef.current) return;
    setAppError(null);
    exportLockRef.current = true;
    playerRef.current?.pause();
    setIsPlaying(false);

    const abort = new AbortController();
    exportAbortRef.current = abort;

    try {
      const result = await runOfflineExport({
        compositor: comp,
        config: exportConfig,
        beatFile,
        baseRenderInput: {
          durationSec,
          exportStart: exportConfig.exportStart,
          exportEnd: exportConfig.exportEnd,
          envelopes: reactiveEnvelopes,
          waveformPeaks: activeWaveformPeaks,
          midiData,
          midiSettings,
          visualSettings,
          automation,
          estimatedBpm: beatAnalysis?.estimatedBpm ?? 120,
        },
        abortSignal: abort.signal,
        onProgress: (p) => setExportProgress(p),
      });

      if (result.phase === 'done') {
        refreshServer();
      }
    } finally {
      exportAbortRef.current = null;
      exportLockRef.current = false;
    }
  }, [
    exportProgress.running,
    exportConfig,
    beatFile,
    durationSec,
    reactiveEnvelopes,
    activeWaveformPeaks,
    midiData,
    midiSettings,
    visualSettings,
    automation,
    beatAnalysis,
    refreshServer,
  ]);

  const handleCancelExport = useCallback(() => {
    exportAbortRef.current?.abort();
  }, []);

  const handlePickExportFolder = useCallback(() => {
    setFolderModalOpen(true);
  }, []);

  const handleOpenExportsFolder = useCallback(async (filename?: string) => {
    try {
      await fetch('/api/exports/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(filename ? { filename } : {}),
          ...(exportConfig.outputDir ? { outputDir: exportConfig.outputDir } : {}),
        }),
      });
    } catch {
      // ignore
    }
  }, [exportConfig.outputDir]);

  const handleDetectBpmFromBeat = useCallback(() => {
    if (!beatAnalysis) return;
    const fromName = detectBpmFromFilename(beatAnalysis.fileName);
    if (fromName !== null) {
      setAppError(null);
      setBeatAnalysis((prev) => (prev ? { ...prev, estimatedBpm: fromName, bpmSource: 'filename' } : prev));
      setMidiSettings((prev) => ({ ...prev, bpmOverride: null }));
    } else {
      setAppError(`No BPM found in filename "${beatAnalysis.fileName}" — using audio estimate (${beatAnalysis.estimatedBpm} BPM).`);
      setMidiSettings((prev) => ({ ...prev, bpmOverride: null }));
    }
  }, [beatAnalysis]);

  const handleApplyPreset = useCallback((preset: PresetFile, sections: PresetSections) => {
    if (sections.visual && preset.visual) {
      setVisualSettings({
        ...DEFAULT_VISUAL_SETTINGS,
        ...preset.visual,
        bassGlow: {
          ...DEFAULT_VISUAL_SETTINGS.bassGlow,
          ...(preset.visual.bassGlow || {}),
        },
        filmGrain: {
          ...DEFAULT_VISUAL_SETTINGS.filmGrain,
          ...(preset.visual.filmGrain || {}),
        },
        dynamicCamera: {
          ...DEFAULT_VISUAL_SETTINGS.dynamicCamera,
          ...(preset.visual.dynamicCamera || {}),
        },
        reactiveFx: {
          ...DEFAULT_VISUAL_SETTINGS.reactiveFx,
          ...(preset.visual.reactiveFx || {}),
        },
      });
    }
    if (sections.midi && preset.midi) {
      setMidiSettings({ ...DEFAULT_MIDI_SETTINGS, ...preset.midi });
    }
    if (sections.automation && preset.automation) {
      setAutomation(preset.automation);
    }
    if (sections.exportConfig && preset.exportConfig) {
      setExportConfig((prev) => ({ ...prev, ...preset.exportConfig }));
    }
  }, []);

  const handleSeek = useCallback((t: number) => {
    const clamped = Math.max(0, Math.min(durationSec, t));
    playerRef.current?.seek(clamped);
    setCurrentTime(clamped);
  }, [durationSec]);

  const handleChangeBassGlow = useCallback((patch: Partial<BassGlowSettings>) => {
    setVisualSettings((prev) => ({
      ...prev,
      bassGlow: { ...prev.bassGlow, ...patch },
    }));
  }, []);

  const handleChangeFilmGrain = useCallback((patch: Partial<FilmGrainSettings>) => {
    setVisualSettings((prev) => ({
      ...prev,
      filmGrain: { ...prev.filmGrain, ...patch },
    }));
  }, []);

  const handleChangeCamera = useCallback((patch: Partial<DynamicCameraSettings>) => {
    setVisualSettings((prev) => ({
      ...prev,
      dynamicCamera: { ...prev.dynamicCamera, ...patch },
    }));
  }, []);

  const handleChangeReactiveFx = useCallback((patch: Partial<ReactiveFxSettings>) => {
    setVisualSettings((prev) => ({
      ...prev,
      reactiveFx: { ...prev.reactiveFx, ...patch },
    }));
  }, []);

  return (
    <div className="studio-shell">
      {/* Top Studio Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" />
          <span className="brand-title">MONOLITH // BEAT VISUALIZER</span>
          <span className="brand-sub">Swiss Cyber-Brutalist 9:16 Studio</span>
        </div>

        <div className="topbar-meta">
          {appError ? (
            <button
              type="button"
              className="status-pill"
              style={{ borderColor: '#ff4444', color: '#ff8c8c', cursor: 'pointer' }}
              onClick={() => setAppError(null)}
              title="Click to dismiss"
            >
              ERR: {appError.slice(0, 48)}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPresetModalOpen(true)}
            title="Create, save, export or import JSON presets"
          >
            <Layers size={11} />
            PRESETS
          </button>
          <div className="status-pill" title={serverHealth.ffmpegVersion ?? undefined}>
            <span className={`status-dot ${serverHealth.online && serverHealth.ffmpegAvailable ? 'ok' : 'err'}`} />
            {serverHealth.online
              ? serverHealth.ffmpegAvailable
                ? `FFMPEG READY (${serverHealth.ffmpegSource})`
                : 'FFMPEG MISSING'
              : 'SERVER OFFLINE'}
          </div>
          <div className="status-pill">
            <span>{beatAnalysis ? beatAnalysis.fileName : 'NO BEAT'}</span>
          </div>
        </div>
      </header>

      {/* Center Split-Screen Workspace */}
      <div className="workspace">
        <PreviewStage
          canvasRef={masterCanvasRef}
          showSafeZones={showSafeZones}
          onToggleSafeZones={() => setShowSafeZones((v) => !v)}
          bassTriggered={visualSettings.bassGlow.enabled && telemetry.bassTriggered}
          masterOpacity={telemetry.masterOpacity}
          midiOpacity={telemetry.midiOpacity}
          monolithOpacity={telemetry.monolithOpacity}
          waveformOpacity={telemetry.waveformOpacity}
          isExporting={exportProgress.running}
          zoom={previewZoom}
          onZoomChange={setPreviewZoom}
          onZoomStep={handleZoomStep}
          onZoomReset={handleZoomReset}
        />

        <aside className="inspector">
          <nav className="tab-bar">
            {(['files', 'visual', 'automation', 'export'] as InspectorTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`tab-btn ${activeTab === tab ? 'active' : ''}`}
                onClick={() => setActiveTab(tab)}
              >
                {tab}
              </button>
            ))}
          </nav>

          <div className="inspector-body">
            {activeTab === 'files' ? (
              <FilesTab
                beatFileName={beatFile?.name ?? null}
                beatAnalysis={beatAnalysis}
                analyzingMessage={analyzingMsg}
                sampleFileName={sampleFileName}
                midiData={midiData}
                midiSettings={midiSettings}
                visualSettings={visualSettings}
                onUploadBeat={loadBeatFile}
                onClearBeat={() => {
                  playerRef.current?.clear();
                  setBeatFile(null);
                  setBeatAnalysis(null);
                  setIsPlaying(false);
                  setCurrentTime(0);
                }}
                onUploadMidi={handleUploadMidi}
                onClearMidi={() => setMidiData(null)}
                onUploadSample={handleUploadSample}
                onClearSample={() => {
                  setSampleFileName(null);
                  setSamplePeaks(null);
                }}
                onLoadDemo={handleLoadDemo}
                loadingDemo={loadingDemo}
                onDetectBpmFromBeat={handleDetectBpmFromBeat}
                onChangeMidi={(patch) => setMidiSettings((prev) => ({ ...prev, ...patch }))}
                onChangeVisual={(patch) => setVisualSettings((prev) => ({ ...prev, ...patch }))}
              />
            ) : null}

            {activeTab === 'visual' ? (
              <VisualTab
                settings={visualSettings}
                bassPeakLive={telemetry.bassPeak}
                bassPeakRawLive={telemetry.bassPeakRaw}
                bassTriggeredLive={telemetry.bassTriggered}
                onChange={(patch) => setVisualSettings((prev) => ({ ...prev, ...patch }))}
                onChangeBassGlow={handleChangeBassGlow}
                onChangeFilmGrain={handleChangeFilmGrain}
                onChangeCamera={handleChangeCamera}
                onChangeReactiveFx={handleChangeReactiveFx}
              />
            ) : null}

            {activeTab === 'automation' ? (
              <AutomationTab
                automation={automation}
                durationSec={durationSec}
                selectedCue={selectedCue}
                onSelectCue={setSelectedCue}
                onUpdateMaster={updateMaster}
                onAddCue={addCue}
                onUpdateCue={updateCue}
                onDeleteCue={deleteCue}
                onApplyDefault={() => setAutomation(createDefaultAutomation(durationSec))}
                onApplyDropPreset={() => setAutomation(createDropIntroAutomation(durationSec))}
              />
            ) : null}

            {activeTab === 'export' ? (
              <ExportTab
                exportConfig={exportConfig}
                durationSec={durationSec}
                exportProgress={exportProgress}
                serverHealth={serverHealth}
                recentExports={recentExports}
                hasBeatFile={Boolean(beatFile)}
                pickingFolder={false}
                onChangeConfig={(patch) => setExportConfig((prev) => ({ ...prev, ...patch }))}
                onPickFolder={handlePickExportFolder}
                onResetFolder={() => {
                  setExportConfig((prev) => ({ ...prev, outputDir: '' }));
                  refreshServer('');
                }}
                onStartExport={handleStartExport}
                onCancelExport={handleCancelExport}
                onOpenExportsFolder={handleOpenExportsFolder}
                onOpenPresetModal={() => setPresetModalOpen(true)}
              />
            ) : null}
          </div>
        </aside>
      </div>

      {/* Bottom Dock: Transport + Interactive Timeline */}
      <section className="bottom-dock">
        <TransportBar
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={durationSec}
          loopEnabled={loopPreview}
          volume={volume}
          exportStart={exportConfig.exportStart}
          exportEnd={exportConfig.exportEnd}
          disabled={exportProgress.running}
          onTogglePlay={handleTogglePlay}
          onStop={() => {
            playerRef.current?.stop();
            setIsPlaying(false);
            setCurrentTime(loopPreview ? exportConfig.exportStart : 0);
          }}
          onToggleLoop={() => {
            setLoopPreview((prev) => {
              const next = !prev;
              if (next && (currentTime < exportConfig.exportStart || currentTime >= exportConfig.exportEnd)) {
                handleSeek(exportConfig.exportStart);
              }
              return next;
            });
          }}
          onChangeVolume={setVolume}
          onSetRangeIn={() => handleSetRangeIn()}
          onSetRangeOut={() => handleSetRangeOut()}
        />

        <TimelineEditor
          durationSec={durationSec}
          currentTime={currentTime}
          waveformOverview={beatAnalysis?.waveformOverview ?? null}
          automation={automation}
          exportStart={exportConfig.exportStart}
          exportEnd={exportConfig.exportEnd}
          selectedCue={selectedCue}
          onSeek={handleSeek}
          onSelectCue={setSelectedCue}
          onUpdateCue={updateCue}
          onAddCue={addCue}
        />
      </section>
      <FolderBrowserModal
        open={folderModalOpen}
        initialPath={exportConfig.outputDir}
        defaultExportsDir={serverHealth.exportsDir || ''}
        onSelect={(pickedPath) => {
          setExportConfig((prev) => ({ ...prev, outputDir: pickedPath }));
          refreshServer(pickedPath);
        }}
        onClose={() => setFolderModalOpen(false)}
      />

      <PresetModal
        open={presetModalOpen}
        onClose={() => setPresetModalOpen(false)}
        visual={visualSettings}
        midi={midiSettings}
        automation={automation}
        exportConfig={exportConfig}
        onApplyPreset={handleApplyPreset}
      />
    </div>
  );
};
