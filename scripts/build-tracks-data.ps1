$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path "$PSScriptRoot\..").Path
Push-Location $repoRoot
try {
  if (!(Test-Path (Join-Path $repoRoot "node_modules"))) {
    Write-Host "Installing npm dependencies..." -ForegroundColor Cyan
    npm install
  }
  Write-Host "Rebuilding GPX dataset via TypeScript pipeline..." -ForegroundColor Cyan
  npm run build:data
} finally {
  Pop-Location
}
