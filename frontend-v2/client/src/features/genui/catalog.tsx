// The Axiom A2UI catalog for the web, built with CopilotKit's renderer
// (@copilotkit/a2ui-renderer). Same catalog id and component names as the
// app and the server (@axiom/genui-core); A2UI's basic components (Row,
// Column, Button, TextField, …) come from CopilotKit, themed below.
// Design: the "Axiom generative UI component catalog" canvas.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { createCatalog, DynamicStringSchemaV1, DynamicNumberSchemaV1, DynamicStringListSchemaV1, ActionSchemaV1 } from '@copilotkit/a2ui-renderer';
import { AXIOM_CATALOG_ID, imageAllowed, TONES, SHELLS, MACROS, SUM_ARGS } from '@axiom/genui-core';
import {
  WidgetShell, useWidgetTheme, RingWidget, MeterView, MacroBarsView, ChoiceCards, ChipsView, DialView, HoldButtonView, ScrubberView, StatGridView, TimelineView, EffortScaleView,
  type MacroBarRow,
} from './widgets';

/** What a declarative card needs from the page: run one of its actions. */
export interface GenUICardActions {
  act: (cardId: string, actionId: string, extra?: { choice?: number; typed?: string }) => Promise<void>;
  undo: (cardId: string) => Promise<void>;
  answer?: (cardId: string, a: { option?: number; text?: string }) => Promise<void>;
  /** Post a message as the user (a card's send_message action). */
  send?: (text: string) => void;
  /** Open a web route (a card's open_page action). */
  navigate?: (path: string) => void;
  /** The card an answer to this card returned (rendered under it). */
  followUpOf?: (cardId: string) => any | undefined;
}
export const GenUICardContext = createContext<GenUICardActions>({ act: async () => {}, undo: async () => {} });

/**
 * Card parts this web view doesn't render. A card carrying any of them could
 * ask the user to act on something they can't see, so its actions are
 * replaced by a pointer to the app. Safe by default: a part added to cards
 * later is unsupported here until this view renders it.
 */
export const WEB_RENDERED_PARTS = new Set(['id', 'fn', 'pattern', 'rule', 'meta', 'private', 'step', 'hero', 'line', 'bars', 'change', 'diff', 'rows', 'ask', 'options', 'choice', 'draft', 'lose', 'why', 'note', 'empty', 'macros', 'moment', 'actions', 'state', 'expiresAt', 'entity']);
export function unsupportedParts(card: any): string[] {
  return Object.keys(card ?? {}).filter((k) => card[k] != null && card[k] !== false && !WEB_RENDERED_PARTS.has(k));
}

/** App pages a card can open (open_page) that have a web route. Others aren't offered on the web. */
export const WEB_PAGES: Record<string, string> = { history: '/history', diagnostic: '/onboarding' };

/** A client action the web can run: send_message always; open_page only to a page the web has. */
export function webClientAction(a: any): { kind: 'send'; text: string } | { kind: 'open'; path: string } | null {
  const c = a?.client;
  if (!c) return null;
  if (c.action === 'send_message' && typeof c.args?.text === 'string' && c.args.text.trim()) return { kind: 'send', text: c.args.text };
  if (c.action === 'open_page' && typeof c.args?.page === 'string' && WEB_PAGES[c.args.page]) return { kind: 'open', path: WEB_PAGES[c.args.page] };
  return null;
}

/** Same rule as agent-ui-core's undoOpen: a change id and a window still open (24 h logs/settings, 30 s deletes). */
export function undoOpen(card: any, now = Date.now()): boolean {
  const s = card?.state;
  if (!s?.changeId || !s.undoUntil) return false;
  if (!['applied', 'deleted', 'sent', 'posted', 'live'].includes(s.status)) return false;
  return new Date(s.undoUntil).getTime() > now;
}

const text = (v: unknown) => (v == null ? '' : typeof v === 'object' ? '' : String(v));
const lit = z.union([z.string(), z.number()]);
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v));
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

