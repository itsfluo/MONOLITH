import { ANALYSIS_FPS, SPECTRUM_BANDS } from '../constants';
import type {
  AudioAnalysisData,
  BassGlowSettings,
  DynamicCameraSettings,
  ReactiveEnvelopes,
  ReactiveFxSettings,
  SampledAudioFrame,
} from '../types';

export const OSC_FRAME_SIZE = 128;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function percentile(values: Float32Array, p: number): number {
  if (values.length === 0) return 0;
  // Subsample large arrays for fast O(N log N) sorting
  const step = Math.max(1, Math.floor(values.length / 4096));
  const sample: number[] = [];
  for (let i = 0; i < values.length; i += step) {
    sample.push(values[i]);
  }
  sample.sort((a, b) => a - b);
  const idx = Math.min(sample.length - 1, Math.max(0, Math.floor((sample.length - 1) * p)));
  return sample[idx];
}

function normalizeArray(arr: Float32Array, pct = 0.99, minScale = 0.005): Float32Array {
  const ref = Math.max(percentile(arr, pct), minScale);
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = clamp01(arr[i] / ref);
  }
  return out;
}

// Inline radix-2 Cooley-Tukey FFT (real+imag in-place)
function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

function buildBandpassBranch(
  ctx: BaseAudioContext,
  source: AudioNode,
  lowHz: number,
  highHz: number
): AudioNode {
  // 2 cascaded HP + 2 cascaded LP -> crisp 24dB/oct band isolation
  const hp1 = ctx.createBiquadFilter();
  hp1.type = 'highpass';
  hp1.frequency.value = lowHz;
  hp1.Q.value = 0.707;

  const hp2 = ctx.createBiquadFilter();
  hp2.type = 'highpass';
  hp2.frequency.value = lowHz;
  hp2.Q.value = 0.707;

  const lp1 = ctx.createBiquadFilter();
  lp1.type = 'lowpass';
  lp1.frequency.value = Math.min(highHz, ctx.sampleRate * 0.48);
  lp1.Q.value = 0.707;

  const lp2 = ctx.createBiquadFilter();
  lp2.type = 'lowpass';
  lp2.frequency.value = Math.min(highHz, ctx.sampleRate * 0.48);
  lp2.Q.value = 0.707;

  source.connect(hp1);
  hp1.connect(hp2);
  hp2.connect(lp1);
  lp1.connect(lp2);
  return lp2;
}

function computeWaveformPeaks(mono: Float32Array, buckets: number): Float32Array {
  const peaks = new Float32Array(buckets);
  if (mono.length === 0 || buckets <= 0) return peaks;
  const blockSize = mono.length / buckets;
  let globalMax = 0.0001;
  for (let i = 0; i < buckets; i++) {
    const start = Math.floor(i * blockSize);
    const end = Math.min(mono.length, Math.max(start + 1, Math.floor((i + 1) * blockSize)));
    let maxAbs = 0;
    let sumSq = 0;
    for (let j = start; j < end; j++) {
      const s = mono[j];
      const a = Math.abs(s);
      if (a > maxAbs) maxAbs = a;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / (end - start));
    // Blend peak & RMS for sharp musical silhouette
    const val = maxAbs * 0.65 + rms * 0.55;
    peaks[i] = val;
    if (val > globalMax) globalMax = val;
  }
  const inv = 1 / globalMax;
  for (let i = 0; i < buckets; i++) {
    peaks[i] = clamp01(peaks[i] * inv);
  }
  return peaks;
}

/**
 * Extracts explicit BPM directly from producer audio filenames, e.g.:
 * "ABCDE 120bpm.mp3", "ABCDE120bpm.mp3", "beat.128.5bpm.wav", "bpm132_dark.mp3",
 * "Track_140_BPM.mp3", "Beat [138] Fmin.mp3", "Beat - 142 - Am.mp3"
 */
