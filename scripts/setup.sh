#!/usr/bin/env bash
# One-time developer setup: enable versioned git hooks and install Node dependencies.
set -euo pipefail

cd "$(dirname "$0")/.."

git config core.hooksPath .githooks
chmod +x .githooks/* 2>/dev/null || true
echo "Git hooks enabled (core.hooksPath = .githooks): pushes to main are blocked."

if command -v npm >/dev/null 2>&1; then
  npm ci
else
  echo "npm not found: install Node.js 22 (see .nvmrc), then run 'npm ci'." >&2
fi

if ! command -v dotnet >/dev/null 2>&1; then
  echo "dotnet not found: install the .NET 10 SDK (see global.json)." >&2
fi
