import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Ensures bundled ffmpeg is executable and applies ad-hoc codesigning on macOS
 * so Apple Silicon (M1/M2/M3/M4) does not terminate unsigned modified binaries.
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const ffmpegPath = path.join(appPath, 'Contents', 'Resources', 'bin', 'ffmpeg');

  if (fs.existsSync(ffmpegPath)) {
    fs.chmodSync(ffmpegPath, 0o755);
    try {
      execFileSync('codesign', ['--force', '--sign', '-', ffmpegPath], { stdio: 'inherit' });
    } catch (err) {
      console.warn('[afterPack] ad-hoc codesign on ffmpeg failed:', err?.message || err);
    }
  }

  if (fs.existsSync(appPath)) {
    try {
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
    } catch (err) {
      console.warn('[afterPack] ad-hoc codesign on app bundle failed:', err?.message || err);
    }
  }
}
