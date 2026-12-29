import React from 'react';
import { Plus, Trash2, RotateCcw, Zap } from 'lucide-react';
import type {
  AutomationConfig,
  EasingType,
  EntranceStyle,
  MasterFadeConfig,
  ModuleCue,
  ModuleId,
} from '../types';

interface AutomationTabProps {
  automation: AutomationConfig;
  durationSec: number;
  selectedCue: { moduleId: ModuleId; cueId: string } | null;
  onSelectCue: (sel: { moduleId: ModuleId; cueId: string } | null) => void;
  onUpdateMaster: (patch: Partial<MasterFadeConfig>) => void;
  onAddCue: (moduleId: ModuleId) => void;
  onUpdateCue: (moduleId: ModuleId, cueId: string, patch: Partial<ModuleCue>) => void;
  onDeleteCue: (moduleId: ModuleId, cueId: string) => void;
  onApplyDefault: () => void;
  onApplyDropPreset: () => void;
}

const MODULE_META: Array<{ id: ModuleId; title: string; color: string }> = [
  { id: 'midi', title: 'MIDI Player', color: '#FFFFFF' },
  { id: 'monolith', title: '3D Monolith', color: '#E6FF00' },
  { id: 'waveform', title: 'Sample Waveform', color: '#B8B8B8' },
];

