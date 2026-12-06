#!/usr/bin/env python3
"""Weekly growth report (AEO + ASO + app funnel), sent to the founder's Telegram.

Sources (read-only):
  - nginx access logs for axiomtraining.io: AI crawler visits, visits referred by
    AI assistants and search engines, most-crawled pages
  - PostHog (HogQL API): web store-badge clicks, app opens -> sign-up funnel,
    "How did you hear about Axiom?" answers, rating asks
  - the production SQLite DB: new accounts, paying Pro
Usage: weekly_report.py [--days 7] [--dry-run]
Cron (box): 0 13 * * 1  python3 /home/ubuntu/fitness_ai_repo/aeo/scripts/weekly_report.py
"""
import argparse, collections, glob, gzip, json, re, sqlite3, time, urllib.request
from datetime import datetime, timedelta, timezone

REPO = "/home/ubuntu/fitness_ai_repo"
LOGS = "/var/log/nginx/axiomtraining.access.log*"
BOTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot", "PerplexityBot",
        "Perplexity-User", "Google-Extended", "Googlebot", "bingbot", "Applebot", "Amazonbot", "DuckAssistBot", "meta-externalagent"]
AI_REF = {"chatgpt.com": "ChatGPT", "chat.openai.com": "ChatGPT", "perplexity.ai": "Perplexity", "claude.ai": "Claude",
          "gemini.google.com": "Gemini", "copilot.microsoft.com": "Copilot"}
SEARCH_REF = {"google.": "Google", "bing.com": "Bing", "duckduckgo.com": "DuckDuckGo"}
LINE = re.compile(r'^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+)[^"]*" (\d{3}) \S+ "([^"]*)" "([^"]*)"')


def env(path):
    out = {}
    try:
        for l in open(path):
            if "=" in l and not l.lstrip().startswith("#"):
                k, v = l.split("=", 1)
                out[k.strip()] = v.split(" #")[0].strip().strip('"')
    except FileNotFoundError:
        pass
    return out


def nginx(since):
    bots, ai, search, pages = collections.Counter(), collections.Counter(), collections.Counter(), collections.Counter()
    seen = set()
    for f in sorted(glob.glob(LOGS)):
        op = gzip.open if f.endswith(".gz") else open
        with op(f, "rt", errors="replace") as fh:
            for line in fh:
                m = LINE.match(line)
                if not m:
                    continue
                ts = datetime.strptime(m.group(2).split()[0], "%d/%b/%Y:%H:%M:%S").replace(tzinfo=timezone.utc)
                if ts < since:
                    continue
                path, status, ref, ua = m.group(4), m.group(5), m.group(6), m.group(7)
                bot = next((b for b in BOTS if b.lower() in ua.lower()), None)
                if bot:
                    bots[bot] += 1
                    if status == "200" and not path.startswith(("/assets", "/robots", "/sitemap")):
                        pages[path.split("?")[0]] += 1
                    continue
                # Count page loads only: each page also pulls ~10 assets carrying the same referrer.
                if re.search(r"\.(js|css|png|jpe?g|webp|svg|ico|woff2?|json|txt|xml|map)$", path.split("?")[0]) or path.startswith("/api/"):
                    continue
                # Real visitors only: a 200 page, once per IP per day (scanners fake Google referrers and hammer /).
                if status != "200" or ".php" in path or "cgi-bin" in path:
                    continue
                key = (m.group(1), ts.date())
                if key in seen:
                    continue
                seen.add(key)
                if "utm_source=chatgpt.com" in path:
                    ai["ChatGPT"] += 1
                    continue
                for dom, name in AI_REF.items():
                    if dom in ref:
                        ai[name] += 1
                for dom, name in SEARCH_REF.items():
                    if dom in ref and "axiomtraining" not in ref:
                        search[name] += 1
    return bots, ai, search, pages


def hogql(key, q):
    req = urllib.request.Request("https://us.posthog.com/api/projects/381498/query/", method="POST",
                                 data=json.dumps({"query": {"kind": "HogQLQuery", "query": q}}).encode(),
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r).get("results", [])


def posthog(key, days):
    if not key:
        return None
    w = f"timestamp > now() - interval {days} day"
    ev = dict(hogql(key, f"""select event, count(distinct person_id) from events where {w} and event in
        ('Application Opened','auth_screen_shown','register','login','rating_ask_shown','rating_ask_accepted','cta_clicked','acquisition_source')
        group by event"""))
    src = hogql(key, f"select properties.source, count() from events where {w} and event='acquisition_source' group by 1 order by 2 desc")
    web = hogql(key, f"select properties.placement, count() from events where {w} and event='cta_clicked' group by 1 order by 2 desc limit 6")
    return ev, src, web


def db(days):
    con = sqlite3.connect(f"file:{REPO}/backend/prisma/dev.db?mode=ro", uri=True)
    cut = int((time.time() - days * 86400) * 1000)
    new = con.execute("select count(*) from User where createdAt > ?", (cut,)).fetchone()[0]
    paying = con.execute("select count(*) from User where tier='pro' and (appleOriginalTransactionId is not null or stripeSubStatus in ('active','trialing'))").fetchone()[0]
    return new, paying


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    since = datetime.now(timezone.utc) - timedelta(days=a.days)
    be = env(f"{REPO}/backend/.env")
    bots, ai, search, pages = nginx(since)
    ph = posthog(be.get("POSTHOG_PERSONAL_API_KEY", ""), a.days)
    new, paying = db(a.days)

    L = [f"📈 Axiom weekly growth ({since:%b %d} – {datetime.now(timezone.utc):%b %d})", ""]
    L.append("AI search (server logs)")
    L.append("• AI crawler visits: " + (", ".join(f"{k} {v}" for k, v in bots.most_common(6)) or "none"))
    L.append("• Visits from AI assistants: " + (", ".join(f"{k} {v}" for k, v in ai.most_common()) or "0"))
    L.append("• Visits from search: " + (", ".join(f"{k} {v}" for k, v in search.most_common()) or "0"))
    if pages:
        L.append("• Most-crawled pages: " + ", ".join(p for p, _ in pages.most_common(5)))
    L.append("")
    if ph:
        ev, src, web = ph
        L.append("App funnel (PostHog, distinct people)")
        L.append(f"• Opened app {ev.get('Application Opened', 0)} → sign-up screen {ev.get('auth_screen_shown', 0)} → registered {ev.get('register', 0)} (logins {ev.get('login', 0)})")
        L.append(f"• Rating asks {ev.get('rating_ask_shown', 0)}, went to rate {ev.get('rating_ask_accepted', 0)}")
        L.append("• How they heard: " + (", ".join(f"{s} {n}" for s, n in src) or "no answers yet"))
        L.append("• Website App Store clicks: " + (", ".join(f"{p} {n}" for p, n in web) or "0"))
        L.append("")
    L.append(f"Accounts: {new} new this week · {paying} paying Pro")
    L.append("App Store numbers (impressions, page views, downloads): App Store Connect → Analytics.")
    msg = "\n".join(L)
    print(msg)
    if a.dry_run:
        return
    tg = env("/home/ubuntu/claude-telegram-bridge/.env")
    token, chats = tg.get("TELEGRAM_TOKEN"), [c for c in tg.get("ALLOWED_CHAT_IDS", "").split(",") if c.strip()]
    for c in chats[:1]:
        req = urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage", method="POST",
                                     data=json.dumps({"chat_id": c.strip(), "text": msg}).encode(), headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=30).read()


if __name__ == "__main__":
    main()