export const axiomCatalogDefinitions = {
  Text: { description: 'Text. variant h1, h2, h3, body, caption.', props: z.object({ text: DynamicStringSchemaV1, variant: z.enum(['h1', 'h2', 'h3', 'body', 'caption']).optional() }) },
  Image: { description: 'Image from Axiom media only.', props: z.object({ url: z.string(), description: DynamicStringSchemaV1, fit: z.enum(['contain', 'cover']).optional(), variant: z.enum(['avatar', 'smallFeature', 'mediumFeature', 'largeFeature']).optional() }) },
  Hero: { description: 'Big number with unit and delta.', props: z.object({ value: DynamicStringSchemaV1, unit: DynamicStringSchemaV1.optional(), delta: DynamicStringSchemaV1.optional() }) },
  Sparkline: { description: 'Trend line.', props: z.object({ points: z.array(z.number()) }) },
  Bars: { description: 'Bars with one highlighted.', props: z.object({ values: z.array(z.number()), labels: z.array(z.string()).optional(), highlight: z.number().optional() }) },
  KeyValue: { description: 'Rows of key and value.', props: z.object({ rows: z.array(z.object({ key: z.union([z.string(), z.number()]), value: z.union([z.string(), z.number()]), sub: z.union([z.string(), z.number()]).optional() })) }) },
  Change: { description: 'Old value → new value.', props: z.object({ key: DynamicStringSchemaV1, from: DynamicStringSchemaV1, to: DynamicStringSchemaV1, note: DynamicStringSchemaV1.optional() }) },
  AxiomCard: { description: 'A server-owned card.', props: z.object({ card: z.record(z.any()) }) },
  // Widget primitives (widgets.tsx); the server validated shapes, these schemas only type the renderers.
  Widget: { description: 'Widget shell.', props: z.object({ child: z.string(), tone: z.enum(TONES).optional(), shell: z.enum(SHELLS).optional(), label: DynamicStringSchemaV1.optional(), live: z.boolean().optional() }) },
  Ring: { description: 'Nested rings.', props: z.object({ rings: z.array(z.object({ label: lit, value: z.number(), max: z.number(), tone: z.enum(TONES).optional() })), center: DynamicStringSchemaV1.optional(), centerLabel: DynamicStringSchemaV1.optional() }) },
  Meter: { description: 'Progress to a target.', props: z.object({ label: DynamicStringSchemaV1, value: DynamicNumberSchemaV1, max: z.number(), unit: z.string().optional(), macro: z.enum(MACROS).optional(), tone: z.enum(TONES).optional() }) },
  MacroBars: { description: 'Macro progress.', props: z.object({ rows: z.array(z.object({ macro: z.enum(MACROS), have: z.number(), add: z.number().optional(), plan: z.number().optional(), goal: z.number() })) }) },
  ChoiceCard: { description: 'Side-by-side options.', props: z.object({ options: z.array(z.object({ value: z.string(), title: lit, stat: lit.optional(), note: lit.optional(), bars: z.array(z.number()).optional() })), value: DynamicStringListSchemaV1 }) },
  Chips: { description: 'Tappable chips.', props: z.object({ options: z.array(z.object({ label: lit, value: z.string() })), value: DynamicStringListSchemaV1, label: DynamicStringSchemaV1.optional(), multi: z.boolean().optional() }) },
  Dial: { description: 'Big-number stepper.', props: z.object({ label: DynamicStringSchemaV1, value: DynamicNumberSchemaV1, max: z.number(), min: z.number().optional(), step: z.number().optional(), unit: z.string().optional(), presets: z.array(z.number()).optional() }) },
  HoldButton: { description: 'Press and hold to confirm.', props: z.object({ child: z.string(), action: ActionSchemaV1 }) },
  Scrubber: { description: 'Draggable line chart.', props: z.object({ series: z.array(z.object({ name: lit, points: z.array(z.number()), dashed: z.boolean().optional() })), labels: z.array(z.string()).optional(), unit: z.string().optional(), marker: z.object({ at: z.number(), label: lit }).optional(), tone: z.enum(TONES).optional() }) },
  StatGrid: { description: 'Stat tiles.', props: z.object({ stats: z.array(z.object({ label: lit, value: lit, delta: lit.optional() })) }) },
  Timeline: { description: 'Weeks or phases.', props: z.object({ steps: z.array(z.object({ label: lit, state: z.enum(['done', 'current', 'next']) })), tone: z.enum(TONES).optional() }) },
  EffortScale: { description: 'Tappable 1-10 scale.', props: z.object({ label: DynamicStringSchemaV1, value: DynamicNumberSchemaV1, min: z.number().optional(), max: z.number().optional(), words: z.array(z.string()).optional() }) },
};

