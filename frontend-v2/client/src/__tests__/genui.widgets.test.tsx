// Widget primitives on the web, through CopilotKit's real A2UI renderer with
// the Axiom catalog (design: "Axiom gen-UI widgets v2" canvas).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useEffect } from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { A2UIProvider, A2UIRenderer, useA2UI } from '@copilotkit/a2ui-renderer';
import { toA2uiMessages, cardToSurface, validateSurface, AXIOM_CATALOG_ID, type Surface } from '@axiom/genui-core';
import { axiomCatalog, GenUICardContext } from '@/features/genui/catalog';

function Surfaces({ messages, ids }: { messages: Record<string, unknown>[]; ids: string[] }) {
  const { processMessages } = useA2UI();
  useEffect(() => { processMessages(messages); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{ids.map((id) => <A2UIRenderer key={id} surfaceId={id} />)}</>;
}
const show = (s: Surface, onAction?: (a: any) => void) => {
  expect(validateSurface(s)).toEqual([]);
  return render(<A2UIProvider catalog={axiomCatalog} onAction={onAction}><Surfaces messages={toA2uiMessages(s)} ids={[s.surfaceId]} /></A2UIProvider>);
};

const SPLIT: Surface = {
  surfaceId: 'g_split', catalogId: AXIOM_CATALOG_ID, dataModel: { b: 40, d: 55 },
  components: [
    { id: 'body', component: 'Column', children: ['total', 'b', 'd', 'go'] },
    { id: 'total', component: 'Meter', label: 'Planned protein', value: { '@call': 'sum', args: { a: { '@path': '/b' }, b: { '@path': '/d' } } }, max: 180, unit: 'g', macro: 'protein' },
    { id: 'b', component: 'Dial', label: 'Breakfast', value: { '@path': '/b' }, min: 0, max: 120, step: 5, unit: 'g' },
    { id: 'd', component: 'Dial', label: 'Dinner', value: { '@path': '/d' }, min: 0, max: 120, step: 5, unit: 'g', presets: [30, 60] },
    { id: 'go_t', component: 'Text', text: 'Use this split' },
    { id: 'go', component: 'Button', variant: 'primary', child: 'go_t', action: { event: { name: 'use_split', context: { breakfast: { '@path': '/b' }, dinner: { '@path': '/d' } } } } },
    { id: 'root', component: 'Widget', tone: 'fuel', shell: 'raised', label: 'Protein across your day', child: 'body' },
  ],
};

const TRAVEL: Surface = {
  surfaceId: 'g_travel', catalogId: AXIOM_CATALOG_ID, dataModel: { kit: ['db'], pick: [] },
  components: [
    { id: 'body', component: 'Column', children: ['kit', 'pick', 'go'] },
    { id: 'kit', component: 'Chips', multi: true, label: 'What does the gym have?', options: [{ label: 'Dumbbells', value: 'db' }, { label: 'Bench', value: 'bench' }], value: { '@path': '/kit' } },
    { id: 'pick', component: 'ChoiceCard', value: { '@path': '/pick' }, options: [{ value: 'full', title: 'Full body', stat: '3×' }, { value: 'split', title: 'Upper / lower', stat: '4×' }] },
    { id: 'go_t', component: 'Text', text: 'Build my travel week' },
    { id: 'go', component: 'HoldButton', child: 'go_t', action: { event: { name: 'build_travel_week', context: { kit: { '@path': '/kit' }, plan: { '@path': '/pick' } } } } },
    { id: 'root', component: 'Widget', tone: 'train', shell: 'hero', label: 'Travel week', child: 'body' },
  ],
};

afterEach(() => { vi.restoreAllMocks(); });

describe('widget primitives through CopilotKit', () => {
  it('the catalog carries every new primitive and the sum function', () => {
    const c = axiomCatalog as any;
    for (const n of ['Widget', 'Ring', 'Meter', 'MacroBars', 'ChoiceCard', 'Chips', 'Dial', 'HoldButton', 'Scrubber', 'StatGrid', 'Timeline', 'EffortScale', 'Button', 'Column']) expect(c.components.has(n), n).toBe(true);
    expect(c.functions.has('sum')).toBe(true);
    expect(c.functions.has('formatNumber')).toBe(true);
  });

  it('a Meter sums the Dials live, and the tap carries the dialled values', async () => {
    const onAction = vi.fn();
    const { container } = show(SPLIT, onAction);
    expect(await screen.findByText('Protein across your day')).toBeInTheDocument();
    expect(container.querySelector('[data-widget-tone="fuel"][data-widget-shell="raised"]')).not.toBeNull();
    await waitFor(() => expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('95'));
    expect(screen.getByText('85 g to go')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More Breakfast' }));
    await waitFor(() => expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('100'));
    fireEvent.click(screen.getByRole('button', { name: '60g' }));
    await waitFor(() => expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('105'));
    fireEvent.click(screen.getByRole('button', { name: /Use this split/ }));
    await waitFor(() => expect(onAction).toHaveBeenCalled());
    const msg = JSON.stringify(onAction.mock.calls[0][0]);
    expect(msg).toContain('use_split');
    expect(msg).toMatch(/"breakfast":45/);
    expect(msg).toMatch(/"dinner":60/);
  });

  it('chips and choice cards write the data model; holding the button fires the action', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as any);
    const onAction = vi.fn();
    const { container } = show(TRAVEL, onAction);
    expect(container.querySelector('[data-widget-shell="hero"]')).not.toBeNull();
    const bench = await screen.findByRole('checkbox', { name: 'Bench' });
    expect(bench.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(bench);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Bench' }).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('radio', { name: /Upper \/ lower/ }));
    await waitFor(() => expect(screen.getByRole('radio', { name: /Upper \/ lower/ }).getAttribute('aria-checked')).toBe('true'));
    const hold = await screen.findByRole('button', { name: 'Build my travel week' });
    expect(hold.textContent).toMatch(/Hold to build my travel week/);
    // A quick tap does nothing; only a full hold fires.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { frames.length = 0; });
    fireEvent.pointerDown(hold); now = 200; act(() => { frames.shift()?.(200); }); fireEvent.pointerUp(hold);
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.pointerDown(hold);
    for (const t of [300, 600, 800]) { now = t + 200; act(() => { frames.shift()?.(now); }); }
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    const msg = JSON.stringify(onAction.mock.calls[0][0]);
    expect(msg).toContain('build_travel_week');
    expect(msg).toContain('bench');
    expect(msg).toContain('split');
  });

  it('with reduced motion the hold is a single press', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as any);
    const onAction = vi.fn();
    show({ ...TRAVEL, surfaceId: 'g_travel2' }, onAction);
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Build my travel week' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
  });

  it('a Scrubber reads any point with the keyboard; rings focus on tap; stats and steps render', async () => {
    const s: Surface = {
      surfaceId: 'g_misc', catalogId: AXIOM_CATALOG_ID, dataModel: { rpe: 6 },
      components: [
        { id: 'root', component: 'Column', children: ['sc', 'ring', 'stats', 'tl', 'rpe'] },
        { id: 'sc', component: 'Scrubber', unit: 'kg', series: [{ name: 'e1RM', points: [140, 142.5, 147.5] }], labels: ['Oct', 'Nov', 'Dec'] },
        { id: 'ring', component: 'Ring', rings: [{ label: 'Sleep', value: 62, max: 100, tone: 'recover' }, { label: 'HRV', value: 84, max: 100 }], center: '78', centerLabel: 'of 100' },
        { id: 'stats', component: 'StatGrid', stats: [{ label: 'Sessions', value: 18 }, { label: 'Change', value: '+5 kg', delta: 'best yet' }] },
        { id: 'tl', component: 'Timeline', steps: [{ label: 'Wk 1', state: 'done' }, { label: 'Deload', state: 'current' }, { label: 'Wk 3', state: 'next' }] },
        { id: 'rpe', component: 'EffortScale', label: 'Effort', value: { '@path': '/rpe' }, words: ['', '', '', '', '', '', 'Steady', 'Hard'] },
      ],
    };
    show(s);
    const slider = await screen.findByRole('slider', { name: 'e1RM' });
    expect(slider.getAttribute('aria-valuetext')).toBe('Dec, 147.5 kg');
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    await waitFor(() => expect(slider.getAttribute('aria-valuetext')).toBe('Nov, 142.5 kg'));
    expect(screen.getByText('78')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sleep/ }));
    await waitFor(() => expect(screen.getByText('62', { selector: 'span.text-\\[30px\\]' })).toBeInTheDocument());
    expect(screen.getByText('best yet')).toBeInTheDocument();
    expect(screen.getByText('Deload').closest('li')!.getAttribute('aria-current')).toBe('step');
    expect(screen.getByText('6 · Steady')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '7' }));
    await waitFor(() => expect(screen.getByText('7 · Hard')).toBeInTheDocument());
  });

  it('a declarative nutrition card shows macro progress: before, this meal, what is left', async () => {
    const card = { id: 'c1', fn: 'NUT-01', pattern: 'logged', rule: 'log_undo', meta: { label: 'Logged · Lunch' }, rows: [{ key: 'Chicken burrito bowl', value: '690 kcal' }],
      macros: { rows: [{ macro: 'protein', have: 38, add: 46, goal: 180 }, { macro: 'fat', have: 40, add: 40, goal: 70 }] }, state: { status: 'live' } };
    const s = cardToSurface(card);
    render(<GenUICardContext.Provider value={{ act: async () => {}, undo: async () => {} }}><A2UIProvider catalog={axiomCatalog}><Surfaces messages={toA2uiMessages(s)} ids={[s.surfaceId]} /></A2UIProvider></GenUICardContext.Provider>);
    expect(await screen.findByLabelText('Protein: 84 of 180 g, 46 from this meal, 96 g left')).toBeInTheDocument();
    expect(screen.getByLabelText('Fat: 80 of 70 g, 40 from this meal, 10 g over')).toBeInTheDocument();
    expect(screen.getByText('This meal')).toBeInTheDocument();
  });
});
