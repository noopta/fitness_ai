// Static content pages: src/content/geo/*.md (where Jam writes GEO pages) rendered to plain HTML at build time
// (lib/staticPages.tsx, script/render-pages.tsx) and served by nginx.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { parsePage, renderPage, renderBody, withSitemapUrls, anchor, slugFromFile, isPageFile, renderShellPage, SITE_URL, COMPARE, pageStoreUrl } from '@/lib/staticPages';
import { SiteFooter, LEARN_LINKS, COMPARE_LINKS } from '@/components/landing/SiteFooter';

const PAGE = `---
title: "Test \\"page\\" <b>"
description: "A & B"
slug: /how-axiom-works
last_checked: 2026-11-29
---

# Heading

Intro with an [internal link](/pricing) and an [external one](https://example.com/x).

## Sources and notes

| A | B |
|---|---|
| 1 | 2 |

<script>alert(1)</script>
`;

describe('parsePage', () => {
  it('reads front matter and the body', () => {
    const p = parsePage(PAGE);
    expect(p.meta).toMatchObject({ title: 'Test "page" <b>', description: 'A & B', slug: '/how-axiom-works', last_checked: '2026-11-29' });
    expect(p.body).toMatch(/^\n# Heading/);
  });
  it('a page without front matter (as Jam may write one) gets title, description and slug derived', () => {
    const p = parsePage('# Best protein timing for lifters\n\nEat **30–40 g** of protein within a few hours of training. See [ISSN](https://example.com).\n\n## More\n', 'Protein Timing for Lifters.md');
    expect(p.meta).toMatchObject({ title: 'Best protein timing for lifters', slug: '/protein-timing-for-lifters' });
    expect(p.meta.description).toBe('Eat 30–40 g of protein within a few hours of training. See ISSN.');
    const dated = parsePage('---\ndate: 2026-12-01T10:00:00Z\n---\n# T\n\nIntro.', 'dated-page.md');
    expect(dated.meta.last_checked).toBe('2026-12-01');
    const long = parsePage(`# T\n\n${'word '.repeat(60)}`, 'long-page.md');
    expect(long.meta.description.length).toBeLessThanOrEqual(161);
    expect(long.meta.description.endsWith('…')).toBe(true);
  });
  it('isPageFile skips READMEs and _drafts', () => {
    expect(['how-axiom-works.md', 'README.md', 'readme.markdown', '_draft.md', 'notes.txt'].filter(isPageFile)).toEqual(['how-axiom-works.md']);
  });
  it('a bare slug (as Jam writes it) publishes under /blog/', () => {
    const p = parsePage('---\ntitle: "Axiom vs Fitbod"\ndescription: "x"\nslug: "axiom-vs-fitbod"\n---\nBody', 'axiom-vs-fitbod.md');
    expect(p.meta.slug).toBe('/blog/axiom-vs-fitbod');
    expect(() => parsePage('---\ntitle: x\ndescription: y\nslug: "../etc"\n---\n')).toThrow(/slug/);
  });

  it('slugFromFile makes a clean path', () => {
    expect(slugFromFile('src/content/geo/How Axiom Works!.md')).toBe('/how-axiom-works');
  });
  it('refuses pages that would publish wrong', () => {
    expect(() => parsePage('no heading, nothing', 'x.md')).toThrow(/no title/);
    expect(() => parsePage('---\ntitle: x\ndescription: y\n---\nbody', '!!!.md')).toThrow(/slug/);
    expect(() => parsePage('---\ntitle: x\ndescription: y\nslug: ../etc\n---\n')).toThrow(/slug/);
    expect(() => parsePage('---\ntitle: x\ndescription: y\nslug: //evil.com\n---\n')).toThrow(/slug/);
    expect(() => parsePage('---\ntitle: x\ndescription: y\nslug: /ok\nlast_checked: yesterday\n---\n')).toThrow(/last_checked/);
  });
});

describe('renderPage', () => {
  const html = renderPage(parsePage(PAGE));
  it('is a complete document with escaped meta, canonical URL and article data', () => {
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('<title>Test &quot;page&quot; &lt;b&gt;</title>');
    expect(html).toContain('<meta name="description" content="A &amp; B">');
    expect(html).toContain(`<link rel="canonical" href="${SITE_URL}/how-axiom-works">`);
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]);
    expect(ld).toMatchObject({ '@type': 'Article', dateModified: '2026-11-29', url: `${SITE_URL}/how-axiom-works` });
  });
  it('runs no JavaScript: the only script tag is the JSON-LD data block, and raw HTML in Markdown is not rendered', () => {
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toContain('alert(1)</script>');
  });
  it('gives headings anchors, wraps tables for scrolling, marks external links', () => {
    expect(html).toContain('<h2 id="sources-and-notes">');
    expect(html).toContain('<div class="table"><table>');
    expect(html).toContain('<a href="/pricing">internal link</a>');
    expect(html).toContain('<a href="https://example.com/x" rel="noopener">');
  });
  it('links home, the reference pages and sign-up', () => {
    for (const href of ['/', '/how-axiom-works', '/nutrition-profiling', '/pricing', 'https://apps.apple.com/app/id6761032954']) expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain('href="/register"');
  });
  it('counts App Store clicks per page, with and without the Apple campaign token', () => {
    expect(html).toContain('ping="/c/app-store?p=how-axiom-works"');
    expect(pageStoreUrl('/blog/axiom-vs-fitbod', '')).toBe('https://apps.apple.com/app/id6761032954');
    const ct = new URL(pageStoreUrl('/blog/best-ai-strength-training-apps-2026', '123')).searchParams.get('ct')!;
    expect(ct).toBe('web-blog-best-ai-strength-training-apps-');
    expect(ct.length).toBeLessThanOrEqual(40);
  });
  it('anchor() matches GitHub-style ids', () => {
    expect(anchor('How long does it take to set up an AI strength program?')).toBe('how-long-does-it-take-to-set-up-an-ai-strength-program');
    expect(renderBody('## Step 1: the 3-minute lift diagnostic')).toContain('id="step-1-the-3-minute-lift-diagnostic"');
  });
});

