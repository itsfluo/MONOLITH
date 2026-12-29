import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { ACCENT_SWATCHES } from '../constants';
import { isFullHexColor, isValidHexColor, normalizeHexColor } from '../utils/color';
import type {
  BassGlowMode,
  BassGlowSettings,
  DynamicCameraSettings,
  FilmGrainSettings,
  ReactiveFxSettings,
  VisualSettings,
} from '../types';

interface VisualTabProps {
  settings: VisualSettings;
  bassPeakLive: number;
  bassPeakRawLive: number;
  bassTriggeredLive: boolean;
  onChange: (patch: Partial<VisualSettings>) => void;
  onChangeBassGlow: (patch: Partial<BassGlowSettings>) => void;
  onChangeFilmGrain: (patch: Partial<FilmGrainSettings>) => void;
  onChangeCamera: (patch: Partial<DynamicCameraSettings>) => void;
  onChangeReactiveFx: (patch: Partial<ReactiveFxSettings>) => void;
}

export const VisualTab: React.FC<VisualTabProps> = ({
  settings,
  bassPeakLive,
  bassPeakRawLive,
  bassTriggeredLive,
  onChange,
  onChangeBassGlow,
  onChangeFilmGrain,
  onChangeCamera,
  onChangeReactiveFx,
}) => {
  const bg = settings.bassGlow;
  const fg = settings.filmGrain;
  const cam = settings.dynamicCamera;
  const rfx = settings.reactiveFx;
  const [hexDraft, setHexDraft] = useState(settings.accentColor);
  const hexFocusedRef = useRef(false);

  // Never overwrite the field while the user is actively typing a hex code
  useEffect(() => {
    if (!hexFocusedRef.current) {
      setHexDraft(settings.accentColor);
    }
  }, [settings.accentColor]);

  const handleHexInput = (val: string) => {
    // Allow optional leading '#' and hex digits only; never expand 3-char codes mid-typing
    const cleaned = val.replace(/[^#0-9a-fA-F]/g, '').slice(0, 7);
    setHexDraft(cleaned);
    if (isFullHexColor(cleaned)) {
      onChange({ accentColor: normalizeHexColor(cleaned) });
    }
  };

  const commitHexInput = () => {
    hexFocusedRef.current = false;
    if (isValidHexColor(hexDraft)) {
      const normalized = normalizeHexColor(hexDraft);
      setHexDraft(normalized);
      onChange({ accentColor: normalized });
    } else {
      setHexDraft(settings.accentColor);
    }
  };

  return (
    <>
      <div className="section">
        <div className="section-header">
          <span className="section-title">Accent Color (Replace #E6FF00)</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '2px 6px' }}
            onClick={() => onChange({ accentColor: '#E6FF00' })}
            title="Reset to default Fluo Yellow (#E6FF00)"
          >
            <RotateCcw size={10} />
            RESET
          </button>
        </div>

        <div className="color-picker-row">
          <input
            type="color"
            className="color-wheel-input"
            value={normalizeHexColor(settings.accentColor)}
            onChange={(e) => onChange({ accentColor: e.target.value.toUpperCase() })}
            title="Open color wheel"
          />
          <input
            type="text"
            value={hexDraft}
            onFocus={() => {
              hexFocusedRef.current = true;
            }}
            onChange={(e) => handleHexInput(e.target.value)}
            onBlur={commitHexInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                (e.currentTarget as HTMLInputElement).blur();
              } else if (e.key === 'Escape') {
                setHexDraft(settings.accentColor);
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            placeholder="#E6FF00"
            maxLength={7}
          />
          <span className="hint-text" style={{ color: settings.accentColor }}>
            HEX
          </span>
        </div>

        <div className="swatch-row">
          {ACCENT_SWATCHES.map((sw) => (
            <button
              key={sw.hex}
              type="button"
              className={`color-swatch ${settings.accentColor.toUpperCase() === sw.hex ? 'active' : ''}`}
              style={{ background: sw.hex }}
              title={`${sw.name} (${sw.hex})`}
              onClick={() => onChange({ accentColor: sw.hex })}
            />
          ))}
        </div>

        <div className="field-inline" style={{ paddingTop: 4, borderTop: '1px solid var(--border-hairline)' }}>
          <div
            className={`toggle ${settings.invertTheme ? 'on' : ''}`}
            onClick={() => onChange({ invertTheme: !settings.invertTheme })}
            role="switch"
            aria-checked={settings.invertTheme}
            tabIndex={0}
            title="Invert primary and secondary colors (#000000 <-> #FFFFFF)"
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            INVERT THEME
          </div>
          <span className="hint-text">
            {settings.invertTheme ? '#FFFFFF BG / #000000 FG' : '#000000 BG / #FFFFFF FG'}
          </span>
        </div>

        <div className="field-row" style={{ paddingTop: 4, borderTop: '1px solid var(--border-hairline)' }}>
          <div className="field-label">
            <span>UI SCALE (FRAME)</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {Math.abs((settings.uiScale ?? 1) - 1) > 0.005 ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '1px 4px', fontSize: 9 }}
                  onClick={() => onChange({ uiScale: 1.0 })}
                  title="Reset UI Scale to 100%"
                >
                  <RotateCcw size={9} />
                  100%
                </button>
              ) : null}
              <span className="field-val accent">{Math.round((settings.uiScale ?? 1) * 100)}%</span>
            </span>
          </div>
          <input
            className="accent-slider"
            type="range"
            min={0.7}
            max={1.35}
            step={0.01}
            value={Math.max(0.7, settings.uiScale ?? 1.0)}
            onChange={(e) => onChange({ uiScale: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="section accent-border">
        <div className="section-header">
          <span className="section-title">Bass-Reactive Glow (20–100 Hz)</span>
          <div
            className={`toggle ${bg.enabled ? 'on' : ''}`}
            onClick={() => onChangeBassGlow({ enabled: !bg.enabled })}
            role="switch"
            aria-checked={bg.enabled}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            {bg.enabled ? 'ON' : 'OFF'}
          </div>
        </div>

        {/* Live Threshold LED & Peak Meter */}
        <div className="field-row">
          <div className="field-label">
            <span>PEAK DETECTOR</span>
            <span className={`field-val ${bassTriggeredLive ? 'accent' : ''}`}>
              {bassTriggeredLive ? 'TRIGGERED' : 'IDLE'} · {Math.round(bassPeakRawLive * 100)}%
            </span>
          </div>
          <div className="bass-meter-row">
            <span className={`bass-led ${bg.enabled && bassTriggeredLive ? 'hot' : ''}`} />
            <div className="bass-bar-track">
              <div
                className="bass-bar-fill"
                style={{ width: `${Math.min(100, bassPeakRawLive * 100)}%` }}
              />
              <div
                className="bass-bar-fill peak"
                style={{ width: `${Math.min(100, bassPeakLive * 100)}%`, height: '50%' }}
              />
              <div
                className="bass-threshold-line"
                style={{ left: `${bg.threshold * 100}%` }}
              />
            </div>
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>MODE</span>
          </div>
          <div className="segmented">
            {([
              ['both', 'BOTH'],
              ['bloom', 'BLOOM SURGE'],
              ['aura', 'AMBIENT AURA'],
            ] as Array<[BassGlowMode, string]>).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={bg.mode === mode ? 'active' : ''}
                onClick={() => onChangeBassGlow({ mode })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>BASS THRESHOLD</span>
            <span className="field-val accent">{bg.threshold.toFixed(2)}</span>
          </div>
          <input
            className="accent-slider"
            type="range"
            min={0.1}
            max={0.92}
            step={0.01}
            value={bg.threshold}
            onChange={(e) => onChangeBassGlow({ threshold: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>GLOW INTENSITY</span>
            <span className="field-val accent">{Math.round(bg.intensity * 100)}%</span>
          </div>
          <input
            className="accent-slider"
            type="range"
            min={0}
            max={1.5}
            step={0.02}
            value={bg.intensity}
            onChange={(e) => onChangeBassGlow({ intensity: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>DECAY / RELEASE (ms)</span>
            <span className="field-val">{Math.round(bg.releaseMs)} ms</span>
          </div>
          <input
            type="range"
            min={120}
            max={400}
            step={5}
            value={bg.releaseMs}
            onChange={(e) => onChangeBassGlow({ releaseMs: Number(e.target.value) })}
          />
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <div className="field-label">
              <span>GLOW SPREAD</span>
              <span className="field-val accent">{Math.round(bg.glowRadius * 100)}%</span>
            </div>
            <input
              className="accent-slider"
              type="range"
              min={0.2}
              max={1.4}
              step={0.02}
              value={bg.glowRadius}
              onChange={(e) => onChangeBassGlow({ glowRadius: Number(e.target.value) })}
            />
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>AURA SIZE</span>
              <span className="field-val accent">{Math.round(bg.auraSize * 100)}%</span>
            </div>
            <input
              className="accent-slider"
              type="range"
              min={0.25}
              max={1.25}
              step={0.02}
              value={bg.auraSize}
              onChange={(e) => onChangeBassGlow({ auraSize: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <div className="field-label">
              <span>ATTACK</span>
              <span className="field-val">{Math.round(bg.attackMs)}ms</span>
            </div>
            <input
              type="range"
              min={5}
              max={15}
              step={1}
              value={bg.attackMs}
              onChange={(e) => onChangeBassGlow({ attackMs: Number(e.target.value) })}
            />
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>AURA MAX</span>
              <span className="field-val">{Math.round(bg.auraMaxOpacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.04}
              max={0.28}
              step={0.01}
              value={bg.auraMaxOpacity}
              onChange={(e) => onChangeBassGlow({ auraMaxOpacity: Number(e.target.value) })}
            />
          </div>
        </div>
        <div className="hint-text">
          Lower <strong>Glow Spread</strong> &amp; <strong>Aura Size</strong> to keep the halo tightly inside Reels/TikTok safe zones without clipping. Anti-banding triangular dithering active.
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">Monolith 3D &amp; Bloom</span>
        </div>

        <div className={`spectrogram-toggle-card ${settings.spectrogramMode ? 'active' : ''}`}>
          <div
            className={`toggle toggle-lg ${settings.spectrogramMode ? 'on' : ''}`}
            onClick={() => onChange({ spectrogramMode: !settings.spectrogramMode })}
            role="switch"
            aria-checked={Boolean(settings.spectrogramMode)}
            tabIndex={0}
          >
            <span className="toggle-text">
              <span>3D SPECTROGRAM</span>
              <span className="toggle-sub">LIVE t0 RIGHT • LOG • +0→+10dB TILT</span>
            </span>
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
          </div>

          {settings.spectrogramMode ? (
            <>
              <div className="field-row">
                <div className="field-label">
                  <span>TIME WINDOW</span>
                  <span className="field-val accent">{(settings.spectrogramWindowSec ?? 4.0).toFixed(1)} s</span>
                </div>
                <input
                  className="accent-slider"
                  type="range"
                  min={1.5}
                  max={8.0}
                  step={0.1}
                  value={settings.spectrogramWindowSec ?? 4.0}
                  onChange={(e) => onChange({ spectrogramWindowSec: Number(e.target.value) })}
                />
              </div>
              <div className="field-inline">
                <div
                  className={`toggle ${settings.spectrogramFlipFreq ? 'on' : ''}`}
                  onClick={() => onChange({ spectrogramFlipFreq: !settings.spectrogramFlipFreq })}
                  role="switch"
                  aria-checked={Boolean(settings.spectrogramFlipFreq)}
                  tabIndex={0}
                >
                  <span className="toggle-box">
                    <span className="toggle-knob" />
                  </span>
                  FLIP BASS / TREBLE
                </div>
                <span className="field-val" style={{ fontSize: 9 }}>
                  {settings.spectrogramFlipFreq ? 'HIGH ← / BASS →' : 'BASS ← / HIGH →'}
                </span>
              </div>
            </>
          ) : null}
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>BLOOM BASE INTENSITY</span>
            <span className="field-val">{settings.bloomBase.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1.4}
            step={0.02}
            value={settings.bloomBase}
            onChange={(e) => onChange({ bloomBase: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>WIREFRAME DENSITY</span>
            <span className="field-val">
              {settings.wireframeDensity}×{settings.wireframeDensity}
            </span>
          </div>
          <input
            type="range"
            min={20}
            max={76}
            step={2}
            value={settings.wireframeDensity}
            onChange={(e) => onChange({ wireframeDensity: Number(e.target.value) })}
          />
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <div className="field-label">
              <span>TRANSIENT MIX</span>
              <span className="field-val accent">{Math.round(rfx.transientMix * 100)}%</span>
            </div>
            <input
              className="accent-slider"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={rfx.transientMix}
              onChange={(e) => onChangeReactiveFx({ transientMix: Number(e.target.value) })}
              title="0% = Sustained Bass RMS, 100% = Sharp Bass Transients"
            />
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>SHARPENING</span>
              <span className="field-val">{rfx.ridgeSharpening.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={1.0}
              max={3.5}
              step={0.05}
              value={rfx.ridgeSharpening}
              onChange={(e) => onChangeReactiveFx({ ridgeSharpening: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>KICK REACTIVITY</span>
            <span className="field-val">{settings.kickReactivity.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min={0.2}
            max={2.2}
            step={0.05}
            value={settings.kickReactivity}
            onChange={(e) => onChange({ kickReactivity: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>ACCENT BAND ORIENTATION</span>
            <span className="field-val accent">{settings.ridgeRotationDeg}°</span>
          </div>
          <input
            className="accent-slider"
            type="range"
            min={0}
            max={180}
            step={1}
            value={settings.ridgeRotationDeg}
            onChange={(e) => onChange({ ridgeRotationDeg: Number(e.target.value) })}
          />
          <div className="btn-row">
            {[
              { deg: 0, lbl: '0° DIAG' },
              { deg: 45, lbl: '45° EDGE' },
              { deg: 90, lbl: '90° CROSS' },
              { deg: 135, lbl: '135° EDGE' },
            ].map((p) => (
              <button
                key={p.deg}
                type="button"
                className={`btn btn-ghost btn-sm ${settings.ridgeRotationDeg === p.deg ? 'active' : ''}`}
                style={{ padding: '3px 4px', fontSize: 9 }}
                onClick={() => onChange({ ridgeRotationDeg: p.deg })}
              >
                {p.lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>RIDGE HEIGHT</span>
            <span className="field-val">{settings.monolithRidgeHeight.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.4}
            max={1.8}
            step={0.05}
            value={settings.monolithRidgeHeight}
            onChange={(e) => onChange({ monolithRidgeHeight: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>ENVELOPE SMOOTHING</span>
            <span className="field-val">{Math.round(settings.smoothing * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={settings.smoothing}
            onChange={(e) => onChange({ smoothing: Number(e.target.value) })}
          />
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <div className="field-label">
              <span>ROTATION</span>
              <span className="field-val">{settings.monolithRotationDeg}°</span>
            </div>
            <input
              type="range"
              min={15}
              max={75}
              step={1}
              value={settings.monolithRotationDeg}
              onChange={(e) => onChange({ monolithRotationDeg: Number(e.target.value) })}
            />
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>TILT</span>
              <span className="field-val">{settings.monolithTiltDeg}°</span>
            </div>
            <input
              type="range"
              min={24}
              max={44}
              step={1}
              value={settings.monolithTiltDeg}
              onChange={(e) => onChange({ monolithTiltDeg: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="field-grid-2">
          <div className="field-row">
            <div className="field-label">
              <span>ZOOM</span>
              <span className="field-val">{settings.monolithZoom.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.78}
              max={1.32}
              step={0.02}
              value={settings.monolithZoom}
              onChange={(e) => onChange({ monolithZoom: Number(e.target.value) })}
            />
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>SLAB WIDTH</span>
              <span className="field-val">{Math.round(settings.monolithWidthRatio * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.74}
              max={0.9}
              step={0.01}
              value={settings.monolithWidthRatio}
              onChange={(e) => onChange({ monolithWidthRatio: Number(e.target.value) })}
            />
          </div>
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">Dynamic Camera &amp; Chromatic FX</span>
        </div>

        <div className="field-grid-2">
          <div
            className={`toggle ${cam.slowOrbitEnabled ? 'on' : ''}`}
            onClick={() => onChangeCamera({ slowOrbitEnabled: !cam.slowOrbitEnabled })}
            role="switch"
            aria-checked={cam.slowOrbitEnabled}
            tabIndex={0}
          >
            <span className="toggle-box"><span className="toggle-knob" /></span>
            SLOW ORBIT
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>±ANGLE</span>
              <span className="field-val">{cam.orbitRangeDeg}°</span>
            </div>
            <input
              type="range"
              min={1}
              max={18}
              step={1}
              disabled={!cam.slowOrbitEnabled}
              value={cam.orbitRangeDeg}
              onChange={(e) => onChangeCamera({ orbitRangeDeg: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="field-grid-2">
          <div
            className={`toggle ${cam.fovPunchEnabled ? 'on' : ''}`}
            onClick={() => onChangeCamera({ fovPunchEnabled: !cam.fovPunchEnabled })}
            role="switch"
            aria-checked={cam.fovPunchEnabled}
            tabIndex={0}
          >
            <span className="toggle-box"><span className="toggle-knob" /></span>
            FOV PUNCH
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>KICK DEG</span>
              <span className="field-val accent">{cam.fovPunchDeg.toFixed(1)}°</span>
            </div>
            <input
              className="accent-slider"
              type="range"
              min={0.5}
              max={6}
              step={0.1}
              disabled={!cam.fovPunchEnabled}
              value={cam.fovPunchDeg}
              onChange={(e) => onChangeCamera({ fovPunchDeg: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="field-grid-2">
          <div
            className={`toggle ${cam.microShakeEnabled ? 'on' : ''}`}
            onClick={() => onChangeCamera({ microShakeEnabled: !cam.microShakeEnabled })}
            role="switch"
            aria-checked={cam.microShakeEnabled}
            tabIndex={0}
          >
            <span className="toggle-box"><span className="toggle-knob" /></span>
            SNARE SHAKE
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>MAX PX</span>
              <span className="field-val">{cam.microShakePx.toFixed(1)} px</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={5}
              step={0.25}
              disabled={!cam.microShakeEnabled}
              value={cam.microShakePx}
              onChange={(e) => onChangeCamera({ microShakePx: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="field-grid-2">
          <div
            className={`toggle ${rfx.rgbShiftEnabled ? 'on' : ''}`}
            onClick={() => onChangeReactiveFx({ rgbShiftEnabled: !rfx.rgbShiftEnabled })}
            role="switch"
            aria-checked={rfx.rgbShiftEnabled}
            tabIndex={0}
          >
            <span className="toggle-box"><span className="toggle-knob" /></span>
            RGB SHIFT
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>PEAK AMT</span>
              <span className="field-val accent">{(rfx.rgbShiftAmount * 1000).toFixed(1)}‰</span>
            </div>
            <input
              className="accent-slider"
              type="range"
              min={0.0005}
              max={0.008}
              step={0.0002}
              disabled={!rfx.rgbShiftEnabled}
              value={rfx.rgbShiftAmount}
              onChange={(e) => onChangeReactiveFx({ rgbShiftAmount: Number(e.target.value) })}
            />
          </div>
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">MIDI &amp; Waveform Modules</span>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>WAVEFORM ENGINE</span>
            <span className="field-val accent">
              {settings.waveformDisplayMode === 'oscilloscope' ? 'LIVE SCOPE' : 'ENHANCED PEAKS'}
            </span>
          </div>
          <div className="segmented">
            <button
              type="button"
              className={settings.waveformDisplayMode !== 'oscilloscope' ? 'active' : ''}
              onClick={() => onChange({ waveformDisplayMode: 'enhanced' })}
            >
              ENHANCED PEAKS
            </button>
            <button
              type="button"
              className={settings.waveformDisplayMode === 'oscilloscope' ? 'active' : ''}
              onClick={() => onChange({ waveformDisplayMode: 'oscilloscope' })}
            >
              LIVE OSCILLOSCOPE
            </button>
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>DYNAMIC PUNCH (EXPANSION)</span>
            <span className="field-val accent">pow({(settings.waveformDynamicPunch ?? 2.2).toFixed(1)})</span>
          </div>
          <input
            className="accent-slider"
            type="range"
            min={1.0}
            max={3.5}
            step={0.1}
            value={settings.waveformDynamicPunch ?? 2.2}
            onChange={(e) => onChange({ waveformDynamicPunch: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>MODULE WIDTH (MIDI / WAVE)</span>
            <span className="field-val">
              {settings.moduleWidth}px ({Math.round((settings.moduleWidth / 1080) * 100)}%)
            </span>
          </div>
          <input
            type="range"
            min={620}
            max={860}
            step={4}
            value={settings.moduleWidth}
            onChange={(e) => onChange({ moduleWidth: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>MIDI SIDE FADE MASK</span>
            <span className="field-val">{Math.round(settings.midiFadeMaskRatio * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.06}
            max={0.22}
            step={0.01}
            value={settings.midiFadeMaskRatio}
            onChange={(e) => onChange({ midiFadeMaskRatio: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>WAVEFORM SIDE FADE MASK</span>
            <span className="field-val">{Math.round((settings.waveformFadeMaskRatio ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={0.24}
            step={0.01}
            value={settings.waveformFadeMaskRatio ?? 0}
            onChange={(e) => onChange({ waveformFadeMaskRatio: Number(e.target.value) })}
          />
        </div>

        <div className="field-inline">
          <div
            className={`toggle ${settings.waveformBorder ? 'on' : ''}`}
            onClick={() => onChange({ waveformBorder: !settings.waveformBorder })}
            role="switch"
            aria-checked={settings.waveformBorder}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            WAVEFORM 1PX BORDER
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>WAVEFORM STYLE</span>
            <span className="field-val">{settings.waveformBarCount} pts</span>
          </div>
          <div className="segmented">
            <button
              type="button"
              className={settings.waveformStyle === 'bars' ? 'active' : ''}
              onClick={() => onChange({ waveformStyle: 'bars' })}
            >
              PEAK BARS
            </button>
            <button
              type="button"
              className={settings.waveformStyle === 'curve' ? 'active' : ''}
              onClick={() => onChange({ waveformStyle: 'curve' })}
            >
              MIRROR CURVE
            </button>
          </div>
          <input
            type="range"
            min={140}
            max={240}
            step={4}
            value={settings.waveformBarCount}
            onChange={(e) => onChange({ waveformBarCount: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">FILMGRAIN Overlay</span>
          <div
            className={`toggle ${fg.enabled ? 'on' : ''}`}
            onClick={() => onChangeFilmGrain({ enabled: !fg.enabled })}
            role="switch"
            aria-checked={fg.enabled}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            {fg.enabled ? 'ON' : 'OFF'}
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>INTENSITY</span>
            <span className="field-val accent">{Math.round(fg.intensity * 100)}%</span>
          </div>
          <input
            className="accent-slider"
            type="range"
            min={0.05}
            max={1}
            step={0.01}
            value={fg.intensity}
            onChange={(e) => onChangeFilmGrain({ intensity: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>GRAIN FPS</span>
            <span className="field-val accent">{Math.round(fg.fps)} FPS</span>
          </div>
          <input
            className="accent-slider"
            type="range"
            min={1}
            max={60}
            step={1}
            value={fg.fps}
            onChange={(e) => onChangeFilmGrain({ fps: Number(e.target.value) })}
          />
          <div className="btn-row">
            {[8, 12, 18, 24, 30, 60].map((val) => (
              <button
                key={val}
                type="button"
                className={`btn btn-ghost btn-sm ${Math.round(fg.fps) === val ? 'active' : ''}`}
                style={{ padding: '3px 2px', fontSize: 9 }}
                onClick={() => onChangeFilmGrain({ fps: val })}
              >
                {val}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>GRAIN SIZE</span>
            <span className="field-val">{fg.size.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min={1}
            max={3}
            step={0.1}
            value={fg.size}
            onChange={(e) => onChangeFilmGrain({ size: Number(e.target.value) })}
          />
        </div>

        <div className="segmented">
          <button
            type="button"
            className={fg.soft ? 'active' : ''}
            onClick={() => onChangeFilmGrain({ soft: true })}
          >
            SOFT (35MM)
          </button>
          <button
            type="button"
            className={!fg.soft ? 'active' : ''}
            onClick={() => onChangeFilmGrain({ soft: false })}
          >
            CRISP (16MM)
          </button>
        </div>

        <div className="hint-text">
          Grana procedurale deterministica visibile sia su nero <code>#000000</code> sia sulle alte luci; si aggiorna esattamente a <strong>{Math.round(fg.fps)} FPS</strong> anche nell&apos;export MP4 a 60fps e si dissolve con il <code>Master Visual Fade</code>.
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <span className="section-title">HUD Guides &amp; Micro-HUD</span>
        </div>

        <div className="field-inline">
          <div
            className={`toggle ${settings.showTechHud ? 'on' : ''}`}
            onClick={() => onChange({ showTechHud: !settings.showTechHud })}
            role="switch"
            aria-checked={settings.showTechHud}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            SHOW TECHNICAL HUD
          </div>
        </div>

        {settings.showTechHud ? (
          <>
            <div className="field-row">
              <span className="field-label">HUD LABEL (VUOTO = BPM AUTO)</span>
              <input
                type="text"
                value={settings.techHudLabel}
                onChange={(e) => onChange({ techHudLabel: e.target.value })}
                placeholder="es. MONOLITH // 130 BPM"
              />
            </div>
            <div className="field-row">
              <div className="field-label">
                <span>HUD TEXT SIZE</span>
                <span className="field-val accent">{Math.round(settings.techHudFontSize ?? 13)} px</span>
              </div>
              <input
                className="accent-slider"
                type="range"
                min={10}
                max={42}
                step={1}
                value={settings.techHudFontSize ?? 13}
                onChange={(e) => onChange({ techHudFontSize: Number(e.target.value) })}
              />
            </div>
          </>
        ) : null}

        <div className="field-inline">
          <div
            className={`toggle ${settings.showProgressBar ? 'on' : ''}`}
            onClick={() => onChange({ showProgressBar: !settings.showProgressBar })}
            role="switch"
            aria-checked={settings.showProgressBar}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            IN → OUT PROGRESS BAR
          </div>
        </div>

        {settings.showProgressBar ? (
          <div className="field-row">
            <div className="field-label">
              <span>PROGRESS BAR FADE MASK</span>
              <span className="field-val">{Math.round((settings.progressBarFadeMaskRatio ?? 0) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.45}
              step={0.01}
              value={settings.progressBarFadeMaskRatio ?? 0}
              onChange={(e) => onChange({ progressBarFadeMaskRatio: Number(e.target.value) })}
            />
          </div>
        ) : null}

        <div className="field-inline">
          <div
            className={`toggle ${settings.showBandFrames ? 'on' : ''}`}
            onClick={() => onChange({ showBandFrames: !settings.showBandFrames })}
            role="switch"
            aria-checked={settings.showBandFrames}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            DASHED FRAMES (TRATTEGGI)
          </div>
        </div>

        <div className="field-inline">
          <div
            className={`toggle ${settings.showBandLabels ? 'on' : ''}`}
            onClick={() => onChange({ showBandLabels: !settings.showBandLabels })}
            role="switch"
            aria-checked={settings.showBandLabels}
            tabIndex={0}
          >
            <span className="toggle-box">
              <span className="toggle-knob" />
            </span>
            MODULE LABELS (SCRITTE)
          </div>
        </div>

        <div className="hint-text">
          Micro-HUD (timecode + <code>■</code> bass flash + label) sopra il MIDI; barra di avanzamento <code>IN→OUT</code> appena sotto il limite della safe zone inferiore (y=1538px).
        </div>
      </div>
    </>
  );
};
