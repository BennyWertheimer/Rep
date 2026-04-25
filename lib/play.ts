export const AT_COURT_RADIUS_M = 200;

export type Court = {
  id: string;
  name: string;
  lat: number;
  lng: number;
};

export type Game = {
  id: string;
  court_id: string;
  created_by?: string;
  format: string;
  is_live: boolean;
  status: string;
  winner_side?: string | null;
};

export function teamSizeFromFormat(format: string): number {
  const [left] = format.split("v");
  const parsed = Number.parseInt(left ?? "", 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    return 4;
  }
  return parsed;
}

export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371e3;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
