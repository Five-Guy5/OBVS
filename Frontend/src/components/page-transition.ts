import type { BroadcastSnapshot } from "@obvs/protocol";

import type { SnapshotStore } from "../data/store.js";
import { div } from "../ui/dom.js";
import { FADE_MS } from "../state/timing.js";
import { Page, type PageType } from "../pages/page.js";

interface Layer {
  page: Page;
  el: HTMLElement;
  timer: number | null;
}

export class PageTransition {
  readonly el = div("transition-root");
  #layers: Layer[] = [];
  #store: SnapshotStore;

  constructor(store: SnapshotStore) {
    this.#store = store;
  }

  get currentType(): PageType | null {
    return this.#layers.at(-1)?.page.type ?? null;
  }

  show(type: PageType, snapshot: BroadcastSnapshot | null, now: number): void {
    const current = this.#layers.at(-1);
    if (current?.page.type === type) {
      this.update(snapshot, now);
      return;
    }

    const page = new Page(type, this.#store);
    page.update(snapshot, now);
    const layer = div(`transition-layer layer-${type}`);
    layer.append(page.el);

    if (current?.page.type === "idle") {
      // Waiting/connecting is not a broadcast page; never leave it over the live UI.
      for (const old of this.#layers) {
        if (old.timer !== null) {
          window.clearTimeout(old.timer);
        }
        old.el.remove();
      }
      this.#layers = [];
      layer.style.opacity = "1";
    } else if (current === undefined) {
      layer.style.opacity = "1";
    } else {
      // Start both directions in the same frame: the new page fades in while
      // every old page fades out, never one after the other.
      layer.style.opacity = "0";
      for (const old of this.#layers) {
        old.el.style.transition = `opacity ${FADE_MS}ms linear`;
        old.el.style.opacity = "0";
      }
      this.el.append(layer);
      void layer.offsetWidth;
      layer.style.transition = `opacity ${FADE_MS}ms linear`;
      layer.style.opacity = "1";
    }

    if (current !== undefined && current.page.type !== "idle") {
      for (const old of this.#layers) {
        if (old.timer !== null) {
          window.clearTimeout(old.timer);
        }
        old.timer = window.setTimeout(() => {
          old.el.remove();
          this.#layers = this.#layers.filter((entry) => entry !== old);
        }, FADE_MS);
      }
    }

    const entry: Layer = { page, el: layer, timer: null };
    this.#layers.push(entry);
    if (current === undefined || current.page.type === "idle") {
      this.el.append(layer);
    }
  }

  update(snapshot: BroadcastSnapshot | null, now: number): void {
    for (const layer of this.#layers) {
      layer.page.update(snapshot, now);
    }
  }

  updateTimers(now: number): void {
    for (const layer of this.#layers) {
      layer.page.updateTimers(now);
    }
  }

  destroy(): void {
    for (const layer of this.#layers) {
      if (layer.timer !== null) {
        window.clearTimeout(layer.timer);
      }
      layer.el.remove();
    }
    this.#layers = [];
  }
}
