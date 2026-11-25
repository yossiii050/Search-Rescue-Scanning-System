# One-time developer setup (Windows): enable versioned git hooks and install Node dependencies.
$ErrorActionPreference = 'Stop'

Set-Location (Join-Path $PSScriptRoot '..')

git config core.hooksPath .githooks
Write-Host 'Git hooks enabled (core.hooksPath = .githooks): pushes to main are blocked.'

if (Get-Command npm -ErrorAction SilentlyContinue) {
  npm ci
} else {
  Write-Warning 'npm not found: install Node.js 22 (see .nvmrc), then run npm ci.'
}

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
  Write-Warning 'dotnet not found: install the .NET 10 SDK (see global.json).'
}
