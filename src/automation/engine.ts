import type {
  AutomationConfig,
  AutomationEvalResult,
  EasingType,
  ModuleCue,
  ModuleEvalState,
  ModuleId,
} from '../types';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function applyEasing(t: number, easing: EasingType): number {
  const x = clamp01(t);
  switch (easing) {
    case 'easeInOutCubic':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'exponential':
      if (x === 0) return 0;
      if (x === 1) return 1;
      return x < 0.5
        ? Math.pow(2, 20 * x - 10) / 2
        : (2 - Math.pow(2, -20 * x + 10)) / 2;
    case 'linear':
    default:
      return x;
  }
}

export function evaluateCue(cue: ModuleCue, timeSec: number): ModuleEvalState {
  if (timeSec < cue.inTime || timeSec > cue.outTime) {
    return { opacity: 0, scale: cue.style === 'opacityScaleSlide' ? 0.94 : 1, offsetY: cue.style === 'opacityScaleSlide' ? 20 : 0, easedVisibility: 0 };
  }

  let fadeIn = 1;
  if (cue.fadeInDuration > 0.001) {
    fadeIn = clamp01((timeSec - cue.inTime) / cue.fadeInDuration);
  }
  let fadeOut = 1;
  if (cue.fadeOutDuration > 0.001) {
    fadeOut = clamp01((cue.outTime - timeSec) / cue.fadeOutDuration);
  }

  const raw = Math.min(fadeIn, fadeOut);
  const eased = applyEasing(raw, cue.easing);
  if (cue.style === 'opacityScaleSlide') {
    return {
      opacity: eased,
      scale: 0.94 + eased * 0.06,
      offsetY: (1 - eased) * 22,
      easedVisibility: eased,
    };
  }
  return {
    opacity: eased,
    scale: 1,
    offsetY: 0,
    easedVisibility: eased,
  };
}

function evaluateModuleTrack(cues: ModuleCue[], timeSec: number): ModuleEvalState {
  if (!cues || cues.length === 0) {
    return { opacity: 0, scale: 1, offsetY: 0, easedVisibility: 0 };
  }
  let best: ModuleEvalState = { opacity: 0, scale: 1, offsetY: 0, easedVisibility: 0 };
  for (const cue of cues) {
    const s = evaluateCue(cue, timeSec);
    if (s.opacity >= best.opacity) {
      best = s;
    }
  }
  return best;
}

/**
 * Pure deterministic evaluator controlling ONLY visual visibility/transforms.
 * Audio playback and export audio muxing are never affected.
 */
export function evaluateAutomation(
  config: AutomationConfig,
  timeSec: number
): AutomationEvalResult {
  let masterOpacity = 1;
  if (config.master.enabled) {
    const { fadeInStart, fadeInDuration, fadeOutStart, fadeOutDuration, easing } = config.master;
    let mIn = 1;
    if (fadeInDuration > 0.001) {
      mIn = clamp01((timeSec - fadeInStart) / fadeInDuration);
    } else if (timeSec < fadeInStart) {
      mIn = 0;
    }
    let mOut = 1;
    if (fadeOutDuration > 0.001) {
      mOut = clamp01((fadeOutStart + fadeOutDuration - timeSec) / fadeOutDuration);
    } else if (timeSec > fadeOutStart) {
      mOut = 0;
    }
    masterOpacity = applyEasing(Math.min(mIn, mOut), easing);
  }

  const midi = evaluateModuleTrack(config.tracks.midi, timeSec);
  const monolith = evaluateModuleTrack(config.tracks.monolith, timeSec);
  const waveform = evaluateModuleTrack(config.tracks.waveform, timeSec);

  return { masterOpacity, midi, monolith, waveform };
}

export function createNewCue(moduleId: ModuleId, inTime: number, duration: number): ModuleCue {
  const safeIn = Math.max(0, Number(inTime.toFixed(2)));
  const safeOut = Math.max(safeIn + 0.5, Number(duration.toFixed(2)));
  const span = safeOut - safeIn;
  const fade = Math.min(1.0, Number((span * 0.2).toFixed(2)));
  return {
    id: `${moduleId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    inTime: safeIn,
    fadeInDuration: Math.max(0.1, fade),
    outTime: safeOut,
    fadeOutDuration: Math.max(0.1, fade),
    easing: 'easeInOutCubic',
    style: moduleId === 'monolith' ? 'opacityScaleSlide' : 'opacity',
  };
}
