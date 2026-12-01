#!/bin/bash
# One clean `claude -p` per prompt, from an empty temp dir (no project memory or CLAUDE.md).
cd "$(dirname "$0")"
grep -E '^\| [pb][0-9]+ ' prompts.md | while IFS='|' read -r _ id prompt _rest; do
  id=$(echo $id); prompt=$(echo "$prompt" | sed 's/^ *//;s/ *$//')
  out="answers/claude/$id.md"; [ -s "$out" ] && continue
  tmp=$(mktemp -d)
  ( cd "$tmp" && timeout 400 nice -n 10 claude -p "$prompt

Answer as you would for a user asking this. Search the web if you would normally. End with the URLs you used." \
      --allowedTools "WebSearch,WebFetch" < /dev/null ) > "$out.tmp" 2> "logs/$id.err"
  if [ -s "$out.tmp" ]; then mv "$out.tmp" "$out"; echo "done $id"; else rm -f "$out.tmp"; echo "FAIL $id"; fi
  rm -rf "$tmp"
done
echo ALL_DONE
