param(
  [int]$Port = 8000,
  [switch]$RebuildData,
  [switch]$Lan
)

$ErrorActionPreference = "Stop"
$repoRoot = [System.IO.Path]::GetFullPath($PSScriptRoot)
$distDir = [System.IO.Path]::GetFullPath((Join-Path $repoRoot "dist"))
$imagesDir = [System.IO.Path]::GetFullPath((Join-Path $repoRoot "Data_and_images"))
$indexJson = Join-Path $repoRoot "public\data\tracks-index.json"

Push-Location $repoRoot
try {
  if (!(Test-Path (Join-Path $repoRoot "node_modules"))) {
    Write-Host "Installing npm dependencies..." -ForegroundColor Cyan
    npm install
  }

  if ($RebuildData -or !(Test-Path $indexJson)) {
    Write-Host "Rebuilding GPX dataset index from Data_and_images..." -ForegroundColor Cyan
    npm run build:data
    Write-Host "Rebuilding production bundle..." -ForegroundColor Cyan
    npm run build
  } elseif (!(Test-Path (Join-Path $distDir "index.html"))) {
    Write-Host "Building production bundle into dist/..." -ForegroundColor Cyan
    npm run build
  }
} finally {
  Pop-Location
}

# Detect primary outbound LAN IPv4 address using default route interface
$primaryIp = "127.0.0.1"
try {
  $defaultRoute = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Sort-Object RouteMetric, InterfaceMetric |
    Select-Object -First 1
  if ($defaultRoute) {
    $ipObj = Get-NetIPAddress -InterfaceIndex $defaultRoute.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notmatch '^169\.254\.' -and $_.IPAddress -ne '127.0.0.1' } |
      Select-Object -First 1
    if ($ipObj) { $primaryIp = $ipObj.IPAddress }
  }
} catch {
  $fallbackIps = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.InterfaceAlias -notmatch 'Loopback|WSL|vEthernet|Docker' -and $_.IPAddress -notmatch '^169\.254\.' }).IPAddress
  if ($fallbackIps) { $primaryIp = $fallbackIps[0] }
}

if ($Lan) {
  $hasPython = [bool](Get-Command python -ErrorAction SilentlyContinue)
  Write-Host "==========================================================" -ForegroundColor Green
  Write-Host " Ski Trax GPS Explorer - LAN Sharing Mode" -ForegroundColor Green
  Write-Host "   Local URL:    http://localhost:$Port/" -ForegroundColor Cyan
  Write-Host "   Network URL:  http://${primaryIp}:$Port/" -ForegroundColor Yellow
  Write-Host " Press Ctrl+C to stop the server." -ForegroundColor Gray
  Write-Host "==========================================================" -ForegroundColor Green

  Start-Process "http://localhost:$Port/"

  if ($hasPython) {
    $pyScript = @"
import http.server, os, posixpath, socketserver, urllib.parse

DIST_DIR = os.path.abspath(r'$distDir')
IMAGES_DIR = os.path.abspath(r'$imagesDir')

class SkiTraxHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        clean = urllib.parse.unquote(path.split('?', 1)[0].split('#', 1)[0])
        parts = [p for p in posixpath.normpath(clean).split('/') if p and p not in ('.', '..')]
        if parts and parts[0] == 'Data_and_images':
            candidate = os.path.abspath(os.path.join(IMAGES_DIR, *parts[1:]))
            if candidate == IMAGES_DIR or candidate.startswith(IMAGES_DIR + os.sep):
                return candidate
            return os.path.join(IMAGES_DIR, '__forbidden__')
        candidate = os.path.abspath(os.path.join(DIST_DIR, *parts))
        if candidate == DIST_DIR or candidate.startswith(DIST_DIR + os.sep):
            return candidate
        return os.path.join(DIST_DIR, '__forbidden__')

with socketserver.TCPServer(('0.0.0.0', $Port), SkiTraxHandler) as httpd:
    httpd.serve_forever()
"@
    python -c $pyScript
    exit 0
  } else {
    Write-Warning "Python not found in PATH. Falling back to localhost PowerShell HTTP listener."
  }
}

$url = "http://localhost:$Port/"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)
$listener.Start()

Write-Host "==========================================================" -ForegroundColor Green
Write-Host " Ski Trax GPS Explorer running at $url" -ForegroundColor Green
Write-Host " Press Ctrl+C to stop the server." -ForegroundColor Gray
Write-Host "==========================================================" -ForegroundColor Green

Start-Process $url

$mimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".svg"  = "image/svg+xml"
  ".gpx"  = "application/gpx+xml; charset=utf-8"
}

try {
  while ($listener.IsListening) {
    $context = $listener.GetContext()
    $req = $context.Request
    $res = $context.Response

    $relPath = [System.Uri]::UnescapeDataString($req.Url.LocalPath.TrimStart('/'))
    if ([string]::IsNullOrEmpty($relPath)) {
      $relPath = "index.html"
    }

    $normalizedRel = $relPath -replace '/', '\'
    if ($normalizedRel -like "Data_and_images\*") {
      $subRel = $normalizedRel.Substring("Data_and_images\".Length)
      $baseRoot = $imagesDir
      $candidate = [System.IO.Path]::GetFullPath((Join-Path $imagesDir $subRel))
    } else {
      $baseRoot = $distDir
      $candidate = [System.IO.Path]::GetFullPath((Join-Path $distDir $normalizedRel))
    }

    $basePrefix = $baseRoot.TrimEnd('\') + '\'
    if (-not ($candidate.Equals($baseRoot, [System.StringComparison]::OrdinalIgnoreCase) -or $candidate.StartsWith($basePrefix, [System.StringComparison]::OrdinalIgnoreCase))) {
      $res.StatusCode = 403
      $res.OutputStream.Close()
      continue
    }

    if (Test-Path $candidate -PathType Leaf) {
      $ext = [System.IO.Path]::GetExtension($candidate).ToLowerInvariant()
      $res.ContentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
      $bytes = [System.IO.File]::ReadAllBytes($candidate)
      $res.ContentLength64 = $bytes.Length
      $res.StatusCode = 200
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $res.StatusCode = 404
    }
    $res.OutputStream.Close()
  }
} finally {
  $listener.Stop()
}
