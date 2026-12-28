// The city someone trains in and their gym, as they typed them. Mirrors
// backend/src/services/homeBase.ts. Every field is optional.

export interface HomeBase { city: string | null; gymName: string | null; gymArea: string | null; gymHours: string | null }
/** The same four answers while they're being typed. */
export type HomeBaseDraft = Record<keyof HomeBase, string>;

export const HOME_BASE_MAX: Record<keyof HomeBase, number> = { city: 80, gymName: 80, gymArea: 80, gymHours: 120 };
export const HOME_BASE_FIELDS: { key: keyof HomeBase; label: string; placeholder: string }[] = [
  { key: 'city', label: 'City or area', placeholder: 'e.g. Toronto, ON' },
  { key: 'gymName', label: 'Gym', placeholder: 'e.g. GoodLife Fitness' },
  { key: 'gymArea', label: 'Which branch', placeholder: 'Street or neighbourhood' },
  { key: 'gymHours', label: 'Its hours, if you know them', placeholder: 'e.g. 5am–11pm, closes 8pm Sunday' },
];

export const homeBaseDraft = (h?: HomeBase | null): HomeBaseDraft => ({ city: h?.city ?? '', gymName: h?.gymName ?? '', gymArea: h?.gymArea ?? '', gymHours: h?.gymHours ?? '' });

/** What to save, or null when nothing was typed. */
export function homeBaseFrom(d: HomeBaseDraft): HomeBase | null {
  const pick = (k: keyof HomeBase) => d[k].trim().slice(0, HOME_BASE_MAX[k]).trim() || null;
  const h: HomeBase = { city: pick('city'), gymName: pick('gymName'), gymArea: pick('gymArea'), gymHours: pick('gymHours') };
  return h.city || h.gymName || h.gymArea || h.gymHours ? h : null;
}

/** "GoodLife Fitness · Toronto", or null when nothing is saved. */
export function homeBaseLabel(h: HomeBase | null | undefined): string | null {
  if (!h) return null;
  return [h.gymName ?? h.gymArea, h.city].filter(Boolean).join(' · ') || h.gymHours;
}
