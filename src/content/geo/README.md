# GEO pages (src/content/geo)

Each `*.md` file here becomes a plain-HTML page on axiomtraining.io: no JavaScript, readable by search engines and AI assistants as served. They're published on every web deploy from `main` (`scripts/deploy.sh deploy-web`), rendered by `frontend-v2/script/render-pages.tsx`, and added to the sitemap.

## Format

Front matter is optional; anything missing is derived.

```markdown
---
title: "Page title (also the <title>)"
description: "One sentence for search results."
slug: /url-path               # default: the file name, e.g. how-axiom-works.md → /how-axiom-works
                              # a bare slug (no leading /), as Jam writes it, goes under /blog/: axiom-vs-fitbod → /blog/axiom-vs-fitbod
last_checked: 2026-11-29      # shown as "Updated"; `date:` works too
---

# Heading

Opening paragraph (used as the description if there's none above).
```

Without front matter, the title comes from the first `# ` heading and the description from the first paragraph.

## Rules the build enforces

A page that breaks one of these is skipped with a warning; it never blocks a deploy.

- A slug can't be one an app page already uses (`/pricing`, `/login`, …) or `/`.
- Two pages can't share a slug.
- Raw HTML in the Markdown isn't rendered.
- This README and files starting with `_` aren't published.
