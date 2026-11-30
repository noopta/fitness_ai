// Open-form generative UI: render_ui composes an A2UI 1.0 surface from the
// Axiom catalog (agent/genui/core.ts) when no preset card fits. The surface
// is validated here, before it is stored or streamed; an invalid one goes
// back to the model as A2UI errors to fix. It rides the card pipeline
// (card.surface): ids, history, and taps checked by uiActionCard.
import { randomBytes } from 'node:crypto';
import { tool, schema, str } from './kit.js';
import { registerToolkit } from '../registry.js';
import type { CardDraft } from '../cards/types.js';
import { validateSurface, catalogForPrompt, AXIOM_CATALOG_ID, CATALOG, TONES, SHELLS, type Surface } from '../genui/core.js';
import { genuiOn } from '../../services/genui/flag.js';

export const RENDER_UI_DESCRIPTION = `Show the user a small interactive widget you compose yourself (A2UI 1.0, catalog ${AXIOM_CATALOG_ID}) when no other tool's card fits: a trade-off between 2-3 options, a choice that needs 2-3 inputs, numbers that must add up, a what-if to drag, a breakdown that needs a chart. Never for logging or changing anything (those tools have cards with Undo), never to restate what your reply says, and never with content copied from web pages or posts.
Pick a tone for the domain (train, recover, fuel, body, neutral) and a shell (raised = default; tinted = one-glance status; hero = dark, for the single most important widget, at most one per reply). Never set colors, sizes or styles: the catalog owns the look and motion.
Components are a flat list; parents name children by id; exactly one has id "root" (render_ui wraps it in the widget shell). Bind inputs to the data model with {"@path": "/x"} and seed dataModel. A Button's action is {"event": {"name": "snake_case", "context": {"key": {"@path": "/x"} | literal}}}; tapping it sends the button's label back to you as the user's message, with the context as data. Use HoldButton instead of Button when the choice will change their plan. Every widget needs at least one thing to touch (Chips, Dial, ChoiceCard, EffortScale, Scrubber, Ring, Tabs, an input or a button). Keep it under 20 components.
Each component is flat: {"id": "...", "component": "Text", "text": "..."} — properties sit next to "component", never inside "props". List items (options, rings, rows, stats, steps, series) take literal values only.
Example (tone fuel): [{"id":"root","component":"Column","children":["total","b","d","go"]},{"id":"total","component":"Meter","label":"Planned","value":{"@call":"sum","args":{"a":{"@path":"/b"},"b":{"@path":"/d"}}},"max":80,"unit":"g","macro":"protein"},{"id":"b","component":"Dial","label":"Breakfast","value":{"@path":"/b"},"min":0,"max":60,"step":5,"unit":"g"},{"id":"d","component":"Dial","label":"Dinner","value":{"@path":"/d"},"min":0,"max":80,"step":5,"unit":"g"},{"id":"go_label","component":"Text","text":"Use this split"},{"id":"go","component":"Button","variant":"primary","child":"go_label","action":{"event":{"name":"use_split","context":{"breakfast":{"@path":"/b"},"dinner":{"@path":"/d"}}}}}] with dataModel {"b":30,"d":45}.
A Button's or HoldButton's child must be a Text with literal text: that text is what the user sees and what you receive. Text variants: h1, h2, h3, body, caption.
Catalog:
${catalogForPrompt().split('\n').filter((l) => !l.startsWith('- Widget:')).join('\n')}`;

