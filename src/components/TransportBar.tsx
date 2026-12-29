import React from 'react';
import { Play, Pause, SkipBack, Repeat, Volume2 } from 'lucide-react';

interface TransportBarProps {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  loopEnabled: boolean;
  volume: number;
  exportStart: number;
  exportEnd: number;
  disabled: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onChangeVolume: (vol: number) => void;
  onSetRangeIn: () => void;
  onSetRangeOut: () => void;
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const s = Math.floor(rem);
  const ms = Math.floor((rem - s) * 1000);
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  isPlaying,
  currentTime,
  duration,
  loopEnabled,
  volume,
  exportStart,
  exportEnd,
  disabled,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onChangeVolume,
  onSetRangeIn,
  onSetRangeOut,
}) => {
  return (
    <div className="transport-bar">
      <div className="transport-left">
        <button
          type="button"
          className="btn btn-accent btn-sm"
          onClick={onTogglePlay}
          disabled={disabled}
          title="Play / Pause (Space)"
          style={{ width: 78 }}
        >
          {isPlaying ? <Pause size={12} /> : <Play size={12} />}
          {isPlaying ? 'PAUSE' : 'PLAY'}
        </button>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onStop}
          disabled={disabled}
          title="Return to start"
        >
          <SkipBack size={12} />
        </button>

        <button
          type="button"
          className={`btn btn-ghost btn-sm ${loopEnabled ? 'active' : ''}`}
          onClick={onToggleLoop}
          disabled={disabled}
          title={`Loop preview between IN (${exportStart.toFixed(1)}s) and OUT (${exportEnd.toFixed(1)}s)`}
        >
          <Repeat size={12} />
          LOOP IN–OUT
        </button>

        <div className="timecode">{formatTimecode(currentTime)}</div>
        <div className="timecode-sub">/ {formatTimecode(duration)}</div>
      </div>

      <div className="transport-right">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={disabled}
          onClick={onSetRangeIn}
          title="Set Export In point at playhead (I)"
        >
          [ IN {exportStart.toFixed(1)}s
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={disabled}
          onClick={onSetRangeOut}
          title="Set Export Out point at playhead (O)"
        >
          OUT {exportEnd.toFixed(1)}s ]
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: 112 }}>
          <Volume2 size={13} color="#888" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={volume}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            title="Preview monitoring volume (does NOT affect exported audio)"
          />
        </div>
      </div>
    </div>
  );
};
