import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, ZoomIn, ZoomOut } from 'lucide-react';
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../constants';

interface PreviewStageProps {
  canvasRef: React.RefObject<HTMLCanvasElement>;
  showSafeZones: boolean;
  onToggleSafeZones: () => void;
  bassTriggered: boolean;
  masterOpacity: number;
  midiOpacity: number;
  monolithOpacity: number;
  waveformOpacity: number;
  isExporting: boolean;
  zoom: number;
  onZoomChange: (nextZoom: number) => void;
  onZoomStep: (direction: 1 | -1) => void;
  onZoomReset: () => void;
}

export const PreviewStage: React.FC<PreviewStageProps> = ({
  canvasRef,
  showSafeZones,
  onToggleSafeZones,
  bassTriggered,
  masterOpacity,
  midiOpacity,
  monolithOpacity,
  waveformOpacity,
  isExporting,
  zoom,
  onZoomChange,
  onZoomStep,
  onZoomReset,
}) => {
  const stageRef = useRef<HTMLElement>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Reset pan cleanly when zoom returns to fit (<= 100%)
  useEffect(() => {
    if (zoom <= 1.001) {
      setPan({ x: 0, y: 0 });
    }
  }, [zoom]);

  // Capture Ctrl + Wheel over preview stage (stopPropagation prevents double-step with window listener)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      const next = Math.max(0.5, Math.min(4.0, Math.round((zoom + delta) * 20) / 20));
      onZoomChange(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, onZoomChange]);

  // Drag-to-pan while zoomed in (> 100%)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setPan({
        x: d.origX + (e.clientX - d.startX),
        y: d.origY + (e.clientY - d.startY),
      });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const canPan = zoom > 1.001;

  return (
    <main className="preview-stage" ref={stageRef}>
      <div className="preview-hud-top">
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <div className="hud-badge">
            <span>MASTER</span>
            <strong>
              {CANVAS_WIDTH}×{CANVAS_HEIGHT}
            </strong>
            <span>@ 60FPS</span>
            <span>9:16</span>
          </div>

          <div className="zoom-pill" title="Zoom preview: Ctrl++ / Ctrl+- / Ctrl+Scroll (Ctrl+0 reset)">
            <button
              type="button"
              className="zoom-btn"
              onClick={() => onZoomStep(-1)}
              disabled={zoom <= 0.501}
              title="Zoom Out (Ctrl+- / Ctrl+Scroll Down)"
            >
              <ZoomOut size={11} />
            </button>
            <button
              type="button"
              className="zoom-readout"
              onClick={onZoomReset}
              title="Reset zoom to 100% (Ctrl+0)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="zoom-btn"
              onClick={() => onZoomStep(1)}
              disabled={zoom >= 3.999}
              title="Zoom In (Ctrl++ / Ctrl+Scroll Up)"
            >
              <ZoomIn size={11} />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div className="hud-badge">
            <span
              className={`bass-led ${bassTriggered ? 'hot' : ''}`}
              style={{ width: 8, height: 8 }}
            />
            <span>BASS PEAK</span>
          </div>
          <button
            type="button"
            className={`btn btn-ghost btn-sm ${showSafeZones ? 'active' : ''}`}
            onClick={onToggleSafeZones}
            disabled={isExporting}
            title="Preview-only Reels/TikTok safe zone overlay (never included in MP4 export)"
          >
            {showSafeZones ? <Eye size={12} /> : <EyeOff size={12} />}
            SAFE ZONES
          </button>
        </div>
      </div>

      <div
        className="canvas-frame"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: 'center center',
          cursor: canPan ? 'grab' : 'default',
        }}
        onMouseDown={(e) => {
          if (!canPan || e.button !== 0) return;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: pan.x,
            origY: pan.y,
          };
        }}
      >
        <canvas
          ref={canvasRef}
          className="master-canvas"
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
        />
      </div>

      <div className="preview-hud-bottom">
        <div className="opacity-telemetry">
          <span>
            MASTER <b>{Math.round(masterOpacity * 100)}%</b>
          </span>
          <span>
            MIDI <b>{Math.round(midiOpacity * 100)}%</b>
          </span>
          <span>
            3D <b>{Math.round(monolithOpacity * 100)}%</b>
          </span>
          <span>
            WAVE <b>{Math.round(waveformOpacity * 100)}%</b>
          </span>
        </div>
        {isExporting ? (
          <div className="hud-badge" style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}>
            OFFLINE RENDERING — SAFE ZONES OFF
          </div>
        ) : null}
      </div>
    </main>
  );
};
