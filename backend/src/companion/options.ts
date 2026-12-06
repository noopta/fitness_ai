// Joined option records. The model is not trusted to combine a place from one
// call with a travel time from another and a menu item from a third: that is
// how a message ends up pairing one restaurant's name with another's numbers.
// So the join happens here, in code. Each record is one complete option
// (place + how far + what to order + its published numbers) with its own
// recordId, and the slot renderer only lets a message draw on one record per
// option (slots.ts, "mixed_records").
//
// Menu numbers come only from the verified chain menus on disk
// (services/food/chainMenus.ts). A place with no verified menu is still
// returned, without numbers, so the model can name it but cannot quote
// nutrition for it.

import { prisma } from '../db.js';
import { findChain, menuFor, type MenuItem, type MenuSize } from '../services/food/chainMenus.js';
import { countryKey } from '../services/food/foodResolver.js';
import { estimateTravel, haversineM, type LatLng, type PlaceResult, type PlacesProvider, type TravelMode, type TravelResult } from './places/provider.js';

const clean = (s: string, max = 60) => s.replace(/[\u0000-\u001f\u007f{}<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

export interface OptionRecord {
  recordId: string;
  place_name: string;
  distance_m: number;
  travel_min: number;
  travel_mode: TravelMode;
  open_now: boolean | null;
  /** ISO instant; render with the time_local_12h format. */
  closes_at: string | null;
  /** Minutes until closing, for the "still open when they get there" check. */
  closes_in_min: number | null;
  item_name?: string;
  item_size?: string;
  item_kcal?: number;
  item_protein_g?: number;
  item_carbs_g?: number;
  item_fat_g?: number;
  /** Numbers come from the chain's published menu. Absent = no verified menu, quote no nutrition. */
  menu_verified: boolean;
  /** Hedges the renderer appends to a field's value, so they cannot be dropped. */
  caveats: Record<string, string>;
}

export interface OptionDeps { provider: PlacesProvider; now: Date; tz: string }

export type OptionsResult = { ok: true; near: string; records: OptionRecord[]; note?: string } | { ok: false; error: string };

/** The saved place a search is anchored on. Only the caller's own places resolve. */
export async function anchorPlace(userId: string, placeId: unknown): Promise<{ id: string; label: string; name: string | null; lat: number; lng: number } | null> {
  if (typeof placeId !== 'string' || !placeId) return null;
  return prisma.userPlace.findFirst({ where: { id: placeId, userId }, select: { id: true, label: true, name: true, lat: true, lng: true } });
}

async function travelTo(provider: PlacesProvider, from: LatLng, to: LatLng, mode: TravelMode, now: Date): Promise<TravelResult> {
  const routed = await provider.travel(from, to, mode, now).catch(() => null);
  return routed ?? estimateTravel(from, to, mode);
}

/** Pure: the sizes of a menu that meet the ask, best protein-per-calorie first. */
export function pickItems(items: MenuItem[], want: { minProteinG: number; maxKcal: number }, limit = 2): { item: MenuItem; size: MenuSize }[] {
  const out: { item: MenuItem; size: MenuSize; score: number }[] = [];
  for (const item of items) {
    // One size per item: the smallest that meets the protein ask.
    const fits = item.sizes
      .filter((s) => Number.isFinite(s.calories) && Number.isFinite(s.proteinG) && s.calories > 0 && s.proteinG >= want.minProteinG && s.calories <= want.maxKcal)
      .sort((a, b) => a.calories - b.calories)[0];
    if (fits) out.push({ item, size: fits, score: fits.proteinG / fits.calories });
  }
  return out.sort((a, b) => b.score - a.score || b.size.proteinG - a.size.proteinG).slice(0, limit).map(({ item, size }) => ({ item, size }));
}

function baseRecord(p: PlaceResult, from: LatLng, t: TravelResult, mode: TravelMode, now: Date): Omit<OptionRecord, 'recordId' | 'menu_verified'> {
  const closesIn = p.closesAt ? Math.round((Date.parse(p.closesAt) - now.getTime()) / 60_000) : null;
  const caveats: Record<string, string> = {};
  if (t.method === 'estimated') caveats.travel_min = 'rough estimate';
  if (p.closesAt) caveats.closes_at = 'listed hours';
  return { place_name: clean(p.name), distance_m: Math.round(haversineM(from, p)), travel_min: t.minutes, travel_mode: mode, open_now: p.openNow, closes_at: p.closesAt, closes_in_min: closesIn, caveats };
}

export interface FindOptionsInput { near_place_id?: unknown; query?: unknown; min_protein_g?: unknown; max_kcal?: unknown; max_travel_min?: unknown; travel_mode?: unknown }

/** Places to eat near a saved place, each joined to a menu item that fits the ask. */
export async function findOptions(userId: string, input: FindOptionsInput, deps: OptionDeps): Promise<OptionsResult> {
  const anchor = await anchorPlace(userId, input.near_place_id);
  if (!anchor) return { ok: false, error: 'near_place_id must be the placeId of one of the saved places in the picture' };
  const mode: TravelMode = input.travel_mode === 'walk' ? 'walk' : 'drive';
  const maxTravel = int(input.max_travel_min, 3, 45, 15);
  const want = { minProteinG: int(input.min_protein_g, 0, 150, 25), maxKcal: int(input.max_kcal, 100, 2500, 900) };
  const radiusM = mode === 'walk' ? maxTravel * 80 : Math.min(15_000, maxTravel * 450);
  const query = typeof input.query === 'string' && input.query.trim() ? clean(input.query, 60) : null;

  const found = await deps.provider.search({ near: anchor, radiusM, query, category: 'restaurant', limit: 12, at: deps.now });
  if (!found.length) return { ok: true, near: anchor.label, records: [], note: deps.provider.name === 'none' ? 'Place search is not available.' : 'Nothing found inside that travel time.' };

  const country = countryKey(deps.tz) || 'US';
  const records: OptionRecord[] = [];
  for (const p of found) {
    if (p.openNow === false) continue;
    const t = await travelTo(deps.provider, anchor, p, mode, deps.now);
    if (t.minutes > maxTravel) continue;
    const base = baseRecord(p, anchor, t, mode, deps.now);
    // Closed, or closing before they could get there and order.
    if (base.closes_in_min != null && base.closes_in_min < t.minutes + 10) continue;
    const chain = findChain(p.name, country);
    const menu = chain ? menuFor(chain, country) : null;
    const picks = menu ? pickItems(menu.menu.items, want) : [];
    if (!picks.length) { records.push({ recordId: '', ...base, menu_verified: false }); continue; }
    for (const { item, size } of picks) {
      const caveats = { ...base.caveats, ...(menu!.foreign ? { item_kcal: 'menu from another country', item_protein_g: 'menu from another country' } : {}) };
      records.push({
        recordId: '', ...base, caveats,
        item_name: clean(item.name), item_size: clean(size.label ?? size.size, 30),
        item_kcal: Math.round(size.calories), item_protein_g: Math.round(size.proteinG), item_carbs_g: Math.round(size.carbsG), item_fat_g: Math.round(size.fatG),
        menu_verified: true,
      });
    }
    if (records.length >= 8) break;
  }
  // Verified options first, then nearest. Ids are given after sorting so o1 is the first record the model reads.
  records.sort((a, b) => Number(b.menu_verified) - Number(a.menu_verified) || a.travel_min - b.travel_min);
  const top = records.slice(0, 8).map((r, i) => ({ ...r, recordId: `o${i + 1}` }));
  return { ok: true, near: anchor.label, records: top };
}

export interface SearchPlacesInput { near_place_id?: unknown; query?: unknown; max_travel_min?: unknown; travel_mode?: unknown }

/** Any kind of place near a saved place (a gym, a pharmacy, a supplement shop): name, travel time, hours. No stock, no prices. */
export async function searchPlaces(userId: string, input: SearchPlacesInput, deps: OptionDeps): Promise<OptionsResult> {
  const anchor = await anchorPlace(userId, input.near_place_id);
  if (!anchor) return { ok: false, error: 'near_place_id must be the placeId of one of the saved places in the picture' };
  const query = typeof input.query === 'string' ? clean(input.query, 60) : '';
  if (!query) return { ok: false, error: 'query is required' };
  const mode: TravelMode = input.travel_mode === 'walk' ? 'walk' : 'drive';
  const maxTravel = int(input.max_travel_min, 3, 60, 20);
  const found = await deps.provider.search({ near: anchor, radiusM: mode === 'walk' ? maxTravel * 80 : Math.min(25_000, maxTravel * 450), query, category: null, limit: 8, at: deps.now });
  const records: OptionRecord[] = [];
  for (const p of found) {
    const t = await travelTo(deps.provider, anchor, p, mode, deps.now);
    if (t.minutes > maxTravel) continue;
    records.push({ recordId: `o${records.length + 1}`, ...baseRecord(p, anchor, t, mode, deps.now), menu_verified: false });
  }
  return { ok: true, near: anchor.label, records, ...(records.length ? {} : { note: deps.provider.name === 'none' ? 'Place search is not available.' : 'Nothing found inside that travel time.' }) };
}

/** Travel time between two of the user's saved places. */
export async function travelBetween(userId: string, input: { from_place_id?: unknown; to_place_id?: unknown; travel_mode?: unknown }, deps: OptionDeps): Promise<unknown> {
  const [from, to] = await Promise.all([anchorPlace(userId, input.from_place_id), anchorPlace(userId, input.to_place_id)]);
  if (!from || !to) return { ok: false, error: 'both ids must be saved places from the picture' };
  const mode: TravelMode = input.travel_mode === 'walk' ? 'walk' : 'drive';
  const t = await travelTo(deps.provider, from, to, mode, deps.now);
  return { ok: true, records: [{ recordId: 't1', from: from.label, to: to.label, travel_min: t.minutes, travel_mode: mode, distance_m: t.meters, caveats: t.method === 'estimated' ? { travel_min: 'rough estimate' } : {} }] };
}
