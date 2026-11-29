// Build step: content/pages/*.md (repo root) → dist/public/<slug>/index.html,
// and their URLs added to dist/public/sitemap.xml. Run after `vite build`:
//   npx tsx script/render-pages.tsx
// Fails the build on any page that can't be parsed, so a broken page never ships.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parsePage, renderPage, withSitemapUrls } from '../client/src/lib/staticPages';

const root = resolve(import.meta.dirname, '..');
const contentDir = resolve(root, '..', 'content', 'pages');
const out = resolve(root, 'dist', 'public');

if (!existsSync(join(out, 'index.html'))) throw new Error(`run vite build first: ${out}/index.html is missing`);
const files = existsSync(contentDir) ? readdirSync(contentDir).filter((f) => f.endsWith('.md')).sort() : [];
const pages = files.map((f) => parsePage(readFileSync(join(contentDir, f), 'utf8'), f));

const slugs = new Set<string>();
for (const p of pages) {
  if (slugs.has(p.meta.slug)) throw new Error(`two pages use ${p.meta.slug}`);
  slugs.add(p.meta.slug);
  const dir = join(out, ...p.meta.slug.split('/').filter(Boolean));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), renderPage(p));
  console.log(`  page ${p.meta.slug}`);
}
const sitemap = join(out, 'sitemap.xml');
if (pages.length && existsSync(sitemap)) writeFileSync(sitemap, withSitemapUrls(readFileSync(sitemap, 'utf8'), pages.map((p) => p.meta)));
console.log(`✓ ${pages.length} static page(s) rendered`);
