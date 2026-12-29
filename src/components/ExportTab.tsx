import React from 'react';
import { Download, FolderOpen, Film, Square, Layers } from 'lucide-react';
import type {
  ExportConfig,
  ExportedFileItem,
  ExportProgress,
  FramePipeFormat,
  ServerHealth,
  VideoCodecId,
  VideoEncoderId,
} from '../types';

interface ExportTabProps {
  exportConfig: ExportConfig;
  durationSec: number;
  exportProgress: ExportProgress;
  serverHealth: ServerHealth;
  recentExports: ExportedFileItem[];
  hasBeatFile: boolean;
  pickingFolder: boolean;
  onChangeConfig: (patch: Partial<ExportConfig>) => void;
  onPickFolder: () => void;
  onResetFolder: () => void;
  onStartExport: () => void;
  onCancelExport: () => void;
  onOpenExportsFolder: (filename?: string) => void;
  onOpenPresetModal: () => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--:--';
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const ExportTab: React.FC<ExportTabProps> = ({
  exportConfig,
  durationSec,
  exportProgress,
  serverHealth,
  recentExports,
  hasBeatFile,
  pickingFolder,
  onChangeConfig,
  onPickFolder,
  onResetFolder,
  onStartExport,
  onCancelExport,
  onOpenExportsFolder,
  onOpenPresetModal,
}) => {
  const rangeDur = Math.max(0, exportConfig.exportEnd - exportConfig.exportStart);
  const totalEstFrames = Math.max(1, Math.round(rangeDur * exportConfig.fps));
  const canExport =
    serverHealth.online &&
    serverHealth.ffmpegAvailable &&
    !exportProgress.running &&
    rangeDur >= 0.2;
  const hasHevcHw = Boolean(serverHealth.hwEncoders.hevc_videotoolbox || serverHealth.hwEncoders.hevc_amf);
  const hasH264Hw = Boolean(serverHealth.hwEncoders.h264_videotoolbox || serverHealth.hwEncoders.h264_amf);
  const isCpuEncoder =
    exportConfig.encoder === 'libx264' ||
    exportConfig.encoder === 'libx265' ||
    (exportConfig.encoder === 'auto' && (exportConfig.codec === 'h265' ? !hasHevcHw : !hasH264Hw));
  const isVtActive =
    exportConfig.encoder === 'h264_videotoolbox' ||
    exportConfig.encoder === 'hevc_videotoolbox' ||
    (exportConfig.encoder === 'auto' &&
      (exportConfig.codec === 'h265'
        ? Boolean(serverHealth.hwEncoders.hevc_videotoolbox)
        : Boolean(serverHealth.hwEncoders.h264_videotoolbox)));

  return (
    <>
      <div className="section">
        <div className="section-header">
          <span className="section-title">Offline 60fps MP4 Export</span>
        </div>

        <div className="field-row">
          <span className="field-label">OUTPUT FILENAME</span>
          <input
            type="text"
            value={exportConfig.filename}
            disabled={exportProgress.running}
            onChange={(e) => onChangeConfig({ filename: e.target.value })}
            placeholder="monolith_reel"
          />
        </div>

        <div className="field-row">
          <span className="field-label">
            <span>SAVE FOLDER</span>
            {exportConfig.outputDir ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: '1px 5px', fontSize: 9 }}
                disabled={exportProgress.running}
                onClick={onResetFolder}
              >
                DEFAULT
              </button>
            ) : (
              <span className="field-val">DEFAULT</span>
            )}
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              value={exportConfig.outputDir}
              disabled={exportProgress.running}
              onChange={(e) => onChangeConfig({ outputDir: e.target.value })}
              placeholder={serverHealth.exportsDir || 'exports/ (default)'}
              title={exportConfig.outputDir || serverHealth.exportsDir || ''}
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ flexShrink: 0 }}
              disabled={exportProgress.running || !serverHealth.online || pickingFolder}
              onClick={onPickFolder}
              title="Apri selettore cartelle in-app"
            >
              <FolderOpen size={12} />
              BROWSE
            </button>
          </div>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <span className="field-label">IN POINT (s)</span>
            <input
              type="number"
              min={0}
              max={Math.max(0, exportConfig.exportEnd - 0.2)}
              step={0.1}
              disabled={exportProgress.running}
              value={exportConfig.exportStart}
              onChange={(e) =>
                onChangeConfig({
                  exportStart: Math.max(0, Math.min(exportConfig.exportEnd - 0.2, Number(e.target.value) || 0)),
                })
              }
            />
          </div>
          <div className="field-row">
            <span className="field-label">OUT POINT (s)</span>
            <input
              type="number"
              min={exportConfig.exportStart + 0.2}
              max={Math.max(durationSec, 300)}
              step={0.1}
              disabled={exportProgress.running}
              value={exportConfig.exportEnd}
              onChange={(e) =>
                onChangeConfig({
                  exportEnd: Math.max(
                    exportConfig.exportStart + 0.2,
                    Math.min(durationSec > 0 ? durationSec : 300, Number(e.target.value) || exportConfig.exportStart + 5)
                  ),
                })
              }
            />
          </div>
        </div>

        <div className="btn-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={exportProgress.running || durationSec <= 0}
            onClick={() => onChangeConfig({ exportStart: 0, exportEnd: Number(Math.min(15, durationSec).toFixed(2)) })}
          >
            FIRST 15s
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={exportProgress.running || durationSec <= 0}
            onClick={() => onChangeConfig({ exportStart: 0, exportEnd: Number(Math.min(30, durationSec).toFixed(2)) })}
          >
            FIRST 30s
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={exportProgress.running || durationSec <= 0}
            onClick={() => onChangeConfig({ exportStart: 0, exportEnd: Number(durationSec.toFixed(2)) })}
          >
            FULL
          </button>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <span className="field-label">FPS</span>
            <select
              value={String(exportConfig.fps)}
              disabled={exportProgress.running}
              onChange={(e) => onChangeConfig({ fps: Number(e.target.value) })}
            >
              <option value="60">60 FPS (Reels/TikTok)</option>
              <option value="30">30 FPS (Faster)</option>
            </select>
          </div>
          <div className="field-row">
            <span className="field-label">QUALITY / PRESET</span>
            <select
              value={exportConfig.preset}
              disabled={exportProgress.running}
              onChange={(e) => onChangeConfig({ preset: e.target.value as ExportConfig['preset'] })}
            >
              <option value="fast">Fast (Speed)</option>
              <option value="medium">Balanced (Medium)</option>
              <option value="slow">High Quality (Slow)</option>
            </select>
          </div>
        </div>

        <div className="field-row">
          <span className="field-label">VIDEO CODEC</span>
          <div className="segmented">
            <button
              type="button"
              disabled={exportProgress.running}
              className={exportConfig.codec !== 'h265' ? 'active' : ''}
              onClick={() => onChangeConfig({ codec: 'h264', encoder: 'auto', bitDepth: 8 })}
            >
              H.264 (COMPAT)
            </button>
            <button
              type="button"
              disabled={exportProgress.running}
              className={exportConfig.codec === 'h265' ? 'active' : ''}
              onClick={() => onChangeConfig({ codec: 'h265', encoder: 'auto' })}
            >
              H.265 / HEVC
            </button>
          </div>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <span className="field-label">ENCODER</span>
            <select
              value={exportConfig.encoder}
              disabled={exportProgress.running}
              onChange={(e) => onChangeConfig({ encoder: e.target.value as VideoEncoderId })}
            >
              {exportConfig.codec === 'h265' ? (
                <>
                  <option value="auto">
                    {serverHealth.hwEncoders.hevc_videotoolbox
                      ? 'AUTO (Apple HEVC GPU)'
                      : serverHealth.hwEncoders.hevc_amf
                        ? 'AUTO (AMD HEVC GPU)'
                        : 'AUTO (x265 CPU)'}
                  </option>
                  {serverHealth.hwEncoders.hevc_videotoolbox ? (
                    <option value="hevc_videotoolbox">Apple VideoToolbox (GPU)</option>
                  ) : null}
                  {serverHealth.hwEncoders.hevc_amf ? (
                    <option value="hevc_amf">AMD hevc_amf (GPU)</option>
                  ) : null}
                  <option value="libx265">libx265 (CPU)</option>
                </>
              ) : (
                <>
                  <option value="auto">
                    {serverHealth.hwEncoders.h264_videotoolbox
                      ? 'AUTO (Apple H.264 GPU)'
                      : serverHealth.hwEncoders.h264_amf
                        ? 'AUTO (AMD H.264 GPU)'
                        : 'AUTO (x264 CPU)'}
                  </option>
                  {serverHealth.hwEncoders.h264_videotoolbox ? (
                    <option value="h264_videotoolbox">Apple VideoToolbox (GPU)</option>
                  ) : null}
                  {serverHealth.hwEncoders.h264_amf ? (
                    <option value="h264_amf">AMD h264_amf (GPU)</option>
                  ) : null}
                  <option value="libx264">libx264 (CPU)</option>
                </>
              )}
            </select>
          </div>
          <div className="field-row">
            <span className="field-label">FRAME PIPE</span>
            <select
              value={exportConfig.frameFormat}
              disabled={exportProgress.running}
              onChange={(e) => onChangeConfig({ frameFormat: e.target.value as FramePipeFormat })}
            >
              <option value="jpeg">FAST JPEG Q95 (~8× faster)</option>
              <option value="png">LOSSLESS PNG (Cleanest lines)</option>
            </select>
          </div>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <span className="field-label">
              <span>BIT DEPTH</span>
              {exportConfig.codec !== 'h265' ? <span className="field-val">H.265 ONLY</span> : null}
            </span>
            <select
              value={String(exportConfig.codec === 'h265' ? (exportConfig.bitDepth === 10 ? 10 : 8) : 8)}
              disabled={exportProgress.running || exportConfig.codec !== 'h265'}
              onChange={(e) => onChangeConfig({ bitDepth: Number(e.target.value) === 10 ? 10 : 8 })}
            >
              <option value="8">8-BIT (Compat)</option>
              <option value="10">10-BIT MAIN10 (No banding)</option>
            </select>
          </div>
          <div className="field-row">
            <span className="field-label">
              <span>2-PASS VBR (CPU)</span>
              {!isCpuEncoder ? (
                <span className="field-val accent">
                  {isVtActive ? 'VT GPU' : exportConfig.codec === 'h265' && exportConfig.bitDepth === 10 ? 'VBAQ ON' : 'PA ON'}
                </span>
              ) : null}
            </span>
            <div
              className={`toggle ${isCpuEncoder && exportConfig.twoPass ? 'on' : ''}`}
              style={{
                height: 29,
                opacity: isCpuEncoder ? 1 : 0.45,
                pointerEvents: exportProgress.running || !isCpuEncoder ? 'none' : 'auto',
              }}
              onClick={() => onChangeConfig({ twoPass: !exportConfig.twoPass })}
              role="switch"
              aria-checked={Boolean(isCpuEncoder && exportConfig.twoPass)}
              tabIndex={isCpuEncoder ? 0 : -1}
              title="2-pass VBR allocates more bits to drops on libx264/libx265. Hardware GPU encoders use 1-pass encoding."
            >
              <span className="toggle-box">
                <span className="toggle-knob" />
              </span>
              {isCpuEncoder ? (exportConfig.twoPass ? '2-PASS ON' : '1-PASS') : isVtActive ? 'VIDEOTOOLBOX' : 'AMF LOOKAHEAD'}
            </div>
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>VIDEO BITRATE ({(exportConfig.codec || 'h264').toUpperCase() as VideoCodecId})</span>
            <span className="field-val accent">{exportConfig.bitrateMbps} Mbps</span>
          </div>
          <input
            type="range"
            min={8}
            max={32}
            step={1}
            disabled={exportProgress.running}
            value={exportConfig.bitrateMbps}
            onChange={(e) => onChangeConfig({ bitrateMbps: Number(e.target.value) })}
          />
        </div>

        <div className="hint-text">
          Resolution: <strong style={{ color: '#fff' }}>1080×1920</strong> · Audio:{' '}
          <strong style={{ color: '#fff' }}>{hasBeatFile ? 'Original AAC 320k' : 'Silent (no beat)'}</strong> · Range:{' '}
          <strong style={{ color: 'var(--accent)' }}>
            {rangeDur.toFixed(2)}s ({totalEstFrames} frames)
          </strong>
        </div>

        {!serverHealth.online ? (
          <div className="error-box">
            Backend export server offline. Run <code>npm run dev</code> from project folder.
          </div>
        ) : !serverHealth.ffmpegAvailable ? (
          <div className="error-box">
            FFmpeg missing. Install FFmpeg in PATH or run <code>npm install</code>.
          </div>
        ) : null}

        {exportProgress.running ? (
          <button type="button" className="btn btn-danger" onClick={onCancelExport}>
            <Square size={12} />
            CANCEL EXPORT
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-accent"
            disabled={!canExport}
            onClick={onStartExport}
          >
            <Film size={13} />
            EXPORT MP4 (1080×1920 {exportConfig.fps}FPS)
          </button>
        )}

        {exportProgress.phase !== 'idle' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${exportProgress.percent}%` }} />
            </div>
            <div className="field-label">
              <span>
                {exportProgress.currentFrame}/{exportProgress.totalFrames} frames ·{' '}
                {exportProgress.percent.toFixed(1)}%
              </span>
              <span>ETA {formatEta(exportProgress.etaSec)}</span>
            </div>
            <div className="hint-text">{exportProgress.message}</div>
          </div>
        ) : null}

        {exportProgress.phase === 'error' ? (
          <div className="error-box">{exportProgress.message}</div>
        ) : null}

        {exportProgress.phase === 'done' && exportProgress.downloadUrl ? (
          <div className="success-box">
            <div>
              SAVED: {exportProgress.resultFilename} ({formatBytes(exportProgress.sizeBytes)})
            </div>
            <div className="btn-row">
              <a
                className="btn btn-accent btn-sm"
                href={exportProgress.downloadUrl}
                download={exportProgress.resultFilename}
                style={{ textDecoration: 'none' }}
              >
                <Download size={11} />
                DOWNLOAD
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onOpenExportsFolder(exportProgress.resultFilename)}
              >
                <FolderOpen size={11} />
                SHOW FILE
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">Presets (.json)</span>
        </div>
        <div className="hint-text">
          Crea, salva nella libreria locale, esporta o importa preset <code>.json</code> scegliendo esattamente quali sezioni applicare.
        </div>
        <button type="button" className="btn btn-ghost" onClick={onOpenPresetModal}>
          <Layers size={13} />
          APRI PRESET MANAGER
        </button>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">Exported Files ({recentExports.length})</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => onOpenExportsFolder()}
          >
            <FolderOpen size={11} />
            OPEN
          </button>
        </div>
        {recentExports.length === 0 ? (
          <div className="hint-text">No MP4 files rendered yet.</div>
        ) : (
          recentExports.slice(0, 6).map((item) => (
            <div className="export-item" key={item.filename}>
              <div className="export-item-name" title={item.filename}>
                {item.filename}
              </div>
              <span style={{ color: '#666', flexShrink: 0 }}>{formatBytes(item.sizeBytes)}</span>
              <a
                className="btn btn-ghost btn-sm"
                href={item.downloadUrl}
                download={item.filename}
                style={{ padding: '2px 6px', textDecoration: 'none' }}
                title="Download MP4"
              >
                <Download size={11} />
              </a>
            </div>
          ))
        )}
      </div>
    </>
  );
};