/** The widget shell around the agent's root: render_ui owns tone and shell, so the model never styles anything. */
export function wrapInWidget(components: Surface['components'], opts: { tone?: string; shell?: string; label?: string }): Surface['components'] {
  const root = components.find((c) => c && typeof c === 'object' && c.id === 'root');
  if (!root || root.component === 'Widget') return components;
  const ids = new Set(components.map((c) => (c && typeof c === 'object' ? c.id : '')));
  let body = 'root_body';
  for (let n = 2; ids.has(body); n++) body = `root_body_${n}`;
  const tone = (TONES as readonly string[]).includes(String(opts.tone)) ? opts.tone : 'neutral';
  const shell = (SHELLS as readonly string[]).includes(String(opts.shell)) ? opts.shell : 'raised';
  // The shell goes last so validation error paths keep the model's own indexes.
  return [
    ...components.map((c) => (c === root ? { ...c, id: body } : c)),
    { id: 'root', component: 'Widget', tone, shell, ...(opts.label ? { label: opts.label } : {}), child: body },
  ];
}

const AGENT_COMPONENTS = Object.entries(CATALOG).filter(([n, s]) => !s.serverOnly && n !== 'Widget').map(([n]) => n);

/** Two near-misses models make, fixed before validation (which still decides): the type under "type", properties under "props". */
export function normalizeComponents(list: unknown): Surface['components'] {
  if (!Array.isArray(list)) return [];
  return list.map((c: any) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return c;
    let out: any = { ...c };
    if (out.component === undefined && typeof out.type === 'string') { out.component = out.type; delete out.type; }
    if (out.props && typeof out.props === 'object' && !Array.isArray(out.props)) { const { props, ...rest } = out; out = { ...props, ...rest }; }
    return out;
  });
}

const hasAction = (s: Surface) => s.components.some((c) => c.action);

export const GENUI_TOOLS = [
  tool({
    name: 'render_ui', kind: 'read', fn: 'GEN-01',
    description: RENDER_UI_DESCRIPTION,
    input_schema: schema({
      title: { type: 'string', description: 'Short label in the widget header, e.g. "Deload or push on?"' },
      tone: { type: 'string', enum: [...TONES], description: 'The domain: train, recover, fuel, body, or neutral.' },
      shell: { type: 'string', enum: [...SHELLS], description: 'raised (default), tinted (one-glance status) or hero (dark; at most one per reply).' },
      components: { type: 'array', items: { type: 'object', required: ['id', 'component'], properties: { id: { type: 'string' }, component: { type: 'string', enum: AGENT_COMPONENTS } } }, description: 'Flat list of A2UI components from the catalog; properties sit beside id and component.' },
      dataModel: { type: 'object', description: 'Initial data the components bind to.' },
    }, ['title', 'components']),
    receipt: () => ({ verb: 'Building', text: 'A card for this' }),
    execute: async (input, userId) => {
      if (!(await genuiOn(userId).catch(() => false))) return { error: 'render_ui isn’t available for this user; answer in words or with another tool.' };
      const surface: Surface = {
        surfaceId: `g_${randomBytes(6).toString('hex')}`,
        catalogId: AXIOM_CATALOG_ID,
        title: str(input.title).slice(0, 80) || 'For you',
        components: wrapInWidget(normalizeComponents(input.components), { tone: str(input.tone), shell: str(input.shell), label: str(input.title).slice(0, 80) || undefined }),
        ...(input.dataModel && typeof input.dataModel === 'object' && !Array.isArray(input.dataModel) ? { dataModel: input.dataModel as Record<string, unknown> } : {}),
      };
      const errors = validateSurface(surface);
      if (errors.length) {
        // Paths and messages only (no content): which rules the model trips most.
        console.log(`[genui] invalid surface user=${userId.slice(0, 8)} n=${errors.length} ${errors.slice(0, 6).map((e) => `${e.path} ${e.message}`).join(' | ').slice(0, 600)}`);
        return { error: 'That surface can’t render. Fix these and call render_ui again, or answer in words.', errors: errors.slice(0, 12) };
      }
      return { surface, interactive: hasAction(surface) };
    },
    card: (_i, r): CardDraft | null => (r?.surface ? {
      fn: 'GEN-01', pattern: r.interactive ? 'ask' : 'glance', rule: 'show',
      meta: { label: r.surface.title },
      surface: r.surface,
    } : null),
  }),
];

registerToolkit(GENUI_TOOLS);
