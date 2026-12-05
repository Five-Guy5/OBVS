import { PROTOCOL_VERSION, type BroadcastSnapshot } from "@obvs/protocol";

export type ConnectionState = "connecting" | "open" | "stale" | "fixture";

export type StoreListener = () => void;

export interface StoreOptions {
  groupCode: string;
  serverUrl: string;
  fixture?: BroadcastSnapshot;
}

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 10_000;
const PING_INTERVAL_MS = 5000;
const PONG_TIMEOUT_MS = 12_000;

export class SnapshotStore {
  #snapshot: BroadcastSnapshot | null = null;
  #receivedAt = 0;
  #state: ConnectionState = "connecting";
  #lastPongAt = 0;
  #retryMs = RECONNECT_MIN_MS;
  #socket: WebSocket | null = null;
  #retryTimer: number | null = null;
  #pingTimer: number | null = null;
  #listeners = new Set<StoreListener>();
  #fixture: BroadcastSnapshot | undefined;
  #closed = false;

  constructor(private readonly options: StoreOptions) {
    this.#fixture = options.fixture;
  }

  get snapshot(): BroadcastSnapshot | null {
    return this.#snapshot;
  }

  get receivedAt(): number {
    return this.#receivedAt;
  }

  get state(): ConnectionState {
    return this.#state;
  }

  get stale(): boolean {
    return this.#state === "stale";
  }

  subscribe(listener: StoreListener): () => void {
    this.#listeners.add(listener);
    listener();
    return () => this.#listeners.delete(listener);
  }

  start(): void {
    if (this.#fixture !== undefined) {
      this.#snapshot = this.#fixture;
      this.#receivedAt = performance.now();
      this.#state = "fixture";
      this.#notify();
      return;
    }

    this.#connect();
  }

  close(): void {
    this.#closed = true;
    this.#clearTimers();
    this.#socket?.close();
    this.#socket = null;
  }

  flip(): void {
    // Preview fixtures have no socket; flip locally so OBS Interact still works.
    if (this.#fixture !== undefined) {
      if (this.#snapshot !== null) {
        this.#snapshot = {
          ...this.#snapshot,
          display: { flipSides: !(this.#snapshot.display?.flipSides ?? false) },
        };
        this.#notify();
      }
      return;
    }

    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(JSON.stringify({ type: "display.flip" }));
    }
  }

  #connect(): void {
    if (this.#closed) {
      return;
    }

    if (this.#snapshot === null) {
      this.#state = "connecting";
      this.#notify();
    }

    let socket: WebSocket;
    try {
      const url = new URL(this.options.serverUrl);
      url.searchParams.set("groupCode", this.options.groupCode);
      socket = new WebSocket(url);
    } catch {
      this.#scheduleReconnect();
      return;
    }

    this.#socket = socket;
    this.#lastPongAt = Date.now();

    socket.addEventListener("open", () => {
      if (this.#socket !== socket) {
        return;
      }

      this.#retryMs = RECONNECT_MIN_MS;
      this.#lastPongAt = Date.now();
      this.#startHeartbeat();
    });

    socket.addEventListener("message", (event) => {
      if (this.#socket !== socket || typeof event.data !== "string") {
        return;
      }

      let message: unknown;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }

      if (isRecord(message) && message.type === "pong") {
        this.#lastPongAt = Date.now();
        return;
      }

      if (!isSnapshot(message) || message.groupCode !== this.options.groupCode) {
        return;
      }

      if (
        this.#snapshot !== null &&
        this.#snapshot.matchId === message.matchId &&
        message.sequence <= this.#snapshot.sequence
      ) {
        return;
      }

      this.#snapshot = message;
      this.#receivedAt = performance.now();
      this.#state = "open";
      this.#notify();
    });

    socket.addEventListener("close", () => {
      if (this.#socket !== socket) {
        return;
      }

      this.#socket = null;
      this.#state = "stale";
      this.#stopHeartbeat();
      this.#notify();
      this.#scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      if (this.#socket === socket) {
        socket.close();
      }
    });
  }

  #scheduleReconnect(): void {
    if (this.#closed || this.#retryTimer !== null) {
      return;
    }

    const wait = this.#retryMs;
    this.#retryMs = Math.min(RECONNECT_MAX_MS, this.#retryMs * 2);
    this.#retryTimer = window.setTimeout(() => {
      this.#retryTimer = null;
      this.#connect();
    }, wait);
  }

  #startHeartbeat(): void {
    this.#stopHeartbeat();
    this.#pingTimer = window.setInterval(() => {
      const socket = this.#socket;
      if (socket?.readyState !== WebSocket.OPEN) {
        return;
      }

      if (Date.now() - this.#lastPongAt > PONG_TIMEOUT_MS) {
        socket.close();
        return;
      }

      socket.send(JSON.stringify({ type: "ping" }));
    }, PING_INTERVAL_MS);
  }

  #stopHeartbeat(): void {
    if (this.#pingTimer !== null) {
      window.clearInterval(this.#pingTimer);
      this.#pingTimer = null;
    }
  }

  #clearTimers(): void {
    this.#stopHeartbeat();
    if (this.#retryTimer !== null) {
      window.clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSnapshot(value: unknown): value is BroadcastSnapshot {
  return (
    isRecord(value) &&
    value.protocolVersion === PROTOCOL_VERSION &&
    typeof value.groupCode === "string" &&
    typeof value.sequence === "number" &&
    typeof value.generatedAt === "string" &&
    (value.matchId === null || typeof value.matchId === "string") &&
    (value.match === null || isRecord(value.match)) &&
    (value.display === undefined || isRecord(value.display))
  );
}
