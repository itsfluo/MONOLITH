import React, { useEffect, useRef, useState } from 'react';
import { X, Download, Upload, Save, Trash2, Check, Layers } from 'lucide-react';
import {
  addStoredPreset,
  buildPresetPayload,
  deleteStoredPreset,
  downloadPresetJson,
  importPresetFromFile,
  loadStoredPresets,
  type PresetSections,
} from '../automation/presets';
import type {
  AutomationConfig,
  ExportConfig,
  MidiSettings,
  PresetFile,
  StoredPresetEntry,
  VisualSettings,
} from '../types';

interface PresetModalProps {
  open: boolean;
  onClose: () => void;
  visual: VisualSettings;
  midi: MidiSettings;
  automation: AutomationConfig;
  exportConfig: ExportConfig;
  onApplyPreset: (preset: PresetFile, sections: PresetSections) => void;
}

export const PresetModal: React.FC<PresetModalProps> = ({
  open,
  onClose,
  visual,
  midi,
  automation,
  exportConfig,
  onApplyPreset,
}) => {
  const [mode, setMode] = useState<'create' | 'import' | 'library'>('create');
  const [name, setName] = useState('Monolith Studio Preset');
  const [description, setDescription] = useState('');
  const [createSections, setCreateSections] = useState<PresetSections>({
    visual: true,
    midi: true,
    automation: true,
    exportConfig: false,
  });

  // Import inspection state
  const [dragging, setDragging] = useState(false);
  const [pendingPreset, setPendingPreset] = useState<PresetFile | null>(null);
  const [importSections, setImportSections] = useState<PresetSections>({
    visual: true,
    midi: true,
    automation: true,
    exportConfig: false,
  });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [library, setLibrary] = useState<StoredPresetEntry[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mouseDownOnBackdropRef = useRef(false);

  useEffect(() => {
    if (open) {
      setLibrary(loadStoredPresets());
      setFeedback(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const totalCues =
    automation.tracks.midi.length +
    automation.tracks.monolith.length +
    automation.tracks.waveform.length;

  const toggleCreateSection = (key: keyof PresetSections) =>
    setCreateSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleImportSection = (key: keyof PresetSections) =>
    setImportSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const anyCreateSelected = Object.values(createSections).some(Boolean);
  const anyImportSelected =
    pendingPreset &&
    ((importSections.visual && Boolean(pendingPreset.visual)) ||
      (importSections.midi && Boolean(pendingPreset.midi)) ||
      (importSections.automation && Boolean(pendingPreset.automation)) ||
      (importSections.exportConfig && Boolean(pendingPreset.exportConfig)));

  const handleExportJson = () => {
    if (!anyCreateSelected) return;
    const payload = buildPresetPayload({
      name,
      description,
      sections: createSections,
      visual,
      midi,
      automation,
      exportConfig,
    });
    downloadPresetJson(payload);
    setFeedback({ kind: 'ok', text: `Esportato preset "${payload.name}.json".` });
  };

  const handleSaveToLibrary = () => {
    if (!anyCreateSelected) return;
    const payload = buildPresetPayload({
      name,
      description,
      sections: createSections,
      visual,
      midi,
      automation,
      exportConfig,
    });
    const next = addStoredPreset(payload);
    setLibrary(next);
    setFeedback({ kind: 'ok', text: `Salvato "${payload.name}" nella libreria locale.` });
  };

  const handleReadFile = async (file: File) => {
    setFeedback(null);
    try {
      const parsed = await importPresetFromFile(file);
      setPendingPreset(parsed);
      setImportSections({
        visual: Boolean(parsed.visual),
        midi: Boolean(parsed.midi),
        automation: Boolean(parsed.automation),
        exportConfig: Boolean(parsed.exportConfig),
      });
    } catch (err) {
      setPendingPreset(null);
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleApplyImported = () => {
    if (!pendingPreset || !anyImportSelected) return;
    onApplyPreset(pendingPreset, importSections);
    setFeedback({ kind: 'ok', text: `Applicato preset "${pendingPreset.name || 'Preset'}".` });
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        mouseDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && mouseDownOnBackdropRef.current) {
          onClose();
        }
        mouseDownOnBackdropRef.current = false;
      }}
    >
      <div className="modal-dialog" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={14} color="var(--accent)" />
            <span className="brand-title" style={{ fontSize: 12 }}>PRESET MANAGER (.JSON)</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={13} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={mode === 'create' ? 'active' : ''}
            onClick={() => {
              setMode('create');
              setFeedback(null);
            }}
          >
            CREA / EXPORT .JSON
          </button>
          <button
            type="button"
            className={mode === 'import' ? 'active' : ''}
            onClick={() => {
              setMode('import');
              setFeedback(null);
            }}
          >
            IMPORTA .JSON
          </button>
          <button
            type="button"
            className={mode === 'library' ? 'active' : ''}
            onClick={() => {
              setMode('library');
              setLibrary(loadStoredPresets());
              setFeedback(null);
            }}
          >
            LIBRERIA ({library.length})
          </button>
        </div>

        <div className="modal-body">
          {feedback ? (
            <div className={feedback.kind === 'ok' ? 'success-box' : 'error-box'}>
              {feedback.text}
            </div>
          ) : null}

          {mode === 'create' ? (
            <>
              <div className="field-row">
                <span className="field-label">NOME PRESET</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="es. Cyber Cyan 140bpm Drop"
                />
              </div>

              <div className="field-row">
                <span className="field-label">DESCRIZIONE / NOTE (OPZIONALE)</span>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="es. Wireframe denso 56x56 con aura morbida"
                />
              </div>

              <div className="section" style={{ padding: 10 }}>
                <div className="section-header">
                  <span className="section-title">Sezioni da includere nel file .json</span>
                </div>
                <label className="preset-check">
                  <input
                    type="checkbox"
                    checked={createSections.visual}
                    onChange={() => toggleCreateSection('visual')}
                  />
                  <span>
                    <strong>Visual &amp; Monolite 3D</strong>
                    <small>
                      Colore {visual.accentColor} · Griglia {visual.wireframeDensity}×{visual.wireframeDensity} · Cresta {visual.ridgeRotationDeg}° · Glow {Math.round(visual.bassGlow.glowRadius * 100)}% · Grain {visual.filmGrain?.enabled ? `${Math.round(visual.filmGrain.fps)}fps` : 'OFF'}
                    </small>
                  </span>
                </label>
                <label className="preset-check">
                  <input
                    type="checkbox"
                    checked={createSections.midi}
                    onChange={() => toggleCreateSection('midi')}
                  />
                  <span>
                    <strong>Impostazioni MIDI</strong>
                    <small>
                      BPM {midi.bpmOverride ?? 'Auto'} · Loop {midi.loopEnabled ? `${midi.loopBars} bar` : 'OFF'} · Finestra {midi.visibleBars} bar · Offset {midi.offsetSec}s
                    </small>
                  </span>
                </label>
                <label className="preset-check">
                  <input
                    type="checkbox"
                    checked={createSections.automation}
                    onChange={() => toggleCreateSection('automation')}
                  />
                  <span>
                    <strong>Automazioni Visive (Fade-In / Fade-Out)</strong>
                    <small>
                      Master {automation.master.enabled ? 'ON' : 'OFF'} · {totalCues} cue sulle 3 tracce
                    </small>
                  </span>
                </label>
                <label className="preset-check">
                  <input
                    type="checkbox"
                    checked={createSections.exportConfig}
                    onChange={() => toggleCreateSection('exportConfig')}
                  />
                  <span>
                    <strong>Impostazioni Export</strong>
                    <small>
                      {exportConfig.fps}fps · {exportConfig.bitrateMbps} Mbps · {exportConfig.preset} · {exportConfig.outputDir || 'default exports/'}
                    </small>
                  </span>
                </label>
              </div>

              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={!anyCreateSelected}
                  onClick={handleSaveToLibrary}
                >
                  <Save size={13} />
                  SALVA IN LIBRERIA
                </button>
                <button
                  type="button"
                  className="btn btn-accent"
                  disabled={!anyCreateSelected}
                  onClick={handleExportJson}
                >
                  <Download size={13} />
                  ESPORTA .JSON
                </button>
              </div>
            </>
          ) : null}

          {mode === 'import' ? (
            <>
              <div
                className={`dropzone ${dragging ? 'dragging' : ''} ${pendingPreset ? 'loaded' : ''}`}
                style={{ padding: 18 }}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleReadFile(f);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleReadFile(f);
                    e.target.value = '';
                  }}
                />
                <div className="dropzone-info">
                  <div className="dropzone-title">FILE PRESET .JSON</div>
                  <div className="dropzone-file">
                    {pendingPreset ? pendingPreset.name || 'Preset caricato' : 'Trascina un file .json o clicca per selezionarlo'}
                  </div>
                  <div className="dropzone-sub">
                    {pendingPreset
                      ? `Salvato il ${new Date(pendingPreset.savedAt).toLocaleString()} · v${pendingPreset.version}`
                      : 'Sceglierai quali sezioni applicare prima di confermare'}
                  </div>
                </div>
                <Upload size={16} color="var(--accent)" />
              </div>

              {pendingPreset ? (
                <div className="section" style={{ padding: 10 }}>
                  <div className="section-header">
                    <span className="section-title">Anteprima &amp; Sezioni da applicare</span>
                    {pendingPreset.visual?.accentColor ? (
                      <span
                        style={{
                          width: 14,
                          height: 14,
                          background: pendingPreset.visual.accentColor,
                          border: '1px solid #fff',
                          display: 'inline-block',
                        }}
                        title={pendingPreset.visual.accentColor}
                      />
                    ) : null}
                  </div>
                  {pendingPreset.description ? (
                    <div className="hint-text" style={{ color: '#ccc' }}>
                      {pendingPreset.description}
                    </div>
                  ) : null}

                  <label className={`preset-check ${!pendingPreset.visual ? 'disabled' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={!pendingPreset.visual}
                      checked={importSections.visual && Boolean(pendingPreset.visual)}
                      onChange={() => toggleImportSection('visual')}
                    />
                    <span>
                      <strong>Visual &amp; Monolite 3D</strong>
                      <small>
                        {pendingPreset.visual
                          ? `${pendingPreset.visual.accentColor || '#E6FF00'} · ${pendingPreset.visual.wireframeDensity}×${pendingPreset.visual.wireframeDensity} · Glow ${Math.round((pendingPreset.visual.bassGlow?.glowRadius ?? 0.85) * 100)}%`
                          : 'Non incluso in questo file'}
                      </small>
                    </span>
                  </label>

                  <label className={`preset-check ${!pendingPreset.midi ? 'disabled' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={!pendingPreset.midi}
                      checked={importSections.midi && Boolean(pendingPreset.midi)}
                      onChange={() => toggleImportSection('midi')}
                    />
                    <span>
                      <strong>Impostazioni MIDI</strong>
                      <small>
                        {pendingPreset.midi
                          ? `BPM ${pendingPreset.midi.bpmOverride ?? 'Auto'} · Loop ${pendingPreset.midi.loopBars} bar · Offset ${pendingPreset.midi.offsetSec}s`
                          : 'Non incluso in questo file'}
                      </small>
                    </span>
                  </label>

                  <label className={`preset-check ${!pendingPreset.automation ? 'disabled' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={!pendingPreset.automation}
                      checked={importSections.automation && Boolean(pendingPreset.automation)}
                      onChange={() => toggleImportSection('automation')}
                    />
                    <span>
                      <strong>Automazioni Visive</strong>
                      <small>
                        {pendingPreset.automation
                          ? `${pendingPreset.automation.tracks.midi.length + pendingPreset.automation.tracks.monolith.length + pendingPreset.automation.tracks.waveform.length} cue`
                          : 'Non incluso in questo file'}
                      </small>
                    </span>
                  </label>

                  <label className={`preset-check ${!pendingPreset.exportConfig ? 'disabled' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={!pendingPreset.exportConfig}
                      checked={importSections.exportConfig && Boolean(pendingPreset.exportConfig)}
                      onChange={() => toggleImportSection('exportConfig')}
                    />
                    <span>
                      <strong>Impostazioni Export</strong>
                      <small>
                        {pendingPreset.exportConfig
                          ? `${pendingPreset.exportConfig.fps ?? 60}fps · ${pendingPreset.exportConfig.bitrateMbps ?? 18} Mbps`
                          : 'Non incluso in questo file'}
                      </small>
                    </span>
                  </label>

                  <button
                    type="button"
                    className="btn btn-accent"
                    disabled={!anyImportSelected}
                    onClick={handleApplyImported}
                  >
                    <Check size={13} />
                    APPLICA PRESET SELEZIONATO
                  </button>
                </div>
              ) : null}
            </>
          ) : null}

          {mode === 'library' ? (
            library.length === 0 ? (
              <div className="hint-text" style={{ padding: 12, textAlign: 'center' }}>
                Nessun preset salvato localmente. Creane uno nella tab &ldquo;CREA / EXPORT .JSON&rdquo; e clicca &ldquo;SALVA IN LIBRERIA&rdquo;.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {library.map((entry) => (
                  <div key={entry.id} className="cue-card" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {entry.visual?.accentColor ? (
                          <span
                            style={{
                              width: 10,
                              height: 10,
                              background: entry.visual.accentColor,
                              display: 'inline-block',
                              flexShrink: 0,
                            }}
                          />
                        ) : null}
                        <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {entry.name}
                        </strong>
                      </div>
                      <div className="hint-text" style={{ marginTop: 2 }}>
                        {[
                          entry.visual ? 'Visual' : null,
                          entry.midi ? 'MIDI' : null,
                          entry.automation ? 'Auto' : null,
                          entry.exportConfig ? 'Export' : null,
                        ].filter(Boolean).join(' · ')}
                        {entry.description ? ` — ${entry.description}` : ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-accent btn-sm"
                        onClick={() => {
                          onApplyPreset(entry, {
                            visual: Boolean(entry.visual),
                            midi: Boolean(entry.midi),
                            automation: Boolean(entry.automation),
                            exportConfig: Boolean(entry.exportConfig),
                          });
                          onClose();
                        }}
                      >
                        APPLICA
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title="Scarica .json"
                        onClick={() => downloadPresetJson(entry)}
                      >
                        <Download size={11} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title="Elimina"
                        onClick={() => setLibrary(deleteStoredPreset(entry.id))}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
};
