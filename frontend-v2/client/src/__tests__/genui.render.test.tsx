// The web half of generative UI, against the real libraries:
//  - our AG-UI stream (backend golden file) passes @ag-ui/core's schemas and
//    @ag-ui/client's ordering verifier;
//  - CopilotKit's A2UI renderer draws our A2UI 1.0 messages with the Axiom
//    catalog: bindings, the declarative AxiomCard, and a button tap.
import { describe, it, expect, vi } from 'vitest';
import { useEffect } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { from, lastValueFrom, toArray } from 'rxjs';
import { EventSchemas } from '@ag-ui/core/schemas';
import { verifyEvents } from '@ag-ui/client';
import { A2UIProvider, A2UIRenderer, useA2UI } from '@copilotkit/a2ui-renderer';
import { toA2uiMessages, cardToSurface, validateSurface, AXIOM_CATALOG_ID, type Surface } from '@axiom/genui-core';
import { axiomCatalog, GenUICardContext } from '@/features/genui/catalog';

const golden: any[] = JSON.parse(readFileSync(join(__dirname, 'fixtures/agui-golden.json'), 'utf8'));

describe('AG-UI stream (backend golden)', () => {
  it('every event matches the official @ag-ui/core schema', () => {
    for (const e of golden) {
      const r = EventSchemas.safeParse(e);
      expect(r.success, `${e.type}: ${r.success ? '' : JSON.stringify(r.error.issues[0])}`).toBe(true);
    }
  });
  it('the event order passes the @ag-ui/client verifier', async () => {
    const out = await lastValueFrom(from(golden).pipe(verifyEvents(false as any), toArray()));
    expect(out.map((e: any) => e.type)).toEqual(golden.map((e) => e.type));
  });
  it('carries one surface per card as a2ui-surface activities', () => {
    const acts = golden.filter((e) => e.type === 'ACTIVITY_SNAPSHOT');
    expect(acts.map((a) => [a.activityType, a.content.axiom_card.open_form])).toEqual([['a2ui-surface', false], ['a2ui-surface', true]]);
  });
});

function Surfaces({ messages, ids }: { messages: Record<string, unknown>[]; ids: string[] }) {
  const { processMessages } = useA2UI();
  useEffect(() => { processMessages(messages); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{ids.map((id) => <A2UIRenderer key={id} surfaceId={id} />)}</>;
}

const SURFACE: Surface = {
  surfaceId: 'g_test1', catalogId: AXIOM_CATALOG_ID, title: 'Deload check', dataModel: { e1rm: '142.5', rpe: 7 },
  components: [
    { id: 'root', component: 'Column', children: ['q', 'hero', 'rows', 'go'] },
    { id: 'q', component: 'Text', text: 'Deload or push on?', variant: 'h3' },
    { id: 'hero', component: 'Hero', value: { '@path': '/e1rm' }, unit: 'kg' },
    { id: 'rows', component: 'KeyValue', rows: [{ key: 'Sessions', value: '14' }] },
    { id: 'go_label', component: 'Text', text: 'Start the deload' },
    { id: 'go', component: 'Button', variant: 'primary', child: 'go_label', action: { event: { name: 'start_deload', context: { rpe: { '@path': '/rpe' }, plan: 'deload' } } } },
  ],
};

describe('CopilotKit A2UI renderer with the Axiom catalog', () => {
  it('renders an open-form surface: text, a bound Hero, rows and a button', async () => {
    expect(validateSurface(SURFACE)).toEqual([]);
    render(<A2UIProvider catalog={axiomCatalog}><Surfaces messages={toA2uiMessages(SURFACE)} ids={['g_test1']} /></A2UIProvider>);
    expect(await screen.findByText('Deload or push on?')).toBeInTheDocument();
    expect(screen.getByText('142.5')).toBeInTheDocument();
    expect(screen.getByText('Sessions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start the deload/ })).toBeInTheDocument();
  });

  it('a tap dispatches the declared event with its context resolved from the data model', async () => {
    const onAction = vi.fn();
    render(<A2UIProvider catalog={axiomCatalog} onAction={onAction}><Surfaces messages={toA2uiMessages(SURFACE)} ids={['g_test1']} /></A2UIProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Start the deload/ }));
    await waitFor(() => expect(onAction).toHaveBeenCalled());
    const msg = JSON.stringify(onAction.mock.calls[0][0]);
    expect(msg).toContain('start_deload');
    expect(msg).toContain('g_test1');
    expect(msg).toMatch(/"rpe":7/);
    expect(msg).toMatch(/"plan":"deload"/);
  });

  it('renders a declarative card (AxiomCard) and runs its action through the page', async () => {
    const act = vi.fn(async () => {});
    const card = { id: 'c9', fn: 'NUT-03', pattern: 'proposal', rule: 'propose', meta: { label: 'New targets' }, change: { key: 'Calories', from: '2,450', to: '2,200' }, actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep mine', kind: 'secondary' }], state: { status: 'live' } };
    const s = cardToSurface(card);
    render(<GenUICardContext.Provider value={{ act, undo: async () => {} }}><A2UIProvider catalog={axiomCatalog}><Surfaces messages={toA2uiMessages(s)} ids={[s.surfaceId]} /></A2UIProvider></GenUICardContext.Provider>);
    expect(await screen.findByText('New targets')).toBeInTheDocument();
    expect(screen.getByText('2,200')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(act).toHaveBeenCalledWith('c9', 'apply');
  });

  it('never loads an image from outside the Axiom hosts, even if one reached the client', async () => {
    const s: Surface = { surfaceId: 'g_img', catalogId: AXIOM_CATALOG_ID, components: [{ id: 'root', component: 'Column', children: ['ok', 'bad'] }, { id: 'ok', component: 'Image', url: 'https://api.airthreads.ai/media/a.jpg', description: 'Form still' }, { id: 'bad', component: 'Image', url: 'https://evil.example/t.gif', description: 'Tracker' }] };
    render(<A2UIProvider catalog={axiomCatalog}><Surfaces messages={toA2uiMessages(s)} ids={['g_img']} /></A2UIProvider>);
    expect(await screen.findByAltText('Form still')).toBeInTheDocument();
    expect(screen.queryByAltText('Tracker')).toBeNull();
  });
});
