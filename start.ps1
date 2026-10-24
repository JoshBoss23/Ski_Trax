param(
  [int]$Port = 8000,
  [switch]$RebuildData,
  [switch]$Lan
)

$ErrorActionPreference = "Stop"
$repoRoot = $PSScriptRoot

if ($RebuildData -or !(Test-Path (Join-Path $repoRoot "public\data\preloaded-tracks.js"))) {
  Write-Host "Rebuilding GPX dataset index from Data_and_images..." -ForegroundColor Cyan
  & (Join-Path $repoRoot "scripts\build-tracks-data.ps1")
}

$localIps = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceAlias -notmatch 'Loopback' -and $_.IPAddress -notmatch '^169\.254\.' }).IPAddress
$primaryIp = if ($localIps) { $localIps[0] } else { "127.0.0.1" }

if ($Lan) {
  $hasPython = [bool](Get-Command python -ErrorAction SilentlyContinue)
  Write-Host "==========================================================" -ForegroundColor Green
  Write-Host " Ski Trax GPS Explorer - LAN Sharing Mode" -ForegroundColor Green
  Write-Host "   Local URL:    http://localhost:$Port/" -ForegroundColor Cyan
  Write-Host "   Network URL:  http://${primaryIp}:$Port/ (Use this on other PC)" -ForegroundColor Yellow
  Write-Host " Press Ctrl+C to stop the server." -ForegroundColor Gray
  Write-Host "==========================================================" -ForegroundColor Green

  Start-Process "http://localhost:$Port/"

  if ($hasPython) {
    python -m http.server $Port -d $repoRoot
    exit 0
  } else {
    Write-Warning "Python not found in PATH. Falling back to PowerShell HTTP listener."
  }
}

$url = "http://localhost:$Port/"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)
$listener.Start()

Write-Host "==========================================================" -ForegroundColor Green
Write-Host " Ski Trax GPS Explorer running at $url" -ForegroundColor Green
Write-Host " To share on your local Wi-Fi, run: .\start.ps1 -Lan" -ForegroundColor Yellow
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

    $filePath = Join-Path $repoRoot ($relPath -replace '/', '\')
    if (Test-Path $filePath -PathType Leaf) {
      $ext = [System.IO.Path]::GetExtension($filePath).ToLowerInvariant()
      $res.ContentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
      $bytes = [System.IO.File]::ReadAllBytes($filePath)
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
