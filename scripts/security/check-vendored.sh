#!/usr/bin/env bash
# The vendored Compound Security validators must match the pinned upstream
# copy byte for byte (tools/compound-security/SOURCE.md).
set -euo pipefail
cd "$(dirname "$0")/../../tools/compound-security"
sha256sum --quiet -c CHECKSUMS.sha256 && echo "✓ vendored compound-security matches CHECKSUMS.sha256 ($(wc -l < CHECKSUMS.sha256) files)"
