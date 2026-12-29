/** @jsxRuntime automatic */
/** @jsxImportSource react */
// Static content pages (src/content/geo/*.md at the repo root, where Jam
// writes GEO pages), rendered at
// build time into plain HTML: no JavaScript, readable by crawlers and AI
// engines as served. nginx serves <slug>/index.html before falling back to
// the app (deploy/nginx/axiomtraining.io.conf), so these pages never boot React.
//
// Used by script/render-pages.tsx (build) and tested in
// __tests__/staticPages.test.tsx.
import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export const SITE_URL = 'https://axiomtraining.io';
/** Static pages are plain HTML (no app bundle), so the store link is repeated here, not imported from lib/appLinks. */
const STORE_BASE = 'https://apps.apple.com/app/id6761032954';
/** Campaign-tagged with the page's own slug once VITE_APPSTORE_PT is set at build time; see lib/appLinks.ts. */
const STORE_PT = (typeof process !== 'undefined' ? process.env?.VITE_APPSTORE_PT ?? '' : '').trim();
/** "/blog/axiom-vs-fitbod" → "blog-axiom-vs-fitbod": which page a click or download came from. */
export const pagePlacement = (slug: string): string => slug.replace(/^\/+/, '').replace(/[^a-z0-9_-]+/g, '-').slice(0, 60);
/** Apple keeps at most 40 characters of ct. */
export const pageStoreUrl = (slug: string, pt = STORE_PT): string => (pt ? `${STORE_BASE}?pt=${encodeURIComponent(pt)}&ct=${`web-${pagePlacement(slug)}`.slice(0, 40)}&mt=8` : STORE_BASE);
/** Apple's Smart App Banner: an "Open / Get" bar for iPhone Safari visitors. */
export const SMART_BANNER = '<meta name="apple-itunes-app" content="app-id=6761032954" />';

export interface PageMeta { title: string; description: string; slug: string; last_checked?: string }
export interface Page { meta: PageMeta; body: string }

/** A page file: Markdown, not a README, not a `_draft`. The renderer and the tests use this one rule. */
export function isPageFile(name: string): boolean {
  return /\.(md|markdown)$/i.test(name) && !/^readme\./i.test(name) && !name.startsWith('_');
}

/** File name → URL path: lower-case words joined by dashes. */
export function slugFromFile(file: string): string {
  const base = file.replace(/^.*[\\/]/, '').replace(/\.(md|markdown)$/i, '');
  return '/' + base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
const plain = (md: string) => md.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`>#|]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Front matter (a small YAML subset: `key: "value"` lines) and the Markdown body.
 * Anything missing is derived, so a page written without front matter (as Jam
 * may write into src/content/geo) still publishes: title from the first `# `
 * heading, description from the first paragraph, slug from the file name.
 */
export function parsePage(src: string, file = 'page'): Page {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(src);
  const meta: Record<string, string> = {};
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
      if (!kv) continue;
      let v = kv[2].trim();
      if (/^".*"$/.test(v)) v = v.slice(1, -1).replace(/\\"/g, '"');
      else if (/^'.*'$/.test(v)) v = v.slice(1, -1);
      meta[kv[1]] = v;
    }
  }
  const body = m ? m[2] : src;
  if (!meta.title) { const h = /^#\s+(.+)$/m.exec(body); if (h) meta.title = plain(h[1]); }
  if (!meta.description) {
    const para = body.split(/\r?\n\s*\r?\n/).map((b) => b.trim()).find((b) => b && !/^(#|\||---|- |\* |\d+\.|>|```)/.test(b));
    if (para) { const d = plain(para); meta.description = d.length > 160 ? `${d.slice(0, 157).replace(/\s+\S*$/, '')}…` : d; }
  }
  // Jam writes a bare slug ("axiom-vs-fitbod") and publishes it under /blog/.
  if (meta.slug && !meta.slug.startsWith('/')) meta.slug = `/blog/${meta.slug}`;
  if (!meta.slug) meta.slug = slugFromFile(file);
  if (meta.date && !meta.last_checked && /^\d{4}-\d{2}-\d{2}/.test(meta.date)) meta.last_checked = meta.date.slice(0, 10);
  for (const k of ['title', 'description', 'slug'] as const) if (!meta[k]) throw new Error(`${file}: no ${k} (add front matter or a "# Title" and an opening paragraph)`);
  if (!/^\/[a-z0-9][a-z0-9/-]*[a-z0-9]$/.test(meta.slug) || meta.slug.includes('//')) throw new Error(`${file}: slug must look like /some/path`);
  if (meta.last_checked && !/^\d{4}-\d{2}-\d{2}$/.test(meta.last_checked)) throw new Error(`${file}: last_checked must be YYYY-MM-DD`);
  return { meta: meta as unknown as PageMeta, body };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const textOf = (n: ReactNode): string => Children.toArray(n).map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : isValidElement(c) ? textOf((c.props as { children?: ReactNode }).children) : '')).join('');
/** GitHub-style heading anchors, so `[Sources](#sources)` works. */
export const anchor = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');

function Heading({ level, children }: { level: 1 | 2 | 3 | 4; children?: ReactNode }) {
  const Tag = `h${level}` as const;
  return <Tag id={anchor(textOf(children))}>{children}</Tag>;
}

/** Markdown → HTML. Raw HTML in the Markdown is not rendered (react-markdown's default). */
export function renderBody(md: string): string {
  return renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
      h1: ({ children }) => <Heading level={1}>{children}</Heading>,
      h2: ({ children }) => <Heading level={2}>{children}</Heading>,
      h3: ({ children }) => <Heading level={3}>{children}</Heading>,
      h4: ({ children }) => <Heading level={4}>{children}</Heading>,
      a: ({ href, children }) => {
        const external = !!href && /^https?:\/\//.test(href) && !href.startsWith(SITE_URL);
        return <a href={href} {...(external ? { rel: 'noopener' } : {})}>{children}</a>;
      },
      table: ({ children }) => <div className="table"><table>{children}</table></div>,
    }}>{md}</ReactMarkdown>,
  );
}