describe('withSitemapUrls', () => {
  const xml = `<?xml version="1.0"?>\n<urlset>\n  <url><loc>${SITE_URL}/</loc></url>\n</urlset>\n`;
  it('adds each page once', () => {
    const once = withSitemapUrls(xml, [{ title: 't', description: 'd', slug: '/how-axiom-works', last_checked: '2026-11-29' }]);
    expect(once).toContain(`<loc>${SITE_URL}/how-axiom-works</loc>`);
    expect(once).toContain('<lastmod>2026-11-29</lastmod>');
    expect(withSitemapUrls(once, [{ title: 't', description: 'd', slug: '/how-axiom-works' }])).toBe(once);
  });
  it('refuses a sitemap it cannot extend', () => {
    expect(() => withSitemapUrls('<nope/>', [{ title: 't', description: 'd', slug: '/x' }])).toThrow(/urlset/);
  });
});

describe('the published pages (src/content/geo)', () => {
  const dir = resolve(__dirname, '../../../../src/content/geo');
  const files = readdirSync(dir).filter(isPageFile);
  const pages = files.map((f) => parsePage(readFileSync(join(dir, f), 'utf8'), f));
  const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
  const staticSlugs = new Set(pages.map((p) => p.meta.slug));
  it('includes the three reference pages, each with a unique slug and a last-checked date', () => {
    expect([...staticSlugs].sort()).toEqual(expect.arrayContaining(['/blog/best-ai-strength-training-apps-2026', '/how-axiom-works', '/nutrition-profiling']));
    expect(staticSlugs.size).toBe(pages.length);
    for (const p of pages) expect(p.meta.last_checked, p.meta.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('every internal link goes to a real route or another static page', () => {
    for (const p of pages) {
      for (const [, href] of p.body.matchAll(/\]\((\/[^)#\s]*)/g)) {
        const path = href.replace(/\?.*$/, '');
        const ok = staticSlugs.has(path) || path === '/' || app.includes(`path="${path}"`) || (path.startsWith('/blog') && app.includes('path="/blog'));
        expect(ok, `${p.meta.slug} links to ${path}`).toBe(true);
      }
    }
  });
  it('no page takes over an app route (the build would skip it)', () => {
    const routes = new Set([...app.matchAll(/path="(\/[^":]*)"/g)].map((m) => m[1]));
    for (const s of staticSlugs) expect(routes.has(s), s).toBe(false);
  });
  it('every page renders', () => {
    for (const p of pages) expect(renderPage(p)).toContain(`<link rel="canonical" href="${SITE_URL}${p.meta.slug}">`);
  });
});

describe('homepage links to the reference pages', () => {
  it('the footer links them with plain anchors (a full page load reaches nginx, not the app router)', () => {
    render(<SiteFooter />);
    for (const l of LEARN_LINKS) {
      const a = screen.getByTestId(l.testId);
      expect(a.tagName).toBe('A');
      expect(a.getAttribute('href')).toBe(l.href);
    }
  });
  it('every page links the comparison pages (app footer and static pages)', () => {
    render(<SiteFooter />);
    const nav = screen.getByTestId('footer-compare');
    for (const l of COMPARE_LINKS) expect(nav.querySelector(`a[href="${l.href}"]`)).not.toBeNull();
    const html = renderPage(parsePage('# Test page\n\nBody text.', 'test-page.md'));
    for (const l of COMPARE) expect(html).toContain(`href="${l.href}"`);
  });
  it('the no-JavaScript homepage links them too', () => {
    const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
    for (const l of LEARN_LINKS) expect(html).toContain(`href="${l.href}"`);
  });
});

describe('renderShellPage (app routes such as /pricing, for crawlers)', () => {
  const shell = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
  const page = parsePage('---\ntitle: "Axiom Pricing: Free & Pro"\ndescription: "Free, or Pro at $12.99 a month."\nslug: /pricing\n---\n# Axiom pricing\n\n| | Free | Pro |\n|---|---|---|\n| Price | $0 | $12.99 |\n', 'pricing.md');
  const html = renderShellPage(shell, page);

  it("gives the page its own head instead of the homepage's", () => {
    expect(html).toContain('<title>Axiom Pricing: Free &amp; Pro</title>');
    expect(html).toContain('<meta name="description" content="Free, or Pro at $12.99 a month." />');
    expect(html).toContain('<link rel="canonical" href="https://axiomtraining.io/pricing" />');
    expect(html).toContain('<meta property="og:url" content="https://axiomtraining.io/pricing" />');
    expect(html).not.toContain('<title>Axiom — AI Strength Coach');
  });

  it('puts the page content in #root as served, drops the homepage fallback, keeps the app scripts', () => {
    const root = html.slice(html.indexOf('<div id="root">'), html.indexOf('</main></div>'));
    expect(root).toContain('<h1 id="axiom-pricing">Axiom pricing</h1>');
    expect(root).toContain('<table>');
    expect(html).not.toContain('<noscript>');
    expect(html).not.toMatch(/bench press, squat, or deadlift is stuck/);
    expect(html).not.toContain('"FAQPage"');
    expect(html).toContain('"@type":"WebPage"');
    const scripts = (s: string) => (s.match(/<script[^>]*src="[^"]+"/g) ?? []).join('|');
    expect(scripts(html)).toBe(scripts(shell));
  });

  it('refuses a shell it cannot fill rather than shipping the homepage head', () => {
    expect(() => renderShellPage('<html><head></head><body></body></html>', page)).toThrow(/app shell has no/);
  });

  it('the real pricing page parses and is an app route', () => {
    const p = parsePage(readFileSync(resolve(__dirname, '../../../../src/content/app-pages/pricing.md'), 'utf8'), 'pricing.md');
    expect(p.meta.slug).toBe('/pricing');
    expect(p.meta.description.length).toBeLessThanOrEqual(160);
    expect(readFileSync(resolve(__dirname, '../App.tsx'), 'utf8')).toContain('path="/pricing"');
  });
});
