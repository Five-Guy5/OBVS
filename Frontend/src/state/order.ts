import type { BroadcastSnapshot, TeamSnapshot } from "@obvs/protocol";

export interface OrderedTeams {
  left: TeamSnapshot;
  right: TeamSnapshot;
}

export function orderedTeams(snapshot: BroadcastSnapshot): OrderedTeams | null {
  if (snapshot.match === null) {
    return null;
  }

  const [zero, one] = snapshot.match.teams;
  return (snapshot.display?.flipSides ?? false) ? { left: one, right: zero } : { left: zero, right: one };
}

export function attackingTeamId(snapshot: BroadcastSnapshot): 0 | 1 | null {
  if (snapshot.match === null) {
    return null;
  }

  return snapshot.match.teams.find((team) => team.side === "attack")?.teamId ?? null;
}