const CSS = `
:root{--ink:#09090b;--muted:#52525b;--faint:#71717a;--line:#e4e4e7;--soft:#f4f4f5;--crimson:#A51C30}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:#fff;line-height:1.65;font-size:17px}
a{color:var(--crimson);text-underline-offset:2px}a:hover{color:#7d1524}
header.site,footer.site{border-bottom:1px solid var(--line)}footer.site{border-top:1px solid var(--line);border-bottom:0;margin-top:64px}
.wrap{max-width:760px;margin:0 auto;padding:0 20px}
header.site .wrap{display:flex;align-items:center;gap:20px;min-height:60px;flex-wrap:wrap}
header.site .brand{font-weight:800;font-size:19px;letter-spacing:-.02em;color:var(--ink);text-decoration:none;margin-right:auto}
header.site nav{display:flex;gap:18px;flex-wrap:wrap;font-size:15px}header.site nav a{color:var(--muted);text-decoration:none}header.site nav a:hover{color:var(--ink)}
header.site .cta{background:var(--ink);color:#fff;text-decoration:none;padding:8px 16px;border-radius:999px;font-weight:600;font-size:15px}
main{padding:40px 0 8px}
h1{font-size:clamp(30px,5vw,42px);line-height:1.12;letter-spacing:-.03em;margin:0 0 18px}
h2{font-size:26px;line-height:1.25;letter-spacing:-.02em;margin:48px 0 12px;scroll-margin-top:16px}
h3{font-size:20px;margin:32px 0 8px}
p,ul,ol{margin:0 0 16px}li{margin:4px 0}
hr{border:0;border-top:1px solid var(--line);margin:40px 0}
blockquote{margin:20px 0;padding:14px 18px;background:var(--soft);border-radius:14px;color:var(--muted)}blockquote p{margin:0}
em{color:var(--faint)}
.table{overflow-x:auto;margin:20px 0 24px;border:1px solid var(--line);border-radius:14px}
table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.45}
th,td{text-align:left;vertical-align:top;padding:10px 12px;border-bottom:1px solid var(--line)}tr:last-child td{border-bottom:0}
th{background:var(--soft);font-weight:600}
.meta{color:var(--faint);font-size:14px;margin:0 0 24px}
footer.site .wrap{padding:28px 20px;font-size:14px;color:var(--faint);display:flex;gap:18px;flex-wrap:wrap}footer.site a{color:var(--muted)}
`;

export interface NavLink { href: string; label: string }
export const NAV: NavLink[] = [
  { href: '/how-axiom-works', label: 'How it works' },
  { href: '/nutrition-profiling', label: 'Nutrition profiling' },
  { href: '/blog', label: 'Blog' },
  { href: '/pricing', label: 'Pricing' },
];

/** Comparison pages, in every static page's footer (the app's footer has the same list). */
export const COMPARE: NavLink[] = [
  { href: '/vs/hevy', label: 'Axiom vs Hevy' },
  { href: '/vs/strong', label: 'Axiom vs Strong' },
  { href: '/blog/axiom-vs-fitbod', label: 'Axiom vs Fitbod' },
  { href: '/vs/myfitnesspal', label: 'Axiom vs MyFitnessPal' },
  { href: '/vs/cal-ai', label: 'Axiom vs Cal AI' },
  { href: '/vs/juggernaut-ai', label: 'Axiom vs JuggernautAI' },
  { href: '/vs/boostcamp', label: 'Axiom vs Boostcamp' },
  { href: '/ai-fitness-app-prices-2026', label: 'AI fitness app prices (2026)' },
];

