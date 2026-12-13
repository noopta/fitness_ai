#!/usr/bin/env python3
"""Submit axiomtraining.io URLs to IndexNow (Bing, Yandex, Seznam, Naver...; Bing feeds ChatGPT and Copilot search).
The key file is frontend-v2/client/public/<key>.txt (served at the site root). No account needed.
Usage: indexnow.py            # every URL in the live sitemap
       indexnow.py URL [URL]  # specific URLs
"""
import glob, json, os, re, sys, urllib.error, urllib.request
HOST = "axiomtraining.io"
here = os.path.dirname(os.path.abspath(__file__))
keyfile = next(f for f in glob.glob(os.path.join(here, "..", "..", "frontend-v2", "client", "public", "*.txt")) if re.fullmatch(r"[0-9a-f]{32}\.txt", os.path.basename(f)))
KEY = open(keyfile).read().strip()
urls = sys.argv[1:] or re.findall(r"<loc>([^<]+)</loc>", urllib.request.urlopen(urllib.request.Request(f"https://{HOST}/sitemap.xml", headers={"User-Agent": "axiom-indexnow/1.0"}), timeout=30).read().decode())
body = {"host": HOST, "key": KEY, "keyLocation": f"https://{HOST}/{KEY}.txt", "urlList": urls[:10000]}
req = urllib.request.Request("https://api.indexnow.org/indexnow", data=json.dumps(body).encode(), method="POST", headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "axiom-indexnow/1.0"})
try:
    with urllib.request.urlopen(req, timeout=60) as r:
        print("IndexNow", r.status, f"{len(urls)} URLs")
except urllib.error.HTTPError as e:
    print("IndexNow", e.code, e.read().decode()[:300])
