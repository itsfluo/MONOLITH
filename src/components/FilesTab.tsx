import React from 'react';
import { Sparkles } from 'lucide-react';
import { DropZone } from './DropZone';
import type { AudioAnalysisData, MidiData, MidiSettings, VisualSettings } from '../types';

interface FilesTabProps {
  beatFileName: string | null;
  beatAnalysis: AudioAnalysisData | null;
  analyzingMessage: string | null;
  sampleFileName: string | null;
  midiData: MidiData | null;
  midiSettings: MidiSettings;
  visualSettings: VisualSettings;
  onUploadBeat: (file: File) => void;
  onClearBeat: () => void;
  onUploadMidi: (file: File) => void;
  onClearMidi: () => void;
  onUploadSample: (file: File) => void;
  onClearSample: () => void;
  onLoadDemo: () => void;
  loadingDemo: boolean;
  onDetectBpmFromBeat: () => void;
  onChangeMidi: (patch: Partial<MidiSettings>) => void;
  onChangeVisual: (patch: Partial<VisualSettings>) => void;
}

export const FilesTab: React.FC<FilesTabProps> = ({
  beatFileName,
  beatAnalysis,
  analyzingMessage,
  sampleFileName,
  midiData,
  midiSettings,
  visualSettings,
  onUploadBeat,
  onClearBeat,
  onUploadMidi,
  onClearMidi,
  onUploadSample,
  onClearSample,
  onLoadDemo,
  loadingDemo,
  onDetectBpmFromBeat,
  onChangeMidi,
  onChangeVisual,
}) => {
  const effectiveBpm = midiSettings.bpmOverride ?? beatAnalysis?.estimatedBpm ?? midiData?.bpm ?? 120;
  const bpmSourceLabel = midiSettings.bpmOverride !== null
    ? 'MANUAL'
    : beatAnalysis
      ? beatAnalysis.bpmSource === 'filename'
        ? 'AUTO · FILENAME'
        : 'AUTO · AUDIO'
      : midiData
        ? 'MIDI HEADER'
        : 'DEFAULT';
  return (
    <>
      <div className="section">
        <div className="section-header">
          <span className="section-title">Quick Start</span>
        </div>
        <button
          type="button"
          className="btn btn-accent"
          onClick={onLoadDemo}
          disabled={loadingDemo}
        >
          <Sparkles size={13} />
          {loadingDemo ? 'GENERATING 120 BPM DEMO...' : 'LOAD DEMO BEAT + MIDI (30s)'}
        </button>
        <div className="hint-text">
          Synthesizes a 30s dark electronic beat (drop at 8.0s) + matching 2-track MIDI loop so you can test Bass Glow, Automation &amp; FFmpeg Export immediately.
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">Source Files</span>
        </div>

        <DropZone
          label="Beat Audio"
          accept=".mp3,.wav"
          requiredTag="REQ"
          fileName={beatFileName}
          subText={
            analyzingMessage
              ? analyzingMessage
              : beatAnalysis
                ? `${beatAnalysis.duration.toFixed(2)}s · ${beatAnalysis.sampleRate}Hz · ${beatAnalysis.estimatedBpm} BPM (${beatAnalysis.bpmSource === 'filename' ? 'from filename' : 'auto'})`
                : 'Pre-analyzed offline at 60fps across 4 bands + FFT'
          }
          onFile={onUploadBeat}
          onClear={onClearBeat}
        />

        <DropZone
          label="MIDI File"
          accept=".mid,.midi"
          requiredTag="OPT"
          fileName={midiData?.fileName ?? null}
          subText={
            midiData
              ? `${midiData.bpm} BPM · ${midiData.timeSignature[0]}/${midiData.timeSignature[1]} · ${midiData.tracks.length} track(s) · ${midiData.allNotes.length} notes`
              : 'Auto-fits vertical pitch range (+2 semitones)'
          }
          onFile={onUploadMidi}
          onClear={onClearMidi}
        />

        <DropZone
          label="Sample Waveform"
          accept=".mp3,.wav"
          requiredTag="OPT"
          fileName={sampleFileName}
          subText={
            sampleFileName
              ? 'Custom sample displayed in lower waveform module'
              : 'Optional — defaults to main beat waveform'
          }
          onFile={onUploadSample}
          onClear={onClearSample}
        />
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">MIDI Alignment &amp; Scroll</span>
        </div>

        {midiData && midiData.tracks.length > 0 ? (
          <div className="field-row">
            <div className="field-label">
              <span>TRACK</span>
              <span className="field-val">
                {midiSettings.selectedTrack === 'all' ? 'ALL MERGED' : `TRACK ${midiSettings.selectedTrack + 1}`}
              </span>
            </div>
            <select
              value={String(midiSettings.selectedTrack)}
              onChange={(e) => {
                const v = e.target.value;
                onChangeMidi({ selectedTrack: v === 'all' ? 'all' : Number(v) });
              }}
            >
              <option value="all">All Tracks Merged ({midiData.allNotes.length} notes)</option>
              {midiData.tracks.map((t) => (
                <option key={t.index} value={String(t.index)}>
                  #{t.index + 1} — {t.name} ({t.noteCount} notes)
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="field-row">
          <div className="field-label">
            <span>OFFSET (s)</span>
            <span className="field-val accent">{midiSettings.offsetSec.toFixed(2)}s ({Math.round(midiSettings.offsetSec * 1000)}ms)</span>
          </div>
          <div className="field-grid-2">
            <input
              type="range"
              min={-4}
              max={4}
              step={0.01}
              value={Math.max(-4, Math.min(4, midiSettings.offsetSec))}
              onChange={(e) => onChangeMidi({ offsetSec: Number(e.target.value) })}
            />
            <input
              type="number"
              step={0.01}
              value={midiSettings.offsetSec}
              onChange={(e) => onChangeMidi({ offsetSec: Number(e.target.value) || 0 })}
            />
          </div>
        </div>

        <div className="field-inline">
          <div
            className={`toggle ${midiSettings.loopEnabled ? 'on' : ''}`}
            onClick={() => onChangeMidi({ loopEnabled: !midiSettings.loopEnabled })}
            role="switch"
            aria-checked={midiSettings.loopEnabled}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            LOOP MIDI
          </div>

          <div style={{ width: 130 }}>
            <input
              type="number"
              min={1}
              max={64}
              step={1}
              disabled={!midiSettings.loopEnabled}
              value={midiSettings.loopBars}
              onChange={(e) => onChangeMidi({ loopBars: Math.max(1, Number(e.target.value) || 4) })}
              title="Loop length in bars"
            />
          </div>
          <span className="hint-text">BARS</span>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>VISIBLE WINDOW</span>
            <span className="field-val">{midiSettings.visibleBars.toFixed(1)} BARS</span>
          </div>
          <input
            type="range"
            min={1}
            max={4}
            step={0.25}
            value={midiSettings.visibleBars}
            onChange={(e) => onChangeMidi({ visibleBars: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>SYNC BPM (MIDI · 3D · WAVE)</span>
            <span className="field-val accent">
              {effectiveBpm} BPM · {bpmSourceLabel}
            </span>
          </div>
          <div className="field-grid-2">
            <input
              type="range"
              className="accent-slider"
              min={60}
              max={200}
              step={0.5}
              value={Math.max(60, Math.min(200, effectiveBpm))}
              onChange={(e) => onChangeMidi({ bpmOverride: Number(e.target.value) })}
            />
            <input
              type="number"
              min={40}
              max={260}
              step={0.5}
              value={effectiveBpm}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (Number.isFinite(val) && val > 0) {
                  onChangeMidi({ bpmOverride: val });
                }
              }}
            />
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!beatAnalysis}
              onClick={onDetectBpmFromBeat}
              title="Auto-detect BPM from beat filename (e.g. 'ABCDE 120bpm.mp3') or audio analysis"
            >
              DETECT FROM BEAT
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!midiData}
              onClick={() => midiData && onChangeMidi({ bpmOverride: midiData.bpm })}
              title="Use BPM embedded in MIDI header"
            >
              USE MIDI BPM
            </button>
          </div>
          <div
            className={`toggle ${midiSettings.syncNotesToBpm ? 'on' : ''}`}
            style={{ marginTop: 2 }}
            onClick={() => onChangeMidi({ syncNotesToBpm: !midiSettings.syncNotesToBpm })}
            role="switch"
            aria-checked={midiSettings.syncNotesToBpm}
            tabIndex={0}
            title="Time-stretches MIDI note timings when BPM differs from the MIDI file header"
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            STRETCH MIDI NOTES TO BPM
          </div>
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">Waveform Source &amp; Mode</span>
        </div>
        <div className="segmented">
          {(['auto', 'beat', 'sample'] as const).map((src) => (
            <button
              key={src}
              type="button"
              className={visualSettings.waveformSource === src ? 'active' : ''}
              onClick={() => onChangeVisual({ waveformSource: src })}
            >
              {src.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="segmented">
          <button
            type="button"
            className={visualSettings.waveformMode === 'full' ? 'active' : ''}
            onClick={() => onChangeVisual({ waveformMode: 'full' })}
          >
            FULL TRACK
          </button>
          <button
            type="button"
            className={visualSettings.waveformMode === 'scroll' ? 'active' : ''}
            onClick={() => onChangeVisual({ waveformMode: 'scroll' })}
          >
            SCROLLING LOOP
          </button>
        </div>
        {visualSettings.waveformMode === 'scroll' ? (
          <div className="field-row">
            <div className="field-label">
              <span>SCROLL WINDOW</span>
              <span className="field-val">{visualSettings.waveformScrollWindowSec.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={2}
              max={16}
              step={0.5}
              value={visualSettings.waveformScrollWindowSec}
              onChange={(e) => onChangeVisual({ waveformScrollWindowSec: Number(e.target.value) })}
            />
          </div>
        ) : null}
      </div>
    </>
  );
};