const TEXT_CLASS: Record<string, string> = {
  h1: 'text-[34px] leading-[39px] font-bold tracking-[-0.02em]',
  h2: 'text-2xl leading-[30px] font-semibold tracking-[-0.02em]',
  h3: 'text-xl leading-[26px] font-semibold tracking-[-0.01em]',
  body: 'text-[15px] leading-[22.5px]',
  caption: 'text-[13px] leading-[19.5px] text-zinc-500',
};
const IMG_H: Record<string, string> = { avatar: 'h-12 w-12 rounded-full', smallFeature: 'h-24 w-full rounded-2xl', mediumFeature: 'h-40 w-full rounded-2xl', largeFeature: 'h-56 w-full rounded-2xl' };

function Spark({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const lo = Math.min(...points), hi = Math.max(...points), span = hi - lo || 1;
  const pts = points.map((p, i) => `${(i / (points.length - 1)) * 100},${44 - ((p - lo) / span) * 40}`).join(' ');
  const [lx, ly] = pts.split(' ').at(-1)!.split(',');
  return (
    <svg viewBox="0 0 100 48" preserveAspectRatio="none" className="h-12 w-full" role="img" aria-label={`Trend from ${points[0]} to ${points.at(-1)}`}>
      <polyline points={pts} fill="none" stroke="#09090b" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="2.5" fill="#A51C30" />
    </svg>
  );
}

/** The declarative path: a server card, drawn with the v2 card blocks it carries. */
export function AxiomCardView({ card }: { card: any }) {
  const { act, undo, answer, send, navigate, followUpOf } = useContext(GenUICardContext);
  const [answered, setAnswered] = useState<number | null>(null);
  // A choice (e.g. a report's reason) is a selection sent WITH an action, not an answer.
  const choice = card.choice && Array.isArray(card.choice.options) ? card.choice : null;
  const [picked, setPicked] = useState<number>(choice && typeof choice.value === 'number' ? choice.value : -1);
  const ask = card.ask ?? (!choice && Array.isArray(card.options) && card.options.length ? { options: card.options } : null);
  const followUp = followUpOf?.(card.id);
  const unsupported = unsupportedParts(card);
  const typedWord: string | undefined = card.lose?.typed;
  const [typed, setTyped] = useState('');
  const actions = (Array.isArray(card.actions) ? card.actions : []).filter((a: any) => {
    if (!a.client) return true;
    const w = webClientAction(a);
    return !!w && (w.kind === 'send' ? !!send : !!navigate);
  });
  const run = (a: any) => {
    const w = webClientAction(a);
    if (!w) {
      const extra: { choice?: number; typed?: string } = {};
      if (choice && picked >= 0) extra.choice = picked;
      if (a.requiresTyped) extra.typed = typed.trim();
      return void (Object.keys(extra).length ? act(card.id, a.id, extra) : act(card.id, a.id));
    }
    if (w.kind === 'send') send?.(w.text); else navigate?.(w.path);
  };
  const live = !card.state || card.state.status === 'live';
  const canUndo = !live && undoOpen(card);
  return (
    <>
    <div className="flex flex-col gap-3.5 border-y border-zinc-200 py-3.5" data-axiom-card={card.id}>
      {card.meta?.label ? <span className="text-[13px] leading-[18px] text-zinc-500">{card.meta.label}</span> : null}
      {card.hero ? <div className="flex flex-wrap items-baseline gap-2"><span className="text-[44px] font-bold leading-[44px] tracking-[-0.04em] tabular-nums">{card.hero.value}</span>{card.hero.unit ? <span className="text-[17px] font-semibold text-zinc-500">{card.hero.unit}</span> : null}{card.hero.delta ? <span className="text-[15px] font-semibold tabular-nums">{card.hero.delta}</span> : null}</div> : null}
      {Array.isArray(card.line) && card.line.length > 1 ? <Spark points={card.line} /> : null}
      {card.change ? <div><div className="text-[13px] text-zinc-500">{card.change.key}</div><div className="flex items-baseline gap-2.5 tabular-nums"><s className="text-xl font-medium text-zinc-400">{card.change.from}</s><span aria-hidden className="text-zinc-400">→</span><span className="text-xl font-bold">{card.change.to}</span></div></div> : null}
      {/* Program-edit proposals carry their before/after only here: show it before Apply. */}
      {Array.isArray(card.diff) && card.diff.length ? (
        <dl className="m-0" data-card-diff>{card.diff.map((d: any, i: number) => (
          <div key={i} className={`flex min-h-11 items-baseline gap-3 py-2 ${i ? 'border-t border-zinc-100' : ''}`}>
            <dt className="flex-1 text-[13px] text-zinc-500">{d.key}</dt>
            <dd className="m-0 text-right tabular-nums">
              {d.removed ? <s className="text-[13px] text-zinc-400">{d.to}</s> : <>
                {d.from ? <><s className="text-[13px] text-zinc-400">{d.from}</s> <span aria-hidden className="text-zinc-400">→</span> </> : null}
                <span className="text-[15px] font-semibold">{d.to}</span>
              </>}
              {d.removed ? <span className="sr-only"> (removed)</span> : null}
            </dd>
          </div>
        ))}</dl>
      ) : null}
      {/* A draft (message, post): exactly what Send/Post will send, and to whom. */}
      {card.draft ? (
        <div className="flex flex-col gap-1.5 rounded-xl bg-zinc-50 p-3" data-card-draft>
          <span className="text-[13px] text-zinc-500">To <b className="font-semibold text-zinc-950">{card.draft.to}</b>{card.draft.audience ? ` · ${card.draft.audience}` : ''}</span>
          {card.draft.body ? <p className="m-0 whitespace-pre-wrap text-[17px] leading-[25.5px]">{card.draft.body}</p> : null}
          {card.draft.attachment ? <span className="text-[13px] font-semibold">{card.draft.attachment.title}{card.draft.attachment.sub ? <span className="font-normal text-zinc-500"> · {card.draft.attachment.sub}</span> : null}</span> : null}
        </div>
      ) : null}
      {card.empty ? <p className="m-0 text-[15px] leading-[22.5px]">{card.empty}</p> : null}
      {card.macros?.rows?.length ? <MacroBarsView rows={card.macros.rows} /> : null}
      {Array.isArray(card.rows) && card.rows.length ? (
        <dl>{card.rows.map((r: any, i: number) => (
          <div key={i} className={`flex min-h-11 items-center gap-3 py-2.5 ${i ? 'border-t border-zinc-100' : ''}`}>
            <dt className="flex-1 text-[15px] font-medium">{r.key}{r.sub ? <span className="block text-xs text-zinc-500">{r.sub}</span> : null}</dt>
            <dd className="text-[15px] font-semibold tabular-nums">{r.value}</dd>
          </div>
        ))}</dl>
      ) : null}
      {card.why || card.note ? <p className="text-[13px] leading-[19.5px] text-zinc-500">{card.why ?? card.note}</p> : null}
      {/* What a destructive action removes: often the only place the item is named (delete_meal). */}
      {Array.isArray(card.lose?.items) && card.lose.items.length ? (
        <div className="flex flex-col gap-1" data-card-lose>
          <ul className="m-0 list-none p-0">{card.lose.items.map((it: string, i: number) => <li key={i} className="text-[15px] leading-[21.75px]">{it}</li>)}</ul>
          {card.lose.keep ? <p className="m-0 text-[13px] text-zinc-500">{card.lose.keep}</p> : null}
        </div>
      ) : null}
      {live && typedWord && unsupported.length === 0 ? (
        <label className="flex flex-col gap-1.5 text-[13px] text-zinc-500">
          Type {typedWord} to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} aria-label={`Type ${typedWord} to confirm`}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-[17px] tracking-[0.08em] text-zinc-950 outline-none focus:border-zinc-950" />
        </label>
      ) : null}
      {/* A question with its answers (assessments, proactive asks): posted to the card's answer endpoint. */}
      {live && choice && unsupported.length === 0 ? (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={choice.label ?? 'Choose one'} data-card-choice>
          {choice.options.map((o: string, i: number) => (
            <button key={i} type="button" role="radio" aria-checked={picked === i} onClick={() => setPicked(i)}
              className={`min-h-10 rounded-full px-3.5 text-sm font-semibold ${picked === i ? 'bg-zinc-950 text-white' : 'border border-zinc-200 text-zinc-950'}`}>{o}</button>
          ))}
        </div>
      ) : null}
      {live && ask && answer && unsupported.length === 0 ? (
        <div className="flex flex-col gap-2" data-card-ask>
          {ask.q ? <p className="m-0 text-xl font-semibold leading-[26px] tracking-[-0.01em]">{ask.q}</p> : null}
          <div className="flex flex-col">
            {ask.options.map((o: string, i: number) => (
              <button key={i} type="button" disabled={answered !== null} aria-pressed={answered === i}
                onClick={() => { setAnswered(i); void answer(card.id, { option: i }).catch(() => setAnswered(null)); }}
                className="flex min-h-12 items-center border-t border-zinc-200 text-left text-[15px] font-medium disabled:opacity-60">{o}</button>
            ))}
          </div>
        </div>
      ) : null}
      {live && unsupported.length ? (
        <p className="m-0 text-[13px] text-zinc-500" data-card-app-only>Finish this in the Axiom app.</p>
      ) : null}
      {live && actions.length && unsupported.length === 0 ? (
        <div className="flex items-center gap-5">
          {actions.map((a: any, i: number) => (
            <button key={a.id} type="button" onClick={() => run(a)} disabled={(!!choice && picked < 0 && a.kind !== 'cancel' && a.kind !== 'secondary') || (!!a.requiresTyped && typed.trim() !== a.requiresTyped)}
              className={`min-h-11 font-semibold ${i === 0 && a.kind !== 'undo' && a.kind !== 'cancel' ? 'text-[15px] text-[#A51C30]' : 'text-[13px] text-zinc-500'}`}>{a.label}</button>
          ))}
        </div>
      ) : null}
      {!live && card.state?.line ? (
        <div className="flex items-center gap-4">
          <span className="text-[13px] font-semibold">{card.state.line}</span>
          {canUndo ? <button type="button" onClick={() => void undo(card.id)} className="min-h-11 text-[13px] font-semibold text-[#A51C30]">Undo</button> : null}
        </div>
      ) : null}
    </div>
    {followUp ? <AxiomCardView card={followUp} /> : null}
    </>
  );
}