export function detectBpmFromFilename(fileName: string): number | null {
  if (!fileName) return null;
  const base = fileName.replace(/\.[^.]+$/, '');

  const parseNum = (raw: string): number | null => {
    const val = Number(raw.replace(',', '.'));
    if (Number.isFinite(val) && val >= 45 && val <= 240) {
      return Math.round(val * 100) / 100;
    }
    return null;
  };

  // 1. Number directly before "bpm" (allows glued text like "ABCDE120bpm" or "track.120,5 bpm")
  const mBefore = base.match(/(?<!\d)(\d{2,3}(?:[.,]\d{1,2})?)[\s_\-.]*bpm(?![a-zA-Z0-9])/i);
  if (mBefore) {
    const p = parseNum(mBefore[1]);
    if (p !== null) return p;
  }

  // 2. "bpm" directly before number (e.g. "bpm120", "trackBPM_136.5")
  const mAfter = base.match(/(?<![a-zA-Z])bpm[\s_\-.]*(\d{2,3}(?:[.,]\d{1,2})?)(?!\d)/i);
  if (mAfter) {
    const p = parseNum(mAfter[1]);
    if (p !== null) return p;
  }

  // 3. Relaxed number before "bpm" even if followed by more text (e.g. "120BPMmaster")
  const mBeforeLoose = base.match(/(?<!\d)(\d{2,3}(?:[.,]\d{1,2})?)[\s_\-.]*bpm/i);
  if (mBeforeLoose) {
    const p = parseNum(mBeforeLoose[1]);
    if (p !== null) return p;
  }

  // 4. Standalone bracketed BPM hint e.g. "[128]" or "(140)"
  const mBracket = base.match(/[\[(]\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*[\])]/);
  if (mBracket) {
    const val = parseNum(mBracket[1]);
    if (val !== null && val >= 60 && val <= 200) return val;
  }

  // 5. Delimited token e.g. "Beat - 128 - Fm" or "Beat_140_Trap" (ignores 4-digit years like 2025)
  const mToken = base.match(/(?:^|[\s_\-])(\d{2,3})(?=[\s_\-]|$)/g);
  if (mToken) {
    for (const rawTok of mToken) {
      const digits = rawTok.replace(/[^\d]/g, '');
      const val = Number(digits);
      if (val >= 65 && val <= 200) return val;
    }
  }

  return null;
}

function estimateBpm(subKickRaw: Float32Array, fps: number): number {
  // Compute positive onset flux
  const n = Math.min(subKickRaw.length, fps * 45);
  if (n < fps * 4) return 120;
  const flux = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    const diff = subKickRaw[i] - subKickRaw[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }
  // Search lags corresponding to 75..175 BPM with gentle perceptual weighting around 120 BPM
  const minLag = Math.floor((60 / 175) * fps);
  const maxLag = Math.ceil((60 / 75) * fps);
  let bestLag = Math.round((60 / 120) * fps);
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = 0; i < n - lag; i++) {
      score += flux[i] * flux[i + lag];
    }
    const candBpm = (60 * fps) / lag;
    const prior = Math.exp(-Math.pow((Math.log2(candBpm / 122)) / 0.55, 2));
    const weighted = score * (0.72 + 0.28 * prior);
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
    }
  }
  return Math.round(clampBpm((60 * fps) / bestLag));
}

function clampBpm(bpm: number): number {
  while (bpm < 78) bpm *= 2;
  while (bpm > 172) bpm /= 2;
  return bpm;
}

export async function decodeAudioFile(file: File | Blob): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tempCtx = new AudioCtx();
  try {
    return await tempCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await tempCtx.close().catch(() => undefined);
  }
}

