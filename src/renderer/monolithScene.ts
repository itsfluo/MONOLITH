import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RGBShiftShader } from 'three/examples/jsm/shaders/RGBShiftShader.js';
import { CANVAS_HEIGHT, CANVAS_WIDTH, LAYOUT, SPECTRUM_BANDS } from '../constants';
import type { SampledAudioFrame, VisualSettings } from '../types';

// Full 1080x1920 render target eliminates ANY bloom clipping above/below the monolith band!
// Vertical FOV is mathematically matched to the original 26deg on 1080x860 so geometry stays identical.
export const MONOLITH_RENDER_WIDTH = CANVAS_WIDTH; // 1080
export const MONOLITH_RENDER_HEIGHT = CANVAS_HEIGHT; // 1920
const BASE_REF_HEIGHT = 860;
const BASE_REF_FOV_DEG = 26;
const FULL_FRAME_FOV_DEG =
  (2 * Math.atan(Math.tan(((BASE_REF_FOV_DEG * Math.PI) / 180) * 0.5) * (CANVAS_HEIGHT / BASE_REF_HEIGHT)) * 180) /
  Math.PI;

const SLAB_SIZE = 4.0;
const HALF_SLAB = SLAB_SIZE * 0.5;
const SLAB_DEPTH = 0.42;
const SPEC_TIME_SLICES = 64;

// Shared GLSL Simplex 2D Noise + deterministic ridge deformation
const NOISE_AND_HEIGHT_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,
    0.366025403784439,
    -0.577350269189626,
    0.024390243902439
  );
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x  = a0.x  * x0.x  + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

uniform float uTime;
uniform float uSubKick;
uniform float uBassTransient;
uniform float uTransientMix; // 0 = sustained subKick, 1 = sharp bassTransient
uniform float uRidgeSharpening; // pow exponent (default 2.3)
uniform float uBassLowMid;
uniform float uMidHigh;
uniform float uKickReactivity;
uniform float uRidgeHeight;
uniform float uRidgeAngle; // radians: rotates the active band relative to the wireframe grid
uniform float uBeatPulse; // subtle beat-locked pulse synced to effective BPM (0..1)
uniform float uSpectrogramMode; // 0.0 = classic monolith ridge, 1.0 = live 3D waterfall spectrogram
uniform float uSpectrogramFlip; // 0.0 = bass left (default), 1.0 = bass right (flipped)
uniform sampler2D uSpectrum;
uniform sampler2D uSpectrogram; // (SPEC_TIME_SLICES x SPECTRUM_BANDS): R = log-freq mag, G = kick/transient at past time t

struct HeightSample {
  float y;
  float peak;
  float ridgeMask;
};

HeightSample computeSpectrogram(vec2 xz) {
  float u = xz.x / ${HALF_SLAB.toFixed(1)}; // -1..1 (right +1 = live t0, left -1 = past)
  float v = xz.y / ${HALF_SLAB.toFixed(1)}; // -1..1 (+1 front-left, -1 back-right)

  float specTimeUv = clamp((u + 1.0) * 0.5, 0.0, 1.0);
  // Default (uSpectrogramFlip == 0): bass (0.0) at v=+1 (left side of t0 face), highs (1.0) at v=-1 (right)
  float freqBase = clamp((1.0 - v) * 0.5, 0.0, 1.0);
  float specFreqUv = mix(freqBase, 1.0 - freqBase, uSpectrogramFlip);

  vec2 sg = texture2D(uSpectrogram, vec2(specTimeUv, specFreqUv)).rg;
  float mag = clamp(sg.r, 0.0, 1.0);
  float kickHit = clamp(sg.g, 0.0, 1.0);

  // Linear dB spectral tilt from SUB (+0 dB, 1.0x) to HIGH (+10 dB, 3.162x)
  // Gate uses un-boosted magnitude so quiet floor stays flat on OLED black
  float gate = smoothstep(0.015, 0.09, mag);
  float freqTiltGain = pow(10.0, (specFreqUv * 10.0) / 20.0);
  float boostedMag = clamp(mag * freqTiltGain, 0.0, 1.0);

  // Calibrated logarithmic amplitude response (dB-like compression) preserving sharp peak tips
  float logMag = log(1.0 + boostedMag * 3.6) / log(4.6);
  float shaped = logMag * (0.20 + 0.80 * gate);
  // Mild sharpening modulation lets user dial peak contrast slightly without losing log detail
  float expTrim = 0.88 + max(0.0, uRidgeSharpening - 1.5) * 0.12;
  shaped = pow(clamp(shaped, 0.0, 1.0), expTrim);

  // Gentle floor shimmer keeps architectural grid alive during silences
  float floorRipple = 0.018 + (0.012 + uBeatPulse * 0.01) * smoothstep(0.0, 0.15, specTimeUv);
  float heightScale = uRidgeHeight * (0.86 + uKickReactivity * 0.24);
  float finalY = floorRipple + shaped * heightScale * (0.84 + 0.26 * kickHit);

  // Highlight live t0 spectrum face on the right side + traveling neon crests along time history
  float liveCurtain = smoothstep(0.955, 1.0, specTimeUv); // razor-sharp t0 edge indicator
  float liveHalo = smoothstep(0.84, 0.995, specTimeUv);
  float ageFade = 0.30 + 0.70 * pow(specTimeUv, 0.72);
  // Keep quiet log details crisp white while energetic peaks ignite in accent neon
  float histPeak = smoothstep(0.45, 0.92, shaped) * ageFade * (0.58 + 0.58 * kickHit);

  float peak = clamp(
    max(
      liveCurtain * (0.58 + 0.42 * shaped),
      max(liveHalo * (0.24 + 0.96 * shaped), histPeak * 0.96)
    ),
    0.0,
    1.0
  );

  HeightSample res;
  res.y = finalY;
  res.peak = peak;
  res.ridgeMask = liveHalo;
  return res;
}

