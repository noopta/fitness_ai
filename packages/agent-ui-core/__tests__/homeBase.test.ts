import { describe, it, expect } from 'vitest';
import { homeBaseDraft, homeBaseFrom, homeBaseLabel, HOME_BASE_MAX } from '../src/homeBase';

const blank = homeBaseDraft();

describe('homeBase', () => {
  it('saves nothing when nothing was typed', () => {
    expect(homeBaseFrom(blank)).toBeNull();
    expect(homeBaseFrom({ ...blank, city: '   ' })).toBeNull();
  });

  it('trims, caps, and leaves blanks null', () => {
    expect(homeBaseFrom({ ...blank, city: ' Toronto ', gymName: 'GoodLife' })).toEqual({ city: 'Toronto', gymName: 'GoodLife', gymArea: null, gymHours: null });
    expect(homeBaseFrom({ ...blank, gymHours: 'x'.repeat(500) })!.gymHours).toHaveLength(HOME_BASE_MAX.gymHours);
  });

  it('round-trips a saved home base through the form', () => {
    const h = { city: 'Lagos', gymName: null, gymArea: 'Lekki', gymHours: '6am–10pm' };
    expect(homeBaseFrom(homeBaseDraft(h))).toEqual(h);
  });

  it('labels what is saved in one line', () => {
    expect(homeBaseLabel(null)).toBeNull();
    expect(homeBaseLabel({ city: 'Toronto', gymName: 'GoodLife', gymArea: 'King West', gymHours: null })).toBe('GoodLife · Toronto');
    expect(homeBaseLabel({ city: 'Toronto', gymName: null, gymArea: null, gymHours: null })).toBe('Toronto');
    expect(homeBaseLabel({ city: null, gymName: null, gymArea: null, gymHours: '24/7' })).toBe('24/7');
  });
});
