// Runs the 3D player for one exercise: loads it, applies the commands the
// controls send, and reports back. The page the app opens (page.ts) and the web
// app (ExerciseDemo3D.tsx) both use it.

import { DEMO_DATA_PATH, type DemoCommand, type DemoEvent, type DemoMistake, type DemoMuscle, type DemoSex } from '@axiom/exercise-demo';
import { ExercisePlayer } from './player';

// Brand crimson, brighter: the player mixes it into grey, which dulls it.
const ACCENT = 0xd0102f;

/** One line of the library's catalog.json, as far as we use it. */
export interface CatalogEntry { id: string; muscles: DemoMuscle[]; mistakes: DemoMistake[] }
export type StagePlayer = Pick<ExercisePlayer, 'load' | 'select' | 'compare' | 'play' | 'pause' | 'dispose' | 'speed'>;

// Always checked with the server: a "not found" from before the data was in place
// must not stick. The rest is only asked for once this is there.
let catalog: Promise<CatalogEntry[]> | null = null;
export function loadCatalog(): Promise<CatalogEntry[]> {
  catalog ??= fetch(`${DEMO_DATA_PATH}/catalog.json`, { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`catalog ${r.status}`);
    return r.json() as Promise<CatalogEntry[]>;
  });
  // A failed download may be tried again.
  catalog.catch(() => { catalog = null; });
  return catalog;
}

export class DemoStage {
  private entry: CatalogEntry | null = null;
  private sex: DemoSex = 'male';
  private muscle = 0;
  private mistake: DemoMistake | null = null;
  private wrong = false;
  private gone = false;

  constructor(
    private readonly player: StagePlayer,
    private readonly emit: (e: DemoEvent) => void,
    private readonly entries: () => Promise<CatalogEntry[]> = loadCatalog,
  ) {}

  /** Loads an exercise, at a mistake if one is named. */
  async show(o: { id: string; sex: DemoSex; mistake?: string | null }): Promise<void> {
    this.sex = o.sex;
    try {
      const entry = (await this.entries()).find((e) => e.id === o.id);
      if (!entry) throw new Error(`no exercise ${o.id}`);
      if (this.gone) return;
      this.entry = entry;
      this.muscle = 0;
      this.mistake = entry.mistakes.find((m) => m.id === o.mistake) ?? null;
      this.wrong = !!this.mistake;
      await this.load();
    } catch (e) { this.fail(e); }
  }

  run(c: DemoCommand): void {
    if (this.gone) return;
    switch (c.type) {
      case 'select':
        this.muscle = c.index;
        return this.player.select(c.index);
      case 'compare':
        this.mistake = this.entry?.mistakes.find((m) => m.id === c.id) ?? null;
        this.wrong = !!this.mistake && c.wrong;
        return this.player.compare(this.mistake, this.wrong);
      case 'speed':
        this.player.speed = Math.min(2, Math.max(0.1, c.value || 1));
        return;
      case 'playing':
        return c.value ? this.player.play() : this.player.pause();
      case 'sex':
        if (c.value === this.sex) return;
        this.sex = c.value;
        // Before the first load, show() picks it up.
        if (this.entry) void this.load().catch((e) => this.fail(e));
    }
  }

  dispose(): void {
    this.gone = true;
    this.player.dispose();
  }

  private async load(): Promise<void> {
    const entry = this.entry!;
    // False: a newer load took over.
    if (!(await this.player.load(entry.id, this.sex, entry.muscles.map((m) => m.share))) || this.gone) return;
    // Loading starts the player afresh; put back what was picked.
    if (this.muscle) this.player.select(this.muscle);
    if (this.mistake) this.player.compare(this.mistake, this.wrong);
    this.emit({
      type: 'ready',
      muscles: entry.muscles.map(({ name, share }) => ({ name, share })),
      mistakes: entry.mistakes.map(({ id, region, label }) => ({ id, region, label })),
    });
  }

  private fail(e: unknown): void {
    // A load that was replaced by a newer one is not a failure.
    if (this.gone || (e instanceof DOMException && e.name === 'AbortError')) return;
    console.error('exercise demo:', e);
    this.emit({ type: 'error' });
  }
}

/** Throws when the browser has no WebGL. */
export function openStage(canvas: HTMLCanvasElement, emit: (e: DemoEvent) => void): DemoStage {
  const player = new ExercisePlayer(canvas, { data: DEMO_DATA_PATH, accent: ACCENT, onMuscle: (index) => emit({ type: 'muscle', index }) });
  return new DemoStage(player, emit);
}
