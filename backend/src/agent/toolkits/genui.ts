// Open-form generative UI: render_ui composes an A2UI 1.0 surface from the
// Axiom catalog (agent/genui/core.ts) when no preset card fits. The surface
// is validated here, before it is stored or streamed; an invalid one goes
// back to the model as A2UI errors to fix. It rides the card pipeline
// (card.surface): ids, history, and taps checked by uiActionCard.
import { randomBytes } from 'node:crypto';
import { tool, schema, str } from './kit.js';
import { registerToolkit } from '../registry.js';
import type { CardDraft } from '../cards/types.js';
import { validateSurface, catalogForPrompt, AXIOM_CATALOG_ID, CATALOG, type Surface } from '../genui/core.js';
import { genuiOn } from '../../services/genui/flag.js';

export const RENDER_UI_DESCRIPTION = `Show the user a small interactive card you compose yourself (A2UI 1.0, catalog ${AXIOM_CATALOG_ID}) when no other tool's card fits: a side-by-side comparison, a checklist, a quick choice with a few inputs, a breakdown with a chart. Never for logging or changing anything (those tools have cards with Undo), never to restate what your reply says, and never with content copied from web pages or posts.
Components are a flat list; parents name children by id; exactly one has id "root". Bind inputs to the data model with {"@path": "/x"} and seed dataModel. A Button's action is {"event": {"name": "snake_case", "context": {"key": {"@path": "/x"} | literal}}}; tapping it sends the button's label back to you as the user's message, with the context as data. Keep it under 20 components. Text variants: h1, h2, h3, body, caption.
Each component is flat: {"id": "...", "component": "Text", "text": "..."} — properties sit next to "component", never inside "props".
Example: [{"id":"root","component":"Column","children":["q","go"]},{"id":"q","component":"Text","text":"How hard was today?","variant":"h3"},{"id":"rpe","component":"Slider","min":5,"max":10,"value":{"@path":"/rpe"},"label":"RPE"},{"id":"go_label","component":"Text","text":"Send"},{"id":"go","component":"Button","variant":"primary","child":"go_label","action":{"event":{"name":"send_rpe","context":{"rpe":{"@path":"/rpe"}}}}}] with dataModel {"rpe":7} (put "rpe" in root's children too).
A Button's child must be a Text with literal text: that text is what the user sees and what you receive.
Catalog:
${catalogForPrompt()}`;

const AGENT_COMPONENTS = Object.entries(CATALOG).filter(([, s]) => !s.serverOnly).map(([n]) => n);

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
      title: { type: 'string', description: 'Short label above the card, e.g. "Deload or push on?"' },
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
        components: normalizeComponents(input.components),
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