HeightSample computeMonolith(vec2 xz) {
  if (uSpectrogramMode > 0.5) {
    return computeSpectrogram(xz);
  }
  float u = xz.x / ${HALF_SLAB.toFixed(1)}; // -1..1
  float v = xz.y / ${HALF_SLAB.toFixed(1)}; // -1..1

  // Rotate coordinates so the active energy ridge orbits smoothly relative to the wireframe
  float ca = cos(uRidgeAngle);
  float sa = sin(uRidgeAngle);
  vec2 uvRot = vec2(u * ca - v * sa, u * sa + v * ca);

  // At uRidgeAngle = 0, x+z=0 runs left-to-right across the 45deg isometric camera view
  float diagDist = abs(uvRot.x + uvRot.y) * 0.7071;
  float alongRaw = (uvRot.x - uvRot.y) * 0.5; // -1..1 along the ridge
  float alongNorm = clamp(alongRaw * 0.5 + 0.5, 0.0, 1.0);
  float centerSym = abs(alongRaw); // 0 at center, 1 at ends

  // Sample 32-band FFT spectrum symmetrically from center (sub/bass) outward (mids/highs)
  // Apply matching linear dB tilt (+0 dB SUB -> +10 dB HIGH) gated against floor noise
  float specCoord = clamp(pow(centerSym, 1.15) * 0.92 + 0.02, 0.0, 1.0);
  float rawSpecVal = texture2D(uSpectrum, vec2(specCoord, 0.5)).r;
  float specGate = smoothstep(0.025, 0.12, rawSpecVal);
  float specVal = clamp(rawSpecVal * mix(1.0, pow(10.0, (specCoord * 10.0) / 20.0), specGate), 0.0, 1.0);
  float specSub = texture2D(uSpectrum, vec2(0.06, 0.5)).r;

  // Smooth multi-octave organic noise driven by slow time & midHigh energy
  float nSlow = snoise(vec2(u * 1.65 + uTime * 0.16, v * 1.65 - uTime * 0.13));
  float nDetail = snoise(vec2(u * 3.8 - uTime * 0.34, v * 3.8 + uTime * 0.27));
  float nRidge = snoise(vec2(alongRaw * 4.4 + uTime * 0.42, (u + v) * 2.2));
  float nSpikes = pow(max(0.0, 0.5 + 0.5 * snoise(vec2(alongRaw * 6.5 - uTime * 0.18, uTime * 0.5))), 1.7);

  // Soft square edge envelope keeping the slab corners clean & architectural
  float edgeDist = max(abs(u), abs(v));
  float innerMask = smoothstep(1.02, 0.48, edgeDist);
  float outerHold = smoothstep(1.0, 0.80, edgeDist);

  // Base breathing elevation of white wireframe driven by bassLowMid + subtle BPM lock
  float breath = (0.045 + uBassLowMid * 0.14 + uBeatPulse * 0.025) * (0.35 + 0.65 * outerHold);
  float baseTerrain = (nSlow * 0.065 + nDetail * (0.032 + uMidHigh * 0.095)) * (0.18 + 0.82 * innerMask);

  // Sharpened transient-shaped crest (eliminates saturated blocks on compressed/808 beats)
  float rawKickEnergy = clamp(mix(uSubKick, uBassTransient, uTransientMix), 0.0, 1.0);
  float sharpKick = pow(rawKickEnergy, max(1.0, uRidgeSharpening));
  float ridgeWidth = 0.165 + sharpKick * 0.095 + specSub * 0.035;
  float ridgeGaussian = exp(-(diagDist * diagDist) / max(0.025, ridgeWidth * ridgeWidth));
  float centerFocus = exp(-(centerSym * centerSym) / 0.42);

  float subImpulse = (sharpKick * 1.18 + specSub * 0.22 * sharpKick) * centerFocus;
  float spectrumCrest = pow(specVal, 1.35) * (0.28 + 0.72 * ridgeGaussian) * outerHold;
  float ridgeNoiseShape = 0.56 + 0.44 * abs(nRidge) + nSpikes * 0.58;

  float ridgeY = ridgeGaussian * uRidgeHeight * (
    0.055 +
    spectrumCrest * 0.36 +
    subImpulse * 0.88 * uKickReactivity * ridgeNoiseShape
  );

  // Subtle secondary harmonic ripple echoing beside the main crest
  float echoWave = exp(-pow(diagDist - 0.46, 2.0) / 0.052) * pow(specVal, 1.25) * (0.06 + uMidHigh * 0.14) * outerHold;

  float finalY = breath + baseTerrain + ridgeY + echoWave;

  // Color/bloom peak activation score: sharp falloff between hits so black OLED contrast pops
  float crestFactor = ridgeGaussian * (
    smoothstep(0.18, 0.86, finalY / max(0.35, uRidgeHeight)) * 0.78 +
    sharpKick * centerFocus * 0.78 +
    pow(specVal, 1.35) * 0.32
  );
  float baseRidgeHint = ridgeGaussian * (0.10 + 0.18 * centerFocus) * (0.5 + 0.5 * smoothstep(0.05, 0.25, alongNorm * (1.0 - alongNorm) * 4.0));
  float peak = clamp(max(crestFactor, baseRidgeHint) + uBeatPulse * ridgeGaussian * 0.06, 0.0, 1.0);

  HeightSample res;
  res.y = finalY;
  res.peak = peak;
  res.ridgeMask = ridgeGaussian;
  return res;
}
`;

const WIREFRAME_VERTEX_SHADER = /* glsl */ `
${NOISE_AND_HEIGHT_GLSL}

