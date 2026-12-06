import type { IncomingMessage } from "node:http";

import type {
  BroadcastSnapshot,
  CapabilityAdvertisement,
  ProductionConfig,
} from "@obvs/protocol";
import { WebSocket, WebSocketServer } from "ws";

import {
  DEFAULT_BROADCAST_PORT,
  DEFAULT_MAX_SUBSCRIBERS,
  DEFAULT_PRODUCTION,
  type ServerConfig,
} from "./config.js";
import { startHeartbeat, trackLiveness } from "./heartbeat.js";
import { GROUP_CODE_PATTERN } from "./logon.js";
import type { Match } from "./match.js";
import { Observability } from "./observability.js";
import type { MatchRegistry } from "./registry.js";
import { seriesIdOf, trackLiveMap, type LiveMap } from "./series.js";
import { buildSnapshotContent, seriesKey } from "./snapshot.js";
import { GroupStore } from "./store.js";

const POLICY_VIOLATION = 1008;
const TRY_AGAIN_LATER = 1013;
/** Frontends only listen; anything they send is ignored, so frames stay tiny. */
const MAX_SUBSCRIBER_PAYLOAD_BYTES = 1024;
/** A subscriber this far behind cannot catch up; drop it so it reconnects fresh. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
/** 100 ms between pushes keeps every group at or under 10 Hz (S.3). */
const DEFAULT_MIN_PUSH_INTERVAL_MS = 100;

export interface Subscriber {
  send(data: string): void;
}

export interface BroadcasterOptions {
  capabilities: CapabilityAdvertisement;
  /** Persisted config and Series; an in-memory store when omitted. */
  store?: GroupStore;
  /** Config for groups with none saved, when no `store` is given. */
  production?: ProductionConfig;
  minPushIntervalMs?: number;
  observability?: Observability;
  /** True renders the overlay timer; false leaves Riot's timer visible. */
  customTimer?: boolean;
}

interface GroupState {
  last: BroadcastSnapshot | null;
  lastContent: string | null;
  flipSides: boolean;
}

interface Channel {
  /** Each subscriber's last-sent snapshot, so a push reaches only those behind. */
  subscribers: Map<Subscriber, BroadcastSnapshot>;
  lastPushAtMs: number;
  timer: NodeJS.Timeout | null;
  /** Pushes the cleared snapshot when a tactical timeout reaches its deadline. */
  pauseTimer: NodeJS.Timeout | null;
}

/** Turns registry changes into throttled full-snapshot pushes per group code (S.3, ADR-0007). */
export class Broadcaster {
  readonly #registry: MatchRegistry;
  readonly #store: GroupStore;
  readonly #capabilities: CapabilityAdvertisement;
  readonly #minPushIntervalMs: number;
  readonly #customTimer: boolean;
  readonly #groups = new Map<string, GroupState>();
  readonly #channels = new Map<string, Channel>();
  readonly #stopListening: Array<() => void>;
  readonly observability: Observability;

  constructor(registry: MatchRegistry, options: BroadcasterOptions) {
    this.#registry = registry;
    this.#store = options.store ?? new GroupStore(null, options.production ?? DEFAULT_PRODUCTION);
    this.#capabilities = options.capabilities;
    this.#minPushIntervalMs = options.minPushIntervalMs ?? DEFAULT_MIN_PUSH_INTERVAL_MS;
    this.#customTimer = options.customTimer ?? false;
    this.observability = options.observability ?? new Observability();
    this.#stopListening = [
      registry.onChange((groupCode) => this.#changed(groupCode)),
      this.#store.onChange((groupCode) => this.#stored(groupCode)),
    ];
  }

  /** Send the current snapshot at once, then every change until unsubscribed. */
  subscribe(groupCode: string, subscriber: Subscriber): void {
    // A fresh subscriber gets the current state; never charge it for an older event.
    this.observability.clearPending(groupCode);
    let channel = this.#channels.get(groupCode);

    if (channel === undefined) {
      channel = { subscribers: new Map(), lastPushAtMs: 0, timer: null, pauseTimer: null };
      this.#channels.set(groupCode, channel);
    }

    const snapshot = this.snapshot(groupCode);
    channel.subscribers.set(subscriber, snapshot);
    deliver(subscriber, JSON.stringify(snapshot), groupCode);
    this.#schedulePauseExpiry(groupCode, channel, snapshot);
  }

