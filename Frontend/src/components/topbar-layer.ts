import type { BroadcastSnapshot } from "@obvs/protocol";

import type { SnapshotStore } from "../data/store.js";
import { formatTimer } from "../state/format.js";
import { topbarTimer } from "../state/timing.js";
import { div } from "../ui/dom.js";
import { renderTopbar } from "./topbar.js";

/** Keeps the score bar above the page crossfade so common scenes do not blink it. */
export class TopbarLayer {
  readonly el = div("topbar-layer");
  #snapshot: BroadcastSnapshot | null = null;
  #visible = false;

  constructor(private readonly store: SnapshotStore) {}

  render(snapshot: BroadcastSnapshot | null, now: number): void {
    this.#snapshot = snapshot;
    if (snapshot === null) {
      this.el.replaceChildren();
      return;
    }
    this.el.replaceChildren(renderTopbar(snapshot, this.store, now));
  }

  setVisible(visible: boolean, immediate = false): void {
    if (this.#visible === visible) return;
    this.#visible = visible;

    if (immediate) {
      this.el.style.transition = "none";
      this.el.classList.toggle("visible", visible);
      void this.el.offsetWidth;
      this.el.style.transition = "";
      return;
    }

    this.el.classList.toggle("visible", visible);
  }

  updateTimers(now: number): void {
    const snapshot = this.#snapshot;
    if (snapshot === null) return;

    const node = this.el.querySelector<HTMLElement>("[data-timer=topbar]");
    if (node !== null) {
      node.textContent = formatTimer(topbarTimer(snapshot, this.store.receivedAt, now, this.store.stale));
    }
  }
}