attribute float aKind; // 0 = top grid, 1 = skirt rib, 2 = bottom/corner frame

varying float vPeak;
varying float vKind;
varying float vHeightNorm;
varying float vDepthFade;

void main() {
  vec3 pos = position;
  HeightSample hs = computeMonolith(pos.xz);

  float peakOut = 0.0;
  if (aKind < 0.5) {
    pos.y = hs.y;
    peakOut = hs.peak;
  } else if (aKind < 1.5) {
    // Vertical skirt rib top vertices follow displaced perimeter; bottom stays locked at -SLAB_DEPTH
    if (pos.y > -0.1) {
      pos.y = hs.y;
      bool isLiveEdge = (uSpectrogramMode > 0.5) && (pos.x > ${(HALF_SLAB - 0.03).toFixed(3)});
      peakOut = isLiveEdge ? max(0.55, hs.peak) : hs.peak * 0.38;
    } else {
      pos.y = -${SLAB_DEPTH.toFixed(3)};
      bool isLiveEdgeBot = (uSpectrogramMode > 0.5) && (pos.x > ${(HALF_SLAB - 0.03).toFixed(3)});
      peakOut = isLiveEdgeBot ? 0.34 : 0.0;
    }
  } else {
    // Base perimeter frame stays strictly flat
    pos.y = -${SLAB_DEPTH.toFixed(3)};
    peakOut = 0.0;
  }

  vPeak = peakOut;
  vKind = aKind;
  vHeightNorm = clamp(pos.y / 1.15, 0.0, 1.0);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  // Subtle perspective depth weighting (far grid slightly calmer, near grid sharp)
  vDepthFade = clamp(1.08 - (-mvPosition.z - 8.2) * 0.055, 0.62, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const INVERT_GLOW_TINT_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uAccentTarget: { value: new THREE.Vector3(0.70, 0.88, 0.0) },
    uGlowGain: { value: 1.5 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec3 uAccentTarget;
    uniform float uGlowGain;
    varying vec2 vUv;
    void main() {
      vec3 g = texture2D(tDiffuse, vUv).rgb;
      float energy = max(g.r, max(g.g, g.b));
      float stain = clamp(pow(energy * uGlowGain, 0.82), 0.0, 0.88);
      // Pure #FFFFFF where energy == 0; vivid neon accent stain where crest glows
      vec3 col = mix(vec3(1.0), uAccentTarget, stain);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

const WIREFRAME_FRAGMENT_SHADER = /* glsl */ `
uniform float uBloomDrive; // 0..1+ surge driven by bassPeak
uniform float uInverted; // 0.0 = dark, 1.0 = inverted crisp (#FFF bg/#000 lines), 2.0 = inverted glow-mask (#000 bg + crest only)
uniform vec3 uAccentLinear; // Dynamic accent color in linear RGB (default #E6FF00)
uniform float uAccentBloomScale; // Compensates darker hues so selective bloom triggers evenly

varying float vPeak;
varying float vKind;
varying float vHeightNorm;
varying float vDepthFade;

void main() {
  // Pass 2.0: glow-extraction pass for white-paper Invert Theme (black bg/occluder, HDR accent crest only)
  if (uInverted > 1.5) {
    if (vKind > 1.5) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    float mask = vKind > 0.5 ? smoothstep(0.32, 0.90, vPeak) * 0.45 : smoothstep(0.18, 0.58, vPeak);
    float boost = 0.85 + smoothstep(0.28, 0.92, vPeak) * (1.25 + uBloomDrive * 1.15);
    gl_FragColor = vec4(uAccentLinear * mask * boost * uAccentBloomScale, 1.0);
    return;
  }

  vec3 baseLine = mix(vec3(1.0, 1.0, 1.0), vec3(0.0, 0.0, 0.0), uInverted);

  if (vKind > 1.5) {
    // Bottom slab perimeter frame
    float b = uInverted > 0.5 ? mix(0.22, 0.0, vDepthFade) : 0.86 * vDepthFade;
    gl_FragColor = vec4(vec3(b), 1.0);
    return;
  }

  if (vKind > 0.5) {
    // Vertical skirt edges
    float yMix = smoothstep(0.25, 0.85, vPeak);
    vec3 skirtBase = uInverted > 0.5 ? vec3(mix(0.32, 0.0, vDepthFade)) : vec3(0.74 * vDepthFade);
    vec3 skirtAccent = uInverted > 0.5
      ? uAccentLinear
      : uAccentLinear * (1.0 + uAccentBloomScale * (0.15 + uBloomDrive * 0.35));
    gl_FragColor = vec4(mix(skirtBase, skirtAccent, yMix), 1.0);
    return;
  }

  float accentMix = smoothstep(0.14, 0.46, vPeak);
  if (uInverted > 0.5) {
    vec3 blackCol = vec3(mix(0.28, 0.0, vDepthFade * (0.78 + 0.22 * vHeightNorm)));
    gl_FragColor = vec4(mix(blackCol, uAccentLinear, accentMix), 1.0);
    return;
  }

  float baseWhiteLum = mix(0.76, 1.0, vDepthFade * (0.78 + 0.22 * vHeightNorm));
  vec3 whiteCol = baseLine * min(1.0, baseWhiteLum);

  // HDR boost ONLY on active accent peaks so UnrealBloomPass blooms selectively
  float bloomTrigger = smoothstep(0.24, 0.90, vPeak);
  float hdrScale = 1.0 + bloomTrigger * uAccentBloomScale * (1.28 + uBloomDrive * 1.18);
  vec3 accentCol = uAccentLinear * hdrScale;

  gl_FragColor = vec4(mix(whiteCol, accentCol, accentMix), 1.0);
}
`;

const OCCLUDER_VERTEX_SHADER = /* glsl */ `
${NOISE_AND_HEIGHT_GLSL}

attribute float aOccKind; // 0 = top surface, 1 = side skirt wall

void main() {
  vec3 pos = position;
  if (aOccKind < 0.5 || pos.y > -0.1) {
    HeightSample hs = computeMonolith(pos.xz);
    pos.y = hs.y - 0.008;
  } else {
    pos.y = -${SLAB_DEPTH.toFixed(3)};
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const OCCLUDER_FRAGMENT_SHADER = /* glsl */ `
uniform float uInverted;
void main() {
  // Mode 1.0 (white paper) => white occluder; Mode 0.0 (dark) and 2.0 (glow mask) => black occluder
  float c = (uInverted > 0.5 && uInverted < 1.5) ? 1.0 : 0.0;
  gl_FragColor = vec4(c, c, c, 1.0);
}
`;

export class MonolithScene {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private rgbShiftPass: ShaderPass;
  // Same-context inverted glow pass (active only when INVERT THEME is ON for real neon bloom on white paper)
  private invGlowComposer: EffectComposer | null = null;
  private invBloomPass: UnrealBloomPass | null = null;
  private invTintPass: ShaderPass | null = null;
  private invGlowCanvas: HTMLCanvasElement | null = null;
  private invGlowCtx: CanvasRenderingContext2D | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private spectrumData: Uint8Array;
  private spectrumTexture: THREE.DataTexture;
  private spectrogramData: Uint8Array;
  private spectrogramTexture: THREE.DataTexture;
  private uniforms: Record<string, THREE.IUniform>;
  private wireMaterial: THREE.ShaderMaterial;
  private occMaterial: THREE.ShaderMaterial;
  private monolithGroup: THREE.Group;
  private currentDensity = -1;
  private currentSpectrogramMode = false;
  private currentAccentHex = '#E6FF00';
  private accentColorObj = new THREE.Color('#E6FF00');
  private contextLost = false;
  private wireframeObj: THREE.LineSegments | null = null;
  private occluderObj: THREE.Mesh | null = null;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT, false);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Track WebGL context loss explicitly so exporter detects & reports cleanly
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
    });

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);

    // Equivalent focal length to 26deg on 1080x860 -> identical isometric framing with ZERO clipping
    this.camera = new THREE.PerspectiveCamera(
      FULL_FRAME_FOV_DEG,
      MONOLITH_RENDER_WIDTH / MONOLITH_RENDER_HEIGHT,
      0.1,
      80
    );
    // Offset principal point vertically so monolith centers cleanly at LAYOUT.monolith.centerY - 12 (948px)
    const verticalShift = CANVAS_HEIGHT * 0.5 - (LAYOUT.monolith.centerY - 12);
    this.camera.setViewOffset(
      MONOLITH_RENDER_WIDTH,
      MONOLITH_RENDER_HEIGHT,
      0,
      verticalShift,
      MONOLITH_RENDER_WIDTH,
      MONOLITH_RENDER_HEIGHT
    );

    // HalfFloat render target enables crisp HDR selective bloom
    const rt = new THREE.WebGLRenderTarget(MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT, {
      type: THREE.HalfFloatType,
      samples: this.renderer.capabilities.isWebGL2 ? 4 : 0,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(1);
    this.composer.setSize(MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT);

    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // Threshold = 1.08 keeps pure white (lum 1.0) crisp & un-bloomed!
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT),
      0.55,
      0.52,
      1.08
    );
    this.composer.addPass(this.bloomPass);

    // Subtle reactive Chromatic Aberration (rests strictly at 0.0, spikes on kick/snare transients)
    this.rgbShiftPass = new ShaderPass(RGBShiftShader);
    this.rgbShiftPass.uniforms.amount.value = 0;
    this.rgbShiftPass.uniforms.angle.value = 0;
    this.composer.addPass(this.rgbShiftPass);

    this.composer.addPass(new OutputPass());

    // 32x1 spectrum texture (RGBA8 for universal GPU compatibility)
    this.spectrumData = new Uint8Array(SPECTRUM_BANDS * 4);
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      this.spectrumData[i * 4 + 3] = 255;
    }
    this.spectrumTexture = new THREE.DataTexture(
      this.spectrumData,
      SPECTRUM_BANDS,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.spectrumTexture.minFilter = THREE.LinearFilter;
    this.spectrumTexture.magFilter = THREE.LinearFilter;
    this.spectrumTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.spectrumTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.spectrumTexture.needsUpdate = true;

    // 64x32 spectrogram waterfall history texture (X = time [past -> live t0], Y = freq [low -> high])
    this.spectrogramData = new Uint8Array(SPEC_TIME_SLICES * SPECTRUM_BANDS * 4);
    for (let i = 0; i < SPEC_TIME_SLICES * SPECTRUM_BANDS; i++) {
      this.spectrogramData[i * 4 + 3] = 255;
    }
    this.spectrogramTexture = new THREE.DataTexture(
      this.spectrogramData,
      SPEC_TIME_SLICES,
      SPECTRUM_BANDS,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.spectrogramTexture.minFilter = THREE.LinearFilter;
    this.spectrogramTexture.magFilter = THREE.LinearFilter;
    this.spectrogramTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.spectrogramTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.spectrogramTexture.needsUpdate = true;

    this.uniforms = {
      uTime: { value: 0 },
      uSubKick: { value: 0 },
      uBassTransient: { value: 0 },
      uTransientMix: { value: 0.72 },
      uRidgeSharpening: { value: 2.3 },
      uBassLowMid: { value: 0 },
      uMidHigh: { value: 0 },
      uKickReactivity: { value: 1.25 },
      uRidgeHeight: { value: 1.15 },
      uRidgeAngle: { value: 0 },
      uBeatPulse: { value: 0 },
      uSpectrogramMode: { value: 0 },
      uSpectrogramFlip: { value: 0 },
      uBloomDrive: { value: 0 },
      uInverted: { value: 0 },
      uAccentLinear: { value: new THREE.Vector3(0.795, 1.0, 0.0) },
      uAccentBloomScale: { value: 1.0 },
      uSpectrum: { value: this.spectrumTexture },
      uSpectrogram: { value: this.spectrogramTexture },
    };

    this.wireMaterial = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: WIREFRAME_VERTEX_SHADER,
      fragmentShader: WIREFRAME_FRAGMENT_SHADER,
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    this.occMaterial = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: OCCLUDER_VERTEX_SHADER,
      fragmentShader: OCCLUDER_FRAGMENT_SHADER,
      transparent: false,
      depthTest: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });

    this.monolithGroup = new THREE.Group();
    this.scene.add(this.monolithGroup);

    this.rebuildGeometry(44);
  }

  get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  get invertedGlowElement(): HTMLCanvasElement | null {
    return this.invGlowCanvas;
  }

  private ensureInvertedGlowPipeline(): void {
    if (this.invGlowComposer) return;
    const rt = new THREE.WebGLRenderTarget(MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT, {
      type: THREE.HalfFloatType,
    });
    // Shares `this.renderer` WebGL context directly -> zero cross-context buffer errors!
    const comp = new EffectComposer(this.renderer, rt);
    comp.setPixelRatio(1);
    comp.setSize(MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT);
    comp.addPass(new RenderPass(this.scene, this.camera));

    const bloom = new UnrealBloomPass(
      new THREE.Vector2(MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT),
      1.1,
      0.72,
      0.16
    );
    comp.addPass(bloom);

    const tint = new ShaderPass(INVERT_GLOW_TINT_SHADER);
    comp.addPass(tint);
    comp.addPass(new OutputPass());

    const copyCanvas = document.createElement('canvas');
    copyCanvas.width = MONOLITH_RENDER_WIDTH;
    copyCanvas.height = MONOLITH_RENDER_HEIGHT;
    this.invGlowCanvas = copyCanvas;
    this.invGlowCtx = copyCanvas.getContext('2d');
    this.invGlowComposer = comp;
    this.invBloomPass = bloom;
    this.invTintPass = tint;
  }

  get isContextLost(): boolean {
    return this.contextLost || this.renderer.getContext().isContextLost();
  }

  flush(): void {
    this.renderer.getContext().flush();
  }

  private rebuildGeometry(densityRaw: number, spectrogramMode = false): void {
    const N = Math.max(18, Math.min(80, Math.round(densityRaw)));
    if (N === this.currentDensity && spectrogramMode === this.currentSpectrogramMode) return;
    this.currentDensity = N;
    this.currentSpectrogramMode = spectrogramMode;

    if (this.wireframeObj) {
      this.wireframeObj.geometry.dispose();
      this.monolithGroup.remove(this.wireframeObj);
      this.wireframeObj = null;
    }
    if (this.occluderObj) {
      this.occluderObj.geometry.dispose();
      this.monolithGroup.remove(this.occluderObj);
      this.occluderObj = null;
    }

    // 1. Quad-grid wireframe lines (no messy diagonal triangles) + vertical skirt ribs + bottom frame
    const linePositions: number[] = [];
    const lineKinds: number[] = [];

    const pushSeg = (
      ax: number, ay: number, az: number, ak: number,
      bx: number, by: number, bz: number, bk: number
    ) => {
      linePositions.push(ax, ay, az, bx, by, bz);
      lineKinds.push(ak, bk);
    };

    const coord = (idx: number) => -HALF_SLAB + (idx / N) * SLAB_SIZE;

    // Top grid lines along X
    for (let j = 0; j <= N; j++) {
      const z = coord(j);
      for (let i = 0; i < N; i++) {
        pushSeg(coord(i), 0, z, 0, coord(i + 1), 0, z, 0);
      }
    }
    // Top grid lines along Z
    for (let i = 0; i <= N; i++) {
      const x = coord(i);
      for (let j = 0; j < N; j++) {
        pushSeg(x, 0, coord(j), 0, x, 0, coord(j + 1), 0);
      }
    }

    // Vertical side ribs connecting displaced perimeter down to the base slab
    const ribStep = Math.max(2, Math.round(N / 14));
    const addEdgeRibs = (fn: (k: number) => [number, number], stepOverride?: number) => {
      const step = stepOverride ?? ribStep;
      for (let k = 0; k <= N; k++) {
        const isCorner = k === 0 || k === N;
        if (!isCorner && k % step !== 0) continue;
        const [x, z] = fn(k);
        pushSeg(x, 0, z, 1, x, -SLAB_DEPTH, z, 1);
      }
    };
    addEdgeRibs((k) => [coord(k), HALF_SLAB]);
    addEdgeRibs((k) => [coord(k), -HALF_SLAB]);
    // In 3D Spectrogram mode, draw crisp dense vertical FFT ribs along the live t0 right edge (+X)
    addEdgeRibs((k) => [HALF_SLAB, coord(k)], spectrogramMode ? 1 : undefined);
    addEdgeRibs((k) => [-HALF_SLAB, coord(k)]);

    // Solid architectural bottom perimeter frame
    pushSeg(-HALF_SLAB, -SLAB_DEPTH, HALF_SLAB, 2, HALF_SLAB, -SLAB_DEPTH, HALF_SLAB, 2);
    pushSeg(HALF_SLAB, -SLAB_DEPTH, HALF_SLAB, 2, HALF_SLAB, -SLAB_DEPTH, -HALF_SLAB, 2);
    pushSeg(HALF_SLAB, -SLAB_DEPTH, -HALF_SLAB, 2, -HALF_SLAB, -SLAB_DEPTH, -HALF_SLAB, 2);
    pushSeg(-HALF_SLAB, -SLAB_DEPTH, -HALF_SLAB, 2, -HALF_SLAB, -SLAB_DEPTH, HALF_SLAB, 2);

    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    wireGeo.setAttribute('aKind', new THREE.Float32BufferAttribute(lineKinds, 1));
    this.wireframeObj = new THREE.LineSegments(wireGeo, this.wireMaterial);
    this.monolithGroup.add(this.wireframeObj);

    // 2. Solid pure-black occluder surface (top + 4 side walls) so back grid never muddies the ridge
    const occPositions: number[] = [];
    const occKinds: number[] = [];

    const pushTri = (
      ax: number, ay: number, az: number, ak: number,
      bx: number, by: number, bz: number, bk: number,
      cx: number, cy: number, cz: number, ck: number
    ) => {
      occPositions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      occKinds.push(ak, bk, ck);
    };

    for (let j = 0; j < N; j++) {
      const z0 = coord(j);
      const z1 = coord(j + 1);
      for (let i = 0; i < N; i++) {
        const x0 = coord(i);
        const x1 = coord(i + 1);
        pushTri(x0, 0, z0, 0, x0, 0, z1, 0, x1, 0, z1, 0);
        pushTri(x0, 0, z0, 0, x1, 0, z1, 0, x1, 0, z0, 0);
      }
    }

    const pushSkirtSide = (fn: (k: number) => [number, number], flip: boolean) => {
      for (let k = 0; k < N; k++) {
        const [x0, z0] = fn(k);
        const [x1, z1] = fn(k + 1);
        if (!flip) {
          pushTri(x0, 0, z0, 1, x0, -SLAB_DEPTH, z0, 1, x1, -SLAB_DEPTH, z1, 1);
          pushTri(x0, 0, z0, 1, x1, -SLAB_DEPTH, z1, 1, x1, 0, z1, 1);
        } else {
          pushTri(x0, 0, z0, 1, x1, -SLAB_DEPTH, z1, 1, x0, -SLAB_DEPTH, z0, 1);
          pushTri(x0, 0, z0, 1, x1, 0, z1, 1, x1, -SLAB_DEPTH, z1, 1);
        }
      }
    };
    pushSkirtSide((k) => [coord(k), HALF_SLAB], false);
    pushSkirtSide((k) => [coord(k), -HALF_SLAB], true);
    pushSkirtSide((k) => [HALF_SLAB, coord(k)], true);
    pushSkirtSide((k) => [-HALF_SLAB, coord(k)], false);

    const occGeo = new THREE.BufferGeometry();
    occGeo.setAttribute('position', new THREE.Float32BufferAttribute(occPositions, 3));
    occGeo.setAttribute('aOccKind', new THREE.Float32BufferAttribute(occKinds, 1));
    this.occluderObj = new THREE.Mesh(occGeo, this.occMaterial);
    this.monolithGroup.add(this.occluderObj);
  }

  private updateSpectrogramTexture(
    timeSec: number,
    envelopes: import('../types').ReactiveEnvelopes | null,
    windowSec: number,
    transientMix: number
  ): void {
    const safeWin = Math.max(1.0, Math.min(12.0, windowSec || 4.0));
    const data = this.spectrogramData;
    if (!envelopes || envelopes.frameCount === 0) {
      for (let i = 0; i < SPEC_TIME_SLICES * SPECTRUM_BANDS; i++) {
        const o = i * 4;
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 255;
      }
      this.spectrogramTexture.needsUpdate = true;
      return;
    }

    const fps = envelopes.analysisFps;
    const maxIdx = envelopes.frameCount - 1;
    const bands = Math.min(SPECTRUM_BANDS, envelopes.spectrumBandCount);
    const tMix = Math.max(0, Math.min(1, transientMix));

    for (let tx = 0; tx < SPEC_TIME_SLICES; tx++) {
      // tx = SPEC_TIME_SLICES - 1 -> t0 (right side, live spectrum)
      // tx = 0                    -> t0 - safeWin (left side, oldest history)
      const ageNorm = 1 - tx / (SPEC_TIME_SLICES - 1);
      const colTime = timeSec - ageNorm * safeWin;
      if (colTime < 0) {
        for (let b = 0; b < SPECTRUM_BANDS; b++) {
          const o = (b * SPEC_TIME_SLICES + tx) * 4;
          data[o] = 0;
          data[o + 1] = 0;
          data[o + 2] = 0;
          data[o + 3] = 255;
        }
        continue;
      }

      const pos = Math.min(maxIdx, colTime * fps);
      const i0 = Math.floor(pos);
      const i1 = Math.min(maxIdx, i0 + 1);
      const frac = pos - i0;

      const subKick = envelopes.subKick[i0] + (envelopes.subKick[i1] - envelopes.subKick[i0]) * frac;
      const bassTr = envelopes.bassTransient[i0] + (envelopes.bassTransient[i1] - envelopes.bassTransient[i0]) * frac;
      const kickByte = Math.max(0, Math.min(255, Math.round((subKick * (1 - tMix) + bassTr * tMix) * 255)));

      const row0 = i0 * envelopes.spectrumBandCount;
      const row1 = i1 * envelopes.spectrumBandCount;
      for (let b = 0; b < SPECTRUM_BANDS; b++) {
        const srcB = b < bands ? b : bands - 1;
        const v0 = envelopes.spectrum[row0 + srcB];
        const v1 = envelopes.spectrum[row1 + srcB];
        const magByte = Math.max(0, Math.min(255, Math.round((v0 + (v1 - v0) * frac) * 255)));
        const o = (b * SPEC_TIME_SLICES + tx) * 4;
        data[o] = magByte;
        data[o + 1] = kickByte;
        data[o + 2] = 0;
        data[o + 3] = 255;
      }
    }
    this.spectrogramTexture.needsUpdate = true;
  }

  render(
    timeSec: number,
    audio: SampledAudioFrame,
    envelopes: import('../types').ReactiveEnvelopes | null,
    settings: VisualSettings,
    bloomSurge: number, // already multiplied by bassGlow.intensity & automation opacity
    effectiveBpm = 120,
    midiOffsetSec = 0,
    monolithOpacity = 1.0,
    uiScale = 1.0,
    autoScale = 1.0,
    autoOffsetY = 0
  ): void {
    const isSpectrogram = Boolean(settings.spectrogramMode);
    this.rebuildGeometry(settings.wireframeDensity, isSpectrogram);

    const inverted = Boolean(settings.invertTheme);
    const bgHex = inverted ? 0xffffff : 0x000000;
    this.renderer.setClearColor(bgHex, 1);
    (this.scene.background as THREE.Color).setHex(bgHex);
    this.uniforms.uInverted.value = inverted ? 1.0 : 0.0;

    // Update spectrum texture & (when active) 2D waterfall spectrogram history
    const spec = audio.spectrum;
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      const byteVal = Math.max(0, Math.min(255, Math.round((spec[i] ?? 0) * 255)));
      const o = i * 4;
      this.spectrumData[o] = byteVal;
      this.spectrumData[o + 1] = byteVal;
      this.spectrumData[o + 2] = byteVal;
      this.spectrumData[o + 3] = 255;
    }
    this.spectrumTexture.needsUpdate = true;

    if (isSpectrogram) {
      this.updateSpectrogramTexture(
        timeSec,
        envelopes,
        settings.spectrogramWindowSec ?? 4.0,
        settings.reactiveFx.transientMix
      );
    }

    // Update dynamic accent color (linear RGB + bloom luminance compensation for any hue)
    if (settings.accentColor !== this.currentAccentHex) {
      this.currentAccentHex = settings.accentColor;
      this.accentColorObj.set(settings.accentColor);
      const r = this.accentColorObj.r;
      const g = this.accentColorObj.g;
      const b = this.accentColorObj.b;
      (this.uniforms.uAccentLinear.value as THREE.Vector3).set(r, g, b);
      const lum = Math.max(0.2, 0.2126 * r + 0.7152 * g + 0.0722 * b);
      this.uniforms.uAccentBloomScale.value = Math.max(0.95, Math.min(2.8, 0.92 / lum));
    }

    // Beat-locked pulse synced to effective BPM & MIDI offset
    const beatPeriod = 60 / Math.max(40, Math.min(260, effectiveBpm));
    const beatFrac = (((timeSec - midiOffsetSec) / beatPeriod) % 1 + 1) % 1;
    const beatPulse = Math.exp(-beatFrac * 5.2);

    // Update shader uniforms
    this.uniforms.uTime.value = timeSec;
    this.uniforms.uSubKick.value = audio.subKick;
    this.uniforms.uBassTransient.value = audio.bassTransient;
    this.uniforms.uTransientMix.value = settings.reactiveFx.transientMix;
    this.uniforms.uRidgeSharpening.value = settings.reactiveFx.ridgeSharpening;
    this.uniforms.uBassLowMid.value = audio.bassLowMid;
    this.uniforms.uMidHigh.value = audio.midHigh;
    this.uniforms.uKickReactivity.value = settings.kickReactivity;
    this.uniforms.uRidgeHeight.value = settings.monolithRidgeHeight;
    this.uniforms.uRidgeAngle.value = THREE.MathUtils.degToRad(settings.ridgeRotationDeg);
    this.uniforms.uBeatPulse.value = beatPulse;
    this.uniforms.uSpectrogramMode.value = isSpectrogram ? 1.0 : 0.0;
    this.uniforms.uSpectrogramFlip.value = settings.spectrogramFlipFreq ? 1.0 : 0.0;
    this.uniforms.uBloomDrive.value = Math.min(1.8, bloomSurge * 1.45);

    // Dynamic Camera: Slow Orbit (±deg sine) + FOV Kick Punch (elastic ~150ms) + Micro Snare Shake (2-3 frames)
    const camCfg = settings.dynamicCamera;
    const slowOrbit = camCfg.slowOrbitEnabled
      ? Math.sin(timeSec * 0.35) * camCfg.orbitRangeDeg
      : 0;
    const yawRad = THREE.MathUtils.degToRad(settings.monolithRotationDeg + slowOrbit);
    const tiltRad = THREE.MathUtils.degToRad(settings.monolithTiltDeg);
    const widthScale = 0.84 / Math.max(0.65, Math.min(0.95, settings.monolithWidthRatio));
    const baseDist = (12.65 * widthScale) / Math.max(0.7, settings.monolithZoom);
    const dist = baseDist - audio.bassLowMid * 0.10;
    const horiz = Math.cos(tiltRad) * dist;
    const camY = Math.sin(tiltRad) * dist + 0.08;
    this.camera.position.set(
      Math.sin(yawRad) * horiz,
      camY,
      Math.cos(yawRad) * horiz
    );
    this.camera.lookAt(0, -0.02, 0);

    // Scale monolith in 3D projection space inside the full 1080x1920 WebGL buffer
    // so UnrealBloomPass & RGBShift NEVER get cropped by a shrunk canvas edge when uiScale < 1.0
    const safeUiScale = Math.max(0.7, Math.min(1.35, uiScale || 1.0));
    const effectiveScale = Math.max(0.35, safeUiScale * Math.max(0.35, autoScale || 1.0));
    const punchScale = camCfg.fovPunchEnabled
      ? (audio.fovPunch * camCfg.fovPunchDeg * monolithOpacity) / 40
      : 0;
    const baseHalfRad = ((FULL_FRAME_FOV_DEG * Math.PI) / 180) * 0.5;
    const punchedHalfRad = baseHalfRad * Math.max(0.75, 1 - punchScale);
    this.camera.fov = (Math.atan(Math.tan(punchedHalfRad) / effectiveScale) * 2 * 180) / Math.PI;

    // Align vertical pivot strictly with MasterCompositor UI_SCALE_PIVOT_Y (950px)
    const uiPivotY = 950;
    const monoTargetY = uiPivotY + (LAYOUT.monolith.centerY - 12 + autoOffsetY - uiPivotY) * safeUiScale;
    const verticalShift = CANVAS_HEIGHT * 0.5 - monoTargetY;
    const shakeX = camCfg.microShakeEnabled ? audio.shakeX * camCfg.microShakePx * monolithOpacity * safeUiScale : 0;
    const shakeY = camCfg.microShakeEnabled ? audio.shakeY * camCfg.microShakePx * monolithOpacity * safeUiScale : 0;
    this.camera.setViewOffset(
      MONOLITH_RENDER_WIDTH,
      MONOLITH_RENDER_HEIGHT,
      shakeX,
      verticalShift + shakeY,
      MONOLITH_RENDER_WIDTH,
      MONOLITH_RENDER_HEIGHT
    );
    this.camera.updateProjectionMatrix();

    // 1. Render crisp main wireframe pass
    const radiusScale = Math.max(0.2, Math.min(1.4, settings.bassGlow.glowRadius));
    if (inverted) {
      // Pass A: compute real neon ink-bloom on black using the SAME WebGL context, then snapshot to 2D canvas
      this.ensureInvertedGlowPipeline();
      if (this.invGlowComposer && this.invBloomPass && this.invTintPass && this.invGlowCtx) {
        this.renderer.setClearColor(0x000000, 1);
        (this.scene.background as THREE.Color).setHex(0x000000);
        this.uniforms.uInverted.value = 2.0;

        const r = this.accentColorObj.r;
        const g = this.accentColorObj.g;
        const b = this.accentColorObj.b;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const darken = lum > 0.7 ? 0.78 : 1.0;
        (this.invTintPass.uniforms.uAccentTarget.value as THREE.Vector3).set(r * darken, g * darken, b * darken);
        this.invTintPass.uniforms.uGlowGain.value = 1.25 + bloomSurge * 1.15 + settings.bloomBase * 0.55;
        this.invBloomPass.strength = Math.max(0.22, settings.bloomBase * 1.45 + bloomSurge * 0.95);
        this.invBloomPass.radius = Math.min(1.15, Math.max(0.18, (0.62 + bloomSurge * 0.36) * radiusScale));
        this.invGlowComposer.render();
        this.invGlowCtx.clearRect(0, 0, MONOLITH_RENDER_WIDTH, MONOLITH_RENDER_HEIGHT);
        this.invGlowCtx.drawImage(this.renderer.domElement, 0, 0);
      }

      // Pass B: restore crisp white background & black wireframe for main pass
      this.renderer.setClearColor(0xffffff, 1);
      (this.scene.background as THREE.Color).setHex(0xffffff);
      this.uniforms.uInverted.value = 1.0;
      this.bloomPass.enabled = false;
    } else {
      this.bloomPass.enabled = true;
      this.bloomPass.strength = Math.max(0, settings.bloomBase + bloomSurge * 0.62);
      this.bloomPass.radius = Math.min(1.05, Math.max(0.08, (0.46 + bloomSurge * 0.34) * radiusScale));
    }

    // Reactive Chromatic Aberration (RGBShiftShader): strictly 0 at rest, crisp pulse on drops
    const fxCfg = settings.reactiveFx;
    const rgbAmt = fxCfg.rgbShiftEnabled
      ? audio.rgbShift * fxCfg.rgbShiftAmount * monolithOpacity * Math.min(1.2, effectiveScale)
      : 0;
    this.rgbShiftPass.enabled = rgbAmt > 0.0001;
    this.rgbShiftPass.uniforms.amount.value = rgbAmt;
    this.rgbShiftPass.uniforms.angle.value = timeSec * 1.4;

    // Synchronous render into offscreen WebGL buffer
    this.composer.render();
  }

  dispose(): void {
    this.wireframeObj?.geometry.dispose();
    this.occluderObj?.geometry.dispose();
    this.wireMaterial.dispose();
    this.occMaterial.dispose();
    this.spectrumTexture.dispose();
    this.spectrogramTexture.dispose();
    this.invGlowComposer?.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
