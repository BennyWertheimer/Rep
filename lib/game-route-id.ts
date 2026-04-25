/**
 * Hidden tab routes (`href: null`) sometimes don't populate `useLocalSearchParams`
 * before the first paint. Stash the id right before `router.push` so the game
 * screen can still load.
 */
let stashedGameId: string | null = null;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function pickRouteParam(v: string | string[] | undefined): string | undefined {
  if (v == null) return undefined;
  const x = Array.isArray(v) ? v[0] : v;
  if (typeof x !== "string" || !x.trim()) return undefined;
  const t = x.trim();
  const m = t.match(UUID_RE);
  return (m?.[0] ?? t) || undefined;
}

/**
 * Only the UUID under the **games** segment. Do NOT take the first UUID in the
 * whole pathname — right after navigating from `courts/[courtId]` the pathname
 * can still be `/courts/<court-uuid>`, and that court id is not a `games.id`.
 */
export function parseGameIdFromGamesPath(pathname: string): string | undefined {
  const lower = pathname.toLowerCase();
  const needle = "/games/";
  let tail: string | undefined;
  const idx = lower.indexOf(needle);
  if (idx >= 0) {
    tail = pathname.slice(idx + needle.length);
  } else if (lower.startsWith("games/")) {
    tail = pathname.slice("games/".length);
  } else {
    return undefined;
  }
  return tail.match(UUID_RE)?.[0];
}

/** Segment right after the literal `games` in expo-router segments (e.g. `['(tabs)','games','<uuid>']`). */
export function parseGameIdFromSegments(segments: string[]): string | undefined {
  const gamesIdx = segments.findIndex((s) => s === "games");
  if (gamesIdx < 0 || gamesIdx >= segments.length - 1) return undefined;
  const next = String(segments[gamesIdx + 1]);
  if (!next || next.startsWith("[")) return undefined;
  return pickRouteParam(next) ?? next.match(UUID_RE)?.[0];
}

export function stashGameIdForNextGameScreen(id: string) {
  stashedGameId = id;
}

export function peekStashedGameId(): string | null {
  return stashedGameId;
}

export function clearStashedGameId() {
  stashedGameId = null;
}
