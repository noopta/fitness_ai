// AG-UI 1.0 transport for the agent stream. Maps the loop's own events
// (AgentStreamEvent) onto AG-UI events and keeps the ordering the AG-UI client
// enforces: RUN_STARTED first, a text message opened before content and
// closed before RUN_FINISHED, nothing after RUN_FINISHED or RUN_ERROR, and
// optional fields omitted rather than null.
//
// Cards become A2UI 1.0 surfaces in ACTIVITY_SNAPSHOT events
// (activityType "a2ui-surface", content.a2ui_operations), the shape
// CopilotKit's A2UI renderer reads:
//   - an open-form card (render_ui) carries its own surface;
//   - any other card is a one-component AxiomCard surface (declarative path).
// content.axiom_card names the card so a tap can be posted back to
// /coach/agent/cards/:id/ui-action. Receipts and status ride CUSTOM events.

import { randomUUID } from 'node:crypto';
import type { AgentStreamEvent } from '../loop.js';
import type { Card } from '../cards/types.js';
import { A2UI_ACTIVITY, cardToSurface, toA2uiMessages } from './core.js';

export const AGUI_PROTOCOL_VERSION = '1.0';
export type AguiEvent = { type: string; [k: string]: unknown };

/** Drop undefined/null top-level optional fields (AG-UI 1.0 fails a run on null optionals). */
function clean(e: AguiEvent): AguiEvent {
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined && v !== null)) as AguiEvent;
}

export function surfaceActivity(card: Card): AguiEvent {
  const surface = card.surface ?? cardToSurface(card);
  return {
    type: 'ACTIVITY_SNAPSHOT',
    messageId: `a2ui-${card.id}`,
    activityType: A2UI_ACTIVITY,
    replace: true,
    content: {
      a2ui_operations: toA2uiMessages(surface),
      axiom_card: { id: card.id, fn: card.fn, pattern: card.pattern, open_form: !!card.surface, ...(card.state ? { state: card.state } : {}) },
    },
  };
}

export class AguiEncoder {
  private textId: string | null = null;
  private streamedText = false;
  private ended = false;
  private started = false;
  private readonly cards = new Map<string, Card>();

  constructor(readonly threadId: string, readonly runId: string = randomUUID()) {}

  get finished() { return this.ended; }

  start(): AguiEvent[] {
    if (this.started) return [];
    this.started = true;
    return [clean({ type: 'RUN_STARTED', threadId: this.threadId, runId: this.runId, protocolVersion: AGUI_PROTOCOL_VERSION })];
  }

  private closeText(): AguiEvent[] {
    if (!this.textId) return [];
    const id = this.textId; this.textId = null;
    return [{ type: 'TEXT_MESSAGE_END', messageId: id }];
  }

  private text(delta: string): AguiEvent[] {
    if (!delta) return [];
    const out: AguiEvent[] = [];
    if (!this.textId) { this.textId = `msg-${this.runId}-${randomUUID().slice(0, 8)}`; out.push({ type: 'TEXT_MESSAGE_START', messageId: this.textId, role: 'assistant' }); }
    out.push({ type: 'TEXT_MESSAGE_CONTENT', messageId: this.textId, delta });
    this.streamedText = true;
    return out;
  }

  /** AG-UI events for one loop event. Empty once the run has ended. */
  map(e: AgentStreamEvent): AguiEvent[] {
    if (this.ended) return [];
    const out = this.start();
    switch (e.type) {
      case 'delta':
        out.push(...this.text(e.text));
        break;
      case 'status':
        out.push(clean({ type: 'CUSTOM', name: 'axiom.status', value: { phase: e.phase, ...(e.tool ? { tool: e.tool } : {}) } }));
        break;
      case 'receipt':
        out.push(clean({ type: 'CUSTOM', name: 'axiom.receipt', value: { id: e.id, verb: e.verb, text: e.text, ...(e.indent ? { indent: true } : {}), ...(e.final ? { final: true } : {}) } }));
        break;
      case 'card2':
        this.cards.set(e.card.id, e.card);
        out.push(surfaceActivity(e.card));
        break;
      case 'card_update': {
        const known = this.cards.get(e.cardId);
        if (known) { const merged = { ...known, ...e.patch } as Card; this.cards.set(e.cardId, merged); out.push(surfaceActivity(merged)); }
        else out.push({ type: 'CUSTOM', name: 'axiom.card_update', value: { cardId: e.cardId, patch: e.patch } });
        break;
      }
      case 'card':
        out.push({ type: 'CUSTOM', name: 'axiom.legacy_card', value: e.card });
        break;
      case 'done':
        // A reply that never streamed (a tool-only turn's closing line) still arrives as one message.
        if (!this.streamedText && e.reply) out.push(...this.text(e.reply));
        out.push(...this.closeText());
        out.push(clean({ type: 'RUN_FINISHED', threadId: this.threadId, runId: this.runId, result: { reply: e.reply, toolsUsed: e.toolsUsed, turnId: e.turnId, cardIds: (e.cards ?? []).map((c) => c.id) }, outcome: { type: 'success' } }));
        this.ended = true;
        break;
      case 'error':
        out.push(...this.closeText());
        out.push({ type: 'RUN_ERROR', message: e.error || 'Agent error' });
        this.ended = true;
        break;
    }
    return out;
  }

  /** Closes a run the loop left open (a dropped connection, an early return). */
  finish(reason = 'The run ended without a reply.'): AguiEvent[] {
    if (this.ended) return [];
    const out = [...this.start(), ...this.closeText(), { type: 'RUN_ERROR', message: reason }];
    this.ended = true;
    return out;
  }
}

/** SSE framing the AG-UI client parses: one data line, LF-only blank line. */
export const sseFrame = (e: AguiEvent) => `data: ${JSON.stringify(e)}\n\n`;

/** The user's message from an AG-UI RunAgentInput: the last user message's text. */
export function messageFromRunInput(input: { messages?: Array<{ role?: string; content?: unknown }> }): string {
  const last = [...(input.messages ?? [])].reverse().find((m) => m?.role === 'user');
  if (!last) return '';
  if (typeof last.content === 'string') return last.content;
  if (Array.isArray(last.content)) return last.content.filter((p: any) => p?.type === 'text' && typeof p.text === 'string').map((p: any) => p.text).join('\n');
  return '';
}