export const axiomCatalogBase = createCatalog(axiomCatalogDefinitions, {
  Text: ({ props }) => <ThemedText variant={props.variant ?? 'body'}>{text(props.text)}</ThemedText>,
  // The server only stores images from Axiom hosts; the web checks again before loading anything.
  Image: ({ props }) => (imageAllowed(props.url) ? <img src={props.url} alt={text(props.description)} className={`${IMG_H[props.variant ?? 'mediumFeature']} bg-zinc-100 object-${props.fit ?? 'cover'}`} /> : null),
  Hero: ({ props }) => (
    <div className="flex flex-wrap items-baseline gap-2" aria-label={`${text(props.value)} ${text(props.unit)} ${text(props.delta)}`.trim()}>
      <span className="text-[44px] font-bold leading-[44px] tracking-[-0.04em] tabular-nums">{text(props.value)}</span>
      {props.unit ? <span className="text-[17px] font-semibold text-zinc-500">{text(props.unit)}</span> : null}
      {props.delta ? <span className="text-[15px] font-semibold tabular-nums">{text(props.delta)}</span> : null}
    </div>
  ),
  Sparkline: ({ props }) => <Spark points={props.points} />,
  Bars: ({ props }) => {
    const hi = Math.max(...props.values, 1);
    return (
      <div className="flex h-16 items-end gap-1.5 border-b border-zinc-200" role="img" aria-label={`${props.values.length} bars`}>
        {props.values.map((v, i) => <div key={i} title={props.labels?.[i]} className={`flex-1 rounded-t-[3px] ${i === props.highlight ? 'bg-zinc-950' : 'bg-zinc-300'}`} style={{ height: `${Math.max(4, (v / hi) * 100)}%` }} />)}
      </div>
    );
  },
  KeyValue: ({ props }) => (
    <dl>{props.rows.map((r, i) => (
      <div key={i} className={`flex min-h-11 items-center gap-3 py-2.5 ${i ? 'border-t border-zinc-100' : ''}`}>
        <dt className="flex-1 text-[15px] font-medium">{r.key}{r.sub !== undefined ? <span className="block text-xs text-zinc-500">{r.sub}</span> : null}</dt>
        <dd className="text-[15px] font-semibold tabular-nums">{r.value}</dd>
      </div>
    ))}</dl>
  ),
  Change: ({ props }) => (
    <div>
      <div className="text-[13px] text-zinc-500">{text(props.key)}</div>
      <div className="flex items-baseline gap-2.5 tabular-nums"><s className="text-xl font-medium text-zinc-400">{text(props.from)}</s><span aria-hidden className="text-zinc-400">→</span><span className="text-xl font-bold">{text(props.to)}</span></div>
      {props.note ? <p className="mt-1.5 text-[13px] text-zinc-500">{text(props.note)}</p> : null}
    </div>
  ),
  AxiomCard: ({ props }) => <AxiomCardView card={props.card} />,
  Widget: ({ props, children }) => <WidgetShell tone={props.tone} shell={props.shell} label={props.label ? text(props.label) : undefined} live={props.live}>{children(props.child)}</WidgetShell>,
  Ring: ({ props }) => <RingWidget rings={props.rings} center={props.center ? text(props.center) : undefined} centerLabel={props.centerLabel ? text(props.centerLabel) : undefined} />,
  Meter: ({ props }) => <MeterView label={text(props.label)} value={num(props.value)} max={props.max} unit={props.unit} macro={props.macro} />,
  MacroBars: ({ props }) => <MacroBarsView rows={props.rows as MacroBarRow[]} />,
  ChoiceCard: ({ props }: any) => <ChoiceCards options={props.options} value={list(props.value)[0] ?? null} onPick={(v) => props.setValue?.([v])} />,
  Chips: ({ props }: any) => <ChipsView label={props.label ? text(props.label) : undefined} options={props.options} value={list(props.value)} multi={props.multi} onChange={(v) => props.setValue?.(v)} />,
  Dial: ({ props }: any) => <DialView label={text(props.label)} value={num(props.value)} min={props.min} max={props.max} step={props.step} unit={props.unit} presets={props.presets} onChange={(n) => props.setValue?.(n)} />,
  EffortScale: ({ props }: any) => <EffortScaleView label={text(props.label)} value={num(props.value)} min={props.min} max={props.max} words={props.words} onChange={(n) => props.setValue?.(n)} />,
  // The label comes from the child Text the server checked; the hold fires the A2UI action like a Button tap.
  HoldButton: ({ props, children }: any) => <HoldLabel id={props.child} render={children} onDone={() => props.action?.()} />,
  Scrubber: ({ props }) => <ScrubberView series={props.series} labels={props.labels} unit={props.unit} marker={props.marker} tone={props.tone} />,
  StatGrid: ({ props }) => <StatGridView stats={props.stats} />,
  Timeline: ({ props }) => <TimelineView steps={props.steps} tone={props.tone} />,
}, { catalogId: AXIOM_CATALOG_ID, includeBasicCatalog: true, protocolVersion: '1.0' });

