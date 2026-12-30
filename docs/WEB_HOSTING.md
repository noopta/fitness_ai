# Web app hosting (axiomtraining.io)

`frontend-v2` is a static build. It is served by nginx on the EC2 box, behind
Cloudflare's proxy, instead of Replit's static deploy.

```
visitor ──https──▶ Cloudflare (proxy, cache, TLS) ──https──▶ nginx on EC2 ──▶ /var/www/axiomtraining/current
                                                    (origin certificate; Cloudflare addresses only)
```

`api.airthreads.ai` is a separate site in nginx (`sites-enabled/fitness-ai`). Nothing here changes it.

## Pieces

| What | Where |
|---|---|
| Site config | `deploy/nginx/axiomtraining.io.conf` → `/etc/nginx/sites-available/axiomtraining.io`, enabled as `sites-enabled/zz-axiomtraining.io` |
| Security headers | `deploy/nginx/axiomtraining-headers.conf` (the set Replit served from `frontend-v2/vercel.json`) |
| Cloudflare addresses | `/etc/nginx/conf.d/cloudflare-origin.conf` (http level: only defines `$axiom_from_cloudflare`) and `/etc/nginx/snippets/cloudflare-realip.conf` (trusts `CF-Connecting-IP`; included by this site's server blocks only, never the API's), both generated from cloudflare.com/ips |
| Origin certificate | `/etc/ssl/axiomtraining/origin.{pem,key}` |
| Build checkout | `/home/ubuntu/axiom-web`, a worktree of the prod repo with its own `frontend-v2/node_modules` |
| Releases | `/var/www/axiomtraining/releases/<sha>`, and `current` is a symlink to one of them. `shared/assets` pools the hashed assets of every kept good release (hard links) |
| 3D exercise data | `/var/www/axiomtraining/shared/assets/exercise-3d/<commit>` (about 300 MB), put there by `scripts/exercise-3d-data.sh` |

The `zz-` prefix matters. nginx makes the first site it loads the default for
requests that name no known host. The name keeps the API's file first.

## Content pages (GEO)

`src/content/geo/*.md` (where Jam writes GEO pages) is rendered at build time
into plain HTML at `/<slug>`: no JavaScript, in the sitemap, linked from the
homepage footer. Format and rules: `src/content/geo/README.md`. A page that
can't publish is skipped with a warning, never failing the deploy.

### App pages for crawlers

React routes (`/pricing`, the calculators, the fix and comparison pages) reach
a crawler that doesn't run JavaScript as the app shell, whose head and
`<noscript>` text are the homepage's. For a route that should be cited on its
own, add `src/content/app-pages/<name>.md` (same format, `slug:` an app route).
The build writes `<route>/index.html`: the shell with that page's title,
description, canonical and social tags, and its content in the `<noscript>`
block. Visitors still get the React page (same scripts). `/pricing` is the first.

Short URLs people guess for the reference articles (`/apple-watch`,
`/best-ai-strength-training`, …) 301 to the real pages in
`deploy/nginx/axiomtraining.io.conf`.

## 3D exercise demos

The app and the web app show lifts in 3D with TalktoFit 3D Exercises (MIT). The
data is about 300 MB, so it is not in this repo or in the build.

- `scripts/exercise-3d-data.sh` fetches the exact commit named by `DEMO_COMMIT` in `packages/agent-ui-core/src/exerciseDemoCatalog.ts`, keeps only data files, and moves it into place in one step. `deploy-web` runs it every time; with the data there it does nothing. If it fails the deploy carries on, and people get the video instead.
- `/exercise-demo.html` is the page the phone app opens in a WebView. The web app draws the same thing itself.
- Which of our exercise names map to which demo: `packages/agent-ui-core/src/exerciseDemo.ts`. Names are matched exactly or through its reviewed list, never by similarity.
- To move to a newer version: clone the library at the new commit, read what changed in its player and data, run `node packages/agent-ui-core/scripts/gen-exercise-demos.mjs <clone>/data/catalog.json <commit>`, copy its player into `frontend-v2/client/src/exercise-demo/player/`, and run the tests. The old commit's folder can go a day after the deploy: only pages opened before it still use it.
- Licence notices are in `frontend-v2/client/public/licenses.txt`, linked from Account in the app.