/** The whole HTML document for one page. */
export function renderPage(page: Page, site = SITE_URL): string {
  const { meta } = page;
  const url = `${site}${meta.slug}`;
  const ld = {
    '@context': 'https://schema.org', '@type': 'Article', headline: meta.title, description: meta.description,
    mainEntityOfPage: url, url, ...(meta.last_checked ? { dateModified: meta.last_checked } : {}),
    publisher: { '@type': 'Organization', name: 'Axiom', url: site, logo: { '@type': 'ImageObject', url: `${site}/axiom-logo.png` } },
  };
  // JSON-LD inside <script>: escape "<" so a "</script>" in text can't end it early.
  const ldJson = JSON.stringify(ld).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${SMART_BANNER}
<title>${esc(meta.title)}</title>
<meta name="description" content="${esc(meta.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(meta.title)}">
<meta property="og:description" content="${esc(meta.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${site}/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&amp;display=swap">
<script type="application/ld+json">${ldJson}</script>
<style>${CSS}</style>
</head>
<body>
<header class="site"><div class="wrap"><a class="brand" href="/">Axiom</a><nav>${NAV.map((n) => `<a href="${n.href}">${esc(n.label)}</a>`).join('')}</nav><a class="cta" href="${esc(pageStoreUrl(meta.slug))}" ping="/c/app-store?p=${pagePlacement(meta.slug)}" target="_blank" rel="noopener">Get the app</a></div></header>
<main><div class="wrap">
${meta.last_checked ? `<p class="meta">Updated ${esc(meta.last_checked)}</p>\n` : ''}${renderBody(page.body)}
</div></main>
<footer class="site"><div class="wrap"><span>© Axiom</span><a href="/">Home</a>${NAV.map((n) => `<a href="${n.href}">${esc(n.label)}</a>`).join('')}<a href="/privacy">Privacy</a><a href="/terms">Terms</a></div><div class="wrap">${COMPARE.map((n) => `<a href="${n.href}">${esc(n.label)}</a>`).join('')}</div></footer>
</body>
</html>
`;
}

/** sitemap.xml with each page's URL added once (existing entries are kept as they are). */
export function withSitemapUrls(xml: string, pages: PageMeta[], site = SITE_URL): string {
  const add = pages
    .filter((p) => !xml.includes(`<loc>${site}${p.slug}</loc>`))
    .map((p) => `  <url>\n    <loc>${site}${p.slug}</loc>\n${p.last_checked ? `    <lastmod>${p.last_checked}</lastmod>\n` : ''}    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`).join('');
  if (!add) return xml;
  if (!xml.includes('</urlset>')) throw new Error('sitemap.xml has no </urlset>');
  return xml.replace('</urlset>', `${add}</urlset>`);
}

/**
 * An app page (React, e.g. /pricing) as crawlers see it: the built app shell
 * (dist/public/index.html, scripts and all) with this page's title,
 * description, canonical and social tags, and its content in place of the
 * homepage's <noscript> fallback. Visitors still get the React page: the
 * scripts are the shell's. Without this, every app route served the homepage's
 * head and fallback text to non-JavaScript crawlers and AI answer engines.
 */
export function renderShellPage(shell: string, page: Page, site = SITE_URL): string {
  const { meta } = page;
  const url = `${site}${meta.slug}`;
  const t = esc(meta.title);
  const d = esc(meta.description);
  const swaps: Array<[RegExp, string]> = [
    [/<title>[^<]*<\/title>/, `<title>${t}</title>`],
    [/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${d}" />`],
    [/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${esc(url)}" />`],
    [/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${t}" />`],
    [/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${d}" />`],
    [/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${esc(url)}" />`],
    [/<meta name="twitter:title" content="[^"]*"\s*\/?>/, `<meta name="twitter:title" content="${t}" />`],
    [/<meta name="twitter:description" content="[^"]*"\s*\/?>/, `<meta name="twitter:description" content="${d}" />`],
    // The page's text goes inside #root, in the HTML as served: crawlers and AI
    // engines read it, and the app replaces it when it boots. The homepage's
    // fallback text and FAQ JSON-LD don't describe this page, so they go.
    [/<div id="root"><\/div>/, `<div id="root"><main style="font-family: Inter, system-ui, sans-serif; max-width: 800px; margin: 0 auto; padding: 2rem;">\n${renderBody(page.body)}\n</main></div>`],
    [/<noscript>[\s\S]*?<\/noscript>\s*/, ''],
    [/<script type="application\/ld\+json">[\s\S]*?<\/script>/, `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', name: meta.title, description: meta.description, url, publisher: { '@type': 'Organization', name: 'Axiom', url: site } })}</script>`],
  ];
  let out = shell;
  for (const [re, to] of swaps) {
    if (!re.test(out)) throw new Error(`app shell has no ${re.source.slice(0, 40)}`);
    out = out.replace(re, () => to);
  }
  return out;
}
