import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import type { BroadcastSnapshot } from "@obvs/protocol";

import {
  agentSelectFixture,
  idleFixture,
  leaderboardFixture,
  liveFixture,
  techPauseFixture,
  timeoutFixture,
} from "../src/data/fixtures.js";
import { agentFor, armorIcon, roleIcon, weaponIcon } from "../src/assets/catalog.js";
import { formatKda, formatKdaCompact, formatMoney, formatSpend, formatTimer, ultState } from "../src/state/format.js";
import { orderedTeams } from "../src/state/order.js";
import {
  autoswitchView,
  displayRoundLabel,
  remainingMs,
  timeoutTimer,
  topbarTimer,
} from "../src/state/timing.js";

function clone(snapshot: BroadcastSnapshot, patch: (value: BroadcastSnapshot) => void): BroadcastSnapshot {
  const copy = structuredClone(snapshot);
  patch(copy);
  return copy;
}

const FRONTEND_ROOT = fileURLToPath(new URL("..", import.meta.url));

describe("view selectors", () => {
  it("has a flat killfeed asset for every supported weapon and every role badge", () => {
    const weapons = [
      "ares", "bandit", "bucky", "bulldog", "classic", "frenzy", "ghost",
      "guardian", "judge", "marshal", "melee", "odin", "operator", "outlaw",
      "phantom", "sheriff", "shorty", "spectre", "stinger", "vandal", "warden",
    ];
    for (const slug of weapons) {
      const asset = weaponIcon(slug);
      assert.equal(asset, `/assets/weapons/${slug}.png`);
      assert.ok(existsSync(join(FRONTEND_ROOT, "public", `assets/weapons/${slug}.png`)), slug);
    }
    assert.equal(weaponIcon("Warden"), "/assets/weapons/warden.png");

    for (const role of ["controller", "duelist", "initiator", "sentinel"]) {
      assert.equal(roleIcon(role as "controller" | "duelist" | "initiator" | "sentinel"), `/assets/roles/${role}.png`);
      assert.ok(existsSync(join(FRONTEND_ROOT, "public", `assets/roles/${role}.png`)), role);
    }
  });

  it("computes remaining time from the snapshot clock, not the local wall clock", () => {
    const snapshot = liveFixture;
    const end = snapshot.match?.round.phaseEndsAt ?? null;
    assert.equal(remainingMs(end, snapshot, 1000, 3000, false), 38000);
    assert.equal(remainingMs(end, snapshot, 1000, 3000, true), 40000);
    assert.equal(topbarTimer(snapshot, 1000, 1000, false), 40000);
  });

  it("anchors the agent-select countdown to the scene start", () => {
    assert.equal(topbarTimer(agentSelectFixture, 1000, 1000, false), 80_000);

    const laterPick = clone(agentSelectFixture, (snapshot) => {
      snapshot.generatedAt = "2026-12-04T20:00:40.000Z";
    });
    assert.equal(topbarTimer(laterPick, 1000, 1000, false), 70_000);
    assert.equal(topbarTimer(laterPick, 1000, 2000, false), 69_000);
  });

  it("uses pause remaining time and freezes it when stale", () => {
    assert.equal(timeoutTimer(timeoutFixture, 1000, 6000, false), 40000);
    assert.equal(timeoutTimer(timeoutFixture, 1000, 6000, true), 45000);
  });

  it("freezes the topbar clock at the moment a tech pause starts", () => {
    assert.equal(topbarTimer(techPauseFixture, 1000, 1000, false), 70000);
    assert.equal(topbarTimer(techPauseFixture, 1000, 60000, false), 70000);
  });

  it("routes agent select, timeout, leaderboard, live, and game end", () => {
    assert.equal(autoswitchView(agentSelectFixture, 0, 0, false), "agent-select");
    assert.equal(autoswitchView(timeoutFixture, 0, 0, false), "timeout");
    assert.equal(autoswitchView(leaderboardFixture, 0, 0, false), "leaderboard");
    assert.equal(autoswitchView(liveFixture, 0, 0, false), "live");
    assert.equal(autoswitchView(idleFixture, 0, 0, false), "idle");

    const end = clone(liveFixture, (snapshot) => {
      if (snapshot.match) {
        snapshot.match.round.phase = "game_end";
      }
    });
    assert.equal(autoswitchView(end, 0, 0, false), "leaderboard");

    const postRound = clone(liveFixture, (snapshot) => {
      if (snapshot.match) {
        snapshot.match.round.phase = "end";
        snapshot.match.round.roundStartsAt = "2026-12-04T20:01:00.000Z";
      }
    });
    assert.equal(autoswitchView(postRound, 0, 0, false), "live");
  });

  it("switches from the leaderboard 13 seconds before combat", () => {
    const atFourteen = clone(leaderboardFixture, (snapshot) => {
      if (snapshot.match) {
        snapshot.match.round.roundStartsAt = "2026-12-04T20:00:44.000Z";
      }
    });
    const atTwelve = clone(leaderboardFixture, (snapshot) => {
      if (snapshot.match) {
        snapshot.match.round.roundStartsAt = "2026-12-04T20:00:42.000Z";
      }
    });

    assert.equal(autoswitchView(atFourteen, 0, 0, false), "leaderboard");
    assert.equal(autoswitchView(atTwelve, 0, 0, false), "live");
  });

  it("flips team columns without changing team sides", () => {
    const normal = orderedTeams(liveFixture);
    assert.equal(normal?.left.teamId, 0);
    assert.equal(normal?.left.side, "defense");
    assert.equal(normal?.right.teamId, 1);

    const flipped = clone(liveFixture, (snapshot) => {
      snapshot.display = { ...(snapshot.display ?? { flipSides: false }), flipSides: true };
    });
    const left = orderedTeams(flipped)?.left;
    assert.equal(left?.teamId, 1);
    assert.equal(left?.side, "attack");
  });

  it("labels rounds and agent select correctly", () => {
    assert.equal(displayRoundLabel(agentSelectFixture), "AGENT SELECT");
    assert.equal(displayRoundLabel(liveFixture), "ROUND 6");
    const buying = clone(leaderboardFixture, (snapshot) => {
      if (snapshot.match) {
        snapshot.match.round.phase = "shopping";
      }
    });
    assert.equal(displayRoundLabel(buying), "ROUND 6");
    const end = clone(leaderboardFixture, (snapshot) => {
      if (snapshot.match) {
        snapshot.match.displayRound = 6;
        snapshot.match.round.number = 7;
        snapshot.match.round.phase = "end";
      }
    });
    assert.equal(displayRoundLabel(end), "ROUND 6");

    const nextBuy = clone(end, (snapshot) => {
      if (snapshot.match) {
        snapshot.match.displayRound = 7;
        snapshot.match.round.phase = "shopping";
      }
    });
    assert.equal(displayRoundLabel(nextBuy), "ROUND 7");
  });
});