## Serving rules

- App routes (`/blog/...`, `/fix/...`, `/login`) return a pre-rendered page if the build wrote one, else the app shell (`index.html`, `no-cache`).
- `/assets/*` files are cached for a year as `immutable`, since their names change with their content. A chunk the live build no longer has is served from `shared/assets`, so tabs opened before a deploy keep working.
- Dotfiles (the release's `.axiom-*` deploy markers included) return 404; `/.well-known/` is the exception.
- Any missing path with a file extension returns **404**, never the shell.
- `sitemap.xml` and `robots.txt` are sent with their proper content types.
- `www.` redirects to the apex. Plain http redirects to https.
- Only Cloudflare's addresses and the box itself may connect; anything else gets 403. The real client address comes from `CF-Connecting-IP`.

## Deploy

A merge to `main` on GitHub runs the Deploy workflow (`.github/workflows/deploy.yml`), which calls `deploy-web <sha>` after the backend deploy, fetching from GitHub (`DEPLOY_REMOTE=origin`). By hand:

```bash
bash scripts/deploy.sh deploy-web          # build main's head and release it
WEB_FORCE=1 bash scripts/deploy.sh deploy-web   # rebuild even if the web code didn't change
bash scripts/deploy.sh web-rollback        # point `current` at the previous release
bash scripts/web-smoke.sh                  # check every serving rule through nginx on the box
```

`deploy-web` does the following:
1. Fetches `main` (from `$DEPLOY_REMOTE`, default `entire`; GitHub Actions passes `origin`) and refuses a stale commit.
2. Skips the build when `frontend-v2/` and `packages/` are unchanged since the live release.
3. Runs `npm ci` only when the lockfile changed.
4. Runs `vite build` at low priority with a 2 GB heap cap.
5. Copies `dist/public` into a new release folder and switches `current` in one rename.
6. Checks that nginx serves the new script. If it doesn't, it switches back.

It keeps five releases. Over SSH only `deploy-web <sha>` is accepted, the same as for `deploy` and `deploy-dev`.

## One-time setup

```bash
bash scripts/web-host-setup.sh            # needs sudo; re-runnable
bash scripts/web-host-setup.sh --ips-only # refresh Cloudflare's address list
```

nginx is reloaded only after `nginx -t` passes. If the test fails, the script puts the old files back.

## Cutover from Replit

1. The nameservers point at Cloudflare. Every record matches Porkbun's: `smtp.google.com` MX, SPF for Google and SendGrid, and the Google, Replit and Facebook verifications.
2. In Cloudflare, SSL/TLS → Origin Server → create a certificate for `axiomtraining.io, *.axiomtraining.io`. Put it on the box as `/etc/ssl/axiomtraining/origin.pem` and the key as `origin.key` (chmod 600), then run `sudo nginx -t && sudo systemctl reload nginx`. Set the SSL/TLS mode to **Full (strict)**. Until then the box has a 30-day self-signed placeholder, which needs mode **Full**.
3. Run `bash scripts/web-smoke.sh`. Everything should be `ok`.
4. Point `axiomtraining.io` (A record, `34.200.102.155`) at the box with the proxy on, and `www` as a proxied CNAME to `axiomtraining.io`. Replace Porkbun's `www` URL-forward record: it doesn't work behind Cloudflare.
5. Run `ADDR=public bash scripts/web-smoke.sh`, then try a login, the blog and a calculator.
6. To roll back, point the A record back at Replit (`34.111.179.208`), proxy off.

Cloudflare cache: cache everything under `/assets/*`. HTML revalidates on every request, so deploys show at once.
