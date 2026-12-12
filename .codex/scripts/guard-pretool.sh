#!/usr/bin/env bash
set -euo pipefail

# Block accidental exposure of API keys or .env secrets in tool payloads
INPUT="$(cat || true)"
if echo "$INPUT" | grep -Eiq '(sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,}|OPENAI_API_KEY\s*=\s*["'\'']?sk-)'; then
  echo "BLOCKED: Potential secret or API key detected in tool input." >&2
  exit 1
fi
exit 0
