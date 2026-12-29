import express from 'express';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolveFfmpeg, detectHardwareEncoders, chooseEncoder, buildFfmpegArgs } from './ffmpeg.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const EXPORTS_DIR = process.env.MONOLITH_EXPORTS_DIR
  ? path.resolve(process.env.MONOLITH_EXPORTS_DIR)
  : path.join(PROJECT_ROOT, 'exports');
const TEMP_DIR = path.join(os.tmpdir(), 'monolith-beat-visualizer');
const DIST_DIR = process.env.MONOLITH_DIST_DIR
  ? path.resolve(process.env.MONOLITH_DIST_DIR)
  : path.join(PROJECT_ROOT, 'dist');
const PORT = Number(process.env.PORT || 3001);

fs.mkdirSync(EXPORTS_DIR, { recursive: true });
fs.mkdirSync(TEMP_DIR, { recursive: true });

const ffmpegInfo = resolveFfmpeg();
const hwEncoders = ffmpegInfo.available
  ? detectHardwareEncoders(ffmpegInfo.path)
  : {
      h264_amf: false,
      hevc_amf: false,
      h264_nvenc: false,
      hevc_nvenc: false,
      h264_videotoolbox: false,
      hevc_videotoolbox: false,
    };

const app = express();

// Minimal localhost CORS headers so dev or alternate ports work cleanly
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Frame-Index');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Active export sessions
/** @type {Map<string, any>} */
const sessions = new Map();

function sanitizeFilename(rawName) {
  const base = String(rawName || 'monolith_export')
    .replace(/\.mp4$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `${base || 'monolith'}_${stamp}.mp4`;
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // best-effort cleanup
  }
}

