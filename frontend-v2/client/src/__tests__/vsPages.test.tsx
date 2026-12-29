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
