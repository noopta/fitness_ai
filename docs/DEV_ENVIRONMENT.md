# Dev environment

A second copy of the API runs on the same EC2 box as prod, for testing web and
mobile changes against realistic data without touching real users.

| | Prod | Dev |
|---|---|---|
| Branch (Entire) | `main` | `dev` |
| API | `https://api.airthreads.ai/api` (and `:4009/api`) | `https://api.airthreads.ai/dev/api` |
| Service | `fitness-ai.service`, port 3051 | `fitness-ai-dev.service`, port 3052 |
| Checkout | `/home/ubuntu/fitness_ai_repo` | `/srv/axiom-dev`, owned by the `axiom-dev` user (`/home/ubuntu/axiom-dev` is the deploy user's copy that runs `deploy.sh`) |
| Env file | `backend/.env` | `backend/.env.development` |
| Database | `backend/prisma/dev.db` (real) | `backend/prisma/dev-sandbox.db` (scrubbed copy) |
| Background jobs, email, push | on | **off** (`APP_ENV=development`) |

Responses from dev carry the header `X-Axiom-Env: development`.

## What dev can't do

`APP_ENV=development` turns off every scheduler (payouts, digests, sweeps,
reminders) and stops email and push at the sender. The dev env file has no
Stripe, Twilio, SendGrid, Telegram or app-store keys, no API keys or tokens
unless named on purpose (below), and fresh signing keys, so a dev login token
is rejected by prod. The sandbox database has no real emails, names,
passwords, push tokens, payment ids, join codes or claim links, and nothing
trainers wrote about their clients and prospects (names, injuries, notes);
users' own training, nutrition and chat data are kept. See `backend/src/config/runtime.ts` and
`backend/scripts/env/policy.mjs`.

The dev API is capped (1.1 GB, 768 MB heap, 60% of one CPU, lowest priority) so it can't
starve prod.

## Dev runs as its own user

The dev API and its builds run as `axiom-dev`, a system user with no login and
no sudo, from `/srv/axiom-dev`. The systemd unit has `ProtectHome=yes`, so dev
code can't read prod's `.env` or database under `/home/ubuntu`. Deploys
(`deploy.sh deploy-dev`, driven by `/etc/axiom/deploy.conf`) work like this:
the deploy user, who holds the Entire login, fetches `dev` into
`/srv/axiom-dev-mirror.git`; `axiom-dev` builds from that mirror and never
holds Entire credentials; then the deploy user restarts the service. Dev's
Google workload-identity config (no key) is copied into the checkout.
Set up once with `sudo bash scripts/dev-user-setup.sh` (done 2026-11-29).
To undo: delete `/etc/systemd/system/fitness-ai-dev.service.d/user.conf` and
`/etc/axiom/deploy.conf`, `systemctl daemon-reload`, restart the service.

## Sessions on a shared host

Dev is served from the same host as prod (`api.airthreads.ai/dev`), so it uses
its own session cookie: `liftoff_jwt_dev`, path `/dev`, Secure + SameSite=None
(`AUTH_COOKIE_NAME`, `AUTH_COOKIE_PATH`, `COOKIE_SECURE`; see
`backend/src/config/authCookie.ts`). A dev login can't overwrite prod's
`liftoff_jwt`, and the localhost web preview can sign in to the remote dev API.

nginx also strips every other cookie from requests to `/dev/`, so prod's
session cookie never reaches dev code or its logs. In the live
`/etc/nginx/sites-enabled/fitness-ai`, the `location ^~ /dev/` block has
`proxy_set_header Cookie $axiom_dev_cookie;`, and `conf.d/axiom-dev-cookie.conf`
defines the map:

```nginx
map $http_cookie $axiom_dev_cookie {
    default "";
    "~(?:^|;\s*)(?<axiomdevjwt>liftoff_jwt_dev=[^;]+)" $axiomdevjwt;
}
```

The dev env has no media bucket (`GCP_MEDIA_BUCKET` is blank), so photo
storage is off there. The scrubbed copy's media keys point nowhere real.

## Log in

One account exists with a password: `dev@axiom.local`. The password is in
`~/.config/axiom-dev/dev-login` on the box only; never put it in the repo or docs.
The dev login is not an admin (dev's `ADMIN_EMAILS` is empty): the dev API is
publicly reachable, so admin routes stay closed there. It has 8 weeks of mock
history: a 4-day split with a deload week, meals most days, weigh-ins and
sleep check-ins (`backend/scripts/dev-db/seed-dev-login.mjs`, rerun on every
refresh). Every real account in the copy has no password; use the dev login.

## Preview the web app against dev

```bash
cd frontend-v2 && npm run dev:client   # vite dev → .env.development → dev API
```
Open the forwarded port in VS Code (Ports tab). `npm run build` (what Replit
publishes) uses `.env.production` and always points at prod.

## Preview the mobile app against dev

```bash
cd mobileAlt && npx expo start --tunnel   # .env.development → dev API
```
Development builds (`eas build --profile development`) and the `dev` OTA
channel also point at dev; production and preview profiles point at prod.
`node mobileAlt/scripts/check-api-base.js` (in CI) fails if any lane drifts.
Don't bundle on the EC2 box (Metro OOMs it); `expo start` is fine.

## Deploy to dev

Merge or push to `dev` on Entire. After CI passes, Depot runs
`scripts/deploy.sh deploy-dev <sha>`: fetch, check the env file is a
development one, `npm ci`, sync the sandbox schema (`prisma db push`, dev
only), build, restart. By hand on the box:

```bash
bash /home/ubuntu/axiom-dev/scripts/deploy.sh deploy-dev
```

### Running dev as its own user

Dev-branch code is reviewed less than `main`. Two things keep it away from
prod's secrets:

1. **Reviewed merges only.** `dev` accepts only server-side merges
   (`scripts/entire-cicd-setup.sh`).
2. **Its own user.** `sudo bash scripts/dev-user-setup.sh` creates an
   unprivileged `axiom-dev` user and moves the checkout to `/srv/axiom-dev`.
   The service then runs as that user with `ProtectHome`. It also writes
   `/etc/axiom/deploy.conf`, after which `deploy-dev` runs the fetch, `npm ci`,
   prisma and the build as that user. Only the restart runs as the deploy user.
   Until that's run, dev builds as `ubuntu`, the same user as prod.

## Refresh the dev data

```bash
bash /home/ubuntu/axiom-dev/backend/scripts/dev-db/refresh.sh   # writes to /srv/axiom-dev (from deploy.conf), keeps axiom-dev as owner
```
Takes an online copy of prod (read-only), applies `scrub-rules.sql`, checks
`verify.sql` plus a sweep for any real email address left in any table,
and re-creates the dev login. Then it stops the dev API, which runs SQLite in
WAL mode, clears the old journal, swaps the file in, installs the new login
and starts the dev API again. If anything is left, it refuses and keeps both
the old copy and the password that works with it.

## Env files

`backend/.env.example` lists every variable the code reads and what dev does
with it. It is generated: `node backend/scripts/env/gen-example.mjs`. A test
fails when the code reads a variable it doesn't list. Rebuild the dev env file
from prod's with:

```bash
cd /home/ubuntu/axiom-dev/backend && node scripts/env/make-dev-env.mjs /home/ubuntu/fitness_ai_repo/backend/.env .env.development
```

API keys and tokens (Anthropic, OpenAI, OpenRouter, USDA, YouTube…) come out
blank by default. Copying one lets dev spend that provider's budget as prod
and send it the scrubbed dev data, so name each one on purpose:

```bash
node scripts/env/make-dev-env.mjs <prod .env> .env.development --allow-prod-keys ANTHROPIC_API_KEY,OPENAI_API_KEY
```

The AI coach on dev needs at least `ANTHROPIC_API_KEY`. Secrets, signing keys
and messaging or payment tokens are refused even when named.

## A second EC2 box

The box's IAM role (`axiom-ec2-vertex`) can't launch instances, so dev runs
here for now. Moving it means: launch a small instance, clone from Entire into
`/home/ubuntu/axiom-dev`, copy `.env.development` and the sandbox db, install
`fitness-ai-dev.service`, and point the nginx `/dev/` location at it.
