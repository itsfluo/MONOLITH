import type { MidiData, MidiNoteItem } from '../types';
import { midiNumberToName } from '../midi/parser';

/**
 * Generates a real 30-second, 120 BPM dark electronic/trap demo beat (.wav File)
 * with punchy 20-100Hz sub-kicks/808s starting hard at 8.0s (Bar 5 drop),
 * plus a matching multi-track MIDI pattern for instant visual preview & export testing.
 */
function encodeWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = Array.from({ length: numChannels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export async function generateDemoPack(): Promise<{ beatFile: File; midiData: MidiData }> {
  const bpm = 120;
  const beatDur = 60 / bpm; // 0.5s
  const duration = 30.0; // 15 bars exact at 120 BPM (drop hits right at 8.0s!)
  const sampleRate = 44100;
  const totalSamples = Math.floor(duration * sampleRate);

  const ctx = new OfflineAudioContext(2, totalSamples, sampleRate);

  // Noise buffer for hats / clap
  const noiseLen = Math.floor(sampleRate * 0.6);
  const noiseBuf = ctx.createBuffer(1, noiseLen, sampleRate);
  const noiseData = noiseBuf.getChannelData(0);
  let seed = 42197;
  for (let i = 0; i < noiseLen; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    noiseData[i] = (seed / 0xffffffff) * 2 - 1;
  }

  const master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);

  const kick = (t: number, gainPeak = 0.95) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.065);
    osc.frequency.exponentialRampToValueAtTime(36, t + 0.32);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gainPeak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);

    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + 0.4);
  };

  const sub808 = (t: number, midi: number, dur: number, amp = 0.52) => {
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'triangle';
    const f = midiToFreq(midi);
    osc.frequency.setValueAtTime(f, t);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(180, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.04);
  };

  const clap = (t: number, amp = 0.28) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1750;
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(t);
    src.stop(t + 0.18);
  };

  const hat = (t: number, amp = 0.08, open = false) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (open ? 0.14 : 0.042));
    src.connect(hp);
    hp.connect(g);
    g.connect(master);
    src.start(t);
    src.stop(t + (open ? 0.16 : 0.05));
  };

  const pluck = (t: number, midi: number, dur: number, amp = 0.13) => {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(midiToFreq(midi), t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3400, t);
    filter.frequency.exponentialRampToValueAtTime(480, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  };

  // 4-bar minor motif (F minor): Fm - Db - Bbm - C7
  const arpPattern: Array<[number, number, number]> = [
    // [beatOffset, midi, durationBeats]
    [0.0, 65, 0.42], [0.5, 68, 0.42], [1.0, 72, 0.42], [1.5, 68, 0.42],
    [2.0, 77, 0.72], [3.0, 75, 0.42], [3.5, 72, 0.42],
    [4.0, 61, 0.42], [4.5, 65, 0.42], [5.0, 68, 0.42], [5.5, 73, 0.42],
    [6.0, 72, 0.72], [7.0, 68, 0.42], [7.5, 65, 0.42],
    [8.0, 58, 0.42], [8.5, 61, 0.42], [9.0, 65, 0.42], [9.5, 70, 0.42],
    [10.0, 73, 0.72], [11.0, 72, 0.42], [11.5, 68, 0.42],
    [12.0, 60, 0.42], [12.5, 64, 0.42], [13.0, 67, 0.42], [13.5, 70, 0.42],
    [14.0, 72, 0.72], [15.0, 75, 0.42], [15.5, 76, 0.42],
  ];

  const chordPattern: Array<[number, number[], number]> = [
    [0, [53, 56, 60], 3.8],
    [4, [49, 53, 56], 3.8],
    [8, [46, 49, 53], 3.8],
    [12, [48, 52, 55], 3.8],
  ];

  const bassRoots = [29, 25, 34, 36]; // F1, Db1, Bb1, C2

  const totalBars = 15; // 30.0s
  for (let bar = 0; bar < totalBars; bar++) {
    const barStart = bar * 4 * beatDur;
    const isIntro = bar < 4; // 0..8s
    const isDrop = bar >= 4 && bar < 13; // 8..26s
    const isOutro = bar >= 13; // 26..30s

    // Subtle atmospheric pad / arp
    const localBar = bar % 4;
    for (const [bOff, note, dBeats] of arpPattern) {
      if (bOff >= localBar * 4 && bOff < (localBar + 1) * 4) {
        const t = barStart + (bOff - localBar * 4) * beatDur;
        if (t < duration - 0.1) {
          pluck(t, note, dBeats * beatDur, isIntro ? 0.08 : isOutro ? 0.07 : 0.13);
        }
      }
    }

    // Filtered hats
    for (let s = 0; s < 8; s++) {
      const t = barStart + s * (beatDur * 0.5);
      if (t >= duration) continue;
      if (isIntro && bar >= 2 && s % 2 === 0) hat(t, 0.045, false);
      if (isDrop) hat(t, s % 2 === 1 ? 0.095 : 0.055, s === 7 && bar % 2 === 1);
      if (isOutro && s % 2 === 0) hat(t, 0.04, false);
    }

    if (isDrop) {
      // Heavy kick pattern (punchy hits driving subKick & bassPeak glow)
      kick(barStart + 0.0, 0.96);
      kick(barStart + beatDur * 1.5, 0.85);
      kick(barStart + beatDur * 2.5, 0.92);
      if (bar % 2 === 1) kick(barStart + beatDur * 3.5, 0.72);

      // 808 sub under bar root
      const root = bassRoots[localBar];
      sub808(barStart + 0.0, root, beatDur * 1.4, 0.45);
      sub808(barStart + beatDur * 2.5, root, beatDur * 1.2, 0.38);

      // Crisp clap on 2 & 4
      clap(barStart + beatDur * 1.0, 0.25);
      clap(barStart + beatDur * 3.0, 0.28);
    } else if (bar === 3) {
      // Subtle riser kick build before drop at 8.0s
      kick(barStart + beatDur * 2.0, 0.5);
      kick(barStart + beatDur * 3.0, 0.65);
      clap(barStart + beatDur * 3.5, 0.18);
    } else if (isOutro) {
      // Audio continues cleanly without fading out! (Only sparser beat)
      kick(barStart + 0.0, 0.78);
      clap(barStart + beatDur * 2.0, 0.2);
    }
  }

  const rendered = await ctx.startRendering();
  const wavBlob = encodeWav(rendered);
  const beatFile = new File([wavBlob], 'MONOLITH_Demo_120BPM.wav', { type: 'audio/wav' });

  // Build matching 4-bar MIDI loop (2 tracks: Lead Arp + Chords)
  const leadNotes: MidiNoteItem[] = arpPattern.map(([bOff, midi, dBeats]) => ({
    midi,
    name: midiNumberToName(midi),
    time: bOff * beatDur,
    duration: dBeats * beatDur,
    velocity: 0.9,
    trackIndex: 0,
  }));

  const chordNotes: MidiNoteItem[] = [];
  for (const [bOff, pitches, dBeats] of chordPattern) {
    for (const p of pitches) {
      chordNotes.push({
        midi: p,
        name: midiNumberToName(p),
        time: bOff * beatDur,
        duration: dBeats * beatDur,
        velocity: 0.65,
        trackIndex: 1,
      });
    }
  }

  const allNotes = [...leadNotes, ...chordNotes].sort((a, b) => a.time - b.time);

  const midiData: MidiData = {
    fileName: 'MONOLITH_Demo_Fm.mid',
    bpm,
    timeSignature: [4, 4],
    duration: 16 * beatDur, // 4 bars = 8.0s loopable
    tracks: [
      {
        index: 0,
        name: 'Lead Arp (Fm)',
        noteCount: leadNotes.length,
        minPitch: Math.min(...leadNotes.map((n) => n.midi)),
        maxPitch: Math.max(...leadNotes.map((n) => n.midi)),
        notes: leadNotes,
      },
      {
        index: 1,
        name: 'Dark Chords',
        noteCount: chordNotes.length,
        minPitch: Math.min(...chordNotes.map((n) => n.midi)),
        maxPitch: Math.max(...chordNotes.map((n) => n.midi)),
        notes: chordNotes,
      },
    ],
    allNotes,
  };

  return { beatFile, midiData };
}