describe("formatting", () => {
  it("formats timers and clamps at zero", () => {
    assert.equal(formatTimer(100_000), "1:40");
    assert.equal(formatTimer(47_000), "0:47");
    assert.equal(formatTimer(0), "0:00");
    assert.equal(formatTimer(-1000), "0:00");
    assert.equal(formatTimer(null), "--:--");
  });

  it("formats missing player data with placeholders", () => {
    assert.equal(formatKda(null), "— / — / —");
    assert.equal(formatKdaCompact(null), "—/—/—");
    assert.equal(formatKdaCompact({ kills: 3, deaths: 14, assists: 15 }), "3/14/15");
    assert.equal(formatMoney(null), "—");
    assert.equal(formatSpend(null), null);
    assert.equal(formatSpend(0), null);
    assert.equal(formatSpend(1900), "-1900");
  });

  it("maps agent-specific ult charge to segments and ready state", () => {
    assert.deepEqual(ultState({ points: 4, max: 7 }), { points: 4, max: 7, ready: false });
    assert.deepEqual(ultState({ points: 8, max: 7 }), { points: 7, max: 7, ready: true });
    assert.equal(ultState(null), null);
    assert.equal(ultState({ points: 0, max: 0 }), null);
  });
});

describe("asset catalog", () => {
  it("resolves display names and aliases for the new agents", () => {
    assert.equal(agentFor("Hush")?.slug, "hush");
    assert.equal(agentFor("Miks")?.role, "controller");
    assert.equal(agentFor("Tejo")?.role, "initiator");
    assert.equal(agentFor("Veto")?.role, "sentinel");
    assert.equal(agentFor("Vyse")?.role, "sentinel");
    assert.equal(agentFor("Waylay")?.role, "duelist");
    assert.equal(agentFor("KAY/O")?.slug, "kayo");
    assert.equal(agentFor("Unknown"), null);
  });

  it("resolves weapons and armor with safe unknown behavior", () => {
    assert.match(weaponIcon("Vandal") ?? "", /vandal\.png$/);
    assert.match(weaponIcon("Bandit") ?? "", /bandit\.png$/);
    assert.equal(weaponIcon("Not a gun"), null);
    assert.match(armorIcon("regen") ?? "", /regen\.png$/);
    assert.equal(armorIcon("none"), null);
  });
});

describe("fixture preview controls", () => {
  it("flips the preview snapshot locally without a socket", async () => {
    const { SnapshotStore } = await import("../src/data/store.js");
    const store = new SnapshotStore({
      groupCode: liveFixture.groupCode,
      serverUrl: "",
      fixture: liveFixture,
    });
    store.start();
    assert.equal(store.snapshot?.display?.flipSides, false);
    store.flip();
    assert.equal(store.snapshot?.display?.flipSides, true);
    store.flip();
    assert.equal(store.snapshot?.display?.flipSides, false);
    store.close();
  });
});
