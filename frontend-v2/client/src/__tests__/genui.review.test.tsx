// Review of trail #4, web fixes: the AG-UI chat falls back to the classic
// coach when the agent isn't available (404), the final reply wins over
// streamed text, and declarative cards show what they delete and keep Undo.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const golden: any[] = JSON.parse(readFileSync(join(__dirname, 'fixtures/agui-golden.json'), 'utf8'));
const sse = (events: any[]) => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); for (const ev of events) c.enqueue(e.encode(`data: ${JSON.stringify(ev)}\n\n`)); c.close(); } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

async function send(container: HTMLElement, text: string) {
  const box = await waitFor(() => { const t = container.querySelector('textarea'); if (!t) throw new Error('composer not rendered yet'); return t; });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

describe('AG-UI transport', () => {
  beforeEach(() => { vi.resetModules(); sessionStorage.setItem('liftoff_bearer_token', 'tok'); });
  it('a 404 from /coach/agent/ag-ui becomes AgentUnavailableError (through the real HttpAgent)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'not found' }), { status: 404 })));
    const { streamCoachAgui } = await import('@/features/genui/agui');
    await expect(streamCoachAgui({ message: 'hi', onText: () => {}, onSurface: () => {} })).rejects.toMatchObject({ name: 'AgentUnavailableError' });
    vi.unstubAllGlobals();
  });
  it('hands the authoritative final reply to onFinal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sse(golden)));
    const { streamCoachAgui } = await import('@/features/genui/agui');
    const finals: string[] = [];
    await streamCoachAgui({ message: 'hi', onText: () => {}, onSurface: () => {}, onFinal: (r) => finals.push(r) });
    expect(finals).toEqual(['Here is your check.']);
    vi.unstubAllGlobals();
  });
});

describe('ChatTab over AG-UI', () => {
  beforeEach(() => { vi.resetModules(); vi.doMock('@/features/genui/flag', async (orig) => ({ ...(await orig<any>()), GENUI_WEB_ENABLED: true })); });
  it('falls back to the classic coach when the agent is unavailable', async () => {
    const classic = vi.fn(async (o: any) => { o.onChunk('Classic coach here.'); });
    vi.doMock('@/lib/api', async (orig) => ({ ...(await orig<any>()), streamCoachChat: classic }));
    vi.doMock('@/features/genui/agui', async (orig) => {
      const real = await orig<any>();
      return { ...real, streamCoachAgui: async () => { throw new real.AgentUnavailableError(); } };
    });
    const { ChatTab } = await import('@/components/coach/ChatTab');
    const { container } = render(<ChatTab sessionCount={1} />);
    await send(container, 'hello');
    expect(await screen.findByText('Classic coach here.')).toBeInTheDocument();
    expect(classic).toHaveBeenCalledTimes(1);
    expect(classic.mock.calls[0][0].message).toBe('hello');
  });
  it('replaces streamed text with the final reply when the server corrected it', async () => {
    vi.doMock('@/features/genui/agui', async (orig) => ({
      ...(await orig<any>()),
      streamCoachAgui: async (o: any) => { o.onText('Logged your lunch.'); o.onFinal?.('I couldn’t log that: no meal was found.'); },
    }));
    const { ChatTab } = await import('@/components/coach/ChatTab');
    const { container } = render(<ChatTab sessionCount={1} />);
    await send(container, 'log lunch');
    expect(await screen.findByText('I couldn’t log that: no meal was found.')).toBeInTheDocument();
    expect(screen.queryByText('Logged your lunch.')).toBeNull();
  });
});

describe('AxiomCardView', () => {
  it('shows what a destructive action removes, before the Remove button', async () => {
    const { AxiomCardView, GenUICardContext } = await import('@/features/genui/catalog');
    const card = { id: 'c1', fn: 'NUT-05', pattern: 'confirm', rule: 'confirm_delete', meta: { label: 'Remove meal' }, lose: { items: ['Chicken burrito bowl · 690 kcal'], keep: 'Today would be 1,190 of 2,450 kcal.' }, actions: [{ id: 'remove', label: 'Remove', kind: 'destructive' }, { id: 'keep', label: 'Keep', kind: 'secondary' }], state: { status: 'live' } };
    const { container } = render(<GenUICardContext.Provider value={{ act: async () => {}, undo: async () => {} }}><AxiomCardView card={card} /></GenUICardContext.Provider>);
    const item = screen.getByText('Chicken burrito bowl · 690 kcal');
    const remove = screen.getByRole('button', { name: 'Remove' });
    expect(item.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Today would be 1,190 of 2,450 kcal.')).toBeInTheDocument();
    expect(container.querySelector('[data-card-lose]')).not.toBeNull();
  });
  it('offers Undo while the window is open, and not after', async () => {
    const { AxiomCardView, GenUICardContext } = await import('@/features/genui/catalog');
    const undo = vi.fn(async () => {});
    const card = (until: string) => ({ id: 'c2', fn: 'NUT-03', pattern: 'proposal', rule: 'propose', meta: { label: 'New targets' }, state: { status: 'applied', line: 'Applied', changeId: 'ch1', undoUntil: until } });
    const { rerender } = render(<GenUICardContext.Provider value={{ act: async () => {}, undo }}><AxiomCardView card={card(new Date(Date.now() + 60_000).toISOString())} /></GenUICardContext.Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledWith('c2');
    rerender(<GenUICardContext.Provider value={{ act: async () => {}, undo }}><AxiomCardView card={card(new Date(Date.now() - 1000).toISOString())} /></GenUICardContext.Provider>);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.getByText('Applied')).toBeInTheDocument();
  });
});
