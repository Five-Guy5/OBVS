export interface PageText {
  selector: string;
  contains: string;
}

export interface PageCase {
  id: string;
  title: string;
  path: string;
  ready: string;
  root?: string;
  counts?: Record<string, number>;
  texts?: PageText[];
  references?: string[];
  note?: string;
}

export interface CardCase {
  id: string;
  title: string;
  path: string;
  locator: string;
  nth: number;
  width: number;
  height: number;
  references: string[];
  note?: string;
}

const LIVE_REFERENCES = [
  "live match/ATTACKER EXAMPLE.png",
  "live match/DEFENDER EXAMPLE.png",
  "live match/DEAD PLAYER EXAMPLE.png",
  "live match/SCOREBOARD EXAMPLE.png",
];

const LEADERBOARD_REFERENCES = ["live match/MIDROUND EXAMPLE.png"];
const TIMEOUT_REFERENCES = ["live match/TIMEOUT EXAMPLE.png"];
const AGENT_SELECT_REFERENCES = ["agent select/AGENT SELECT EXAMPLE.png"];

export const PAGE_CASES: PageCase[] = [
  {
    id: "live",
    title: "Live",
    path: "/live?fixture=live",
    ready: ".live-page",
    counts: {
      ".topbar": 1,
      ".player-card": 10,
      ".player-card.left": 5,
      ".player-card.right": 5,
      ".player-card.dead": 2,
      ".ult-meter": 8,
      ".ult-meter-ready": 2,
    },
    references: LIVE_REFERENCES,
    note: "Cards are 80% scale in the live page; the gallery's card close-ups show native 422x125 geometry.",
  },
  {
    id: "live-flipped",
    title: "Live, flipped columns",
    path: "/live?fixture=live&flip=1",
    ready: ".live-page",
    counts: {
      ".player-card": 10,
      ".player-card.left": 5,
      ".player-card.right": 5,
      ".player-card.dead": 2,
    },
    references: LIVE_REFERENCES,
  },
  {
    id: "leaderboard",
    title: "Leaderboard",
    path: "/leaderboard?fixture=leaderboard",
    ready: ".leaderboard-page",
    counts: {
      ".topbar": 1,
      ".lb-row": 10,
      ".lb-row.left": 5,
      ".lb-row.right": 5,
      ".ult-ring": 10,
    },
    references: LEADERBOARD_REFERENCES,
  },
  {
    id: "leaderboard-flipped",
    title: "Leaderboard, flipped columns",
    path: "/leaderboard?fixture=leaderboard&flip=1",
    ready: ".leaderboard-page",
    counts: {
      ".topbar": 1,
      ".lb-row": 10,
      ".lb-row.left": 5,
      ".lb-row.right": 5,
      ".ult-ring": 10,
    },
    references: LEADERBOARD_REFERENCES,
  },
  {
    id: "timeout",
    title: "Tactical timeout",
    path: "/timeout?fixture=timeout",
    ready: ".timeout-page",
    counts: {
      ".timeout-row": 10,
      ".timeout-team-block": 2,
      ".timeout-team-rounds": 2,
      ".timeout-team-dots": 2,
      ".timeout-dot": 4,
      ".timeout-dot.active": 1,
      ".timeout-label": 1,
      ".timeout-timer": 1,
      ".timeout-team-name": 0,
      ".timeout-team-rounds-label": 0,
      ".timeout-team-timeouts": 0,
      ".timeout-kicker": 0,
      ".timeout-copy": 0,
    },
    texts: [{ selector: ".timeout-label", contains: "TIMEOUT" }],
    references: TIMEOUT_REFERENCES,
  },
  {
    id: "timeout-none",
    title: "Timeout, no active pause",
    path: "/timeout?fixture=live",
    ready: ".timeout-page",
    counts: {
      ".timeout-row": 10,
      ".timeout-team-block": 2,
      ".timeout-team-rounds": 2,
      ".timeout-team-dots": 2,
      ".timeout-dot": 4,
      ".timeout-dot.active": 0,
      ".timeout-label": 1,
      ".timeout-timer": 1,
      ".timeout-team-name": 0,
      ".timeout-team-rounds-label": 0,
      ".timeout-team-timeouts": 0,
      ".timeout-kicker": 0,
      ".timeout-copy": 0,
    },
    texts: [
      { selector: ".timeout-label", contains: "TIMEOUT" },
      { selector: ".timeout-timer", contains: "--:--" },
    ],
    references: TIMEOUT_REFERENCES,
  },
  {
    id: "timeout-tech",
    title: "Tech pause",
    path: "/timeout?fixture=tech",
    ready: ".timeout-page",
    counts: {
      ".timeout-row": 10,
      ".timeout-team-block": 2,
      ".timeout-team-rounds": 2,
      ".timeout-team-dots": 0,
      ".timeout-dot": 0,
      ".timeout-dot.active": 0,
      ".timeout-label": 1,
      ".timeout-timer": 0,
      ".timeout-team-name": 0,
      ".timeout-team-rounds-label": 0,
      ".timeout-team-timeouts": 0,
      ".timeout-kicker": 0,
      ".timeout-copy": 0,
    },
    texts: [{ selector: ".timeout-label", contains: "TECH PAUSE" }],
    references: TIMEOUT_REFERENCES,
  },
  {
    id: "agent-select",
    title: "Agent select",
    path: "/agent-select?fixture=agent-select",
    ready: ".agent-select-page",
    counts: {
      ".topbar": 1,
      ".agent-select-card": 10,
      ".agent-select-card.locked": 6,
      ".agent-select-card.unlocked": 4,
    },
    references: AGENT_SELECT_REFERENCES,
  },
  {
    id: "autoswitch-idle",
    title: "Autoswitch: idle",
    path: "/autoswitch?fixture=idle",
    ready: ".transition-layer.layer-idle .idle-page",
    root: ".transition-layer.layer-idle",
    counts: { ".state-panel": 1 },
    texts: [{ selector: ".state-title", contains: "WAITING FOR MATCH" }],
  },
  {
    id: "autoswitch-live",
    title: "Autoswitch: live",
    path: "/autoswitch?fixture=live",
    ready: ".transition-layer.layer-live .live-page",
    root: ".transition-layer.layer-live",
    counts: { ".topbar": 1, ".player-card": 10 },
    references: LIVE_REFERENCES,
  },
  {
    id: "autoswitch-leaderboard",
    title: "Autoswitch: leaderboard",
    path: "/autoswitch?fixture=leaderboard",
    ready: ".transition-layer.layer-leaderboard .leaderboard-page",
    root: ".transition-layer.layer-leaderboard",
    counts: { ".topbar": 1, ".lb-row": 10 },
    references: LEADERBOARD_REFERENCES,
  },
  {
    id: "autoswitch-timeout",
    title: "Autoswitch: timeout",
    path: "/autoswitch?fixture=timeout",
    ready: ".transition-layer.layer-timeout .timeout-page",
    root: ".transition-layer.layer-timeout",
    counts: { ".timeout-row": 10, ".timeout-team-block": 2 },
    references: TIMEOUT_REFERENCES,
  },
  {
    id: "autoswitch-agent-select",
    title: "Autoswitch: agent select",
    path: "/autoswitch?fixture=agent-select",
    ready: ".transition-layer.layer-agent-select .agent-select-page",
    root: ".transition-layer.layer-agent-select",
    counts: { ".topbar": 1, ".agent-select-card": 10 },
    references: AGENT_SELECT_REFERENCES,
  },
  {
    id: "idle",
    title: "Live, waiting for match",
    path: "/live?fixture=idle",
    ready: ".live-page .state-panel",
    texts: [{ selector: ".state-title", contains: "WAITING FOR MATCH" }],
  },
  {
    id: "config-required",
    title: "Missing group code",
    path: "/live",
    ready: ".config-panel",
    counts: { ".config-panel": 1 },
    texts: [{ selector: ".state-title", contains: "GROUP CODE REQUIRED" }],
  },
];

