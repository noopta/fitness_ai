// Comparison pages: the three-way table, one Fitbod page, and store-click counting.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, within } from "@testing-library/react";
import JuggernautPage from "@/pages/vs/juggernaut-ai";
import { GetAppLink } from "@/components/landing/GetAppLink";
import { AppStoreBadge } from "@/components/landing/AppStoreBadge";
import { storeClickPing } from "@/lib/appLinks";

vi.mock("@/components/Navbar", () => ({ Navbar: () => null }));

const repo = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(repo, p), "utf8");

describe("Axiom vs JuggernautAI", () => {
  it("answers Fitbod vs JuggernautAI with all three apps in one table", () => {
    render(<JuggernautPage />);
    const s = within(screen.getByTestId("three-way"));
    expect(s.getAllByRole("columnheader").map((h) => h.textContent?.trim()).filter(Boolean)).toEqual(["Axiom", "Fitbod", "JuggernautAI"]);
    const price = s.getByText("Monthly price").closest("tr")!;
    expect(price.textContent).toContain("$12.99");
    expect(price.textContent).toContain("$15.99");
    expect(price.textContent).toContain("$34.99");
  });
});

describe("one Axiom vs Fitbod page", () => {
  it("/vs/fitbod redirects to the article, and nothing we publish still points at it", () => {
    expect(read("deploy/nginx/axiomtraining.io.conf")).toMatch(/location = \/vs\/fitbod\s+\{ return 301 \/blog\/axiom-vs-fitbod; \}/);
    for (const f of ["frontend-v2/client/public/sitemap.xml", "frontend-v2/client/public/llms.txt", "src/content/app-pages/pricing.md", "src/content/geo/fitbod-alternatives.md", "src/content/geo/how-axiom-works.md"]) {
      expect(read(f), f).not.toContain("/vs/fitbod");
    }
  });
});

describe("best AI strength training apps post", () => {
  const post = read("src/content/geo/best-ai-strength-training-apps-2026.md");
  it("never says Axiom runs on Android or the web", () => {
    const axiom = post.slice(post.indexOf("## 1. Axiom"), post.indexOf("## 2. "));
    expect(axiom).toContain("**Platforms:** iPhone. Android is coming soon.");
    expect(axiom).not.toMatch(/iOS, Android/);
  });
  it("compares the rivals people ask about, and links pages that exist", () => {
    for (const h of ["### JuggernautAI vs Alpha Progression", "### Fitbod vs JuggernautAI", "### Alpha Progression vs FitnessAI", "### Dr. Muscle vs Fitbod"]) expect(post).toContain(h);
    expect(read("src/content/geo/axiom-vs-fitnessai.md")).toContain('slug: "axiom-vs-fitnessai"');
    expect(read("src/content/geo/dr-muscle-alternatives.md")).toContain('slug: "/dr-muscle-alternatives"');
  });
});

describe("App Store click counting", () => {
  it("cleans the placement", () => {
    expect(storeClickPing("vs")).toBe("/c/app-store?p=vs");
    expect(storeClickPing("/Blog/a b?x=1")).toBe("/c/app-store?p=blog-a-b-x-1");
  });
  it("is on the App Store links and not on the Play badge", () => {
    const { container } = render(<><GetAppLink placement="vs" /><AppStoreBadge store="apple" placement="hero" /><AppStoreBadge store="google" placement="hero" href="https://play.google.com/x" comingSoon={false} /></>);
    expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("ping"))).toEqual(["/c/app-store?p=vs", "/c/app-store?p=hero", null]);
  });
});
