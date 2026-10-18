# Ski Trax — GPS Telemetry & Resort Explorer

Interactive web application for visualizing, filtering, and analyzing ski GPX telemetry data across 20 ski resorts and 58 recorded sessions (2020/2021 through 2025/2026 seasons).

## Quick Start

### Option 1: Instant Launch (Zero dependencies required)
Double-click **`index.html`** in File Explorer, or run the built-in PowerShell server:
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```
To re-scan `Data_and_images/` after adding new `.gpx` files:
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1 -RebuildData
```

### Option 2: Share on Local Network (View on another PC, tablet, or phone)
Run with the `-Lan` flag (uses Python to share across all devices on your Wi-Fi):
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1 -Lan
```
Or start Python directly:
```powershell
python -m http.server 8000
```
Then open `http://<your-ip>:8000/` from the other device.

### Option 3: Vite + React + TypeScript Dev Server (if Node.js is installed)
```bash
npm install
npm run dev -- --host
```

## Key Features
- **Interactive North America Location Map**: Custom pins for all 20 visited ski resorts showing ski days, top speed, and total distance. Click any pin to smoothly fly into that mountain and inspect all detailed GPS paths.
- **Multi-Mode GPS Path Coloring**:
  - **Speed (Cool — Whistler 2024 Style)**: Deep Blue → Cyan → Emerald → Yellow → Orange → Red
  - **Speed (Warm — Park City 2022 Style)**: Purple → Crimson → Orange → Yellow → Neon Green
  - **Altitude / Elevation Gradient**: Valley Base to Summit Peak
  - **Activity (Runs vs. Chairlifts)**: Downhill runs vs. dashed uphill chairlift rides (plus a toggle to hide chairlifts completely)
  - **By Day / Session**: Distinct color per ski day
- **Base Maps & Ski Trail Overlay**: Switch between **Satellite + Labels**, **Topo Terrain**, **Clean Map**, and **Dark Alpine**, plus a toggleable **OpenSnowMap Ski Trail & Lift Overlay**.
- **Comprehensive Telemetry & Metrics**:
  - Top Speed (with 6-second rolling GPS spike smoothing + downhill slope verification and an on-map ⚡ Max Speed callout pin)
  - Total Distance & Downhill Ski Distance
  - Highest Summit Altitude & Total Vertical Descent
  - Downhill Run Counter & Speed Zone Distribution
  - Interactive **Elevation & Speed Profile Chart** synced with a live hover beacon on the map
- **Dataset Filters & Smart Deduplication**:
  - Filter by Winter Season, Region, Resort, Search query, Minimum Top Speed, and Minimum Session Distance
  - **Smart Deduplicate** toggle automatically excludes duplicate `(1).gpx` files and multi-day combined rollups so totals are never double-counted
  - **Drag & Drop GPX Import**: Drop any `.gpx` file onto the window to parse and plot it immediately
  - **Reference Maps Gallery**: View all 12 static `.png` reference maps from `Data_and_images/` inside the app and jump directly to those resorts on the live map
