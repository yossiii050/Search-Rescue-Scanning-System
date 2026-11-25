#!/usr/bin/env bash
# PostToolUse hook: format the file Claude just edited.
#   C#                              -> dotnet format
#   TS/JS/JSON/MD/YAML (and CSS)    -> Prettier (respects .prettierignore)
# Never fails the tool call: a missing formatter is skipped silently.

input="$(cat)"
file="$(printf '%s' "$input" | node -e '
  let s = "";
  process.stdin.on("data", (d) => (s += d));
  process.stdin.on("end", () => {
    try { process.stdout.write(JSON.parse(s).tool_input?.file_path ?? ""); } catch { }
  });
' 2>/dev/null)"

[ -n "$file" ] && [ -f "$file" ] || exit 0

cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}" || exit 0

case "$file" in
  *.cs)
    if command -v dotnet >/dev/null 2>&1; then
      dotnet format whitespace . --folder --include "$file" >/dev/null 2>&1 || true
    fi
    ;;
  *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs | *.json | *.md | *.yml | *.yaml | *.css)
    if [ -x node_modules/.bin/prettier ]; then
      node_modules/.bin/prettier --write --log-level silent "$file" >/dev/null 2>&1 || true
    fi
    ;;
esac

exit 0