export async function analyzeAudioBuffer(
  audioBuffer: AudioBuffer,
  fileName: string,
  onProgress?: (pct: number, label: string) => void
): Promise<AudioAnalysisData> {
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const duration = audioBuffer.duration;
  const frameCount = Math.max(1, Math.ceil(duration * ANALYSIS_FPS));

  onProgress?.(0.1, 'Downmixing PCM...');
  // Downmix to mono Float32Array
  const mono = new Float32Array(length);
  const channels = audioBuffer.numberOfChannels;
  for (let c = 0; c < channels; c++) {
    const ch = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      mono[i] += ch[i] / channels;
    }
  }

  // Single-pass 5-band deterministic filtering via OfflineAudioContext + ChannelMergerNode(5)
  onProgress?.(0.25, 'Filtering multi-band envelopes...');
  const offlineCtx = new OfflineAudioContext(5, length, sampleRate);
  const monoBuffer = offlineCtx.createBuffer(1, length, sampleRate);
  monoBuffer.getChannelData(0).set(mono);

  const src = offlineCtx.createBufferSource();
  src.buffer = monoBuffer;

  const merger = offlineCtx.createChannelMerger(5);
  buildBandpassBranch(offlineCtx, src, 20, 120).connect(merger, 0, 0); // subKick
  buildBandpassBranch(offlineCtx, src, 20, 100).connect(merger, 0, 1); // bassPeak
  buildBandpassBranch(offlineCtx, src, 120, 350).connect(merger, 0, 2); // bassLowMid
  buildBandpassBranch(offlineCtx, src, 350, 8000).connect(merger, 0, 3); // midHigh
  buildBandpassBranch(offlineCtx, src, 1500, 4500).connect(merger, 0, 4); // snareTransient band
  merger.connect(offlineCtx.destination);
  src.start(0);

  const filtered = await offlineCtx.startRendering();
  const subBuf = filtered.getChannelData(0);
  const bassPeakBuf = filtered.getChannelData(1);
  const lowMidBuf = filtered.getChannelData(2);
  const midHighBuf = filtered.getChannelData(3);
  const snareBuf = filtered.getChannelData(4);

  onProgress?.(0.6, 'Extracting 60fps envelopes & transients...');
  const subRawUnnorm = new Float32Array(frameCount);
  const bassPeakUnnorm = new Float32Array(frameCount);
  const lowMidUnnorm = new Float32Array(frameCount);
  const midHighUnnorm = new Float32Array(frameCount);
  const snareUnnorm = new Float32Array(frameCount);

  const hop = sampleRate / ANALYSIS_FPS;
  for (let f = 0; f < frameCount; f++) {
    const start = Math.floor(f * hop);
    const end = Math.min(length, Math.max(start + 1, Math.floor((f + 1) * hop)));
    const count = end - start;
    let sSq = 0;
    let bSq = 0;
    let bPeak = 0;
    let lSq = 0;
    let mSq = 0;
    let snSq = 0;
    let snPeak = 0;
    for (let i = start; i < end; i++) {
      const sv = subBuf[i];
      const bv = bassPeakBuf[i];
      const ba = Math.abs(bv);
      const lv = lowMidBuf[i];
      const mv = midHighBuf[i];
      const snv = snareBuf[i];
      const sna = Math.abs(snv);
      sSq += sv * sv;
      bSq += bv * bv;
      if (ba > bPeak) bPeak = ba;
      lSq += lv * lv;
      mSq += mv * mv;
      snSq += snv * snv;
      if (sna > snPeak) snPeak = sna;
    }
    subRawUnnorm[f] = Math.sqrt(sSq / count);
    const bRms = Math.sqrt(bSq / count);
    bassPeakUnnorm[f] = bPeak * 0.62 + bRms * 0.38;
    lowMidUnnorm[f] = Math.sqrt(lSq / count);
    midHighUnnorm[f] = Math.sqrt(mSq / count);
    snareUnnorm[f] = snPeak * 0.65 + Math.sqrt(snSq / count) * 0.35;
  }

  const subKickRaw = normalizeArray(subRawUnnorm, 0.99, 0.01);
  const bassPeakRaw = normalizeArray(bassPeakUnnorm, 0.992, 0.01);
  const bassLowMidRaw = normalizeArray(lowMidUnnorm, 0.985, 0.008);
  const midHighRaw = normalizeArray(midHighUnnorm, 0.985, 0.006);
  const snareRaw = normalizeArray(snareUnnorm, 0.992, 0.008);

  // Rolling average transient extraction (isolates sharp hits from compressed/sustained 808s)
  const bassAvgWin = Math.max(4, Math.round(ANALYSIS_FPS * 0.35)); // ~0.35s rolling window
  const bassTransUnnorm = new Float32Array(frameCount);
  let bRollSum = 0;
  for (let i = 0; i < frameCount; i++) {
    bRollSum += subKickRaw[i];
    if (i >= bassAvgWin) bRollSum -= subKickRaw[i - bassAvgWin];
    const winLen = Math.min(i + 1, bassAvgWin);
    const rollingAvg = bRollSum / winLen;
    bassTransUnnorm[i] = Math.max(0, subKickRaw[i] - rollingAvg * 0.92);
  }
  const bassTransientRaw = normalizeArray(bassTransUnnorm, 0.99, 0.008);

  const snareAvgWin = Math.max(4, Math.round(ANALYSIS_FPS * 0.25)); // ~0.25s rolling window
  const snareTransUnnorm = new Float32Array(frameCount);
  let sRollSum = 0;
  for (let i = 0; i < frameCount; i++) {
    sRollSum += snareRaw[i];
    if (i >= snareAvgWin) sRollSum -= snareRaw[i - snareAvgWin];
    const winLen = Math.min(i + 1, snareAvgWin);
    const rollingAvg = sRollSum / winLen;
    snareTransUnnorm[i] = Math.max(0, snareRaw[i] - rollingAvg * 0.95);
  }
  const snareTransientRaw = normalizeArray(snareTransUnnorm, 0.992, 0.008);

  // Compact time-domain oscilloscope snapshot (128 Int8 samples per 60fps frame)
  const oscSamples = new Int8Array(frameCount * OSC_FRAME_SIZE);
  const oscWindowSamples = Math.max(OSC_FRAME_SIZE, Math.round(sampleRate * 0.022)); // ~22ms scope trace
  let oscGlobalMax = 0.001;
  for (let i = 0; i < length; i += 8) {
    const a = Math.abs(mono[i]);
    if (a > oscGlobalMax) oscGlobalMax = a;
  }
  const oscInv = 126 / Math.max(0.05, oscGlobalMax * 0.92);
  for (let f = 0; f < frameCount; f++) {
    const center = Math.floor((f + 0.5) * hop);
    const wStart = center - (oscWindowSamples >> 1);
    const row = f * OSC_FRAME_SIZE;
    for (let k = 0; k < OSC_FRAME_SIZE; k++) {
      const sIdx = wStart + Math.floor((k / OSC_FRAME_SIZE) * oscWindowSamples);
      const val = sIdx >= 0 && sIdx < length ? mono[sIdx] * oscInv : 0;
      oscSamples[row + k] = Math.max(-127, Math.min(127, Math.round(val)));
    }
  }

  // Deterministic 32-band logarithmic-spaced FFT spectrum (2048pt + fractional interp in sub/bass)
  onProgress?.(0.78, 'Computing logarithmic FFT spectrum...');
  const fftSize = 2048;
  const halfFft = fftSize >> 1;
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const minFreq = 24;
  const maxFreq = Math.min(12000, sampleRate * 0.45);
  const bandSpecs: Array<{ b0: number; b1: number; fCenterBin: number; interp: boolean }> = [];
  for (let b = 0; b < SPECTRUM_BANDS; b++) {
    const f0 = minFreq * Math.pow(maxFreq / minFreq, b / SPECTRUM_BANDS);
    const f1 = minFreq * Math.pow(maxFreq / minFreq, (b + 1) / SPECTRUM_BANDS);
    const fc = Math.sqrt(f0 * f1);
    const fb0 = (f0 * fftSize) / sampleRate;
    const fb1 = (f1 * fftSize) / sampleRate;
    const fCenterBin = Math.max(0.5, Math.min(halfFft - 1.01, (fc * fftSize) / sampleRate));
    if (fb1 - fb0 <= 1.25) {
      bandSpecs.push({ b0: 0, b1: 0, fCenterBin, interp: true });
    } else {
      const b0 = Math.max(1, Math.min(halfFft - 1, Math.floor(fb0)));
      const b1 = Math.max(b0 + 1, Math.min(halfFft, Math.ceil(fb1)));
      bandSpecs.push({ b0, b1, fCenterBin, interp: false });
    }
  }

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const magBins = new Float32Array(halfFft);
  const spectrumBands = new Float32Array(frameCount * SPECTRUM_BANDS);
  const normDiv = fftSize * 0.25;

  // Frame stride FFT extraction
  for (let f = 0; f < frameCount; f++) {
    const center = Math.floor((f + 0.5) * hop);
    const start = center - halfFft;
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      re[i] = idx >= 0 && idx < length ? mono[idx] * hann[i] : 0;
      im[i] = 0;
    }
    fftInPlace(re, im);

    for (let k = 0; k < halfFft; k++) {
      magBins[k] = Math.hypot(re[k], im[k]) / normDiv;
    }

    const rowOffset = f * SPECTRUM_BANDS;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const spec = bandSpecs[b];
      let energy = 0;
      if (spec.interp) {
        const k0 = Math.floor(spec.fCenterBin);
        const k1 = Math.min(halfFft - 1, k0 + 1);
        const frac = spec.fCenterBin - k0;
        energy = magBins[k0] + (magBins[k1] - magBins[k0]) * frac;
      } else {
        // Parseval band RMS energy (sqrt of sum of squared bin magnitudes):
        // prevents wide high-frequency log bands from diluting claps, synths, and hats by 1/N
        let sumSq = 0;
        for (let k = spec.b0; k < spec.b1; k++) {
          const m = magBins[k];
          sumSq += m * m;
        }
        energy = Math.sqrt(sumSq);
      }
      // Remove previous crude tilt here; balanced per-band RMS normalization + shader +0->+10dB tilt handles it accurately
      spectrumBands[rowOffset + b] = energy;
    }
  }

  // Hybrid per-band RMS normalization (geometric blend alpha=0.55):
  // keeps silence/dead bands flat while giving mid/high harmonics, claps, and hats clear visual height
  const bandCol = new Float32Array(frameCount);
  const bandP99 = new Float32Array(SPECTRUM_BANDS);
  let globalP99 = 0.005;
  for (let b = 0; b < SPECTRUM_BANDS; b++) {
    for (let f = 0; f < frameCount; f++) {
      bandCol[f] = spectrumBands[f * SPECTRUM_BANDS + b];
    }
    const p = percentile(bandCol, 0.99);
    bandP99[b] = p;
    if (p > globalP99) globalP99 = p;
  }
  const safeBandFloor = Math.max(globalP99 * 0.02, 0.0005);
  const bandRef = new Float32Array(SPECTRUM_BANDS);
  const alpha = 0.55;
  for (let b = 0; b < SPECTRUM_BANDS; b++) {
    const clampedP = Math.max(bandP99[b], safeBandFloor);
    bandRef[b] = Math.pow(clampedP, alpha) * Math.pow(globalP99, 1 - alpha);
  }
  for (let f = 0; f < frameCount; f++) {
    const rowOffset = f * SPECTRUM_BANDS;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      spectrumBands[rowOffset + b] = clamp01(spectrumBands[rowOffset + b] / bandRef[b]);
    }
  }

  onProgress?.(0.92, 'Building waveform peaks...');
  const waveformOverview = computeWaveformPeaks(mono, 1200);
  const waveformHighRes = computeWaveformPeaks(mono, 4096);
  const nameBpm = detectBpmFromFilename(fileName);
  const estimatedBpm = nameBpm ?? estimateBpm(subKickRaw, ANALYSIS_FPS);
  const bpmSource: 'filename' | 'audio' = nameBpm !== null ? 'filename' : 'audio';

  onProgress?.(1, 'Analysis ready');
  return {
    fileName,
    duration,
    sampleRate,
    analysisFps: ANALYSIS_FPS,
    frameCount,
    estimatedBpm,
    bpmSource,
    subKickRaw,
    bassPeakRaw,
    bassTransientRaw,
    snareRaw,
    snareTransientRaw,
    bassLowMidRaw,
    midHighRaw,
    spectrumBands,
    spectrumBandCount: SPECTRUM_BANDS,
    oscSamples,
    oscFrameSize: OSC_FRAME_SIZE,
    waveformOverview,
    waveformHighRes,
  };
}

