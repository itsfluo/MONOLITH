import type {
  AutomationConfig,
  ExportConfig,
  MidiSettings,
  PresetFile,
  StoredPresetEntry,
  VisualSettings,
} from '../types';

export interface PresetSections {
  visual: boolean;
  midi: boolean;
  automation: boolean;
  exportConfig: boolean;
}

const STORAGE_KEY = 'monolith_saved_presets_v1';

export function buildPresetPayload(params: {
  name: string;
  description?: string;
  sections: PresetSections;
  visual: VisualSettings;
  midi: MidiSettings;
  automation: AutomationConfig;
  exportConfig: ExportConfig;
}): PresetFile {
  const payload: PresetFile = {
    app: 'MONOLITH // Beat Visualizer',
    version: 1,
    name: params.name.trim() || 'MONOLITH Preset',
    description: params.description?.trim() || undefined,
    savedAt: new Date().toISOString(),
  };

  if (params.sections.visual) payload.visual = params.visual;
  if (params.sections.midi) payload.midi = params.midi;
  if (params.sections.automation) payload.automation = params.automation;
  if (params.sections.exportConfig) {
    payload.exportConfig = {
      fps: params.exportConfig.fps,
      bitrateMbps: params.exportConfig.bitrateMbps,
      preset: params.exportConfig.preset,
      codec: params.exportConfig.codec,
      encoder: params.exportConfig.encoder,
      frameFormat: params.exportConfig.frameFormat,
      exportStart: params.exportConfig.exportStart,
      exportEnd: params.exportConfig.exportEnd,
      outputDir: params.exportConfig.outputDir,
    };
  }
  return payload;
}

export function downloadPresetJson(payload: PresetFile): void {
  const safeName = (payload.name || 'monolith_preset')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName || 'monolith_preset'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportPresetToJson(
  visual: VisualSettings,
  midi: MidiSettings,
  automation: AutomationConfig,
  exportConfig: ExportConfig,
  name = 'monolith_preset'
): void {
  const payload = buildPresetPayload({
    name,
    sections: { visual: true, midi: true, automation: true, exportConfig: true },
    visual,
    midi,
    automation,
    exportConfig,
  });
  downloadPresetJson(payload);
}

export async function importPresetFromFile(file: File): Promise<PresetFile> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<PresetFile>;
  if (!parsed || parsed.app !== 'MONOLITH // Beat Visualizer') {
    throw new Error('File non valido: non è un preset di MONOLITH // Beat Visualizer.');
  }
  if (!parsed.visual && !parsed.midi && !parsed.automation && !parsed.exportConfig) {
    throw new Error('Il file preset non contiene alcuna sezione applicabile.');
  }
  return {
    ...parsed,
    name: parsed.name || file.name.replace(/\.json$/i, ''),
  } as PresetFile;
}

export function loadStoredPresets(): StoredPresetEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveStoredPresets(entries: StoredPresetEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
}

export function addStoredPreset(payload: PresetFile): StoredPresetEntry[] {
  const current = loadStoredPresets();
  const entry: StoredPresetEntry = {
    ...payload,
    id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: payload.name || 'MONOLITH Preset',
  };
  const next = [entry, ...current];
  saveStoredPresets(next);
  return next;
}

export function deleteStoredPreset(id: string): StoredPresetEntry[] {
  const next = loadStoredPresets().filter((p) => p.id !== id);
  saveStoredPresets(next);
  return next;
}
