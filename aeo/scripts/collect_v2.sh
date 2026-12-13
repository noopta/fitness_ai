#!/bin/bash
# OpenAEO collection v2 (Dec 2026), following Jam's AEO course:
#  - clean sessions: empty temp dir, --setting-sources project (no user settings,
#    memory or CLAUDE.md), no MCP servers, only WebSearch/WebFetch
#  - captures the searches Claude runs and the pages it fetches (stream-json)
#  - 3 samples for the 10 buying questions (p11-p20), 1 for the rest
# Usage: aeo/scripts/collect_v2.sh [run-name]   (default: today's date)
# Output: aeo/runs/<run>/claude/<id>-s<n>.md, <id>-s<n>.searches.json
set -u
AEO="$(cd "$(dirname "$0")/.." && pwd)"
RUN="${1:-$(date -u +%F)}"
OUT="$AEO/runs/$RUN/claude"; mkdir -p "$OUT" "$AEO/runs/$RUN/logs"
grep -E '^\| [pb][0-9]+ ' "$AEO/prompts.md" | while IFS='|' read -r _ id prompt _rest; do
  id=$(echo $id); prompt=$(echo "$prompt" | sed 's/^ *//;s/ *$//')
  n=1; [[ "$id" =~ ^p(1[1-9]|20)$ ]] && n=3
  for s in $(seq 1 $n); do
    f="$OUT/$id-s$s"; [ -s "$f.md" ] && continue
    tmp=$(mktemp -d)
    ( cd "$tmp" && timeout 420 nice -n 10 claude -p "$prompt

Answer as you would for a user asking this. Search the web if you would normally. End with the URLs you used." \
        --output-format stream-json --verbose --setting-sources project --strict-mcp-config --mcp-config '{"mcpServers":{}}' \
        --allowedTools "WebSearch,WebFetch" < /dev/null ) > "$f.jsonl" 2> "$AEO/runs/$RUN/logs/$id-s$s.err"
    python3 - "$f" <<'PY'
import json,sys
f=sys.argv[1]; res=""; searches=[]; fetches=[]
for line in open(f+".jsonl"):
    try: e=json.loads(line)
    except: continue
    if e.get("type")=="result": res=e.get("result") or ""
    if e.get("type")=="assistant":
        for c in e.get("message",{}).get("content",[]):
            if c.get("type")=="tool_use":
                i=c.get("input",{})
                if c.get("name")=="WebSearch": searches.append(i.get("query"))
                elif c.get("name")=="WebFetch": fetches.append(i.get("url"))
if res.strip():
    open(f+".md","w").write(res)
    json.dump({"searches":searches,"fetches":fetches},open(f+".searches.json","w"),indent=1)
PY
    rm -f "$f.jsonl"; rm -rf "$tmp"
    [ -s "$f.md" ] && echo "done $id-s$s" || echo "FAIL $id-s$s"
  done
done
echo ALL_DONE