  unsubscribe(groupCode: string, subscriber: Subscriber): void {
    const channel = this.#channels.get(groupCode);

    if (channel === undefined || !channel.subscribers.delete(subscriber)) {
      return;
    }

    if (channel.subscribers.size === 0) {
      if (channel.timer !== null) clearTimeout(channel.timer);
      if (channel.pauseTimer !== null) clearTimeout(channel.pauseTimer);
      this.#channels.delete(groupCode);
      this.#forgetIfUnused(groupCode);
    }
  }

  subscriberCount(groupCode: string): number {
    return this.#channels.get(groupCode)?.subscribers.size ?? 0;
  }

  subscriberTotal(): number {
    let total = 0;

    for (const channel of this.#channels.values()) {
      total += channel.subscribers.size;
    }

    return total;
  }

  /** Cosmetic, server-authoritative left/right display preference. */
  toggleFlip(groupCode: string): void {
    const group = this.#group(groupCode);
    group.flipSides = !group.flipSides;

    if (this.#channels.has(groupCode)) {
      this.#schedule(groupCode);
    }
  }

  /**
   * The group's current snapshot. The sequence rises only when the content changes,
   * and restarts at 0 when the live matchId changes.
   */
  snapshot(groupCode: string): BroadcastSnapshot {
    const match = this.#registry.get(groupCode);
    const group = this.#group(groupCode);
    const series = this.#store.series(groupCode);
    const nowMs = Date.now();
    const content = buildSnapshotContent({
      groupCode,
      match: match === undefined ? null : { matchId: match.matchId, state: match.state },
      seriesId: seriesIdOf(groupCode, series),
      seriesResults: series?.maps ?? [],
      closedSeriesKeys: series?.closedKeys ?? [],
      seriesStartingWins: series?.startingWins ?? [0, 0],
      production: this.#store.production(groupCode),
      capabilities: this.#capabilities,
      display: { flipSides: group.flipSides, customTimer: this.#customTimer },
      nowMs,
    });
    const serialized = JSON.stringify(content);

    if (group.last !== null && group.lastContent === serialized) {
      return group.last;
    }

    const sameMatch = group.last !== null && group.last.matchId === content.matchId;
    const { protocolVersion, ...body } = content;
    const snapshot: BroadcastSnapshot = {
      protocolVersion,
      sequence: sameMatch ? group.last!.sequence + 1 : 0,
      generatedAt: new Date(nowMs).toISOString(),
      ...body,
    };

    group.last = snapshot;
    group.lastContent = serialized;

    return snapshot;
  }

  close(): void {
    for (const stop of this.#stopListening) {
      stop();
    }

    for (const channel of this.#channels.values()) {
      if (channel.timer !== null) clearTimeout(channel.timer);
      if (channel.pauseTimer !== null) clearTimeout(channel.pauseTimer);
    }

    this.#channels.clear();
  }

  /** Runs inside the ingest message handler, so a failure here must never reach it. */
  #changed(groupCode: string): void {
    try {
      const match = this.#registry.get(groupCode);

      // A Series that cannot be saved must never stop the live snapshot from updating.
      if (match !== undefined) {
        try {
          this.#trackSeries(groupCode, match);
        } catch (error) {
          console.error(`[broadcast] series error group=${groupCode}: ${errorMessage(error)}`);
        }
      }

      if (this.#channels.has(groupCode)) {
        this.#schedule(groupCode);
      } else {
        this.#forgetIfUnused(groupCode);
        // No subscriber will ever see this event; do not age its latency sample.
        this.observability.clearPending(groupCode);
      }
    } catch (error) {
      console.error(`[broadcast] change error group=${groupCode}: ${errorMessage(error)}`);
    }
  }

