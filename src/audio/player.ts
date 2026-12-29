/**
 * Lightweight HTMLAudioElement playback manager for live preview.
 * NOTE: Visual automation NEVER modifies audio volume/gain.
 */
export class AudioPreviewPlayer {
  private audio: HTMLAudioElement;
  private objectUrl: string | null = null;
  private durationFallback = 0;
  private virtualPlaying = false;
  private virtualStartWallMs = 0;
  private virtualOffsetSec = 0;
  public loopEnabled = true;
  public loopStart = 0;
  public loopEnd = 0;

  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.crossOrigin = 'anonymous';
  }

  loadFile(file: File | Blob): void {
    this.stop();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.objectUrl = URL.createObjectURL(file);
    this.audio.src = this.objectUrl;
    this.audio.load();
  }

  clear(): void {
    this.stop();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.audio.removeAttribute('src');
    this.audio.load();
  }

  setVolume(vol: number): void {
    this.audio.volume = Math.max(0, Math.min(1, vol));
  }

  setFallbackDuration(dur: number): void {
    this.durationFallback = Math.max(0, dur);
  }

  get hasAudio(): boolean {
    return Boolean(this.objectUrl);
  }

  get duration(): number {
    if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      return this.audio.duration;
    }
    return this.durationFallback;
  }

  get isPlaying(): boolean {
    if (this.hasAudio) return !this.audio.paused;
    return this.virtualPlaying;
  }

  getCurrentTime(): number {
    const dur = this.duration;
    if (this.hasAudio) {
      return Math.max(0, this.audio.currentTime);
    }
    if (!this.virtualPlaying) return this.virtualOffsetSec;
    const elapsed = (performance.now() - this.virtualStartWallMs) / 1000;
    let t = this.virtualOffsetSec + elapsed;
    const end = this.loopEnd > this.loopStart ? this.loopEnd : dur;
    if (end > 0 && t >= end) {
      if (this.loopEnabled) {
        const span = Math.max(0.1, end - this.loopStart);
        t = this.loopStart + ((t - this.loopStart) % span);
        this.virtualOffsetSec = t;
        this.virtualStartWallMs = performance.now();
      } else {
        t = end;
        this.virtualOffsetSec = t;
        this.virtualPlaying = false;
      }
    }
    return Math.max(0, t);
  }

  async play(): Promise<void> {
    if (this.hasAudio) {
      if (this.loopEnabled && this.loopEnd > this.loopStart) {
        if (this.audio.currentTime < this.loopStart || this.audio.currentTime >= this.loopEnd) {
          this.audio.currentTime = this.loopStart;
        }
      }
      await this.audio.play();
    } else {
      this.virtualStartWallMs = performance.now();
      this.virtualPlaying = true;
    }
  }

  pause(): void {
    if (this.hasAudio) {
      this.audio.pause();
    } else if (this.virtualPlaying) {
      this.virtualOffsetSec = this.getCurrentTime();
      this.virtualPlaying = false;
    }
  }

  stop(): void {
    this.pause();
    this.seek(this.loopEnabled ? this.loopStart : 0);
  }

  seek(timeSec: number): void {
    const dur = this.duration;
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, timeSec) : timeSec);
    if (this.hasAudio) {
      try {
        this.audio.currentTime = clamped;
      } catch {
        // metadata may not be ready yet
      }
    }
    this.virtualOffsetSec = clamped;
    this.virtualStartWallMs = performance.now();
  }

  /** Called once per rAF tick to enforce preview loop bounds seamlessly */
  tickLoopCheck(): number {
    const t = this.getCurrentTime();
    const dur = this.duration;
    if (this.hasAudio && !this.audio.paused) {
      const end = this.loopEnd > this.loopStart ? this.loopEnd : dur;
      if (end > 0 && t >= end - 0.015) {
        if (this.loopEnabled) {
          this.audio.currentTime = this.loopStart;
          return this.loopStart;
        } else {
          this.audio.pause();
          this.audio.currentTime = end;
          return end;
        }
      }
    }
    return t;
  }

  dispose(): void {
    this.clear();
  }
}
