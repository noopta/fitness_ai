// Web chat over AG-UI: the real HttpAgent reads our stream (golden file via a
// stubbed fetch), and ChatTab with VITE_GENUI_ENABLED shows the reply, its
// surfaces, and sends a tap as the next run.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const golden: any[] = JSON.parse(readFileSync(join(__dirname, 'fixtures/agui-golden.json'), 'utf8'));
const sse = (events: any[]) => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); for (const ev of events) c.enqueue(e.encode(`data: ${JSON.stringify(ev)}\n\n`)); c.close(); } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

describe('streamCoachAgui (real @ag-ui/client HttpAgent)', () => {
  beforeEach(() => { vi.resetModules(); sessionStorage.setItem('liftoff_bearer_token', 'tok'); });
  it('streams text and surfaces, posting RunAgentInput to /coach/agent/ag-ui with the bearer token', async () => {
    const fetch = vi.fn(async () => sse(golden));
    vi.stubGlobal('fetch', fetch);
    const { streamCoachAgui } = await import('@/features/genui/agui');
    const text: string[] = []; const surfaces: any[] = [];
    await streamCoachAgui({ message: 'check me', onText: (t) => text.push(t), onSurface: (s) => surfaces.push(s) });
    expect(text.join('')).toBe('Here is your check.');
    expect(surfaces.map((s) => [s.cardId, s.openForm])).toEqual([['c1', false], ['c2', true]]);
    const [url, init] = fetch.mock.calls[0] as any[];
    expect(url).toMatch(/\/coach\/agent\/ag-ui$/);
    expect(init.headers.Authorization).toBe('Bearer tok');
    const body = JSON.parse(init.body);
    expect(body.messages.at(-1)).toMatchObject({ role: 'user', content: 'check me' });
    vi.unstubAllGlobals();
  });
  it('a tap is sent as forwardedProps.a2uiAction, and a RUN_ERROR rejects', async () => {
    const fetch = vi.fn(async () => sse([golden[0], { type: 'RUN_ERROR', message: 'That card is no longer available.' }]));
    vi.stubGlobal('fetch', fetch);
    const { streamCoachAgui } = await import('@/features/genui/agui');
    const action = { name: 'start_deload', surfaceId: 'g_abc', sourceComponentId: 'b', context: { rpe: 7 } };
    await expect(streamCoachAgui({ action, onText: () => {}, onSurface: () => {} })).rejects.toThrow('no longer available');
    expect(JSON.parse((fetch.mock.calls[0] as any[])[1].body).forwardedProps.a2uiAction.userAction).toEqual(action);
    vi.unstubAllGlobals();
  });
});

describe('ChatTab with generative UI on', () => {
  it('shows the reply with its surface, and a tap runs the next turn', async () => {
    vi.resetModules();
    const calls: any[] = [];
    vi.doMock('@/features/genui/flag', async (orig) => ({ ...(await orig<any>()), GENUI_WEB_ENABLED: true }));
    vi.doMock('@/features/genui/agui', async (orig) => ({
      ...(await orig<any>()),
      streamCoachAgui: async (o: any) => {
        calls.push(o.action ?? o.message);
        const { surfaceFromActivity } = await orig<any>();
        if (o.message) { o.onText('Here is your check.'); for (const e of golden.filter((x) => x.type === 'ACTIVITY_SNAPSHOT')) o.onSurface(surfaceFromActivity(e)); }
        else o.onText('Logged it.');
      },
    }));
    const { ChatTab } = await import('@/components/coach/ChatTab');
    const { container } = render(<ChatTab sessionCount={3} />);
    // Role queries crawl this tree in happy-dom; the composer is the only textarea.
    const box = await waitFor(() => { const t = container.querySelector('textarea'); if (!t) throw new Error('composer not rendered yet'); return t; });
    fireEvent.change(box, { target: { value: 'check me' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('Here is your check.')).toBeInTheDocument();
    expect(await screen.findByText('Daily targets')).toBeInTheDocument();        // declarative AxiomCard
    const go = await screen.findByRole('button', { name: 'Go' });
    fireEvent.click(go);
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]).toMatchObject({ name: 'start_deload', surfaceId: 'g_abc', sourceComponentId: 'b' });
    expect(await screen.findByText('Logged it.')).toBeInTheDocument();
    vi.doUnmock('@/features/genui/agui');
    vi.doUnmock('@/features/genui/flag');
  });
});

describe('ChatTab keeps the conversation across parent re-renders', () => {
  it('an equal but new initialMessages array does not wipe a reply that just arrived', async () => {
    vi.resetModules();
    vi.doMock('@/features/genui/flag', async (orig) => ({ ...(await orig<any>()), GENUI_WEB_ENABLED: true }));
    vi.doMock('@/features/genui/agui', async (orig) => ({ ...(await orig<any>()), streamCoachAgui: async (o: any) => { o.onText('Fresh reply.'); } }));
    const { ChatTab } = await import('@/components/coach/ChatTab');
    const msgs = () => [{ role: 'assistant' as const, content: 'Welcome back.' }];
    const { container, rerender } = render(<ChatTab sessionCount={1} initialMessages={msgs()} />);
    const box = await waitFor(() => { const t = container.querySelector('textarea'); if (!t) throw new Error('composer not rendered yet'); return t; });
    fireEvent.change(box, { target: { value: 'hi' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('Fresh reply.')).toBeInTheDocument();
    rerender(<ChatTab sessionCount={1} initialMessages={msgs()} />);   // the coach page re-renders
    expect(screen.getByText('Fresh reply.')).toBeInTheDocument();
    rerender(<ChatTab sessionCount={1} initialMessages={[...msgs(), { role: 'user', content: 'new from server' }]} />);
    expect(screen.getByText('new from server')).toBeInTheDocument();  // real server changes still land
    vi.doUnmock('@/features/genui/agui');
    vi.doUnmock('@/features/genui/flag');
  });
});