  /** A saved config or Series change, from an admin edit or a recorded map. */
  #stored(groupCode: string): void {
    try {
      this.#schedule(groupCode);
    } catch (error) {
      console.error(`[broadcast] store change error group=${groupCode}: ${errorMessage(error)}`);
    }
  }

  /** Fold the live Match into the group's persisted Series (S.4, ADR-0009). */
  #trackSeries(groupCode: string, match: Match): void {
    const { state } = match;
    const live: LiveMap = {
      key: seriesKey(match.matchId, state),
      provisionalKey: match.matchId,
      map: state.map,
      running: state.running,
      ended: state.ended,
      winningTeamId: state.winningTeamId,
    };
    const format = this.#store.production(groupCode).seriesFormat;
    const before = this.#store.series(groupCode);
    const saved = this.#store.updateSeries(groupCode, (current) =>
      trackLiveMap(current, live, format, new Date().toISOString()),
    );

    if (!saved) {
      return;
    }

    const after = this.#store.series(groupCode);

    if (after !== null && after.number !== before?.number) {
      console.log(`[broadcast] series started group=${groupCode} number=${after.number}`);
    }

    if (live.ended) {
      const winner = live.winningTeamId ?? "draw";
      console.log(`[broadcast] series result group=${groupCode} map=${live.map} winner=${winner}`);
    }
  }

  /** Leading push when idle, otherwise one trailing push that carries every change since. */
  #schedule(groupCode: string): void {
    const channel = this.#channels.get(groupCode);

    if (channel === undefined || channel.timer !== null) {
      return;
    }

    const wait = Math.max(0, channel.lastPushAtMs + this.#minPushIntervalMs - Date.now());

    channel.timer = setTimeout(() => {
      channel.timer = null;

      // Timers can fire a millisecond early; never push inside the interval.
      if (Date.now() < channel.lastPushAtMs + this.#minPushIntervalMs) {
        this.#schedule(groupCode);
        return;
      }

      this.#push(groupCode, channel);
    }, wait);
    channel.timer.unref();
  }

  #push(groupCode: string, channel: Channel): void {
    let snapshot: BroadcastSnapshot;

    try {
      snapshot = this.snapshot(groupCode);
    } catch (error) {
      console.error(`[broadcast] snapshot error group=${groupCode}: ${errorMessage(error)}`);
      return;
    }

    this.#schedulePauseExpiry(groupCode, channel, snapshot);

    // Events such as raw GEP or frames change nothing visible, so nothing is sent.
    const behind = [...channel.subscribers].filter(([, sent]) => sent !== snapshot);

    if (behind.length === 0) {
      this.observability.clearPending(groupCode);
      return;
    }

    // Stamped after serializing, so the throttle measures from the actual send.
    const data = JSON.stringify(snapshot);
    channel.lastPushAtMs = Date.now();
    this.observability.broadcastPushed(groupCode);

    for (const [subscriber] of behind) {
      channel.subscribers.set(subscriber, snapshot);
      deliver(subscriber, data, groupCode);
    }

    const { sequence } = snapshot;
    console.log(`[broadcast] push group=${groupCode} seq=${sequence} subscribers=${behind.length}`);
  }

  /** A timeout ends on the clock, even when the Observer sends no further events. */
  #schedulePauseExpiry(
    groupCode: string,
    channel: Channel,
    snapshot: BroadcastSnapshot,
  ): void {
    if (channel.pauseTimer !== null) {
      clearTimeout(channel.pauseTimer);
      channel.pauseTimer = null;
    }

    const pause = snapshot.match?.pause;

    if (pause?.kind !== "timeout") {
      return;
    }

    const delay = Math.max(0, Date.parse(pause.endsAt) - Date.now());
    channel.pauseTimer = setTimeout(() => {
      channel.pauseTimer = null;
      this.#schedule(groupCode);
    }, delay);
    channel.pauseTimer.unref();
  }

  #group(groupCode: string): GroupState {
    let group = this.#groups.get(groupCode);

    if (group === undefined) {
      group = { last: null, lastContent: null, flipSides: false };
      this.#groups.set(groupCode, group);
    }

    return group;
  }

  /**
   * Keep a group's sequence while its Match lives or it has saved config or Series;
   * drop anything else so subscribing to random group codes cannot grow memory.
   */
  #forgetIfUnused(groupCode: string): void {
    const group = this.#groups.get(groupCode);

    if (
      group !== undefined &&
      !this.#store.has(groupCode) &&
      !this.#channels.has(groupCode) &&
      this.#registry.get(groupCode) === undefined
    ) {
      this.#groups.delete(groupCode);
    }
  }
}

export function createBroadcaster(
  config: ServerConfig,
  registry: MatchRegistry,
  store: GroupStore,
  observability?: Observability,
): Broadcaster {
  return new Broadcaster(registry, {
    store,
    capabilities: config.capabilities,
    customTimer: config.useCustomTimer ?? false,
    ...(observability === undefined ? {} : { observability }),
  });
}