export async function analyzeWaveformOnly(file: File | Blob): Promise<Float32Array> {
  const buf = await decodeAudioFile(file);
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < buf.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
  }
  return computeWaveformPeaks(mono, 4096);
}

/**
 * Deterministic forward pass computing attack/release smoothed envelopes,
 * sharp transients, elastic FOV punch, micro snare shake, and RGBShift impulse.
 * Identical in live preview and offline 60fps export.
 */
export function computeReactiveEnvelopes(
  analysis: AudioAnalysisData,
  smoothing: number,
  bassGlow: BassGlowSettings,
  dynamicCamera: DynamicCameraSettings,
  _reactiveFx: ReactiveFxSettings
): ReactiveEnvelopes {
  const n = analysis.frameCount;
  const dt = 1 / analysis.analysisFps;
  const smooth = clamp01(smoothing);

  const subKick = new Float32Array(n);
  const bassTransient = new Float32Array(n);
  const snareTransient = new Float32Array(n);
  const bassPeak = new Float32Array(n);
  const bassTriggered = new Uint8Array(n);
  const fovPunch = new Float32Array(n);
  const shakeX = new Float32Array(n);
  const shakeY = new Float32Array(n);
  const rgbShift = new Float32Array(n);
  const bassLowMid = new Float32Array(n);
  const midHigh = new Float32Array(n);
  const bands = analysis.spectrumBandCount;
  const spectrum = new Float32Array(n * bands);

  const subAtk = 1 - Math.exp(-dt / 0.014);
  const subRel = 1 - Math.exp(-dt / (0.065 + smooth * 0.18));
  const btAtk = 1 - Math.exp(-dt / 0.008);
  const btRel = 1 - Math.exp(-dt / (0.095 + smooth * 0.12));
  const snAtk = 1 - Math.exp(-dt / 0.006);
  const snRel = 1 - Math.exp(-dt / 0.075);
  const lowAtk = 1 - Math.exp(-dt / 0.038);
  const lowRel = 1 - Math.exp(-dt / (0.12 + smooth * 0.34));
  const midAtk = 1 - Math.exp(-dt / 0.025);
  const midRel = 1 - Math.exp(-dt / (0.085 + smooth * 0.25));
  const specAtk = 1 - Math.exp(-dt / 0.018);
  const specRel = 1 - Math.exp(-dt / (0.08 + smooth * 0.20));

  const glowAttackSec = Math.max(0.005, Math.min(0.03, bassGlow.attackMs / 1000));
  const glowReleaseSec = Math.max(0.05, Math.min(0.8, bassGlow.releaseMs / 1000));
  const bpAtk = 1 - Math.exp(-dt / glowAttackSec);
  const bpRel = 1 - Math.exp(-dt / glowReleaseSec);
  const threshold = clamp01(bassGlow.threshold);

  // Rapid chromatic aberration impulse (~90ms decay)
  const rgbRel = 1 - Math.exp(-dt / 0.09);

  // Deterministic elastic spring state for FOV Kick Punch (~150ms return)
  let fovPos = 0;
  let fovVel = 0;
  const fovThresh = clamp01(dynamicCamera.fovPunchThreshold);
  const omega = 22.0; // spring stiffness -> snappy ~150ms elastic return
  const zeta = 0.72; // slight underdamped elastic bounce

  // Deterministic micro snare shake counter (2-3 frames)
  let shakeFramesLeft = 0;
  let shakeAmp = 0;
  let shakeSeed = 0x1a2b3c4d;
  const nextRand = () => {
    shakeSeed = (shakeSeed * 1664525 + 1013904223) >>> 0;
    return (shakeSeed / 0xffffffff) * 2 - 1;
  };

  let sState = 0;
  let btState = 0;
  let snState = 0;
  let bState = 0;
  let lState = 0;
  let mState = 0;
  let rgbState = 0;
  const specState = new Float32Array(bands);

  for (let i = 0; i < n; i++) {
    const sRaw = analysis.subKickRaw[i];
    sState += (sRaw - sState) * (sRaw > sState ? subAtk : subRel);
    subKick[i] = sState;

    const btRaw = analysis.bassTransientRaw[i];
    btState += (btRaw - btState) * (btRaw > btState ? btAtk : btRel);
    bassTransient[i] = btState;

    const snRaw = analysis.snareTransientRaw[i];
    snState += (snRaw - snState) * (snRaw > snState ? snAtk : snRel);
    snareTransient[i] = snState;

    const lRaw = analysis.bassLowMidRaw[i];
    lState += (lRaw - lState) * (lRaw > lState ? lowAtk : lowRel);
    bassLowMid[i] = lState;

    const mRaw = analysis.midHighRaw[i];
    mState += (mRaw - mState) * (mRaw > mState ? midAtk : midRel);
    midHigh[i] = mState;

    // 20-100Hz peak detector with configurable threshold & soft knee
    const bRaw = analysis.bassPeakRaw[i];
    const over = bRaw >= threshold;
    bassTriggered[i] = over ? 1 : 0;
    const prevRaw = i > 0 ? analysis.bassPeakRaw[i - 1] : 0;
    const transient = Math.max(0, bRaw - prevRaw) * 1.4;
    let bTarget = 0;
    if (over) {
      const baseExcess = (bRaw - threshold * 0.72) / Math.max(0.16, 1 - threshold * 0.72);
      bTarget = clamp01(baseExcess * 0.85 + transient * 0.55);
    }
    bState += (bTarget - bState) * (bTarget > bState ? bpAtk : bpRel);
    bassPeak[i] = bState;

    // Elastic FOV Kick Punch triggered on strong bass transients above threshold
    const prevBt = i > 0 ? analysis.bassTransientRaw[i - 1] : 0;
    if (btRaw > fovThresh && btRaw - prevBt > 0.08) {
      const punchStrength = clamp01((btRaw - fovThresh * 0.6) / Math.max(0.2, 1 - fovThresh * 0.6));
      fovPos = Math.max(fovPos, punchStrength);
      fovVel = Math.max(fovVel, punchStrength * 2.5);
    }
    const accel = -omega * omega * fovPos - 2 * zeta * omega * fovVel;
    fovVel += accel * dt;
    fovPos += fovVel * dt;
    if (fovPos < -0.15) fovPos = -0.15;
    if (fovPos > 1.25) fovPos = 1.25;
    fovPunch[i] = Math.max(0, fovPos);

    // Deterministic Micro Camera Shake on snareTransient (2-3 frames)
    const prevSn = i > 0 ? analysis.snareTransientRaw[i - 1] : 0;
    if (snRaw > 0.42 && snRaw - prevSn > 0.14) {
      shakeFramesLeft = 3;
      shakeAmp = clamp01((snRaw - 0.35) / 0.65);
    }
    if (shakeFramesLeft > 0) {
      const decay = shakeFramesLeft / 3;
      shakeX[i] = nextRand() * shakeAmp * decay;
      shakeY[i] = nextRand() * shakeAmp * decay;
      shakeFramesLeft -= 1;
    } else {
      shakeX[i] = 0;
      shakeY[i] = 0;
    }

    // Chromatic Aberration impulse on strong kick/snare transients (0 at rest, rapid ~90ms decay)
    const fxRaw = Math.max(btRaw, snRaw * 0.92);
    const fxTarget = fxRaw > 0.45 ? clamp01((fxRaw - 0.42) / 0.58) : 0;
    rgbState += (fxTarget - rgbState) * (fxTarget > rgbState ? 0.85 : rgbRel);
    rgbShift[i] = rgbState;

    const offset = i * bands;
    for (let b = 0; b < bands; b++) {
      const v = analysis.spectrumBands[offset + b];
      specState[b] += (v - specState[b]) * (v > specState[b] ? specAtk : specRel);
      spectrum[offset + b] = specState[b];
    }
  }

  return {
    analysisFps: analysis.analysisFps,
    frameCount: n,
    spectrumBandCount: bands,
    oscSamples: analysis.oscSamples,
    oscFrameSize: analysis.oscFrameSize,
    subKick,
    bassTransient,
    snareTransient,
    bassPeak,
    bassPeakRaw: analysis.bassPeakRaw,
    bassTriggered,
    fovPunch,
    shakeX,
    shakeY,
    rgbShift,
    bassLowMid,
    midHigh,
    spectrum,
  };
}

