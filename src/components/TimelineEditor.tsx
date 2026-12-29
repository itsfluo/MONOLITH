import React, { useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import type { AutomationConfig, ModuleCue, ModuleId } from '../types';

interface TimelineEditorProps {
  durationSec: number;
  currentTime: number;
  waveformOverview: Float32Array | null;
  automation: AutomationConfig;
  exportStart: number;
  exportEnd: number;
  selectedCue: { moduleId: ModuleId; cueId: string } | null;
  onSeek: (timeSec: number) => void;
  onSelectCue: (sel: { moduleId: ModuleId; cueId: string } | null) => void;
  onUpdateCue: (moduleId: ModuleId, cueId: string, patch: Partial<ModuleCue>) => void;
  onAddCue: (moduleId: ModuleId) => void;
}

type DragKind = 'scrub' | 'move' | 'trim-in' | 'trim-out' | 'fade-in' | 'fade-out';

interface DragState {
  kind: DragKind;
  moduleId?: ModuleId;
  cueId?: string;
  startClientX: number;
  origCue?: ModuleCue;
  trackWidth: number;
}

const TRACKS: Array<{ id: ModuleId; label: string; fill: string; stroke: string }> = [
  { id: 'midi', label: 'MIDI', fill: 'rgba(255,255,255,0.16)', stroke: '#ffffff' },
  { id: 'monolith', label: '3D MONOLITH', fill: 'var(--accent-dim)', stroke: 'var(--accent)' },
  { id: 'waveform', label: 'WAVEFORM', fill: 'rgba(180,180,180,0.16)', stroke: '#c8c8c8' },
];

export const TimelineEditor: React.FC<TimelineEditorProps> = ({
  durationSec,
  currentTime,
  waveformOverview,
  automation,
  exportStart,
  exportEnd,
  selectedCue,
  onSeek,
  onSelectCue,
  onUpdateCue,
  onAddCue,
}) => {
  const areaRef = useRef<HTMLDivElement>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const safeDur = Math.max(4, durationSec || 30);

  // Draw beat overview waveform across full timeline
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(200, Math.floor(rect.width * dpr));
    const h = Math.max(24, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#070707';
    ctx.fillRect(0, 0, w, h);

    const mid = h * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    if (!waveformOverview || waveformOverview.length === 0) return;

    const bars = Math.min(600, Math.floor(w / (2 * dpr)));
    const slotW = w / bars;
    ctx.fillStyle = 'rgba(255,255,255,0.52)';
    for (let i = 0; i < bars; i++) {
      const i0 = Math.floor((i / bars) * waveformOverview.length);
      const i1 = Math.max(i0 + 1, Math.floor(((i + 1) / bars) * waveformOverview.length));
      let peak = 0;
      for (let k = i0; k < i1 && k < waveformOverview.length; k++) {
        if (waveformOverview[k] > peak) peak = waveformOverview[k];
      }
      const amp = Math.max(1 * dpr, peak * h * 0.44);
      ctx.fillRect(i * slotW, mid - amp, Math.max(1, slotW * 0.62), amp * 2);
    }
  }, [waveformOverview, durationSec]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      const area = areaRef.current;
      if (!drag || !area) return;

      if (drag.kind === 'scrub') {
        const rect = area.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        onSeek(frac * safeDur);
        return;
      }

      if (!drag.moduleId || !drag.cueId || !drag.origCue) return;
      const dt = ((e.clientX - drag.startClientX) / Math.max(1, drag.trackWidth)) * safeDur;
      const orig = drag.origCue;
      const snap = (v: number) => Math.round(v * 20) / 20; // 0.05s precision

      if (drag.kind === 'move') {
        const span = orig.outTime - orig.inTime;
        const nextIn = Math.max(0, Math.min(safeDur - span, snap(orig.inTime + dt)));
        onUpdateCue(drag.moduleId, drag.cueId, {
          inTime: nextIn,
          outTime: Number((nextIn + span).toFixed(2)),
        });
      } else if (drag.kind === 'trim-in') {
        const nextIn = Math.max(0, Math.min(orig.outTime - 0.25, snap(orig.inTime + dt)));
        const maxFade = (orig.outTime - nextIn) * 0.9;
        onUpdateCue(drag.moduleId, drag.cueId, {
          inTime: nextIn,
          fadeInDuration: Math.min(orig.fadeInDuration, Number(maxFade.toFixed(2))),
        });
      } else if (drag.kind === 'trim-out') {
        const nextOut = Math.max(orig.inTime + 0.25, Math.min(safeDur, snap(orig.outTime + dt)));
        const maxFade = (nextOut - orig.inTime) * 0.9;
        onUpdateCue(drag.moduleId, drag.cueId, {
          outTime: nextOut,
          fadeOutDuration: Math.min(orig.fadeOutDuration, Number(maxFade.toFixed(2))),
        });
      } else if (drag.kind === 'fade-in') {
        const maxFade = Math.max(0, orig.outTime - orig.inTime - orig.fadeOutDuration);
        const nextFade = Math.max(0, Math.min(maxFade, snap(orig.fadeInDuration + dt)));
        onUpdateCue(drag.moduleId, drag.cueId, { fadeInDuration: nextFade });
      } else if (drag.kind === 'fade-out') {
        const maxFade = Math.max(0, orig.outTime - orig.inTime - orig.fadeInDuration);
        const nextFade = Math.max(0, Math.min(maxFade, snap(orig.fadeOutDuration - dt)));
        onUpdateCue(drag.moduleId, drag.cueId, { fadeOutDuration: nextFade });
      }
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
  }, [onSeek, onUpdateCue, safeDur]);

  const startScrub = (e: React.MouseEvent) => {
    const area = areaRef.current;
    if (!area) return;
    const rect = area.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(frac * safeDur);
    dragRef.current = {
      kind: 'scrub',
      startClientX: e.clientX,
      trackWidth: rect.width,
    };
  };

  const startCueDrag = (
    e: React.MouseEvent,
    kind: DragKind,
    moduleId: ModuleId,
    cue: ModuleCue
  ) => {
    e.stopPropagation();
    const area = areaRef.current;
    if (!area) return;
    onSelectCue({ moduleId, cueId: cue.id });
    dragRef.current = {
      kind,
      moduleId,
      cueId: cue.id,
      startClientX: e.clientX,
      origCue: { ...cue },
      trackWidth: area.getBoundingClientRect().width,
    };
  };

  // Ruler tick spacing
  const tickStep = safeDur <= 16 ? 2 : safeDur <= 45 ? 4 : safeDur <= 90 ? 10 : 15;
  const ticks: number[] = [];
  for (let t = 0; t <= safeDur + 0.001; t += tickStep) {
    ticks.push(t);
  }

  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDur) * 100));
  const rangeLeftPct = Math.max(0, Math.min(100, (exportStart / safeDur) * 100));
  const rangeWidthPct = Math.max(0, Math.min(100 - rangeLeftPct, ((exportEnd - exportStart) / safeDur) * 100));

  return (
    <div className="timeline-wrap">
      <div className="timeline-labels">
        <div className="tl-label ruler">TIME (s)</div>
        <div className="tl-label">BEAT AUDIO</div>
        {TRACKS.map((tr) => (
          <div className="tl-label" key={tr.id}>
            <span style={{ color: tr.id === 'monolith' ? 'var(--accent)' : undefined }}>{tr.label}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '1px 3px', borderColor: '#2a2a2a' }}
              title={`Add visibility cue to ${tr.label}`}
              onClick={() => onAddCue(tr.id)}
            >
              <Plus size={10} />
            </button>
          </div>
        ))}
      </div>

      <div className="timeline-canvas-area" ref={areaRef}>
        {/* Export range bracket overlay */}
        <div
          className="tl-range-shade"
          style={{ left: `${rangeLeftPct}%`, width: `${rangeWidthPct}%` }}
        />

        {/* Time ruler (click/drag to scrub) */}
        <div className="tl-ruler" onMouseDown={startScrub}>
          {ticks.map((t) => (
            <div
              key={t}
              className="tl-tick"
              style={{ left: `${(t / safeDur) * 100}%` }}
            >
              {t}s
            </div>
          ))}
        </div>

        {/* Audio overview row (also scrubbable) */}
        <div className="tl-row" onMouseDown={startScrub} style={{ cursor: 'ew-resize' }}>
          <canvas ref={waveCanvasRef} className="tl-wave-canvas" />
        </div>

        {/* 3 Independent Visual Automation Tracks */}
        {TRACKS.map((tr) => {
          const cues = automation.tracks[tr.id];
          return (
            <div className="tl-row" key={tr.id} onMouseDown={startScrub}>
              {cues.map((cue) => {
                const leftPct = Math.max(0, Math.min(100, (cue.inTime / safeDur) * 100));
                const widthPct = Math.max(0.4, Math.min(100 - leftPct, ((cue.outTime - cue.inTime) / safeDur) * 100));
                const span = Math.max(0.01, cue.outTime - cue.inTime);
                const fiPct = Math.max(0, Math.min(100, (cue.fadeInDuration / span) * 100));
                const foPct = Math.max(0, Math.min(100, (cue.fadeOutDuration / span) * 100));
                const isSelected = selectedCue?.moduleId === tr.id && selectedCue?.cueId === cue.id;

                // Trapezoid fade polygon in SVG viewBox 0..100 x 0..100
                const pts = `0,100 ${fiPct},0 ${100 - foPct},0 100,100`;

                return (
                  <div
                    key={cue.id}
                    className="tl-cue"
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                    }}
                    onMouseDown={(e) => startCueDrag(e, 'move', tr.id, cue)}
                    title={`${tr.label}: ${cue.inTime.toFixed(2)}s → ${cue.outTime.toFixed(2)}s (In ${cue.fadeInDuration}s / Out ${cue.fadeOutDuration}s)`}
                  >
                    <svg className="tl-cue-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
                      <polygon
                        points={pts}
                        fill={tr.fill}
                        fillOpacity={isSelected ? 1.0 : 0.75}
                        stroke={isSelected ? 'var(--accent)' : tr.stroke}
                        strokeWidth={isSelected ? 2.5 : 1.5}
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>

                    {/* Edge trim handles */}
                    <div
                      className="tl-cue-handle left"
                      onMouseDown={(e) => startCueDrag(e, 'trim-in', tr.id, cue)}
                      title="Drag to adjust In Time"
                    />
                    <div
                      className="tl-cue-handle right"
                      onMouseDown={(e) => startCueDrag(e, 'trim-out', tr.id, cue)}
                      title="Drag to adjust Out Time"
                    />

                    {/* Fade ramp handles */}
                    <div
                      className="tl-cue-handle fade-in"
                      style={{ left: `calc(${fiPct}% - 5px)` }}
                      onMouseDown={(e) => startCueDrag(e, 'fade-in', tr.id, cue)}
                      title="Drag to adjust Fade-In ramp"
                    />
                    <div
                      className="tl-cue-handle fade-out"
                      style={{ right: `calc(${foPct}% - 5px)` }}
                      onMouseDown={(e) => startCueDrag(e, 'fade-out', tr.id, cue)}
                      title="Drag to adjust Fade-Out ramp"
                    />
                  </div>
                );
              })}
            </div>
          );
        })}

        {/* Vertical Playhead */}
        <div className="tl-playhead" style={{ left: `${playheadPct}%` }} />
      </div>
    </div>
  );
};
