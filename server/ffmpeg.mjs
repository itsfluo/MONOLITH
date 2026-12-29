import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

function probeBinary(binPath) {
  try {
    const res = spawnSync(binPath, ['-version'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    });
    if (res.status === 0 && res.stdout) {
      const firstLine = res.stdout.split(/\r?\n/)[0]?.trim() || 'ffmpeg';
      return { ok: true, version: firstLine };
    }
  } catch {
    // ignore
  }
  return { ok: false, version: null };
}

function probeHardwareEncoder(binPath, encoderName) {
  const isHevc = encoderName.includes('hevc');
  const tmpOut = path.join(os.tmpdir(), `monolith_probe_${encoderName}_${process.pid}.mp4`);
  try {
    const encArgs = [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', 'color=c=black:s=640x640:d=0.2:r=30',
      '-frames:v', '4',
      '-c:v', encoderName,
      '-pix_fmt', 'yuv420p',
    ];
    if (isHevc) {
      encArgs.push('-tag:v', 'hvc1');
    }
    encArgs.push('-movflags', '+faststart', tmpOut);

    const res = spawnSync(binPath, encArgs, { timeout: 8000, windowsHide: true, encoding: 'utf8' });
    if (res.status !== 0 || !existsSync(tmpOut)) return false;

    // Strict MP4 header check: reject broken 2018 hevc_amf builds emitting missing VPS/SPS warnings
    if (isHevc) {
      const probe = spawnSync(binPath, ['-hide_banner', '-i', tmpOut], {
        timeout: 5000,
        windowsHide: true,
        encoding: 'utf8',
      });
      const combined = `${probe.stdout || ''}\n${probe.stderr || ''}`;
      if (/VPS \d+ does not exist|SPS \d+ does not exist|non-existing PPS/i.test(combined)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  } finally {
    try {
      if (existsSync(tmpOut)) unlinkSync(tmpOut);
    } catch {
      // ignore
    }
  }
}

export function detectHardwareEncoders(binPath) {
  if (!binPath) {
    return {
      h264_amf: false,
      hevc_amf: false,
      h264_nvenc: false,
      hevc_nvenc: false,
      h264_videotoolbox: false,
      hevc_videotoolbox: false,
    };
  }
  const isMac = process.platform === 'darwin';
  return {
    h264_amf: isMac ? false : probeHardwareEncoder(binPath, 'h264_amf'),
    hevc_amf: isMac ? false : probeHardwareEncoder(binPath, 'hevc_amf'),
    h264_nvenc: isMac ? false : probeHardwareEncoder(binPath, 'h264_nvenc'),
    hevc_nvenc: isMac ? false : probeHardwareEncoder(binPath, 'hevc_nvenc'),
    h264_videotoolbox: isMac ? probeHardwareEncoder(binPath, 'h264_videotoolbox') : false,
    hevc_videotoolbox: isMac ? probeHardwareEncoder(binPath, 'hevc_videotoolbox') : false,
  };
}

export function resolveFfmpeg() {
  // 1. Respect explicit FFMPEG_PATH environment override if provided
  if (process.env.FFMPEG_PATH && existsSync(process.env.FFMPEG_PATH)) {
    const probe = probeBinary(process.env.FFMPEG_PATH);
    if (probe.ok) {
      return {
        available: true,
        path: process.env.FFMPEG_PATH,
        source: 'env:FFMPEG_PATH',
        version: probe.version,
      };
    }
  }

  // 1.5 Check project-local bin/ffmpeg.exe (self-contained modern FFmpeg 9.1 with full AMF H.264/H.265 GPU support)
  const localBin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (existsSync(localBin)) {
    const localProbe = probeBinary(localBin);
    if (localProbe.ok) {
      return {
        available: true,
        path: localBin,
        source: 'local-bin',
        version: localProbe.version,
      };
    }
  }

  // 2. Check system PATH
  const sysProbe = probeBinary('ffmpeg');
  if (sysProbe.ok) {
    return {
      available: true,
      path: 'ffmpeg',
      source: 'system-path',
      version: sysProbe.version,
    };
  }

  // 2.5 Check Windows WinGet FFmpeg link (works even before restarting an open terminal)
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const wingetLink = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
    if (existsSync(wingetLink)) {
      const wgProbe = probeBinary(wingetLink);
      if (wgProbe.ok) {
        return {
          available: true,
          path: wingetLink,
          source: 'winget',
          version: wgProbe.version,
        };
      }
    }
  }

  // 3. Fall back to @ffmpeg-installer/ffmpeg
  try {
    const installer = require('@ffmpeg-installer/ffmpeg');
    if (installer?.path && existsSync(installer.path)) {
      const pkgProbe = probeBinary(installer.path);
      if (pkgProbe.ok) {
        return {
          available: true,
          path: installer.path,
          source: '@ffmpeg-installer/ffmpeg',
          version: pkgProbe.version,
        };
      }
    }
  } catch {
    // package missing or failed
  }

  return {
    available: false,
    path: null,
    source: 'none',
    version: null,
  };
}

export function chooseEncoder({
  codec = 'h264',
  encoder = 'auto',
  hwEncoders = {
    h264_amf: false,
    hevc_amf: false,
    h264_nvenc: false,
    hevc_nvenc: false,
    h264_videotoolbox: false,
    hevc_videotoolbox: false,
  },
}) {
  const wantHevc = codec === 'h265' || encoder === 'hevc_amf' || encoder === 'hevc_videotoolbox' || encoder === 'libx265';
  let chosenEncoder = wantHevc ? 'libx265' : 'libx264';
  if (encoder === 'hevc_videotoolbox' && hwEncoders.hevc_videotoolbox) {
    chosenEncoder = 'hevc_videotoolbox';
  } else if (encoder === 'h264_videotoolbox' && hwEncoders.h264_videotoolbox) {
    chosenEncoder = 'h264_videotoolbox';
  } else if (encoder === 'hevc_amf' && hwEncoders.hevc_amf) {
    chosenEncoder = 'hevc_amf';
  } else if (encoder === 'libx265') {
    chosenEncoder = 'libx265';
  } else if (encoder === 'h264_amf' && hwEncoders.h264_amf) {
    chosenEncoder = 'h264_amf';
  } else if (encoder === 'libx264') {
    chosenEncoder = 'libx264';
  } else if (encoder === 'auto') {
    if (wantHevc) {
      if (hwEncoders.hevc_videotoolbox) chosenEncoder = 'hevc_videotoolbox';
      else if (hwEncoders.hevc_amf) chosenEncoder = 'hevc_amf';
      else chosenEncoder = 'libx265';
    } else {
      if (hwEncoders.h264_videotoolbox) chosenEncoder = 'h264_videotoolbox';
      else if (hwEncoders.h264_amf) chosenEncoder = 'h264_amf';
      else chosenEncoder = 'libx264';
    }
  }
  return chosenEncoder;
}

export function buildFfmpegArgs({
  fps = 60,
  bitrateMbps = 18,
  preset = 'medium',
  codec = 'h264',
  encoder = 'auto',
  bitDepth = 8,
  frameFormat = 'jpeg',
  hwEncoders = { h264_amf: false, hevc_amf: false, h264_nvenc: false, hevc_nvenc: false },
  exportStart = 0,
  duration = 10,
  audioPath = null,
  outputPath,
  inputSequencePattern = null, // When set (2-pass mode), reads frames from disk instead of pipe:0
  pass = 0, // 0 = single-pass, 1 = first pass (no audio/null), 2 = final pass
  passLogFile = 'monolith_2pass.log',
}) {
  const safeFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 60)));
  const safeBitrate = Math.max(4, Math.min(60, Math.round(Number(bitrateMbps) || 18)));
  const safePreset = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'].includes(preset)
    ? preset
    : 'medium';
  const maxrate = Math.round(safeBitrate * 1.35);
  const bufsize = Math.round(safeBitrate * 2);
  const safeStart = Math.max(0, Number(exportStart) || 0);
  const safeDuration = Math.max(0.1, Number(duration) || 0.1);
  const inputCodec = frameFormat === 'png' ? 'png' : 'mjpeg';
  const chosenEncoder = chooseEncoder({ codec, encoder, hwEncoders });
  const isHevc = chosenEncoder === 'hevc_amf' || chosenEncoder === 'hevc_videotoolbox' || chosenEncoder === 'libx265';
  const use10Bit = isHevc && Number(bitDepth) === 10;
  const isPass1 = pass === 1;
  const isPass2 = pass === 2;

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel', 'warning',
  ];

  if (inputSequencePattern) {
    args.push(
      '-framerate', String(safeFps),
      '-start_number', '0',
      '-i', inputSequencePattern
    );
  } else {
    args.push(
      '-f', 'image2pipe',
      '-vcodec', inputCodec,
      '-framerate', String(safeFps),
      '-i', 'pipe:0'
    );
  }

  const muxAudio = !isPass1 && audioPath && existsSync(audioPath);
  if (muxAudio) {
    args.push(
      '-ss', safeStart.toFixed(4),
      '-t', safeDuration.toFixed(4),
      '-i', audioPath,
      '-map', '0:v:0',
      '-map', '1:a:0'
    );
  } else {
    args.push('-map', '0:v:0');
  }

  // Real bt709 RGB/MJPEG -> YUV TV-range conversion + explicit SDR bt709 frame metadata
  // (prevents implicit bt601 shift on #E6FF00 and prevents hevc_amf Main10 auto-tagging HDR10/PQ!)
  const baseScale = frameFormat === 'png'
    ? 'scale=out_color_matrix=bt709:out_range=tv'
    : 'scale=in_range=full:out_color_matrix=bt709:out_range=tv';
  const bt709Meta = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
  const vf = (chosenEncoder === 'hevc_amf' || chosenEncoder === 'hevc_videotoolbox') && use10Bit
    ? `${baseScale},format=p010le,${bt709Meta}`
    : `${baseScale},${bt709Meta}`;
  args.push('-vf', vf);

  if (chosenEncoder === 'hevc_videotoolbox') {
    args.push(
      '-c:v', 'hevc_videotoolbox',
      '-profile:v', use10Bit ? 'main10' : 'main',
      '-allow_sw', '1',
      '-tag:v', 'hvc1',
      '-b:v', `${safeBitrate}M`,
      '-maxrate', `${maxrate}M`,
      '-bufsize', `${bufsize}M`,
      '-g', String(safeFps * 2)
    );
    if (!use10Bit) {
      args.push('-pix_fmt', 'yuv420p');
    }
  } else if (chosenEncoder === 'h264_videotoolbox') {
    args.push(
      '-c:v', 'h264_videotoolbox',
      '-profile:v', 'high',
      '-allow_sw', '1',
      '-pix_fmt', 'yuv420p',
      '-b:v', `${safeBitrate}M`,
      '-maxrate', `${maxrate}M`,
      '-bufsize', `${bufsize}M`,
      '-g', String(safeFps * 2)
    );
  } else if (chosenEncoder === 'hevc_amf') {
    const amfQuality = safePreset === 'fast' ? 'speed' : safePreset === 'slow' ? 'quality' : 'balanced';
    args.push(
      '-c:v', 'hevc_amf',
      '-usage', 'transcoding',
      '-profile:v', use10Bit ? 'main10' : 'main',
      '-quality', amfQuality,
      '-rc', 'vbr_peak',
      '-vbaq', 'true'
    );
    // Note: RX 9070 XT AMF returns init error 4 when preanalysis is combined with Main10/p010le
    if (!use10Bit) {
      args.push(
        '-preanalysis', 'true',
        '-pa_high_motion_quality_boost_mode', 'auto',
        '-pix_fmt', 'yuv420p'
      );
    }
    args.push(
      '-tag:v', 'hvc1', // Required for QuickTime / iOS / Instagram HEVC playback
      '-b:v', `${safeBitrate}M`,
      '-maxrate', `${maxrate}M`,
      '-bufsize', `${bufsize}M`,
      '-g', String(safeFps * 2)
    );
  } else if (chosenEncoder === 'libx265') {
    const x265Parts = [
      `keyint=${safeFps * 2}`,
      `min-keyint=${safeFps}`,
      'aq-mode=3', // Dark-scene biased AQ prevents banding in Ambient Bass Aura on #000000
      'colorprim=bt709',
      'transfer=bt709',
      'colormatrix=bt709',
      'range=limited',
      'log-level=error',
    ];
    if (isPass1) x265Parts.push('pass=1', `stats=${passLogFile}`);
    if (isPass2) x265Parts.push('pass=2', `stats=${passLogFile}`);
    args.push(
      '-c:v', 'libx265',
      '-pix_fmt', use10Bit ? 'yuv420p10le' : 'yuv420p',
      '-profile:v', use10Bit ? 'main10' : 'main',
      '-tag:v', 'hvc1',
      '-preset', safePreset,
      '-b:v', `${safeBitrate}M`,
      '-maxrate', `${maxrate}M`,
      '-bufsize', `${bufsize}M`,
      '-x265-params', x265Parts.join(':')
    );
  } else if (chosenEncoder === 'h264_amf') {
    const amfQuality = safePreset === 'fast' ? 'speed' : safePreset === 'slow' ? 'quality' : 'balanced';
    args.push(
      '-c:v', 'h264_amf',
      '-usage', 'transcoding',
      '-profile:v', 'high',
      '-level:v', '4.2',
      '-quality', amfQuality,
      '-rc', 'vbr_peak',
      '-vbaq', 'true',
      '-preanalysis', 'true',
      '-pa_adaptive_mini_gop', 'true',
      '-pa_high_motion_quality_boost_mode', 'auto',
      '-bf', '3',
      '-pix_fmt', 'yuv420p',
      '-b:v', `${safeBitrate}M`,
      '-maxrate', `${maxrate}M`,
      '-bufsize', `${bufsize}M`,
      '-g', String(safeFps * 2)
    );
  } else {
    args.push(
      '-c:v', 'libx264',
      '-profile:v', 'high',
      '-level:v', '4.2',
      '-pix_fmt', 'yuv420p',
      '-preset', safePreset,
      '-b:v', `${safeBitrate}M`,
      '-maxrate', `${maxrate}M`,
      '-bufsize', `${bufsize}M`,
      '-aq-mode', '3', // Dark-scene biased AQ prevents banding in Ambient Bass Aura on #000000
      '-g', String(safeFps * 2),
      '-keyint_min', String(safeFps)
    );
    if (isPass1) args.push('-pass', '1', '-passlogfile', passLogFile);
    if (isPass2) args.push('-pass', '2', '-passlogfile', passLogFile);
  }

  args.push(
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-r', String(safeFps),
    '-t', safeDuration.toFixed(4)
  );

  if (isPass1) {
    args.push('-an', '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null');
  } else {
    args.push('-movflags', '+faststart');
    if (muxAudio) {
      args.push('-af', 'apad', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000');
    }
    args.push(outputPath);
  }

  return { args, chosenEncoder, use10Bit };
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  const info = resolveFfmpeg();
  if (info.available) {
    console.log(`[FFmpeg OK] source=${info.source} path=${info.path}`);
    console.log(`            ${info.version}`);
  } else {
    console.error('[FFmpeg MISSING] Install FFmpeg in PATH or run `npm install` to enable @ffmpeg-installer/ffmpeg.');
    process.exit(1);
  }
}
