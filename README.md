# Ski Trax — GPS Telemetry & Resort Explorer

Interactive desktop web application for visualizing, filtering, and analyzing ski GPX telemetry data across 20 ski resorts and 68 `.gpx` files (58 deduplicated sessions across the 2020/2021 through 2025/2026 seasons).

## Quick Start

### Option 1: Vite Dev Server (Recommended for development)
```bash
npm install
npm run dev
```

### Option 2: Production Build & Static Launcher (`start.ps1` / `start.bat`)
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```
To re-parse `Data_and_images/` after adding new `.gpx` files and rebuild `dist/`:
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1 -RebuildData
```
Or using npm directly:
```bash
npm run build:data
npm run build
npm run preview
```

### Unit Tests
```bash
npm test
```

## Key Features
- **2D Canvas & 3D Mountain Terrain Mode**:
  - Toggle seamlessly between fast **2D Map** (Leaflet Canvas) and **3D Terrain** (MapLibre GL JS with Terrarium DEM elevation, vertical exaggeration `1.0×` / `1.35×` / `1.8×`, and orbit/tilt camera presets).
  - Switch between **Satellite + Labels**, **Topo Terrain**, **Clean Map**, and **Dark Alpine** base maps plus a toggleable **OpenSnowMap Ski Trail & Lift Overlay**.
- **Detailed Run Breakdowns & Animated Playback**:
  - Automatic downhill run segmentation with per-run **Vertical Drop**, **Distance**, **Top Speed**, **Avg Speed**, **Avg / Max Pitch Grade**, **Slope Difficulty Badge** (Green / Blue / Black / 2× Black), and **Start Clock Time**.
  - Click any run row or shaded elevation-chart band to isolate and zoom into that single run on the 2D/3D map.
  - **Animated Track Replay** (`1× / 2× / 5× / 15×`) moves a live skier beacon across the map synced with the elapsed-time Elevation & Speed profile.
- **Career & Season Analytics Dashboard**:
  - Live aggregate KPIs (unique ski days, sessions, downhill runs, total vertical, ski distance, all-time top speed, peak altitude).
  - **Season-over-Season Bar Chart**, **Top Resorts Leaderboard**, **Terrain Pitch & Speed Zone Mix**, and clickable **Top 10 Personal Records** (Fastest, Biggest Vertical, Steepest Pitch).
- **General GPS Kinematics Filter & Filtered/Raw Toggle**:
  - Automatically removes GPS teleport/triangle glitches, isolated catch-up spikes, post-ski highway car drives, and parking-lot idle tails (applied identically to both preloaded and drag-and-dropped `.gpx` files).
  - Toggle **Show Raw Unfiltered GPS Data** in the sidebar at any time to compare cleaned vs. raw telemetry.
- **Multi-Mode GPS Path Coloring & Dataset Controls**:
  - **Speed (Cool — Whistler Style)**, **Speed (Warm — Park City Style)**, **Altitude**, **Runs vs. Lifts** (with chairlift visibility toggle), and **By Day**.
  - Filter by Winter Season, Region, Resort, Search query, Min Top Speed, Min Distance, Smart Deduplication, and Sort By (`Days`, `Vertical`, `Top Speed`, `Distance`, `Runs`, `Most Recent`).
  - **Drag & Drop GPX Import** and **Reference Maps Gallery** (`Data_and_images/` static snapshots).