function cleanupSession(id, deleteOutput = false) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  if (session.audioPath) safeUnlink(session.audioPath);
  if (session.framesDir) {
    try {
      fs.rmSync(session.framesDir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
  if (deleteOutput && session.outputPath) safeUnlink(session.outputPath);
}

app.get('/api/health', (_req, res) => {
  const current = ffmpegInfo.available ? ffmpegInfo : resolveFfmpeg();
  res.json({
    ok: true,
    ffmpeg: current,
    hwEncoders,
    exportsDir: EXPORTS_DIR,
    activeSessions: sessions.size,
  });
});

// Reliable in-app filesystem browser endpoints (works in every browser, never blocked by Windows focus lock)
function listWindowsDrives() {
  const drives = [];
  if (process.platform === 'win32') {
    for (let code = 65; code <= 90; code++) {
      const root = `${String.fromCharCode(code)}:\\`;
      try {
        if (fs.existsSync(root)) drives.push(root);
      } catch {
        // ignore unmounted drives
      }
    }
  } else {
    drives.push('/');
  }
  return drives;
}

app.get('/api/fs/roots', (_req, res) => {
  const home = os.homedir();
  const quick = [
    { label: 'Default exports/', path: EXPORTS_DIR },
    { label: 'Desktop', path: path.join(home, 'Desktop') },
    { label: 'Videos', path: path.join(home, 'Videos') },
    { label: 'Downloads', path: path.join(home, 'Downloads') },
    { label: 'Documents', path: path.join(home, 'Documents') },
    { label: 'Music', path: path.join(home, 'Music') },
  ].filter((q) => {
    try {
      return fs.existsSync(q.path);
    } catch {
      return false;
    }
  });
  res.json({ ok: true, drives: listWindowsDrives(), quick });
});

app.get('/api/fs/list', (req, res) => {
  const rawPath = typeof req.query.path === 'string' && req.query.path.trim()
    ? req.query.path.trim()
    : EXPORTS_DIR;

  try {
    if (!path.isAbsolute(rawPath)) {
      res.status(400).json({ ok: false, error: 'Path must be absolute.' });
      return;
    }
    const resolved = path.resolve(rawPath);
    if (!fs.existsSync(resolved)) {
      res.status(404).json({ ok: false, error: `Folder not found: ${resolved}` });
      return;
    }
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      res.status(400).json({ ok: false, error: 'Path is not a directory.' });
      return;
    }

    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    const dirs = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('$') || ent.name === 'System Volume Information') continue;
      dirs.push({
        name: ent.name,
        path: path.join(resolved, ent.name),
      });
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const parent = path.dirname(resolved);
    res.json({
      ok: true,
      path: resolved,
      parent: parent !== resolved ? parent : null,
      dirs,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/fs/mkdir', express.json(), (req, res) => {
  const parentDir = typeof req.body?.parent === 'string' ? req.body.parent.trim() : '';
  const folderName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!parentDir || !path.isAbsolute(parentDir) || !folderName) {
    res.status(400).json({ ok: false, error: 'Valid parent path and folder name are required.' });
    return;
  }
  const safeName = folderName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim();
  if (!safeName || safeName === '.' || safeName === '..') {
    res.status(400).json({ ok: false, error: 'Invalid folder name.' });
    return;
  }
  try {
    const target = path.join(path.resolve(parentDir), safeName);
    fs.mkdirSync(target, { recursive: true });
    res.json({ ok: true, path: target, name: safeName });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

function resolveExportDir(rawDir) {
  const trimmed = typeof rawDir === 'string' ? rawDir.trim() : '';
  if (!trimmed) return EXPORTS_DIR;
  if (!path.isAbsolute(trimmed)) {
    throw new Error('Export folder must be an absolute path (e.g. D:\\Video\\Exports).');
  }
  const resolved = path.resolve(trimmed);
  fs.mkdirSync(resolved, { recursive: true });
  // Verify writable directory
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error('Selected export path is not a directory.');
  }
  fs.accessSync(resolved, fs.constants.W_OK);
  return resolved;
}

app.get('/api/exports', (req, res) => {
  try {
    const dirParam = typeof req.query.dir === 'string' ? req.query.dir : '';
    const targetDir = dirParam.trim() ? resolveExportDir(dirParam) : EXPORTS_DIR;
    const encodedDir = targetDir !== EXPORTS_DIR ? `?dir=${encodeURIComponent(targetDir)}` : '';
    const entries = fs
      .readdirSync(targetDir)
      .filter((f) => f.toLowerCase().endsWith('.mp4'))
      .map((filename) => {
        const full = path.join(targetDir, filename);
        const stat = fs.statSync(full);
        return {
          filename,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
          downloadUrl: `/api/export/download/${encodeURIComponent(filename)}${encodedDir}`,
        };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    res.json({ ok: true, exportsDir: targetDir, files: entries });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/exports/open', express.json(), (req, res) => {
  let targetDir = EXPORTS_DIR;
  try {
    if (req.body?.outputDir) targetDir = resolveExportDir(req.body.outputDir);
  } catch {
    targetDir = EXPORTS_DIR;
  }
  const filename = req.body?.filename ? path.basename(String(req.body.filename)) : null;
  const target = filename ? path.join(targetDir, filename) : targetDir;
  try {
    if (process.platform === 'win32') {
      if (filename && fs.existsSync(target)) {
        spawn('explorer.exe', [`/select,${target}`], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('explorer.exe', [targetDir], { detached: true, stdio: 'ignore' }).unref();
      }
    } else if (process.platform === 'darwin') {
      if (filename && fs.existsSync(target)) {
        spawn('open', ['-R', target], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('open', [targetDir], { detached: true, stdio: 'ignore' }).unref();
      }
    } else {
      spawn('xdg-open', [targetDir], { detached: true, stdio: 'ignore' }).unref();
    }
    res.json({ ok: true, opened: target });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/export/start', express.json({ limit: '1mb' }), (req, res) => {
  const ff = resolveFfmpeg();
  if (!ff.available || !ff.path) {
    res.status(503).json({
      ok: false,
      error: 'FFmpeg not found. Install FFmpeg in PATH or run `npm install` to enable @ffmpeg-installer/ffmpeg.',
    });
    return;
  }

  const {
    exportStart = 0,
    exportEnd = 10,
    fps = 60,
    width = 1080,
    height = 1920,
    bitrateMbps = 18,
    preset = 'medium',
    codec = 'h264',
    encoder = 'auto',
    bitDepth = 8,
    twoPass = false,
    frameFormat = 'jpeg',
    filename = 'monolith_reel',
    audioExt = '.mp3',
    hasAudio = false,
    outputDir = '',
  } = req.body || {};

  let targetDir = EXPORTS_DIR;
  try {
    if (outputDir && String(outputDir).trim()) {
      targetDir = resolveExportDir(String(outputDir));
    }
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    return;
  }

  const start = Math.max(0, Number(exportStart) || 0);
  const end = Math.max(start + 0.1, Number(exportEnd) || start + 1);
  const duration = end - start;
  const safeFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 60)));
  const safeExt = ['.mp3', '.wav', '.m4a', '.ogg', '.flac'].includes(String(audioExt).toLowerCase())
    ? String(audioExt).toLowerCase()
    : '.mp3';

  const id = randomUUID();
  const outFilename = sanitizeFilename(filename);
  const outputPath = path.join(targetDir, outFilename);
  const audioPath = hasAudio ? path.join(TEMP_DIR, `${id}${safeExt}`) : null;

  sessions.set(id, {
    id,
    ffmpegPath: ff.path,
    exportStart: start,
    exportEnd: end,
    duration,
    fps: safeFps,
    width: Math.round(Number(width) || 1080),
    height: Math.round(Number(height) || 1920),
    bitrateMbps: Number(bitrateMbps) || 18,
    preset,
    codec: codec === 'h265' ? 'h265' : 'h264',
    encoder: ['auto', 'h264_amf', 'hevc_amf', 'h264_videotoolbox', 'hevc_videotoolbox', 'libx264', 'libx265'].includes(encoder) ? encoder : 'auto',
    bitDepth: Number(bitDepth) === 10 ? 10 : 8,
    twoPass: Boolean(twoPass),
    frameFormat: frameFormat === 'png' ? 'png' : 'jpeg',
    hasAudio: Boolean(hasAudio),
    audioUploaded: false,
    audioPath,
    framesDir: null,
    useTwoPass: false,
    began: false,
    chosenEncoder: null,
    use10Bit: false,
    filename: outFilename,
    outputDir: targetDir,
    outputPath,
    proc: null,
    procExit: null,
    exitCode: null,
    stderr: '',
    framesReceived: 0,
    cancelled: false,
    createdAt: Date.now(),
  });

  res.json({ ok: true, id, filename: outFilename, outputDir: targetDir, duration, fps: safeFps });
});

app.post(
  '/api/export/:id/audio',
  express.raw({ type: '*/*', limit: '250mb' }),
  (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ ok: false, error: 'Export session not found.' });
      return;
    }
    if (!session.audioPath) {
      res.status(400).json({ ok: false, error: 'Session does not expect audio.' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ ok: false, error: 'Empty audio upload body.' });
      return;
    }
    try {
      fs.writeFileSync(session.audioPath, req.body);
      session.audioUploaded = true;
      res.json({ ok: true, bytes: req.body.length });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
);

app.post('/api/export/:id/begin', (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) {
    res.status(404).json({ ok: false, error: 'Export session not found.' });
    return;
  }
  if (session.began) {
    res.json({
      ok: true,
      alreadyStarted: true,
      encoder: session.chosenEncoder,
      bitDepth: session.use10Bit ? 10 : 8,
      twoPass: session.useTwoPass,
    });
    return;
  }
  if (session.hasAudio && !session.audioUploaded) {
    res.status(400).json({ ok: false, error: 'Audio file must be uploaded before starting FFmpeg.' });
    return;
  }

  const chosenEncoder = chooseEncoder({ codec: session.codec, encoder: session.encoder, hwEncoders });
  const isCpuEncoder = chosenEncoder === 'libx264' || chosenEncoder === 'libx265';
  const useTwoPass = Boolean(session.twoPass) && isCpuEncoder;
  const use10Bit = (chosenEncoder === 'hevc_amf' || chosenEncoder === 'libx265') && session.bitDepth === 10;

  session.chosenEncoder = chosenEncoder;
  session.useTwoPass = useTwoPass;
  session.use10Bit = use10Bit;

  if (useTwoPass) {
    // Buffer incoming rendered frames cleanly to disk once, then run FFmpeg Pass 1 + Pass 2 in /finish
    const framesDir = path.join(TEMP_DIR, `${session.id}_frames`);
    try {
      fs.mkdirSync(framesDir, { recursive: true });
      session.framesDir = framesDir;
      session.began = true;
      res.json({ ok: true, encoder: chosenEncoder, bitDepth: use10Bit ? 10 : 8, twoPass: true });
    } catch (err) {
      cleanupSession(session.id, true);
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  const { args } = buildFfmpegArgs({
    fps: session.fps,
    bitrateMbps: session.bitrateMbps,
    preset: session.preset,
    codec: session.codec,
    encoder: session.encoder,
    bitDepth: session.bitDepth,
    frameFormat: session.frameFormat,
    hwEncoders,
    exportStart: session.exportStart,
    duration: session.duration,
    audioPath: session.hasAudio ? session.audioPath : null,
    outputPath: session.outputPath,
  });

  try {
    const proc = spawn(session.ffmpegPath, args, {
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    });

    session.proc = proc;
    session.began = true;
    session.procExit = new Promise((resolve) => {
      proc.on('close', (code) => {
        session.exitCode = code;
        resolve(code);
      });
      proc.on('error', (err) => {
        session.stderr += `\n[spawn error] ${err.message}`;
        session.exitCode = -1;
        resolve(-1);
      });
    });

    proc.stderr.on('data', (chunk) => {
      session.stderr += chunk.toString('utf8');
      if (session.stderr.length > 8000) {
        session.stderr = session.stderr.slice(-8000);
      }
    });

    proc.stdin.on('error', (err) => {
      session.stderr += `\n[stdin error] ${err.message}`;
    });

    res.json({ ok: true, encoder: chosenEncoder, bitDepth: use10Bit ? 10 : 8, twoPass: false });
  } catch (err) {
    cleanupSession(session.id, true);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post(
  '/api/export/:id/frame',
  express.raw({ type: '*/*', limit: '25mb' }),
  async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session || !session.began || (!session.proc && !session.useTwoPass)) {
      res.status(404).json({ ok: false, error: 'Export session not active.' });
      return;
    }
    if (session.cancelled) {
      res.status(409).json({ ok: false, error: 'Export cancelled.' });
      return;
    }
    if (!session.useTwoPass && session.exitCode !== null) {
      res.status(500).json({
        ok: false,
        error: `FFmpeg exited prematurely (code ${session.exitCode}): ${session.stderr.slice(-500)}`,
      });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ ok: false, error: 'Empty frame buffer.' });
      return;
    }

    try {
      const frameIdxHeader = req.headers['x-frame-index'];
      const hasIdx = frameIdxHeader !== undefined && Number.isInteger(Number(frameIdxHeader));
      const frameIdx = hasIdx ? Number(frameIdxHeader) : session.framesReceived;

      // Idempotent retry handling
      if (hasIdx && frameIdx < session.framesReceived) {
        res.json({ ok: true, deduplicated: true, framesReceived: session.framesReceived });
        return;
      }

      if (session.useTwoPass) {
        const ext = session.frameFormat === 'png' ? 'png' : 'jpg';
        const frameFile = path.join(session.framesDir, `frame_${String(frameIdx).padStart(6, '0')}.${ext}`);
        await fs.promises.writeFile(frameFile, req.body);
        session.framesReceived = Math.max(session.framesReceived, frameIdx + 1);
        res.json({ ok: true, framesReceived: session.framesReceived });
        return;
      }

      const canContinue = session.proc.stdin.write(req.body);
      if (!canContinue) {
        await new Promise((resolve, reject) => {
          const onDrain = () => {
            cleanupListeners();
            resolve(undefined);
          };
          const onClose = () => {
            cleanupListeners();
            reject(new Error(`FFmpeg stdin closed early: ${session.stderr.slice(-400)}`));
          };
          const cleanupListeners = () => {
            session.proc?.stdin.off('drain', onDrain);
            session.proc?.stdin.off('close', onClose);
          };
          session.proc.stdin.once('drain', onDrain);
          session.proc.stdin.once('close', onClose);
        });
      }
      session.framesReceived += 1;
      res.json({ ok: true, framesReceived: session.framesReceived });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
);

function runFfmpegPass(session, args, cwd) {
  return new Promise((resolve) => {
    const proc = spawn(session.ffmpegPath, args, {
      cwd,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    session.proc = proc;
    proc.stderr.on('data', (chunk) => {
      session.stderr += chunk.toString('utf8');
      if (session.stderr.length > 8000) {
        session.stderr = session.stderr.slice(-8000);
      }
    });
    proc.on('error', (err) => {
      session.stderr += `\n[spawn error] ${err.message}`;
      resolve(-1);
    });
    proc.on('close', (code) => {
      session.exitCode = code;
      resolve(code);
    });
  });
}

app.post('/api/export/:id/finish', async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) {
    res.status(404).json({ ok: false, error: 'Export session not found.' });
    return;
  }
  if (!session.began || (!session.proc && !session.useTwoPass)) {
    cleanupSession(session.id, true);
    res.status(400).json({ ok: false, error: 'FFmpeg process was never started.' });
    return;
  }

  try {
    let code = 0;
    if (session.useTwoPass) {
      const ext = session.frameFormat === 'png' ? 'png' : 'jpg';
      const seqPattern = `frame_%06d.${ext}`;
      const baseOpts = {
        fps: session.fps,
        bitrateMbps: session.bitrateMbps,
        preset: session.preset,
        codec: session.codec,
        encoder: session.encoder,
        bitDepth: session.bitDepth,
        frameFormat: session.frameFormat,
        hwEncoders,
        exportStart: session.exportStart,
        duration: session.duration,
        audioPath: session.hasAudio ? session.audioPath : null,
        outputPath: session.outputPath,
        inputSequencePattern: seqPattern,
        passLogFile: 'monolith_2pass.log',
      };

      const p1 = buildFfmpegArgs({ ...baseOpts, pass: 1 });
      code = await runFfmpegPass(session, p1.args, session.framesDir);
      if (session.cancelled) {
        cleanupSession(session.id, true);
        res.status(409).json({ ok: false, error: 'Export cancelled.' });
        return;
      }
      if (code === 0) {
        const p2 = buildFfmpegArgs({ ...baseOpts, pass: 2 });
        code = await runFfmpegPass(session, p2.args, session.framesDir);
      }
    } else {
      if (!session.proc.stdin.destroyed && !session.proc.stdin.writableEnded) {
        session.proc.stdin.end();
      }
      code = await session.procExit;
    }

    if (session.cancelled) {
      cleanupSession(session.id, true);
      res.status(409).json({ ok: false, error: 'Export cancelled.' });
      return;
    }
    if (code !== 0 || !fs.existsSync(session.outputPath)) {
      const errDetail = session.stderr.trim() || `FFmpeg exited with code ${code}`;
      cleanupSession(session.id, true);
      res.status(500).json({ ok: false, error: errDetail });
      return;
    }

    const stat = fs.statSync(session.outputPath);
    const encodedDir = session.outputDir !== EXPORTS_DIR ? `?dir=${encodeURIComponent(session.outputDir)}` : '';
    const result = {
      ok: true,
      filename: session.filename,
      outputDir: session.outputDir,
      outputPath: session.outputPath,
      downloadUrl: `/api/export/download/${encodeURIComponent(session.filename)}${encodedDir}`,
      sizeBytes: stat.size,
      durationSec: session.duration,
      frameCount: session.framesReceived,
    };
    cleanupSession(session.id, false);
    res.json(result);
  } catch (err) {
    cleanupSession(session.id, true);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/export/:id/cancel', (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) {
    res.json({ ok: true, alreadyGone: true });
    return;
  }
  session.cancelled = true;
  if (session.proc) {
    try {
      session.proc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  setTimeout(() => cleanupSession(session.id, true), 150);
  res.json({ ok: true });
});

app.get('/api/export/download/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  let targetDir = EXPORTS_DIR;
  try {
    if (typeof req.query.dir === 'string' && req.query.dir.trim()) {
      targetDir = resolveExportDir(req.query.dir);
    }
  } catch {
    res.status(400).json({ ok: false, error: 'Invalid export directory.' });
    return;
  }
  const fullPath = path.join(targetDir, safeName);
  if (!safeName.toLowerCase().endsWith('.mp4') || !fs.existsSync(fullPath)) {
    res.status(404).json({ ok: false, error: 'Export file not found.' });
    return;
  }
  res.download(fullPath, safeName);
});

// Serve built frontend when running via `npm start`
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

// Cleanup stale orphaned sessions older than 2 hours
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, session] of sessions.entries()) {
    if (session.createdAt < cutoff) {
      if (session.proc) {
        try {
          session.proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      cleanupSession(id, true);
    }
  }
}, 15 * 60 * 1000).unref();

const httpServer = app.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('====================================================');
  console.log('  MONOLITH // Beat Visualizer — Export Server');
  console.log(`  URL     : http://127.0.0.1:${PORT}`);
  console.log(`  Exports : ${EXPORTS_DIR}`);
  if (ffmpegInfo.available) {
    console.log(`  FFmpeg  : OK (${ffmpegInfo.source})`);
    console.log(`  Binary  : ${ffmpegInfo.path}`);
    console.log(
      `  HW Enc  : h264_vt=${hwEncoders.h264_videotoolbox ? 'READY' : 'no'} | hevc_vt=${hwEncoders.hevc_videotoolbox ? 'READY' : 'no'} | h264_amf=${hwEncoders.h264_amf ? 'READY' : 'no'} | hevc_amf=${hwEncoders.hevc_amf ? 'READY' : 'no'}`
    );
  } else {
    console.log('  FFmpeg  : MISSING! Install FFmpeg or run npm install.');
  }
  console.log('====================================================');
  console.log('');
});

// Prevent socket timeouts during long 1080x1920@60fps offline exports
httpServer.timeout = 0;
httpServer.requestTimeout = 0;
httpServer.headersTimeout = 0;
httpServer.keepAliveTimeout = 65000;
