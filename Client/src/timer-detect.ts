import type { RoundPhase } from '@obvs/protocol';

/**
 * The timer text sits inside the black Riot timer box at the top center.
 * Coordinates are for a 1920x1080 game frame; scaled captures are mapped back.
 */
export const TIMER_TEXT_REGION = { x: 920, y: 30, width: 80, height: 31 };
const WHITE_MIN = 200;
const WHITE_PIXELS = 40;
const DEFAULT_MISSING_SAMPLES = 4;

export interface BitmapFrame {
  width: number;
  height: number;
  /** Electron NativeImage.toBitmap() is BGRA. */
  data: Uint8Array;
}

/** Cheap check that a capture is not an all-black/failed frame. */
export function frameHasContent(frame: BitmapFrame): boolean {
  const stepX = Math.max(1, Math.floor(frame.width / 32));
  const stepY = Math.max(1, Math.floor(frame.height / 18));
  for (let y = 0; y < frame.height; y += stepY) {
    for (let x = 0; x < frame.width; x += stepX) {
      const index = (y * frame.width + x) * 4;
      if (frame.data[index]! > 8 || frame.data[index + 1]! > 8 || frame.data[index + 2]! > 8) {
        return true;
      }
    }
  }
  return false;
}

/** True when the timer text area contains enough near-white pixels to be text. */
export function hasTimerText(frame: BitmapFrame): boolean {
  if (frame.width <= 0 || frame.height <= 0) return false;

  // The HUD is centered horizontally and scales with vertical resolution. This
  // keeps 1920x1080, 2560x1440, 4K, and ultrawide game windows aligned.
  const scale = frame.height / 1080;
  const centerX = frame.width / 2;
  const x0 = Math.max(0, Math.floor(centerX + (TIMER_TEXT_REGION.x - 960) * scale));
  const x1 = Math.min(frame.width, Math.ceil(
    centerX + (TIMER_TEXT_REGION.x + TIMER_TEXT_REGION.width - 960) * scale,
  ));
  const y0 = Math.max(0, Math.floor(TIMER_TEXT_REGION.y * scale));
  const y1 = Math.min(frame.height, Math.ceil(
    (TIMER_TEXT_REGION.y + TIMER_TEXT_REGION.height) * scale,
  ));

  let white = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const index = (y * frame.width + x) * 4;
      if (
        frame.data[index]! >= WHITE_MIN &&
        frame.data[index + 1]! >= WHITE_MIN &&
        frame.data[index + 2]! >= WHITE_MIN
      ) {
        white += 1;
      }
    }
  }

  return white >= WHITE_PIXELS;
}

/**
 * Latches one planted signal per combat round after the timer text disappears.
 * A GEP-reported plant wins; the manual hotkey remains available.
 */
export class SpikeTimerDetector {
  #missing = 0;
  #sawText = false;
  #sent = false;

  constructor(private readonly missingSamples = DEFAULT_MISSING_SAMPLES) {}

  reset(): void {
    this.#missing = 0;
    this.#sawText = false;
    this.#sent = false;
  }

  /** A manual or GEP plant already covered this round. */
  markPlanted(): void {
    this.#sawText = true;
    this.#sent = true;
  }

  observe(hasText: boolean, phase: RoundPhase | null, gepPlanted = false): boolean {
    if (phase !== 'combat') {
      this.reset();
      return false;
    }

    if (gepPlanted) {
      this.#sawText = true;
      this.#sent = true;
      return false;
    }

    if (hasText) {
      this.#sawText = true;
      this.#missing = 0;
      return false;
    }

    // Never infer a plant from a black/blank capture before any timer text was
    // actually seen; that is a capture failure, not a plant.
    if (!this.#sawText || this.#sent) return false;

    this.#missing += 1;
    if (this.#missing < this.missingSamples) return false;

    this.#sent = true;
    return true;
  }
}
