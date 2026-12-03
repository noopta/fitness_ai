// Build step: src/content/geo/*.md (repo root; Jam writes GEO pages there)
// → dist/public/<slug>/index.html, and their URLs added to dist/public/sitemap.xml.
// Run after `vite build`:  npx tsx script/render-pages.tsx
// A page that can't be published (no title, a bad slug, a slug another page or
// an app route already uses) is skipped with a warning: one bad file never
// blocks a deploy, and a content page never shadows an app page.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parsePage, renderPage, renderShellPage, withSitemapUrls, isPageFile, type Page } from '../client/src/lib/staticPages';

const root = resolve(import.meta.dirname, '..');
const repo = resolve(root, '..');
const dirs = [resolve(repo, 'src', 'content', 'geo'), resolve(repo, 'content', 'pages')];   // the second is the old location
const out = resolve(root, 'dist', 'public');
if (!existsSync(join(out, 'index.html'))) throw new Error(`run vite build first: ${out}/index.html is missing`);

// App routes a content page may not take over (static paths in App.tsx).
const app = readFileSync(resolve(root, 'client', 'src', 'App.tsx'), 'utf8');
const appRoutes = new Set([...app.matchAll(/path="(\/[^":]*)"/g)].map((m) => m[1]));

const pages: Page[] = [];
const taken = new Set<string>();
for (const dir of dirs) {
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter(isPageFile).sort()) {   // README.md and _drafts are notes, not pages
    let p: Page;
    try { p = parsePage(readFileSync(join(dir, f), 'utf8'), f); }
    catch (e) { console.warn(`  skip ${f}: ${(e as Error).message}`); continue; }
    if (taken.has(p.meta.slug)) { console.warn(`  skip ${f}: ${p.meta.slug} is already used by another page`); continue; }
    if (appRoutes.has(p.meta.slug) || p.meta.slug === '/') { console.warn(`  skip ${f}: ${p.meta.slug} is an app page`); continue; }
    taken.add(p.meta.slug);
    pages.push(p);
  }
}
for (const p of pages) {
  const dir = join(out, ...p.meta.slug.split('/').filter(Boolean));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), renderPage(p));
  console.log(`  page ${p.meta.slug}`);
}
// App pages (src/content/app-pages/*.md): crawler content for React routes such
// as /pricing, written into a copy of the app shell at <route>/index.html. nginx
// serves that file first, so crawlers get the page's own head and text and
// visitors still get the app. The slug must be one of App.tsx's static routes.
const appDir = resolve(repo, 'src', 'content', 'app-pages');
// The plain shell: index.html is the prerendered homepage once prerender-routes.tsx has run.
const shell = readFileSync(join(out, existsSync(join(out, 'app-shell.html')) ? 'app-shell.html' : 'index.html'), 'utf8');
let appPages = 0;
if (existsSync(appDir)) {
  for (const f of readdirSync(appDir).filter(isPageFile).sort()) {
    let p: Page;
    try { p = parsePage(readFileSync(join(appDir, f), 'utf8'), f); }
    catch (e) { console.warn(`  skip ${f}: ${(e as Error).message}`); continue; }
    if (!appRoutes.has(p.meta.slug) || p.meta.slug === '/') { console.warn(`  skip ${f}: ${p.meta.slug} is not an app route`); continue; }
    if (taken.has(p.meta.slug)) { console.warn(`  skip ${f}: ${p.meta.slug} is already used by another page`); continue; }
    let html: string;
    try { html = renderShellPage(shell, p); }
    catch (e) { console.warn(`  skip ${f}: ${(e as Error).message}`); continue; }
    taken.add(p.meta.slug);
    const dir = join(out, ...p.meta.slug.split('/').filter(Boolean));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), html);
    console.log(`  app page ${p.meta.slug}`);
    appPages++;
  }
}
const sitemap = join(out, 'sitemap.xml');
if (pages.length && existsSync(sitemap)) writeFileSync(sitemap, withSitemapUrls(readFileSync(sitemap, 'utf8'), pages.map((p) => p.meta)));
console.log(`✓ ${pages.length} static page(s) and ${appPages} app page(s) rendered`);
