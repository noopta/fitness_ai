// Google Places (New) + Routes adapter. Off unless PLACES_PROVIDER=google and
// GOOGLE_PLACES_API_KEY are set. NOT exercised against the live API in this
// repo's tests (no key on the box): the request and response mapping is
// covered with a stubbed fetch only. Billing is per request; the field masks
// below ask for the cheapest tier that still has opening hours.

import type { LatLng, PlaceResult, PlacesProvider, SearchInput, TravelMode, TravelResult } from './provider.js';

type Fetch = typeof fetch;
const TIMEOUT_MS = 6_000;
const FIELDS = 'places.id,places.displayName,places.formattedAddress,places.location,places.types,places.currentOpeningHours.openNow,places.currentOpeningHours.nextCloseTime';

/** Pure: one Places API place → our shape. Null when it has no name or position. */
export function mapGooglePlace(p: any): PlaceResult | null {
  const name = p?.displayName?.text;
  const lat = p?.location?.latitude, lng = p?.location?.longitude;
  if (typeof name !== 'string' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const hours = p.currentOpeningHours;
  return {
    providerId: String(p.id ?? ''), name: name.slice(0, 120), address: typeof p.formattedAddress === 'string' ? p.formattedAddress.slice(0, 200) : null,
    lat, lng, categories: Array.isArray(p.types) ? p.types.map(String).slice(0, 12) : [],
    openNow: typeof hours?.openNow === 'boolean' ? hours.openNow : null,
    closesAt: typeof hours?.nextCloseTime === 'string' && !Number.isNaN(Date.parse(hours.nextCloseTime)) ? new Date(hours.nextCloseTime).toISOString() : null,
  };
}

async function post(f: Fetch, url: string, key: string, mask: string, body: unknown): Promise<any> {
  const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': mask }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`places provider ${res.status}`);
  return res.json();
}

export function googleProvider(key: string, f: Fetch = fetch): PlacesProvider {
  return {
    name: 'google',
    async search(i: SearchInput): Promise<PlaceResult[]> {
      const circle = { circle: { center: { latitude: i.near.lat, longitude: i.near.lng }, radius: Math.min(50_000, Math.max(100, i.radiusM)) } };
      const limit = Math.min(20, Math.max(1, i.limit));
      const data = i.query
        ? await post(f, 'https://places.googleapis.com/v1/places:searchText', key, FIELDS, { textQuery: i.query.slice(0, 120), locationBias: circle, maxResultCount: limit, ...(i.category ? { includedType: i.category } : {}) })
        : await post(f, 'https://places.googleapis.com/v1/places:searchNearby', key, FIELDS, { locationRestriction: circle, maxResultCount: limit, rankPreference: 'DISTANCE', ...(i.category ? { includedTypes: [i.category] } : {}) });
      return (Array.isArray(data?.places) ? data.places : []).map(mapGooglePlace).filter((p: PlaceResult | null): p is PlaceResult => !!p);
    },
    async travel(from: LatLng, to: LatLng, mode: TravelMode): Promise<TravelResult | null> {
      const wp = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
      const data = await post(f, 'https://routes.googleapis.com/directions/v2:computeRoutes', key, 'routes.duration,routes.distanceMeters', {
        origin: wp(from), destination: wp(to), travelMode: mode === 'walk' ? 'WALK' : 'DRIVE', ...(mode === 'drive' ? { routingPreference: 'TRAFFIC_AWARE' } : {}),
      });
      const r = data?.routes?.[0];
      const sec = typeof r?.duration === 'string' ? Number(r.duration.replace(/s$/, '')) : NaN;
      if (!Number.isFinite(sec)) return null;
      return { minutes: Math.max(1, Math.round(sec / 60)), meters: Number(r.distanceMeters) || 0, method: 'routed' };
    },
  };
}
