import { Midi } from '@tonejs/midi';
import type { MidiData, MidiNoteItem, MidiSettings, MidiTrackInfo } from '../types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiNumberToName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${octave}`;
}

export async function parseMidiFile(file: File | Blob, fileName?: string): Promise<MidiData> {
  const buffer = await file.arrayBuffer();
  const midi = new Midi(buffer);

  const bpm = midi.header.tempos?.[0]?.bpm
    ? Math.round(midi.header.tempos[0].bpm * 100) / 100
    : 120;

  const ts = midi.header.timeSignatures?.[0]?.timeSignature;
  const timeSignature: [number, number] =
    ts && ts.length >= 2 && ts[0] > 0 && ts[1] > 0 ? [ts[0], ts[1]] : [4, 4];

  const tracks: MidiTrackInfo[] = [];
  const allNotes: MidiNoteItem[] = [];

  midi.tracks.forEach((track, idx) => {
    if (!track.notes || track.notes.length === 0) return;
    let minPitch = 127;
    let maxPitch = 0;
    const notes: MidiNoteItem[] = track.notes.map((n) => {
      const m = Math.max(0, Math.min(127, Math.round(n.midi)));
      if (m < minPitch) minPitch = m;
      if (m > maxPitch) maxPitch = m;
      const item: MidiNoteItem = {
        midi: m,
        name: n.name || midiNumberToName(m),
        time: n.time,
        duration: Math.max(0.02, n.duration),
        velocity: n.velocity ?? 0.8,
        trackIndex: idx,
      };
      allNotes.push(item);
      return item;
    });
    notes.sort((a, b) => a.time - b.time);
    tracks.push({
      index: idx,
      name: track.name?.trim() || track.instrument?.name || `Track ${idx + 1}`,
      noteCount: notes.length,
      minPitch,
      maxPitch,
      notes,
    });
  });

  allNotes.sort((a, b) => a.time - b.time);

  return {
    fileName: fileName ?? (file instanceof File ? file.name : 'pattern.mid'),
    bpm,
    timeSignature,
    duration: Math.max(midi.duration || 0, allNotes.reduce((m, n) => Math.max(m, n.time + n.duration), 0)),
    tracks,
    allNotes,
  };
}

export function getSelectedNotes(midi: MidiData | null, selectedTrack: 'all' | number): MidiNoteItem[] {
  if (!midi) return [];
  if (selectedTrack === 'all') return midi.allNotes;
  const found = midi.tracks.find((t) => t.index === selectedTrack);
  return found ? found.notes : midi.allNotes;
}

export function getAutoPitchRange(notes: MidiNoteItem[]): { minPitch: number; maxPitch: number } {
  if (notes.length === 0) {
    return { minPitch: 48, maxPitch: 72 };
  }
  let minP = 127;
  let maxP = 0;
  for (const n of notes) {
    if (n.midi < minP) minP = n.midi;
    if (n.midi > maxP) maxP = n.midi;
  }
  // +2 semitones margin above and below
  let lo = Math.max(0, minP - 2);
  let hi = Math.min(127, maxP + 2);
  // Guarantee comfortable visual spread if single note / narrow chord
  if (hi - lo < 12) {
    const pad = Math.ceil((12 - (hi - lo)) / 2);
    lo = Math.max(0, lo - pad);
    hi = Math.min(127, hi + pad);
  }
  return { minPitch: lo, maxPitch: hi };
}

export function getEffectiveBpm(midi: MidiData | null, settings: MidiSettings, fallbackBpm = 120): number {
  const candidate = settings.bpmOverride ?? fallbackBpm ?? midi?.bpm ?? 120;
  return candidate > 20 && candidate < 300 ? candidate : 120;
}

export function getBarDurationSec(midi: MidiData | null, settings: MidiSettings, fallbackBpm = 120): number {
  const bpm = getEffectiveBpm(midi, settings, fallbackBpm);
  const beatsPerBar = midi?.timeSignature?.[0] ?? 4;
  return (60 / bpm) * beatsPerBar;
}

export interface PositionedMidiNote {
  midi: number;
  startSec: number; // absolute timeline time (after BPM stretch, offset & loop tiling)
  endSec: number;
  velocity: number;
  isActive: boolean;
}

/**
 * Returns every note instance intersecting [timelineTime - backSec, timelineTime + aheadSec],
 * time-stretched to effective BPM when syncNotesToBpm is enabled and cleanly tiled across loop iterations.
 */
export function getWindowedMidiNotes(
  midi: MidiData | null,
  settings: MidiSettings,
  timelineTime: number,
  backSec: number,
  aheadSec: number,
  fallbackBpm = 120
): PositionedMidiNote[] {
  if (!midi) return [];
  const notes = getSelectedNotes(midi, settings.selectedTrack);
  if (notes.length === 0) return [];

  const effectiveBpm = getEffectiveBpm(midi, settings, fallbackBpm);
  const midiOrigBpm = midi.bpm > 20 && midi.bpm < 300 ? midi.bpm : effectiveBpm;
  const timeScale = settings.syncNotesToBpm ? midiOrigBpm / effectiveBpm : 1;

  const barSec = getBarDurationSec(midi, settings, fallbackBpm);
  const windowMin = timelineTime - backSec;
  const windowMax = timelineTime + aheadSec;
  const result: PositionedMidiNote[] = [];

  if (settings.loopEnabled) {
    const loopLen = Math.max(barSec * 0.5, settings.loopBars * barSec);
    const firstIter = Math.floor((windowMin - settings.offsetSec) / loopLen) - 1;
    const lastIter = Math.ceil((windowMax - settings.offsetSec) / loopLen) + 1;

    for (let iter = firstIter; iter <= lastIter; iter++) {
      const iterOffset = settings.offsetSec + iter * loopLen;
      for (const n of notes) {
        const scaledTime = n.time * timeScale;
        const scaledDur = Math.max(0.02, n.duration * timeScale);
        if (scaledTime >= loopLen) continue;
        const startSec = scaledTime + iterOffset;
        const endSec = Math.min(scaledTime + scaledDur, loopLen) + iterOffset;
        if (endSec < windowMin || startSec > windowMax) continue;
        result.push({
          midi: n.midi,
          startSec,
          endSec,
          velocity: n.velocity,
          isActive: timelineTime >= startSec && timelineTime <= endSec,
        });
      }
    }
  } else {
    for (const n of notes) {
      const startSec = n.time * timeScale + settings.offsetSec;
      const endSec = startSec + Math.max(0.02, n.duration * timeScale);
      if (endSec < windowMin || startSec > windowMax) continue;
      result.push({
        midi: n.midi,
        startSec,
        endSec,
        velocity: n.velocity,
        isActive: timelineTime >= startSec && timelineTime <= endSec,
      });
    }
  }

  return result;
}
