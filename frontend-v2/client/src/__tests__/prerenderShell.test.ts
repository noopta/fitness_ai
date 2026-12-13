import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { injectPrerender, splitHead, textOf } from "@/lib/prerenderShell";

const shell = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const body = `<main><h1>Axiom vs. Fitbod</h1><p>${"Fitbod generates workouts; Axiom diagnoses why a lift is stuck. ".repeat(6)}</p></main>`;
// What react-helmet-async 3 + React 19 renderToString produce: head tags inline, first.
const markup =
  `<link rel="preload" as="image" href="/axiom-icon.png"/><title>Axiom vs. Fitbod | Axiom</title>` +
  `<meta name="description" content="Which is better?"/><link rel="canonical" href="https://axiomtraining.io/vs/fitbod"/>` +
  `<meta property="og:title" content="Axiom vs. Fitbod | Axiom"/>` +
  body +
  `<script type="application/ld+json">{"@type":"FAQPage"}</script>`;

describe("splitHead", () => {
  it("lifts title, meta, canonical and JSON-LD out of the markup and drops preload hints", () => {
    const r = splitHead(markup);
    expect(r.title).toBe("<title>Axiom vs. Fitbod | Axiom</title>");
    expect(r.head).toContain('<meta name="description" content="Which is better?"/>');
    expect(r.head).toContain('rel="canonical"');
    expect(r.head).toContain('{"@type":"FAQPage"}');
    expect(r.head).not.toContain("preload");
    expect(r.html).toBe(body);
  });
});

describe("injectPrerender", () => {
  const page = injectPrerender(shell, splitHead(markup), "/vs/fitbod");

  it("swaps the homepage head for the route's own", () => {
    expect(page.match(/<title/g)).toHaveLength(1);
    expect(page).toContain("<title>Axiom vs. Fitbod | Axiom</title>");
    expect(page.match(/rel="canonical"/g)).toHaveLength(1);
    expect(page).toContain('href="https://axiomtraining.io/vs/fitbod"');
    expect(page).not.toContain("AI Strength Coach &amp; Lift Diagnostic Tool</title>");
    expect(page.match(/<meta name="description"/g)).toHaveLength(1);
  });

  it("puts the rendered page in #root, drops the homepage fallback and FAQ, keeps the app scripts", () => {
    expect(page).toContain(`<div id="root">${body}</div>`);
    expect(page).not.toContain("<noscript>");
    expect(page).not.toContain("Why is my bench press not improving?");
    expect(page).toContain('"@type":"Organization"');
    const scripts = (s: string) => (s.match(/<script[^>]*src="[^"]+"/g) ?? []).join("|");
    expect(scripts(page)).toBe(scripts(shell));
  });

  it("uses the page's own JSON-LD on / too, and adds the organization only once", () => {
    const withOrg = markup.replace("</script>", "</script><script type=\"application/ld+json\">{\"@type\":\"Organization\"}</script>");
    const home = injectPrerender(shell, splitHead(withOrg), "/");
    expect(home).toContain('{"@type":"FAQPage"}');
    expect(home).not.toContain("<noscript>");
    expect(home.match(/"@type":\s*"Organization"/g)).toHaveLength(1);
    expect(home).toContain('<link rel="canonical" href="https://axiomtraining.io/vs/fitbod"/>');
  });

  it("adds a canonical when the page set none", () => {
    const r = splitHead(markup.replace(/<link rel="canonical"[^>]*>/, ""));
    expect(injectPrerender(shell, r, "/fix/squat-stuck")).toContain('<link rel="canonical" href="https://axiomtraining.io/fix/squat-stuck" />');
  });

  it("refuses pages with no title or almost no text, so a broken render keeps the plain shell", () => {
    expect(() => injectPrerender(shell, { html: body, title: "", head: "" }, "/x")).toThrow(/no <title>/);
    expect(() => injectPrerender(shell, { html: "<div>Loading</div>", title: "<title>T</title>", head: "" }, "/x")).toThrow(/characters of text/);
  });

  it("textOf ignores tags and scripts", () => {
    expect(textOf("<p>Hi <b>there</b></p><script>var x</script>")).toBe("Hi there");
  });
});

describe("App Store links", () => {
  it("the app shell and every static page carry the Smart App Banner", async () => {
    expect(shell).toContain('<meta name="apple-itunes-app" content="app-id=6761032954" />');
    const { renderPage, parsePage } = await import("@/lib/staticPages");
    expect(renderPage(parsePage("# Test page\n\nBody text.", "test-page.md"))).toContain('name="apple-itunes-app"');
  });
  it("appStoreUrl stays plain until a provider token is configured", async () => {
    const { appStoreUrl, APP_STORE_URL, APP_STORE_PT } = await import("@/lib/appLinks");
    if (!APP_STORE_PT) expect(appStoreUrl("web-hero")).toBe(APP_STORE_URL);
    else expect(appStoreUrl("web-hero")).toMatch(/\?pt=.+&ct=web-hero&mt=8$/);
  });
});