/** HoldButton's visible label: the child Text, read from the rendered node so it matches what the server sends. */
function HoldLabel({ id, render, onDone }: { id: string; render: (id: string) => ReactNode; onDone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [label, setLabel] = useState('');
  useEffect(() => { setLabel(ref.current?.textContent?.trim() ?? ''); });
  return (
    <>
      <span ref={ref} hidden>{render(id)}</span>
      <HoldButtonView label={label || 'Confirm'} onDone={onDone} />
    </>
  );
}

function ThemedText({ variant, children }: { variant: string; children: ReactNode }) {
  const { dark } = useWidgetTheme();
  return <p className={`m-0 ${dark ? (variant === 'caption' ? '' : 'text-zinc-50') : 'text-zinc-950'} ${TEXT_CLASS[variant] ?? TEXT_CLASS.body}`} style={dark && variant === 'caption' ? { color: '#a1a1aa' } : undefined}>{children}</p>;
}

/**
 * `sum` (axiom/v2@1): adds its bound arguments, so a Meter can track Dials as they move.
 * CopilotKit's createCatalog takes no functions, so the catalog is rebuilt with it added.
 */
export const SUM_FUNCTION = {
  name: 'sum', returnType: 'number', description: 'Adds its numeric arguments.',
  // A2UI checks call arguments by name, so sum takes a…h (validateSurface enforces the same set).
  schema: z.object(Object.fromEntries(SUM_ARGS.map((k) => [k, DynamicNumberSchemaV1.optional()]))),
  execute: (args: Record<string, unknown>) => Object.values(args).reduce<number>((n, v) => n + (Number.isFinite(Number(v)) ? Number(v) : 0), 0),
};
export const axiomCatalog = (() => {
  const c = axiomCatalogBase as any;
  try {
    const Ctor = c.constructor;
    return new Ctor(c.id, c.protocolVersion ?? '1.0', [...c.components.values()], [...c.functions.values(), SUM_FUNCTION], c.themeSchema ? { themeSchema: c.themeSchema } : undefined) as typeof axiomCatalogBase;
  } catch {
    return axiomCatalogBase;
  }
})();

/** CopilotKit theme variables in the v2 card language (Inter, ink, crimson, hairlines). */
export const axiomSurfaceStyle: Record<string, string> = {
  '--a2ui-primary-color': '#09090b',
  '--a2ui-color-surface': '#ffffff',
  '--a2ui-color-on-surface': '#09090b',
  '--a2ui-border-color': '#e4e4e7',
  '--a2ui-font-family': 'Inter, system-ui, sans-serif',
};