export const CARD_CASES: CardCase[] = [
  {
    id: "live-card-left",
    title: "Live card: left defender",
    path: "/live?fixture=live",
    locator: ".live-cards-left .player-card",
    nth: 0,
    width: 422,
    height: 125,
    references: ["live match/DEFENDER EXAMPLE.png"],
  },
  {
    id: "live-card-ready",
    title: "Live card: ultimate ready",
    path: "/live?fixture=live",
    locator: ".live-cards-left .player-card",
    nth: 3,
    width: 422,
    height: 125,
    references: ["live match/DEFENDER EXAMPLE.png"],
    note: "The target image shows the standard card; the ready state should keep the same card geometry.",
  },
  {
    id: "live-card-dead-left",
    title: "Live card: dead left",
    path: "/live?fixture=live",
    locator: ".live-cards-left .player-card",
    nth: 4,
    width: 422,
    height: 125,
    references: ["live match/DEAD PLAYER EXAMPLE.png"],
    note: "The reference is a right-side card; mirror it for the left side.",
  },
  {
    id: "live-card-right",
    title: "Live card: right attacker",
    path: "/live?fixture=live",
    locator: ".live-cards-right .player-card",
    nth: 0,
    width: 422,
    height: 125,
    references: ["live match/ATTACKER EXAMPLE.png"],
  },
  {
    id: "live-card-dead-right",
    title: "Live card: dead right",
    path: "/live?fixture=live",
    locator: ".live-cards-right .player-card",
    nth: 3,
    width: 422,
    height: 125,
    references: ["live match/DEAD PLAYER EXAMPLE.png"],
  },
  {
    id: "live-topbar",
    title: "Live scorebar",
    path: "/live?fixture=live",
    locator: ".topbar",
    nth: 0,
    width: 853,
    height: 177,
    references: ["live match/SCOREBOARD EXAMPLE.png"],
  },
  {
    id: "timeout-row-left",
    title: "Timeout row: left",
    path: "/timeout?fixture=timeout",
    locator: ".timeout-rows-left .timeout-row",
    nth: 0,
    width: 490,
    height: 70,
    references: ["live match/TIMEOUT EXAMPLE.png"],
    note: "The reference is the full timeout example; compare this row at native scale.",
  },
  {
    id: "timeout-row-right",
    title: "Timeout row: right",
    path: "/timeout?fixture=timeout",
    locator: ".timeout-rows-right .timeout-row",
    nth: 0,
    width: 490,
    height: 70,
    references: ["live match/TIMEOUT EXAMPLE.png"],
    note: "The reference is the full timeout example; compare this row at native scale.",
  },
  {
    id: "timeout-band",
    title: "Timeout band",
    path: "/timeout?fixture=timeout",
    locator: ".timeout-band",
    nth: 0,
    width: 1742,
    height: 423,
    references: ["live match/TIMEOUT EXAMPLE.png"],
    note: "Reference includes the game scene behind the grey band.",
  },
  {
    id: "leaderboard-left-row",
    title: "Leaderboard row: left",
    path: "/leaderboard?fixture=leaderboard",
    locator: ".leaderboard-left .lb-row",
    nth: 0,
    width: 832,
    height: 70,
    references: ["live match/MIDROUND EXAMPLE.png"],
    note: "The reference is the full midround example; compare this row at native scale.",
  },
  {
    id: "leaderboard-right-row",
    title: "Leaderboard row: right",
    path: "/leaderboard?fixture=leaderboard",
    locator: ".leaderboard-right .lb-row",
    nth: 0,
    width: 832,
    height: 70,
    references: ["live match/MIDROUND EXAMPLE.png"],
    note: "The reference is the full midround example; compare this row at native scale.",
  },
  {
    id: "leaderboard-panel",
    title: "Leaderboard panel",
    path: "/leaderboard?fixture=leaderboard",
    locator: ".leaderboard",
    nth: 0,
    width: 1920,
    height: 423,
    references: ["live match/MIDROUND EXAMPLE.png"],
    note: "Reference includes the game scene behind the grey panel.",
  },
];