/** Frontends subscribe with `?groupCode=<code>`; resolves once the port is bound. */
export function startBroadcastServer(
  config: ServerConfig,
  broadcaster: Broadcaster,
): Promise<WebSocketServer> {
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({
      host: config.host ?? "127.0.0.1",
      port: config.broadcastPort ?? DEFAULT_BROADCAST_PORT,
      maxPayload: MAX_SUBSCRIBER_PAYLOAD_BYTES,
    });
    const maxSubscribers = config.maxSubscribers ?? DEFAULT_MAX_SUBSCRIBERS;

    server.once("error", reject);
    server.once("listening", () => {
      server.off("error", reject);
      resolve(server);
    });
    server.on("error", (error) => {
      console.error(`[broadcast] server error: ${error.message}`);
    });
    server.on("connection", (socket, request) => {
      const ip = remoteIp(request);
      console.log(`[broadcast] connection ${ip}`);
      broadcaster.observability.log("info", "broadcast.connection", { data: { ip } });

      // Attached first: a rejected socket can still error before its close completes.
      socket.on("error", (error) => {
        console.error(`[broadcast] socket error ${ip}: ${error.message}`);
        broadcaster.observability.log("error", "broadcast.socket", {
          message: error.message,
          data: { ip },
        });
        socket.terminate();
      });

      // `clients` already includes this socket.
      if (server.clients.size > maxSubscribers) {
        console.log(`[broadcast] rejected ${ip}: subscriber limit reached`);
        broadcaster.observability.log("warn", "broadcast.rejected", {
          message: "Subscriber limit reached",
          data: { ip },
        });
        socket.close(TRY_AGAIN_LATER, "Subscriber limit reached");
        return;
      }

      trackLiveness(socket);
      handleSubscriber(socket, request, ip, broadcaster);
    });

    startHeartbeat(server);
    server.on("close", () => broadcaster.close());
  });
}

/** Subscribe a frontend socket to its group until it closes. */
function handleSubscriber(
  socket: WebSocket,
  request: IncomingMessage,
  ip: string,
  broadcaster: Broadcaster,
): void {
  const groupCode = groupCodeOf(request);

  if (groupCode === null || !GROUP_CODE_PATTERN.test(groupCode)) {
    console.log(`[broadcast] rejected ${ip}: invalid group code`);
    broadcaster.observability.log("warn", "broadcast.rejected", {
      message: "Invalid group code",
      data: { ip },
    });
    socket.close(POLICY_VIOLATION, "Invalid group code");
    return;
  }

  const subscriber = socketSubscriber(socket, ip, groupCode, broadcaster.observability);

  socket.on("close", () => {
    broadcaster.unsubscribe(groupCode, subscriber);
    console.log(`[broadcast] unsubscribe ${ip} group=${groupCode}`);
    broadcaster.observability.log("info", "broadcast.unsubscribe", {
      groupCode,
      data: { ip },
    });
  });

  console.log(`[broadcast] subscribe ${ip} group=${groupCode}`);
  broadcaster.observability.log("info", "broadcast.subscribe", { groupCode, data: { ip } });
  broadcaster.subscribe(groupCode, subscriber);

  // Frontends are normally read-only; the only writes are the cosmetic flip and ping.
  let controlWindowStart = 0;
  let controlCount = 0;
  socket.on("message", (data) => {
    const now = Date.now();
    if (now - controlWindowStart >= 1000) {
      controlWindowStart = now;
      controlCount = 0;
    }
    if (++controlCount > 10) {
      return;
    }

    let message: unknown;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (typeof message !== "object" || message === null) {
      return;
    }

    const type = (message as { type?: unknown }).type;
    if (type === "display.flip") {
      broadcaster.toggleFlip(groupCode);
    } else if (type === "ping" && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "pong" }));
    }
  });
}

/** Send guard: skip closed sockets and drop subscribers too slow to keep up. */
export function socketSubscriber(
  socket: WebSocket,
  ip: string,
  groupCode: string,
  observability = new Observability(),
): Subscriber {
  return {
    send(data) {
      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }

      if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
        console.log(`[broadcast] dropped slow subscriber ${ip} group=${groupCode}`);
        observability.log("warn", "broadcast.slow-subscriber", { groupCode, data: { ip } });
        socket.terminate();
        return;
      }

      socket.send(data, (error) => {
        if (error) {
          console.error(`[broadcast] send error ${ip} group=${groupCode}: ${error.message}`);
          observability.log("error", "broadcast.send", {
            groupCode,
            message: error.message,
            data: { ip },
          });
          socket.terminate();
        }
      });
    },
  };
}

/** One failing subscriber must not stop delivery to the rest of its group. */
function deliver(subscriber: Subscriber, data: string, groupCode: string): void {
  try {
    subscriber.send(data);
  } catch (error) {
    console.error(`[broadcast] send error group=${groupCode}: ${errorMessage(error)}`);
  }
}

/** A malformed request target must not throw inside the connection handler. */
function groupCodeOf(request: IncomingMessage): string | null {
  try {
    return new URL(request.url ?? "/", "ws://localhost").searchParams.get("groupCode");
  } catch {
    return null;
  }
}

function remoteIp(request: IncomingMessage): string {
  return request.socket.remoteAddress ?? "unknown";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
