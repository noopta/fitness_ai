// Rebuilding the nutrition plan rewrites the current row, so Undo has to put the
// old contents back. It used to delete the row, leaving no plan at all.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  const rows: any[] = [];
  const mine = (w: any) => (r: any) => r.userId === w.userId && (w.id === undefined || r.id === w.id);
  const drop = (w: any) => { const keep = rows.filter((r) => !mine(w)(r)); const count = rows.length - keep.length; rows.splice(0, rows.length, ...keep); return { count }; };
  const nutritionPlan = {
    findFirst: async ({ where, select }: any) => {
      const r = rows.filter(mine(where)).sort((a, b) => +b.generatedAt - +a.generatedAt)[0];
      return r ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k] ?? null])) : null;
    },
    updateMany: async ({ where, data }: any) => { const hit = rows.filter(mine(where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
    deleteMany: async ({ where }: any) => drop(where),
    create: async ({ data }: any) => { const r = { id: `n${rows.length + 1}`, ...data }; rows.push(r); return r; },
  };
  const changes: any[] = [];
  return { rows, nutritionPlan, changes, callApi: vi.fn() };
});
vi.mock('@prisma/client', () => ({ PrismaClient: vi.fn(function (this: any) { this.nutritionPlan = h.nutritionPlan; }) }));
vi.mock('../agent/loopback.js', () => ({ callApi: h.callApi }));
const ops = new Map<string, any>();
vi.mock('../agent/ops.js', async (orig) => ({ ...(await orig() as any), defineOp: (o: any) => { ops.set(o.name, o); } }));
await import('../agent/toolkits/health.js');

/** What the generate route does: rewrite the latest row, else add one. */
const generate = async (userId: string) => {
  const cur = h.rows.find((r) => r.userId === userId);
  const data = { planJson: '"new"', microTargetsJson: '{}', sourcesJson: '[]', generatedAt: new Date('2026-12-26') };
  const row = cur ? Object.assign(cur, data) : await h.nutritionPlan.create({ data: { userId, ...data } });
  return { planId: row.id, plan: { focusNutrients: [] } };
};
const undo = (userId: string, inverse: any) => { const i = JSON.parse(JSON.stringify(inverse)); return ops.get(i.op).run(userId, i.args); };

beforeEach(() => {
  h.rows.splice(0);
  h.callApi.mockReset().mockImplementation(async (userId: string, _m: string, path: string) => (path === '/nutrition/plan/generate' ? generate(userId) : {}));
});

describe('undoing a rebuilt nutrition plan', () => {
  const old = () => ({ id: 'p1', userId: 'u1', planJson: '"onboarding"', microTargetsJson: '{"a":1}', gutScoreJson: null, sourcesJson: '[]', generatedAt: new Date('2026-12-01') });

  it('brings the previous plan back', async () => {
    h.rows.push(old());
    const { inverse } = await ops.get('nutrition.generate_plan').run('u1', {});
    expect(h.rows[0].planJson).toBe('"new"');
    await undo('u1', inverse);
    expect(h.rows).toEqual([old()]);
  });
  it('removes the plan when there was none before', async () => {
    const { inverse } = await ops.get('nutrition.generate_plan').run('u1', {});
    expect(h.rows).toHaveLength(1);
    await undo('u1', inverse);
    expect(h.rows).toHaveLength(0);
  });
  it('puts it back even if the row has gone since', async () => {
    h.rows.push(old());
    const { inverse } = await ops.get('nutrition.generate_plan').run('u1', {});
    h.rows.splice(0);
    await undo('u1', inverse);
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].planJson).toBe('"onboarding"');
  });
  it('never writes to another account’s plan', async () => {
    h.rows.push({ ...old(), userId: 'u2' });
    await undo('u1', { op: 'nutrition.restore_plan', args: { id: 'p1', row: { ...old(), planJson: '"x"', userId: undefined } } });
    expect(h.rows.find((r) => r.userId === 'u2').planJson).toBe('"onboarding"');
  });
});