const ZERO_SPECTRUM = new Float32Array(SPECTRUM_BANDS);

export function sampleEnvelopesAt(
  envelopes: ReactiveEnvelopes | null,
  timeSec: number,
  outSpectrum?: Float32Array
): SampledAudioFrame {
  const specOut = outSpectrum ?? new Float32Array(SPECTRUM_BANDS);
  if (!envelopes || envelopes.frameCount === 0) {
    specOut.set(ZERO_SPECTRUM);
    return {
      subKick: 0,
      bassTransient: 0,
      snareTransient: 0,
      bassPeak: 0,
      bassPeakRaw: 0,
      bassTriggered: false,
      fovPunch: 0,
      shakeX: 0,
      shakeY: 0,
      rgbShift: 0,
      bassLowMid: 0,
      midHigh: 0,
      spectrum: specOut,
    };
  }

  const pos = Math.max(0, Math.min(envelopes.frameCount - 1, timeSec * envelopes.analysisFps));
  const i0 = Math.floor(pos);
  const i1 = Math.min(envelopes.frameCount - 1, i0 + 1);
  const frac = pos - i0;

  const bands = envelopes.spectrumBandCount;
  const o0 = i0 * bands;
  const o1 = i1 * bands;
  for (let b = 0; b < bands; b++) {
    specOut[b] = envelopes.spectrum[o0 + b] + (envelopes.spectrum[o1 + b] - envelopes.spectrum[o0 + b]) * frac;
  }

  const lerpArr = (arr: Float32Array) => arr[i0] + (arr[i1] - arr[i0]) * frac;

  return {
    subKick: lerpArr(envelopes.subKick),
    bassTransient: lerpArr(envelopes.bassTransient),
    snareTransient: lerpArr(envelopes.snareTransient),
    bassPeak: lerpArr(envelopes.bassPeak),
    bassPeakRaw: lerpArr(envelopes.bassPeakRaw),
    bassTriggered: envelopes.bassTriggered[i0] === 1 || envelopes.bassTriggered[i1] === 1,
    fovPunch: lerpArr(envelopes.fovPunch),
    shakeX: envelopes.shakeX[i0], // keep crisp per-frame step for snappy micro-shake
    shakeY: envelopes.shakeY[i0],
    rgbShift: lerpArr(envelopes.rgbShift),
    bassLowMid: lerpArr(envelopes.bassLowMid),
    midHigh: lerpArr(envelopes.midHigh),
    spectrum: specOut,
  };
}

/**
 * Deterministically samples the 128-point time-domain oscilloscope snapshot at exact `timeSec`.
 */
export function sampleOscilloscopeAt(
  envelopes: ReactiveEnvelopes | null,
  timeSec: number,
  outBuf: Float32Array
): void {
  const n = outBuf.length;
  if (!envelopes || envelopes.frameCount === 0 || envelopes.oscFrameSize === 0) {
    outBuf.fill(0);
    return;
  }
  const pos = Math.max(0, Math.min(envelopes.frameCount - 1, timeSec * envelopes.analysisFps));
  const i0 = Math.floor(pos);
  const i1 = Math.min(envelopes.frameCount - 1, i0 + 1);
  const frac = pos - i0;
  const sz = envelopes.oscFrameSize;
  const row0 = i0 * sz;
  const row1 = i1 * sz;
  for (let k = 0; k < n; k++) {
    const srcIdx = Math.min(sz - 1, Math.floor((k / n) * sz));
    const v0 = envelopes.oscSamples[row0 + srcIdx] / 127;
    const v1 = envelopes.oscSamples[row1 + srcIdx] / 127;
    outBuf[k] = v0 + (v1 - v0) * frac;
  }
}
