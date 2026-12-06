import { desktopCapturer, screen } from 'electron';

import type { Session } from './session';
import { frameHasContent, hasTimerText, SpikeTimerDetector, type BitmapFrame } from './timer-detect';

type Thumbnail = {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  toBitmap(): Uint8Array;
};

function frameOf(thumbnail: Thumbnail | undefined): BitmapFrame | null {
  if (thumbnail === undefined || thumbnail.isEmpty()) return null;
  const size = thumbnail.getSize();
  if (size.width < 320 || size.height < 180) return null;
  return { width: size.width, height: size.height, data: thumbnail.toBitmap() };
}

export interface TimerSamplerOptions {
  enabled?: boolean;
  intervalMs?: number;
  isWindowFocused?: () => boolean;
  log?: (
    level: 'info' | 'warn' | 'error',
    event: string,
    message?: string,
    data?: unknown,
  ) => void;
}

export interface TimerSamplerHandle {
  stop(): void;
  markPlanted(): void;
}

/**
 * Samples the Riot timer text from a standard OS screen capture. This never
 * injects into or reads memory from the game; it only looks at the desktop image.
 * The capture is paused unless the Client is live in a combat round.
 */
export function startTimerSampler(
  session: Session,
  options: TimerSamplerOptions = {},
): TimerSamplerHandle {
  if (options.enabled === false) {
    return { stop: () => undefined, markPlanted: () => undefined };
  }

  const detector = new SpikeTimerDetector();
  const intervalMs = options.intervalMs ?? 250;
  let busy = false;
  let stopped = false;
  let warned = false;

  const tick = async (): Promise<void> => {
    if (stopped || busy) return;

    if (session.status.state !== 'live' || session.roundPhase !== 'combat') {
      detector.reset();
      return;
    }
    if (options.isWindowFocused?.() === true) return;
    if (session.spikePlanted) {
      detector.observe(true, 'combat', true);
      return;
    }

    busy = true;
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 1920, height: 1080 },
      });

      // Prefer the actual game window, which is correct on any monitor and in
      // windowed mode. If the window capture is black (exclusive fullscreen),
      // fall back to the screen that contains that window.
      const gameWindow = sources.find(
        (entry) => entry.id.startsWith('window:') && entry.name.toLowerCase().includes('valorant'),
      );
      let frame = frameOf(gameWindow?.thumbnail ?? undefined);

      if (frame === null || !frameHasContent(frame)) {
        const displayId = gameWindow?.display_id || String(screen.getPrimaryDisplay().id);
        const screenSource =
          sources.find((entry) => entry.id.startsWith('screen:') && entry.display_id === displayId) ??
          sources.find((entry) => entry.id.startsWith('screen:'));
        frame = frameOf(screenSource?.thumbnail);
      }

      if (frame === null) return;
      const hasText = hasTimerText(frame);
      if (detector.observe(hasText, session.roundPhase, session.spikePlanted)) {
        const result = session.emitManual('spike_planted');
        options.log?.('info', 'timer.spike', 'Timer text disappeared; spike planted.', {
          result,
          round: session.roundNumber,
        });
      }
    } catch (error) {
      if (!warned) {
        warned = true;
        options.log?.(
          'warn',
          'timer.capture',
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  // Never keep the Electron/test process alive just for the sampler.
  timer.unref?.();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
    markPlanted: () => {
      detector.markPlanted();
    },
  };
}
