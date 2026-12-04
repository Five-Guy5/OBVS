import type { BroadcastSnapshot } from "@obvs/protocol";

import { SnapshotStore } from "./data/store.js";
import {
  agentSelectFixture,
  idleFixture,
  leaderboardFixture,
  liveFixture,
  techPauseFixture,
  timeoutFixture,
} from "./data/fixtures.js";
import { resolveRoute, type Route } from "./router.js";
import { autoswitchView } from "./state/timing.js";
import { connectionBadge, configPanel } from "./components/states.js";
import { PageTransition } from "./components/page-transition.js";
import { Page, type PageType } from "./pages/page.js";

const TICK_MS = 250;

export class App {
  #store: SnapshotStore | null = null;
  #page: Page | null = null;
  #transition: PageTransition | null = null;
  #badge = connectionBadge("connecting");
  #tickTimer: number | null = null;
  #route: Route = "/autoswitch";

  constructor(private readonly root: HTMLElement) {}

  start(): void {
    const params = new URLSearchParams(window.location.search);
    const fixtureName = params.get("fixture");
    const groupCode = params.get("groupCode");
    const flip = params.get("flip") === "1";
    this.#route = resolveRoute(window.location.pathname);

    if (import.meta.env.DEV && fixtureName !== null) {
      const fixture = loadFixture(fixtureName, flip);
      this.#startStore(new SnapshotStore({
        groupCode: fixture.groupCode,
        serverUrl: "",
        fixture,
      }));
      return;
    }

    if (groupCode === null || groupCode.trim() === "") {
      this.root.replaceChildren(configPanel());
      return;
    }

    const serverUrl = params.get("server") ?? defaultServerUrl();
    this.#startStore(new SnapshotStore({ groupCode, serverUrl }));
  }

  #startStore(store: SnapshotStore): void {
    this.#store = store;
    this.root.append(this.#badge);

    if (this.#route === "/autoswitch") {
      this.#transition = new PageTransition(store);
      this.root.append(this.#transition.el);
    } else {
      const type = routeToPage(this.#route);
      this.#page = new Page(type, store);
      this.root.append(this.#page.el);
    }

    store.subscribe(() => this.#renderStore());
    store.start();

    this.#tickTimer = window.setInterval(() => this.#tick(), TICK_MS);
    window.addEventListener("keydown", (event) => {
      if (
        event.key.toLowerCase() === "f" &&
        !event.repeat &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        this.#store?.flip();
      }
    });

    this.#renderStore();
  }

  #renderStore(): void {
    const store = this.#store;
    if (store === null) {
      return;
    }

    const snapshot = store.snapshot;
    const now = performance.now();
    this.#badge.replaceWith(this.#badge = connectionBadge(store.state));

    if (this.#transition !== null) {
      const target = autoswitchView(snapshot, store.receivedAt, now, store.stale);
      this.#transition.show(target, snapshot, now);
      return;
    }

    this.#page?.update(snapshot, now);
    this.#page?.updateTimers(now);
  }

  #tick(): void {
    const store = this.#store;
    if (store === null) {
      return;
    }

    const now = performance.now();
    if (this.#transition !== null) {
      const snapshot = store.snapshot;
      const target = autoswitchView(snapshot, store.receivedAt, now, store.stale);
      if (this.#transition.currentType !== target) {
        this.#transition.show(target, snapshot, now);
      }
      this.#transition.updateTimers(now);
    } else {
      this.#page?.updateTimers(now);
    }
  }
}

function routeToPage(route: Route): PageType {
  switch (route) {
    case "/live":
      return "live";
    case "/leaderboard":
      return "leaderboard";
    case "/timeout":
      return "timeout";
    case "/agent-select":
      return "agent-select";
    case "/autoswitch":
      return "idle";
  }
}

function defaultServerUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = window.location.hostname || "127.0.0.1";
  return `${protocol}//${host}:3001`;
}

function loadFixture(name: string, flip: boolean): BroadcastSnapshot {
  const fixtures: Record<string, BroadcastSnapshot> = {
    idle: idleFixture,
    live: liveFixture,
    leaderboard: leaderboardFixture,
    "agent-select": agentSelectFixture,
    timeout: timeoutFixture,
    tech: techPauseFixture,
  };
  const base = fixtures[name] ?? liveFixture;
  return { ...base, display: { flipSides: flip } };
}
