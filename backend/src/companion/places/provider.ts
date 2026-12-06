// Places and travel time behind one interface, so the engine never depends
// on a vendor and tests never touch the network.
//
//   PLACES_PROVIDER=none     (default) no place search; travel time is an estimate
//   PLACES_PROVIDER=google   Google Places (New) + Routes, needs GOOGLE_PLACES_API_KEY
//
// Whatever the provider, the model is never given coordinates: tools take the
// id of a place the user saved, and results carry names, distances and
// minutes. Only the provider call itself sees the coordinates.

export type TravelMode = 'walk' | 'drive';

export interface LatLng { lat: number; lng: number }

export interface PlaceResult extends LatLng {
  providerId: string;
  name: string;
  address: string | null;
  categories: string[];
  /** Null when the provider did not say. */
  openNow: boolean | null;
  /** Today's closing time as an ISO instant, when the provider gave one. */
  closesAt: string | null;
}

export interface TravelResult { minutes: number; meters: number; method: 'routed' | 'estimated' }

export interface SearchInput { near: LatLng; radiusM: number; query?: string | null; category?: string | null; limit: number; at: Date }

export interface PlacesProvider {
  name: string;
  search(i: SearchInput): Promise<PlaceResult[]>;
  /** Null = the provider cannot route; the caller falls back to the estimate. */
  travel(from: LatLng, to: LatLng, mode: TravelMode, at: Date): Promise<TravelResult | null>;
}

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Pure: straight-line metres between two points. */
export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Streets are not straight: road distance is taken as 1.35× the line. Walk 4.8 km/h, city driving 28 km/h plus 3 min to park. */
export function estimateTravel(from: LatLng, to: LatLng, mode: TravelMode): TravelResult {
  const meters = Math.round(haversineM(from, to) * 1.35);
  const minutes = mode === 'walk' ? meters / 80 : meters / 467 + 3;
  return { minutes: Math.max(1, Math.round(minutes)), meters, method: 'estimated' };
}

export const validLatLng = (p: unknown): p is LatLng => !!p && typeof p === 'object' && Number.isFinite((p as any).lat) && Number.isFinite((p as any).lng) && Math.abs((p as any).lat) <= 90 && Math.abs((p as any).lng) <= 180;

export const noneProvider: PlacesProvider = { name: 'none', search: async () => [], travel: async () => null };

/** A provider over a fixed list, for tests and scenario runs. */
export function fixtureProvider(places: PlaceResult[], opts: { travel?: (from: LatLng, to: LatLng, mode: TravelMode) => TravelResult | null } = {}): PlacesProvider & { calls: SearchInput[] } {
  const calls: SearchInput[] = [];
  return {
    name: 'fixture', calls,
    async search(i) {
      calls.push(i);
      const q = (i.query ?? '').toLowerCase();
      return places
        .filter((p) => haversineM(i.near, p) <= i.radiusM)
        .filter((p) => !i.category || p.categories.includes(i.category))
        .filter((p) => !q || p.name.toLowerCase().includes(q) || p.categories.some((c) => c.includes(q)))
        .sort((a, b) => haversineM(i.near, a) - haversineM(i.near, b))
        .slice(0, i.limit);
    },
    async travel(from, to, mode) { return opts.travel ? opts.travel(from, to, mode) : null; },
  };
}

let override: PlacesProvider | null = null;
export function setPlacesProviderForTests(p: PlacesProvider | null): void { override = p; }

export async function placesProvider(env: NodeJS.ProcessEnv = process.env): Promise<PlacesProvider> {
  if (override) return override;
  if ((env.PLACES_PROVIDER ?? 'none').toLowerCase() === 'google' && env.GOOGLE_PLACES_API_KEY) {
    return (await import('./google.js')).googleProvider(env.GOOGLE_PLACES_API_KEY);
  }
  return noneProvider;
}
