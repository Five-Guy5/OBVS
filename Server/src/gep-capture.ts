import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { resolve } from "node:path";

import type { IngestEvent } from "@obvs/protocol";

export const DEFAULT_GEP_CAPTURE_MAX_BYTES = 512 * 1024 * 1024;

export interface GepCaptureOptions {
  directory: string;
  maxBytes?: number | undefined;
  log?: ((message: string) => void) | undefined;
}

interface CaptureFile {
  stream: WriteStream;
  path: string;
  bytes: number;
  events: number;
  stopped: boolean;
  ended: boolean;
  done: Promise<void>;
}

/**
 * Append-only JSONL copy of accepted ingest events, one file per group and
 * Server run. Raw GEP dominates the size, so a cap keeps an unattended live
 * test from filling the disk.
 */
export class GepCapture {
  readonly #directory: string;
  readonly #maxBytes: number;
  readonly #log: (message: string) => void;
  readonly #stamp: string;
  readonly #files = new Map<string, CaptureFile>();
  #closed = false;

  constructor(options: GepCaptureOptions) {
    this.#directory = options.directory;
    this.#maxBytes = options.maxBytes ?? DEFAULT_GEP_CAPTURE_MAX_BYTES;
    this.#log = options.log ?? (() => {});
    this.#stamp = new Date().toISOString().replace(/[:.]/g, "-");
    mkdirSync(this.#directory, { recursive: true });
  }

  /** Writes one accepted event; a full or failed file is closed and left alone. */
  write(groupCode: string, event: IngestEvent): void {
    if (this.#closed) return;

    const file = this.#file(groupCode);
    if (file.stopped) return;

    const line = `${JSON.stringify(event)}\n`;
    const bytes = Buffer.byteLength(line);

    if (file.bytes + bytes > this.#maxBytes) {
      file.stopped = true;
      this.#end(file);
      this.#log(`[capture] ${file.path} reached ${this.#maxBytes} bytes; stopping`);
      return;
    }

    try {
      file.stream.write(line);
      file.bytes += bytes;
      file.events += 1;
    } catch (error) {
      file.stopped = true;
      this.#end(file);
      this.#log(`[capture] ${file.path} write failed: ${messageOf(error)}`);
    }
  }

  /** Flush every open file; safe to call more than once. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;

    const files = [...this.#files.values()];
    this.#files.clear();
    for (const file of files) this.#end(file);
    await Promise.all(files.map((file) => file.done));
    for (const file of files) {
      this.#log(`[capture] ${file.path}: ${file.events} events, ${file.bytes} bytes`);
    }
  }

  #file(groupCode: string): CaptureFile {
    const existing = this.#files.get(groupCode);
    if (existing !== undefined) return existing;

    // Group codes are validated before a Match exists; keep the name safe anyway.
    const safe = groupCode.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || "group";
    const path = resolve(this.#directory, `gep-capture-${safe}-${this.#stamp}.jsonl`);
    const stream = createWriteStream(path, { flags: "w", mode: 0o600 });
    const done = new Promise<void>((resolve) => stream.once("close", () => resolve()));
    const file: CaptureFile = {
      stream,
      path,
      bytes: 0,
      events: 0,
      stopped: false,
      ended: false,
      done,
    };

    stream.on("error", (error) => {
      if (file.stopped) return;
      file.stopped = true;
      this.#log(`[capture] ${path} write failed: ${error.message}`);
    });

    this.#files.set(groupCode, file);
    this.#log(`[capture] writing ${path}`);
    return file;
  }

  #end(file: CaptureFile): void {
    if (file.ended) return;
    file.ended = true;
    file.stream.end();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
