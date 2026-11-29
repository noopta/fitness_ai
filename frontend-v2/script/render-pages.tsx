// Build step: src/content/geo/*.md (repo root; Jam writes GEO pages there)
// → dist/public/<slug>/index.html, and their URLs added to dist/public/sitemap.xml.
// Run after `vite build`:  npx tsx script/render-pages.tsx
// A page that can't be published (no title, a bad slug, a slug another page or
// an app route already uses) is skipped with a warning: one bad file never
// blocks a deploy, and a content page never shadows an app page.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parsePage, renderPage, withSitemapUrls, isPageFile, type Page } from '../client/src/lib/staticPages';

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
const sitemap = join(out, 'sitemap.xml');
if (pages.length && existsSync(sitemap)) writeFileSync(sitemap, withSitemapUrls(readFileSync(sitemap, 'utf8'), pages.map((p) => p.meta)));
console.log(`✓ ${pages.length} static page(s) rendered`);
