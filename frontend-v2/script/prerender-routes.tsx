// Build step: prerender the app's public routes into dist/public/<route>/index.html.
//
// Why: the site is a client-rendered app, so crawlers and AI engines that don't
// run JavaScript got the same empty shell on every URL (48 characters of text,
// canonical → homepage, homepage title). This renders each public route with
// the real page components on the server and writes a copy of the shell with:
//   - the page's own <title>, description, canonical, Open Graph and JSON-LD
//     (from its <SEO>, via react-helmet-async), replacing the homepage's;
//   - the rendered page inside <div id="root">, so the text is in the HTML.
// The browser still boots the app with createRoot, which replaces that markup.
//
// The homepage is written to index.html; the untouched shell is kept as
// app-shell.html, which nginx serves for every other app route (see
// deploy/nginx/axiomtraining.io.conf), so /history never shows homepage text.
//
// Routes: the static URLs in client/public/sitemap.xml plus "/". A route with a
// hand-written crawler page (src/content/app-pages/<x>.md, e.g. /pricing) or a
// GEO page is left to script/render-pages.tsx, which runs after this.
// Run after `vite build`:  npx tsx script/prerender-routes.tsx
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { injectPrerender } from "../client/src/lib/prerenderShell";

const root = resolve(import.meta.dirname, "..");
const repo = resolve(root, "..");
const out = resolve(root, "dist", "public");
// The plain shell: a fresh vite build's index.html, or app-shell.html when this runs again on a prerendered dist.
const shellFile = existsSync(join(out, "app-shell.html")) ? join(out, "app-shell.html") : join(out, "index.html");
if (!existsSync(shellFile)) throw new Error(`run vite build first: ${shellFile} is missing`);
const shell = readFileSync(shellFile, "utf8");

// Routes that a hand-written page owns.
const owned = new Set<string>();
const appPagesDir = resolve(repo, "src", "content", "app-pages");
if (existsSync(appPagesDir)) {
  for (const f of readdirSync(appPagesDir)) {
    const m = /^slug:\s*"?([^"\n]+)"?/m.exec(readFileSync(join(appPagesDir, f), "utf8"));
    if (m) owned.add(m[1].trim());
  }
}

const sitemap = readFileSync(resolve(root, "client", "public", "sitemap.xml"), "utf8");
const routes = ["/", ...[...sitemap.matchAll(/<loc>https:\/\/axiomtraining\.io(\/[^<]*)<\/loc>/g)].map((m) => m[1])]
  .filter((r, i, a) => a.indexOf(r) === i && !owned.has(r));

const vite = await createServer({ root, logLevel: "error", server: { middlewareMode: true, hmr: false }, appType: "custom" });
let ok = 0;
try {
  const { render } = await vite.ssrLoadModule("/client/src/prerender.tsx");
  // Keep the pristine shell for nginx's fallback; never overwrite it with a prerendered page.
  if (!/<div id="root"><\/div>/.test(shell)) throw new Error(`${shellFile} is not a plain app shell (no empty #root)`);
  if (shellFile.endsWith("index.html")) writeFileSync(join(out, "app-shell.html"), shell);
  for (const route of routes) {
    let html: string;
    try {
      const r = render(route);
      html = injectPrerender(shell, r, route);
    } catch (e) {
      console.warn(`  skip ${route}: ${(e as Error).message.split("\n")[0]}`);
      continue;
    }
    const dir = join(out, ...route.split("/").filter(Boolean));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), html);
    ok++;
  }
} finally {
  // vite.close() can hang on open handles from app modules (timers, sockets); exit instead.
  console.log(`✓ ${ok} of ${routes.length} route(s) prerendered (app-shell.html kept for the rest of the app)`);
  process.exit(ok === 0 ? 1 : 0);
}
