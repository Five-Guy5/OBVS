export const ROUTES = ["/live", "/leaderboard", "/agent-select", "/timeout", "/autoswitch"] as const;
export type Route = (typeof ROUTES)[number];

export function resolveRoute(pathname: string): Route {
  const normalized = pathname.replace(/\/+$/, "") || "/autoswitch";
  return ROUTES.includes(normalized as Route) ? (normalized as Route) : "/autoswitch";
}
