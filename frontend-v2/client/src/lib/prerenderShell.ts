// Puts one prerendered route into a copy of the app shell (script/prerender-routes.tsx).
// Pure string work, so it is unit-tested without a build (__tests__/prerenderShell.test.ts).

export const SITE = "https://axiomtraining.io";

export interface RenderedRoute {
  html: string;
  /** react-helmet-async's <title> tag. */
  title: string;
  /** react-helmet-async's meta, link and script tags. */
  head: string;
}

const ORG_LD = `<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${SITE}/#organization`,
  name: "Axiom",
  url: SITE,
  logo: { "@type": "ImageObject", url: `${SITE}/axiom-logo.png` },
  sameAs: ["https://www.instagram.com/axiomtraining", "https://apps.apple.com/app/id6761032954"],
})}</script>`;

/**
 * Split React 19 server output into head tags and body markup. With React 19,
 * <title>, <meta> and <link> rendered anywhere (react-helmet-async 3 does this)
 * come out inline; JSON-LD scripts stay where <SEO> put them. All of them belong
 * in <head>. Image preload hints are dropped (the browser app sets its own).
 */
export function splitHead(markup: string): RenderedRoute {
  const tags: string[] = [];
  let title = "";
  const html = markup
    .replace(/<title[^>]*>[\s\S]*?<\/title>/g, (t) => { if (!title) title = t; return ""; })
    .replace(/<script type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/g, (t) => { tags.push(t); return ""; })
    .replace(/<meta\b[^>]*\/?>/g, (t) => { tags.push(t); return ""; })
    .replace(/<link\b[^>]*\/?>/g, (t) => { if (!/rel="preload"/.test(t)) tags.push(t); return ""; });
  return { html, title, head: tags.join("\n") };
}

/** Visible text of an HTML fragment, roughly: tags, scripts and styles removed. */
export function textOf(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The shell with this route's head and markup. Throws when the route rendered
 * no real content or no title, so a broken page keeps the plain shell instead
 * of shipping an empty or mislabeled one.
 */
export function injectPrerender(shell: string, r: RenderedRoute, route: string, minText = 200): string {
  if (!/<title[^>]*>[^<]+<\/title>/.test(r.title)) throw new Error("rendered no <title>");
  if (textOf(r.html).length < minText) throw new Error(`rendered only ${textOf(r.html).length} characters of text`);
  if (!/<div id="root"><\/div>/.test(shell)) throw new Error('app shell has no empty <div id="root">');
  const home = route === "/";

  let out = shell
    // The shell's own (homepage) head tags give way to the route's.
    .replace(/[ \t]*<title>[\s\S]*?<\/title>\s*\n?/, "")
    .replace(/[ \t]*<meta name="description"[^>]*>\s*\n?/g, "")
    .replace(/[ \t]*<link rel="canonical"[^>]*>\s*\n?/g, "")
    .replace(/[ \t]*<meta property="og:[^"]*"[^>]*>\s*\n?/g, "")
    .replace(/[ \t]*<meta name="twitter:[^"]*"[^>]*>\s*\n?/g, "");
  // The shell's JSON-LD and <noscript> fallback describe the homepage as it was
  // written into index.html; the rendered page brings its own (the homepage too).
  out = out
    .replace(/[ \t]*<!-- JSON-LD Structured Data -->\s*\n?/, "")
    .replace(/[ \t]*<script type="application\/ld\+json">[\s\S]*?<\/script>\s*\n?/g, "")
    .replace(/[ \t]*<!-- Crawler fallback[^>]*-->\s*\n?/, "")
    .replace(/<noscript>[\s\S]*?<\/noscript>\s*\n?/, "");
  const canonical = /rel="canonical"/.test(r.head) ? "" : `<link rel="canonical" href="${SITE}${home ? "/" : route}" />\n`;
  const org = /"@type":\s*"Organization"/.test(r.head) ? "" : ORG_LD + "\n";
  const head = `${r.title}\n${r.head}\n${canonical}${org}`;
  out = out.replace("</head>", () => `${head}</head>`);
  return out.replace('<div id="root"></div>', () => `<div id="root">${r.html}</div>`);
}