export const AutomationTab: React.FC<AutomationTabProps> = ({
  automation,
  durationSec,
  selectedCue,
  onSelectCue,
  onUpdateMaster,
  onAddCue,
  onUpdateCue,
  onDeleteCue,
  onApplyDefault,
  onApplyDropPreset,
}) => {
  const m = automation.master;

  return (
    <>
      <div className="section">
        <div className="section-header">
          <span className="section-title">Visual-Only Guarantee</span>
        </div>
        <div className="hint-text">
          All fade-in/fade-out curves control <strong style={{ color: '#fff' }}>visual opacity &amp; motion ONLY</strong>. Audio plays uninterrupted at full original volume in preview and export.
        </div>
        <div className="btn-row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onApplyDefault}>
            <RotateCcw size={11} />
            FULL TRACK
          </button>
          <button type="button" className="btn btn-accent btn-sm" onClick={onApplyDropPreset}>
            <Zap size={11} />
            STAGGERED DROP
          </button>
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">Master Visual Fade</span>
          <div
            className={`toggle ${m.enabled ? 'on' : ''}`}
            onClick={() => onUpdateMaster({ enabled: !m.enabled })}
            role="switch"
            aria-checked={m.enabled}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            {m.enabled ? 'ON' : 'OFF'}
          </div>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <span className="field-label">FADE-IN START (s)</span>
            <input
              type="number"
              min={0}
              max={durationSec}
              step={0.05}
              value={m.fadeInStart}
              onChange={(e) => onUpdateMaster({ fadeInStart: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>
          <div className="field-row">
            <span className="field-label">FADE-IN DUR (s)</span>
            <input
              type="number"
              min={0}
              max={20}
              step={0.05}
              value={m.fadeInDuration}
              onChange={(e) => onUpdateMaster({ fadeInDuration: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <span className="field-label">FADE-OUT START (s)</span>
            <input
              type="number"
              min={0}
              max={durationSec}
              step={0.05}
              value={m.fadeOutStart}
              onChange={(e) => onUpdateMaster({ fadeOutStart: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>
          <div className="field-row">
            <span className="field-label">FADE-OUT DUR (s)</span>
            <input
              type="number"
              min={0}
              max={20}
              step={0.05}
              value={m.fadeOutDuration}
              onChange={(e) => onUpdateMaster({ fadeOutDuration: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>
        </div>

        <div className="field-row">
          <span className="field-label">MASTER EASING</span>
          <select
            value={m.easing}
            onChange={(e) => onUpdateMaster({ easing: e.target.value as EasingType })}
          >
            <option value="linear">Linear</option>
            <option value="easeInOutCubic">Ease-In-Out Cubic</option>
            <option value="exponential">Exponential</option>
          </select>
        </div>
      </div>

      {MODULE_META.map(({ id, title, color }) => {
        const cues = automation.tracks[id];
        return (
          <div className="section" key={id}>
            <div className="section-header">
              <span className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 7, height: 7, background: color, display: 'inline-block' }} />
                {title} ({cues.length})
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onAddCue(id)}
              >
                <Plus size={11} />
                CUE
              </button>
            </div>

            {cues.length === 0 ? (
              <div className="hint-text">No visibility cues — module hidden (opacity 0%).</div>
            ) : (
              cues.map((cue, idx) => {
                const isSel = selectedCue?.moduleId === id && selectedCue?.cueId === cue.id;
                return (
                  <div
                    key={cue.id}
                    className={`cue-card ${isSel ? 'selected' : ''}`}
                    onClick={() => onSelectCue({ moduleId: id, cueId: cue.id })}
                  >
                    <div className="cue-card-head">
                      <span>
                        CUE #{idx + 1} · {cue.inTime.toFixed(2)}s → {cue.outTime.toFixed(2)}s
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 5px' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCue(id, cue.id);
                        }}
                        title="Delete cue"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>

                    <div className="field-grid-2">
                      <div className="field-row">
                        <span className="field-label">IN TIME (s)</span>
                        <input
                          type="number"
                          min={0}
                          max={Math.max(0.5, cue.outTime - 0.1)}
                          step={0.05}
                          value={cue.inTime}
                          onChange={(e) =>
                            onUpdateCue(id, cue.id, {
                              inTime: Math.max(0, Math.min(cue.outTime - 0.1, Number(e.target.value) || 0)),
                            })
                          }
                        />
                      </div>
                      <div className="field-row">
                        <span className="field-label">FADE-IN (s)</span>
                        <input
                          type="number"
                          min={0}
                          max={10}
                          step={0.05}
                          value={cue.fadeInDuration}
                          onChange={(e) =>
                            onUpdateCue(id, cue.id, {
                              fadeInDuration: Math.max(0, Math.min(10, Number(e.target.value) || 0)),
                            })
                          }
                        />
                      </div>
                    </div>

                    <div className="field-grid-2">
                      <div className="field-row">
                        <span className="field-label">OUT TIME (s)</span>
                        <input
                          type="number"
                          min={cue.inTime + 0.1}
                          max={Math.max(durationSec, cue.inTime + 1)}
                          step={0.05}
                          value={cue.outTime}
                          onChange={(e) =>
                            onUpdateCue(id, cue.id, {
                              outTime: Math.max(cue.inTime + 0.1, Number(e.target.value) || cue.inTime + 0.5),
                            })
                          }
                        />
                      </div>
                      <div className="field-row">
                        <span className="field-label">FADE-OUT (s)</span>
                        <input
                          type="number"
                          min={0}
                          max={10}
                          step={0.05}
                          value={cue.fadeOutDuration}
                          onChange={(e) =>
                            onUpdateCue(id, cue.id, {
                              fadeOutDuration: Math.max(0, Math.min(10, Number(e.target.value) || 0)),
                            })
                          }
                        />
                      </div>
                    </div>

                    <div className="field-grid-2">
                      <div className="field-row">
                        <span className="field-label">CURVE</span>
                        <select
                          value={cue.easing}
                          onChange={(e) => onUpdateCue(id, cue.id, { easing: e.target.value as EasingType })}
                        >
                          <option value="linear">Linear</option>
                          <option value="easeInOutCubic">Ease-In-Out</option>
                          <option value="exponential">Exponential</option>
                        </select>
                      </div>
                      <div className="field-row">
                        <span className="field-label">STYLE</span>
                        <select
                          value={cue.style}
                          onChange={(e) => onUpdateCue(id, cue.id, { style: e.target.value as EntranceStyle })}
                        >
                          <option value="opacity">Opacity</option>
                          <option value="opacityScaleSlide">Opacity + Scale/Slide</option>
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        );
      })}
    </>
  );
};
