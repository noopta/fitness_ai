import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DemoEvent } from '@axiom/exercise-demo';
import { DemoStage, type CatalogEntry, type StagePlayer } from '@/exercise-demo/stage';

const SQUAT: CatalogEntry = {
  id: 'barbell-squat',
  muscles: [{ name: 'Quads', share: 1 }, { name: 'Glutes', share: 0.9 }],
  mistakes: [{ id: 'knees', region: 'knees', label: 'Knees cave in' }, { id: 'half', region: 'hips', label: 'Squat is too shallow' }],
};

function setup(load: StagePlayer['load'] = async () => true) {
  const player = { load: vi.fn(load), select: vi.fn(), compare: vi.fn(), play: vi.fn(), pause: vi.fn(), dispose: vi.fn(), speed: 1 };
  const events: DemoEvent[] = [];
  const stage = new DemoStage(player as unknown as StagePlayer, (e) => events.push(e), async () => [SQUAT]);
  return { player, events, stage };
}

describe('DemoStage', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('loads the exercise with its muscle shares and says what the controls can show', async () => {
    const { player, events, stage } = setup();
    await stage.show({ id: 'barbell-squat', sex: 'female' });
    expect(player.load).toHaveBeenCalledWith('barbell-squat', 'female', [1, 0.9]);
    expect(player.compare).not.toHaveBeenCalled();
    expect(events).toEqual([{ type: 'ready', muscles: SQUAT.muscles, mistakes: SQUAT.mistakes }]);
  });

  it('opens at a mistake, and ignores one the exercise does not have', async () => {
    const a = setup();
    await a.stage.show({ id: 'barbell-squat', sex: 'male', mistake: 'knees' });
    expect(a.player.compare).toHaveBeenCalledWith(SQUAT.mistakes[0], true);
    const b = setup();
    await b.stage.show({ id: 'barbell-squat', sex: 'male', mistake: 'nope' });
    expect(b.player.compare).not.toHaveBeenCalled();
    expect(b.events[0].type).toBe('ready');
  });

  it('keeps the picked mistake and muscle when the body changes', async () => {
    const { player, stage } = setup();
    await stage.show({ id: 'barbell-squat', sex: 'male' });
    stage.run({ type: 'select', index: 2 });
    stage.run({ type: 'compare', id: 'half', wrong: false });
    player.select.mockClear(); player.compare.mockClear();
    stage.run({ type: 'sex', value: 'female' });
    await vi.waitFor(() => expect(player.compare).toHaveBeenCalledWith(SQUAT.mistakes[1], false));
    expect(player.load).toHaveBeenLastCalledWith('barbell-squat', 'female', [1, 0.9]);
    expect(player.select).toHaveBeenCalledWith(2);
  });

  it('passes the other commands on, with a sane speed', async () => {
    const { player, stage } = setup();
    await stage.show({ id: 'barbell-squat', sex: 'male' });
    stage.run({ type: 'compare', id: 'gone', wrong: true });
    expect(player.compare).toHaveBeenLastCalledWith(null, false);
    stage.run({ type: 'speed', value: 0.4 }); expect(player.speed).toBe(0.4);
    stage.run({ type: 'speed', value: NaN }); expect(player.speed).toBe(1);
    stage.run({ type: 'playing', value: false }); expect(player.pause).toHaveBeenCalled();
    stage.run({ type: 'sex', value: 'male' }); expect(player.load).toHaveBeenCalledTimes(1);
  });

  it('reports a failed load and an unknown exercise once', async () => {
    const a = setup(async () => { throw new Error('404'); });
    await a.stage.show({ id: 'barbell-squat', sex: 'male' });
    expect(a.events).toEqual([{ type: 'error' }]);
    const b = setup();
    await b.stage.show({ id: 'nope', sex: 'male' });
    expect(b.events).toEqual([{ type: 'error' }]);
  });

  it('stays quiet when a load was replaced or the player is closed', async () => {
    const a = setup(async () => { throw new DOMException('x', 'AbortError'); });
    await a.stage.show({ id: 'barbell-squat', sex: 'male' });
    const b = setup(async () => false);
    await b.stage.show({ id: 'barbell-squat', sex: 'male' });
    const c = setup();
    const showing = c.stage.show({ id: 'barbell-squat', sex: 'male' });
    c.stage.dispose();
    await showing;
    expect([a.events, b.events, c.events]).toEqual([[], [], []]);
    expect(c.player.dispose).toHaveBeenCalled();
    expect(c.player.load).not.toHaveBeenCalled();
  });
});
