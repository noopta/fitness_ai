// find_nearby end to end inside the toolkit: which place is searched, what is
// sent to the search, and what comes back when nothing is found.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ profile: null as string | null, search: vi.fn(), run: null as any }));
vi.mock('../db.js', () => ({ prisma: { user: { findUnique: vi.fn(async () => ({ coachProfile: h.profile })) } } }));
vi.mock('../services/webSearch.js', () => ({ searchWeb: h.search }));
vi.mock('../agent/turn.js', () => ({ toolCtx: vi.fn(async () => ({ today: '2026-12-26' })) }));
vi.mock('../agent/turnRun.js', () => ({ currentRun: () => h.run }));

const { HEALTH_TOOLS } = await import('../agent/toolkits/health.js') as any;
const tool = HEALTH_TOOLS.find((t: any) => t.name === 'find_nearby');
const home = { city: 'Toronto', gymName: 'GoodLife', gymArea: 'King West', gymHours: '5am–11pm' };
const found = { kind: 'answered', answer: 'Open 6am–6pm today.', sources: [{ title: 'GoodLife King West', url: 'https://goodlife.example/king', site: 'goodlife.example' }], ms: 5 };

beforeEach(() => { h.profile = JSON.stringify({ homeBase: home }); h.run = { webSearches: 0 }; h.search.mockReset().mockResolvedValue(found); });

describe('find_nearby', () => {
  it('checks the saved gym\'s hours for today, as a local search', async () => {
    const r = await tool.execute({ kind: 'gym_hours' }, 'u1');
    const [q, opts] = h.search.mock.calls[0];
    expect(q).toContain('GoodLife, King West, Toronto');
    expect(q).toContain('Saturday 2026-12-26');
    expect(opts).toEqual({ mode: 'local' });
    expect(r).toMatchObject({ hoursTheyGave: '5am–11pm', answer: 'Open 6am–6pm today.', sources: [{ n: 1, url: 'https://goodlife.example/king' }] });
    expect(tool.card({}, r).rows).toHaveLength(1);
  });

  it('asks for a place instead of searching when none is saved', async () => {
    h.profile = '{}';
    expect((await tool.execute({ kind: 'food', looking: '40 g protein' }, 'u1')).note).toMatch(/Ask what city/);
    expect((await tool.execute({ kind: 'gym_hours' }, 'u1')).note).toMatch(/Ask which gym/);
    expect(h.search).not.toHaveBeenCalled();
    expect(h.run.webSearches).toBe(0);
  });

  it('searches another place when they name one, without their saved hours', async () => {
    const r = await tool.execute({ kind: 'gym_hours', near: 'Equinox, Chicago' }, 'u1');
    expect(h.search.mock.calls[0][0]).toContain('Equinox, Chicago');
    expect(h.search.mock.calls[0][0]).not.toContain('Toronto');
    expect(r.hoursTheyGave).toBeUndefined();
  });

  it('says so when nothing is found, and shows no card', async () => {
    h.search.mockResolvedValue({ kind: 'no_sources', answer: '', sources: [], ms: 5 });
    const r = await tool.execute({ kind: 'food' }, 'u1');
    expect(r.note).toMatch(/don't guess/);
    expect(tool.card({}, r)).toBeNull();
  });

  it('shares the per-turn web search limit', async () => {
    h.run.webSearches = 3;
    expect((await tool.execute({ kind: 'food' }, 'u1')).note).toMatch(/limit/);
    expect(h.search).not.toHaveBeenCalled();
  });
});
