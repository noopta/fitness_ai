// The Axiom A2UI catalog for the web, built with CopilotKit's renderer
// (@copilotkit/a2ui-renderer). Same catalog id and component names as the
// app and the server (@axiom/genui-core); A2UI's basic components (Row,
// Column, Button, TextField, …) come from CopilotKit, themed below.
// Design: the "Axiom generative UI component catalog" canvas.
import { createContext, useContext } from 'react';
import { z } from 'zod';
import { createCatalog, DynamicStringSchemaV1 } from '@copilotkit/a2ui-renderer';
import { AXIOM_CATALOG_ID, imageAllowed } from '@axiom/genui-core';

/** What a declarative card needs from the page: run one of its actions. */
export interface GenUICardActions { act: (cardId: string, actionId: string) => Promise<void> }
export const GenUICardContext = createContext<GenUICardActions>({ act: async () => {} });

const text = (v: unknown) => (v == null ? '' : typeof v === 'object' ? '' : String(v));

export const axiomCatalogDefinitions = {
  Text: { description: 'Text. variant h1, h2, h3, body, caption.', props: z.object({ text: DynamicStringSchemaV1, variant: z.enum(['h1', 'h2', 'h3', 'body', 'caption']).optional() }) },
  Image: { description: 'Image from Axiom media only.', props: z.object({ url: z.string(), description: DynamicStringSchemaV1, fit: z.enum(['contain', 'cover']).optional(), variant: z.enum(['avatar', 'smallFeature', 'mediumFeature', 'largeFeature']).optional() }) },
  Hero: { description: 'Big number with unit and delta.', props: z.object({ value: DynamicStringSchemaV1, unit: DynamicStringSchemaV1.optional(), delta: DynamicStringSchemaV1.optional() }) },
  Sparkline: { description: 'Trend line.', props: z.object({ points: z.array(z.number()) }) },
  Bars: { description: 'Bars with one highlighted.', props: z.object({ values: z.array(z.number()), labels: z.array(z.string()).optional(), highlight: z.number().optional() }) },
  KeyValue: { description: 'Rows of key and value.', props: z.object({ rows: z.array(z.object({ key: z.union([z.string(), z.number()]), value: z.union([z.string(), z.number()]), sub: z.union([z.string(), z.number()]).optional() })) }) },
  Change: { description: 'Old value → new value.', props: z.object({ key: DynamicStringSchemaV1, from: DynamicStringSchemaV1, to: DynamicStringSchemaV1, note: DynamicStringSchemaV1.optional() }) },
  AxiomCard: { description: 'A server-owned card.', props: z.object({ card: z.record(z.any()) }) },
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
  const { act } = useContext(GenUICardContext);
  const live = !card.state || card.state.status === 'live';
  return (
    <div className="flex flex-col gap-3.5 border-y border-zinc-200 py-3.5" data-axiom-card={card.id}>
      {card.meta?.label ? <span className="text-[13px] leading-[18px] text-zinc-500">{card.meta.label}</span> : null}
      {card.hero ? <div className="flex flex-wrap items-baseline gap-2"><span className="text-[44px] font-bold leading-[44px] tracking-[-0.04em] tabular-nums">{card.hero.value}</span>{card.hero.unit ? <span className="text-[17px] font-semibold text-zinc-500">{card.hero.unit}</span> : null}{card.hero.delta ? <span className="text-[15px] font-semibold tabular-nums">{card.hero.delta}</span> : null}</div> : null}
      {Array.isArray(card.line) && card.line.length > 1 ? <Spark points={card.line} /> : null}
      {card.change ? <div><div className="text-[13px] text-zinc-500">{card.change.key}</div><div className="flex items-baseline gap-2.5 tabular-nums"><s className="text-xl font-medium text-zinc-400">{card.change.from}</s><span aria-hidden className="text-zinc-400">→</span><span className="text-xl font-bold">{card.change.to}</span></div></div> : null}
      {Array.isArray(card.rows) && card.rows.length ? (
        <dl>{card.rows.map((r: any, i: number) => (
          <div key={i} className={`flex min-h-11 items-center gap-3 py-2.5 ${i ? 'border-t border-zinc-100' : ''}`}>
            <dt className="flex-1 text-[15px] font-medium">{r.key}{r.sub ? <span className="block text-xs text-zinc-500">{r.sub}</span> : null}</dt>
            <dd className="text-[15px] font-semibold tabular-nums">{r.value}</dd>
          </div>
        ))}</dl>
      ) : null}
      {card.why || card.note ? <p className="text-[13px] leading-[19.5px] text-zinc-500">{card.why ?? card.note}</p> : null}
      {live && Array.isArray(card.actions) && card.actions.length ? (
        <div className="flex items-center gap-5">
          {card.actions.filter((a: any) => !a.client).map((a: any, i: number) => (
            <button key={a.id} type="button" onClick={() => void act(card.id, a.id)}
              className={`min-h-11 font-semibold ${i === 0 && a.kind !== 'undo' && a.kind !== 'cancel' ? 'text-[15px] text-[#A51C30]' : 'text-[13px] text-zinc-500'}`}>{a.label}</button>
          ))}
        </div>
      ) : null}
      {!live && card.state?.line ? <span className="text-[13px] font-semibold">{card.state.line}</span> : null}
    </div>
  );
}

export const axiomCatalog = createCatalog(axiomCatalogDefinitions, {
  Text: ({ props }) => <p className={`m-0 text-zinc-950 ${TEXT_CLASS[props.variant ?? 'body']}`}>{text(props.text)}</p>,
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
}, { catalogId: AXIOM_CATALOG_ID, includeBasicCatalog: true, protocolVersion: '1.0' });

/** CopilotKit theme variables in the v2 card language (Inter, ink, crimson, hairlines). */
export const axiomSurfaceStyle: Record<string, string> = {
  '--a2ui-primary-color': '#09090b',
  '--a2ui-color-surface': '#ffffff',
  '--a2ui-color-on-surface': '#09090b',
  '--a2ui-border-color': '#e4e4e7',
  '--a2ui-font-family': 'Inter, system-ui, sans-serif',
};
