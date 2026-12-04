import { ResortInfraData, ResortPisteWay, SkiTrackDataset } from '../types/gpx';

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export interface GeoOrigin {
  originLat: number;
  originLon: number;
  cosLat: number;
  bounds: GeoBounds;
}

export interface DemGrid {
  origin: GeoOrigin;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  widthM: number;
  depthM: number;
  cols: number;
  rows: number;
  elevationsM: Float32Array;
  minEleM: number;
  maxEleM: number;
}

export interface ResortMasks {
  size: number;
  splatData: Uint8Array; // RGBA: R=piste, G=roughness/glade, B=canopy, A=tangentAngle
  hasSatelliteCanopy: boolean;
  hasRealChm?: boolean;
}

export interface CanopyHeightMap {
  width: number;
  height: number;
  mercatorBounds: { minX: number; maxX: number; minY: number; maxY: number };
  heightScale: number;
  data: Uint8ClampedArray;
  stats?: {
    treedFraction: number;
    meanCanopyHeightM: number;
    maxCanopyHeightM: number;
    detectedCrownPeaks: number;
  };
}

export interface TreePlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  widthScale?: number;
  yaw: number;
  seed: number;
  species?: 'conifer' | 'deciduous';
}

export interface TreePlacementResult {
  nearTrees: TreePlacement[];
  farTrees: TreePlacement[];
}

export interface TreeChunk {
  id: string;
  cx: number;
  cz: number;
  minY: number;
  maxY: number;
  halfX: number;
  halfZ: number;
  trees: TreePlacement[];
}

export interface ChunkedForestResult {
  chunks: TreeChunk[];
  totalTrees: number;
  corridorTrees: number;
  midTrees: number;
  outerTrees: number;
}

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LON_EQ = 111320;
const MERC_R = 6378137;

export function latLonToMercator(lat: number, lon: number): [number, number] {
  const mx = ((lon * Math.PI) / 180) * MERC_R;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const my = Math.log(Math.tan(Math.PI / 4 + (clampedLat * Math.PI) / 360)) * MERC_R;
  return [mx, my];
}

export function mercatorToLatLon(mx: number, my: number): [number, number] {
  const lon = ((mx / MERC_R) * 180) / Math.PI;
  const lat = ((2 * Math.atan(Math.exp(my / MERC_R)) - Math.PI / 2) * 180) / Math.PI;
  return [lat, lon];
}

export function sampleCanopyHeightMap(
  chm: CanopyHeightMap,
  lat: number,
  lon: number
): { heightM: number; cover01: number; peakHeightM: number } {
  const [mx, my] = latLonToMercator(lat, lon);
  const { minX, maxX, minY, maxY } = chm.mercatorBounds;
  if (mx < minX || mx > maxX || my < minY || my > maxY) {
    return { heightM: 0, cover01: 0, peakHeightM: 0 };
  }
  const ox = Math.max(0, Math.min(chm.width - 1, Math.floor(((mx - minX) / (maxX - minX)) * chm.width)));
  const oy = Math.max(0, Math.min(chm.height - 1, Math.floor(((maxY - my) / (maxY - minY)) * chm.height)));
  const idx = (oy * chm.width + ox) * 4;
  return {
    heightM: chm.data[idx] * chm.heightScale,
    cover01: chm.data[idx + 1] / 255,
    peakHeightM: chm.data[idx + 2] * chm.heightScale
  };
}

/**
 * Forestry allometric scaling against the base 9.2 m hero conifer mesh (base crown radius ~2.85 m):
 * prevents tall 22 m+ trees from becoming unnaturally wide cones.
 */
export function computeAllometricTreeScales(
  heightM: number,
  randVal: number
): { heightScale: number; widthScale: number } {
  const BASE_TREE_H = 9.2;
  const BASE_TREE_R = 2.85;
  const clampedH = Math.max(2.2, Math.min(30, heightM));
  const heightScale = clampedH / BASE_TREE_H;
  const crownRadiusM =
    Math.max(1.28, Math.min(3.65, 0.115 * clampedH + 1.12)) * (0.88 + 0.24 * randVal);
  const widthScale = crownRadiusM / BASE_TREE_R;
  return { heightScale, widthScale };
}

export async function loadResortCanopyMap(
  resortId: string,
  signal?: AbortSignal
): Promise<CanopyHeightMap | null> {
  if (typeof document === 'undefined') return null;
  try {
    const metaResp = await fetch(`./data/canopy/${resortId}.json`, { signal });
    if (!metaResp.ok) return null;
    const ct = metaResp.headers.get('content-type') || '';
    if (ct && !ct.includes('json')) return null;
    const meta = (await metaResp.json()) as {
      width: number;
      height: number;
      mercatorBounds: { minX: number; maxX: number; minY: number; maxY: number };
      heightScale?: number;
      stats?: CanopyHeightMap['stats'];
    };
    if (!meta || !meta.width || !meta.height || !meta.mercatorBounds) return null;

    const img = await loadCorsImage(`./data/canopy/${resortId}.png`, signal);
    if (!img || signal?.aborted) return null;

    const canvas = document.createElement('canvas');
    canvas.width = meta.width;
    canvas.height = meta.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, meta.width, meta.height);
    const imgData = ctx.getImageData(0, 0, meta.width, meta.height);

    return {
      width: meta.width,
      height: meta.height,
      mercatorBounds: meta.mercatorBounds,
      heightScale: meta.heightScale ?? 0.25,
      data: imgData.data,
      stats: meta.stats
    };
  } catch {
    return null;
  }
}

const RESORT_TREELINE_M: Record<string, number> = {
  whistler: 1880,
  mammoth: 2950,
  breckenridge: 3480,
  vail: 3450,
  keystone: 3480,
  'park-city': 3050,
  snowbasin: 2900,
  heavenly: 2950,
  northstar: 2800,
  'mt-bachelor': 2250,
  hunter: 1400,
  killington: 1350,
  sugarbush: 1350,
  stratton: 1300,
  'smugglers-notch': 1300,
  'blue-mtn': 1000,
  camelback: 1000,
  'elk-mtn': 1100,
  'timberline-wv': 1400,
  'canaan-valley': 1400
};

const NORTHEAST_DECIDUOUS_RESORTS = new Set([
  'hunter',
  'killington',
  'sugarbush',
  'stratton',
  'smugglers-notch',
  'blue-mtn',
  'camelback',
  'elk-mtn',
  'timberline-wv',
  'canaan-valley'
]);

const ROCKIES_ASPEN_RESORTS = new Set([
  'vail',
  'breckenridge',
  'keystone',
  'park-city',
  'snowbasin'
]);

/**
 * Ecological deciduous probability (0..1) based on region, elevation (hardwoods dominate
 * lower/mid East Coast slopes; spruce-fir takes over near summits), and low-frequency grove noise.
 */
export function getDeciduousProbability(
  resortId: string,
  eleM: number,
  x: number,
  z: number
): number {
  let baseProb = 0;
  if (NORTHEAST_DECIDUOUS_RESORTS.has(resortId)) {
    if (eleM <= 800) {
      baseProb = 0.66;
    } else if (eleM >= 1060) {
      baseProb = 0.18;
    } else {
      const t = (eleM - 800) / (1060 - 800);
      baseProb = 0.66 - t * (0.66 - 0.18);
    }
  } else if (ROCKIES_ASPEN_RESORTS.has(resortId)) {
    if (eleM < 2750) {
      baseProb = 0.14;
    } else if (eleM < 2950) {
      baseProb = 0.14 * (1 - (eleM - 2750) / 200);
    }
  }

  if (baseProb <= 0) return 0;
  const grove =
    Math.sin(x * 0.011 + Math.cos(z * 0.009) * 1.8) * Math.cos(z * 0.013 - x * 0.006);
  return Math.max(0, Math.min(0.95, baseProb + grove * 0.24));
}

export function getResortDeciduousMix(resortId: string): number {
  if (NORTHEAST_DECIDUOUS_RESORTS.has(resortId)) return 0.58;
  if (ROCKIES_ASPEN_RESORTS.has(resortId)) return 0.08;
  return 0.0;
}

export function getResortTreelineM(resortId: string): number {
  return RESORT_TREELINE_M[resortId] ?? 2400;
}

export function createGeoOrigin(
  bounds: [[number, number], [number, number]],
  marginM = 1350
): GeoOrigin {
  const [[rawMinLat, rawMinLon], [rawMaxLat, rawMaxLon]] = bounds;
  const centerLat = (rawMinLat + rawMaxLat) * 0.5;
  const centerLon = (rawMinLon + rawMaxLon) * 0.5;
  const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));

  const dLat = marginM / METERS_PER_DEG_LAT;
  const dLon = marginM / (METERS_PER_DEG_LON_EQ * cosLat);

  return {
    originLat: centerLat,
    originLon: centerLon,
    cosLat,
    bounds: {
      minLat: rawMinLat - dLat,
      maxLat: rawMaxLat + dLat,
      minLon: rawMinLon - dLon,
      maxLon: rawMaxLon + dLon
    }
  };
}

/**
 * Right-handed ENU tangent plane: +X = East, -Z = North, +Y = Up.
 */
export function latLonToLocalXZ(origin: GeoOrigin, lat: number, lon: number): [number, number] {
  const x = (lon - origin.originLon) * METERS_PER_DEG_LON_EQ * origin.cosLat;
  const z = -(lat - origin.originLat) * METERS_PER_DEG_LAT;
  return [x, z];
}

export function localXZToLatLon(origin: GeoOrigin, x: number, z: number): [number, number] {
  const lat = origin.originLat - z / METERS_PER_DEG_LAT;
  const lon = origin.originLon + x / (METERS_PER_DEG_LON_EQ * origin.cosLat);
  return [lat, lon];
}

export function latLonToTileFloat(lat: number, lon: number, zoom: number): [number, number] {
  const n = 1 << zoom;
  const x = ((lon + 180) / 360) * n;
  const latRad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [x, y];
}

export function decodeTerrariumPixel(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export function sampleElevation(grid: DemGrid, x: number, z: number): number {
  const u = Math.max(0, Math.min(1, (x - grid.minX) / grid.widthM));
  const v = Math.max(0, Math.min(1, (z - grid.minZ) / grid.depthM));

  const fx = u * (grid.cols - 1);
  const fz = v * (grid.rows - 1);
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fz);
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = fx - c0;
  const tz = fz - r0;

  const e00 = grid.elevationsM[r0 * grid.cols + c0];
  const e10 = grid.elevationsM[r0 * grid.cols + c1];
  const e01 = grid.elevationsM[r1 * grid.cols + c0];
  const e11 = grid.elevationsM[r1 * grid.cols + c1];

  const top = e00 + (e10 - e00) * tx;
  const bot = e01 + (e11 - e01) * tx;
  return top + (bot - top) * tz;
}

export function sampleNormal(
  grid: DemGrid,
  x: number,
  z: number,
  exaggeration = 1.0
): [number, number, number] {
  const step = Math.max(grid.widthM / (grid.cols - 1), 6);
  const hL = sampleElevation(grid, x - step, z) * exaggeration;
  const hR = sampleElevation(grid, x + step, z) * exaggeration;
  const hD = sampleElevation(grid, x, z - step) * exaggeration;
  const hU = sampleElevation(grid, x, z + step) * exaggeration;

  const nx = hL - hR;
  const ny = 2 * step;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/**
 * Estimate canopy density (0..1) from an Esri World_Imagery RGB pixel
 * and optional normalized 3x3 local luminance variance (0..1).
 */
export function classifySatelliteCanopy(
  r: number,
  g: number,
  b: number,
  isWinterTile: boolean,
  localVariance = 0
): number {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const texNorm = Math.max(0, Math.min(1, (localVariance - 0.18) / 0.38));

  if (isWinterTile) {
    if (lum > 152) return 0;
    const base = Math.max(0, Math.min(1, (142 - lum) / 72));
    if (localVariance <= 0.18) return base;
    const texBoost = texNorm * Math.max(0, Math.min(1, (152 - lum) / 55)) * 0.35;
    return Math.max(0, Math.min(1, base + texBoost));
  }

  if (lum > 166) return 0;

  // Summer/autumn imagery: evergreen/mixed forest canopy is darker, greener & bumpier than grass
  const greenExcess = g - Math.max(r * 0.96, b * 1.02);
  const darkness = Math.max(0, Math.min(1, (150 - lum) / 64));
  const greenScore = Math.max(0, Math.min(1, (greenExcess + 4) / 20));
  const base = lum > 152 ? 0 : Math.max(0, Math.min(1, darkness * 0.78 + greenScore * 0.22));
  if (localVariance <= 0.18 || lum > 162) return base;

  const texBoost = texNorm * Math.max(0, Math.min(1, (165 - lum) / 52)) * 0.65;
  return Math.max(0, Math.min(1, Math.max(base, base * 0.75 + texBoost)));
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadCorsImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const done = (val: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(val);
    };
    const onAbort = () => done(null);
    signal?.addEventListener('abort', onAbort, { once: true });
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
}

async function fetchStitchedTiles(
  bounds: GeoBounds,
  zoom: number,
  urlBuilder: (z: number, x: number, y: number) => string,
  signal?: AbortSignal
): Promise<{
  data: Uint8ClampedArray;
  width: number;
  height: number;
  minTileX: number;
  minTileY: number;
  loadedCount: number;
} | null> {
  const [txMinF, tyMinF] = latLonToTileFloat(bounds.maxLat, bounds.minLon, zoom);
  const [txMaxF, tyMaxF] = latLonToTileFloat(bounds.minLat, bounds.maxLon, zoom);
  const minTileX = Math.floor(txMinF);
  const maxTileX = Math.floor(txMaxF);
  const minTileY = Math.floor(tyMinF);
  const maxTileY = Math.floor(tyMaxF);

  const cols = maxTileX - minTileX + 1;
  const rows = maxTileY - minTileY + 1;
  if (cols <= 0 || rows <= 0 || cols * rows > 64) return null;

  const width = cols * 256;
  const height = rows * 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const jobs: Array<Promise<void>> = [];
  let loadedCount = 0;

  for (let ty = minTileY; ty <= maxTileY; ty++) {
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      const dx = (tx - minTileX) * 256;
      const dy = (ty - minTileY) * 256;
      const url = urlBuilder(zoom, tx, ty);
      jobs.push(
        loadCorsImage(url, signal).then((img) => {
          if (img) {
            ctx.drawImage(img, dx, dy, 256, 256);
            loadedCount++;
          }
        })
      );
    }
  }

  await Promise.all(jobs);
  if (signal?.aborted) return null;

  const imgData = ctx.getImageData(0, 0, width, height);
  return { data: imgData.data, width, height, minTileX, minTileY, loadedCount };
}

export function chooseDemZoom(bounds: GeoBounds, maxTiles = 64): number {
  for (let z = 15; z >= 10; z--) {
    const [txMin, tyMin] = latLonToTileFloat(bounds.maxLat, bounds.minLon, z);
    const [txMax, tyMax] = latLonToTileFloat(bounds.minLat, bounds.maxLon, z);
    const cols = Math.floor(txMax) - Math.floor(txMin) + 1;
    const rows = Math.floor(tyMax) - Math.floor(tyMin) + 1;
    if (cols > 0 && rows > 0 && cols * rows <= maxTiles) {
      return z;
    }
  }
  return 10;
}

export async function loadResortDemGrid(
  origin: GeoOrigin,
  signal?: AbortSignal
): Promise<DemGrid> {
  const zoom = chooseDemZoom(origin.bounds, 64);
  const cols = 513;
  const rows = 513;

  const [minX, maxZ] = latLonToLocalXZ(origin, origin.bounds.minLat, origin.bounds.minLon);
  const [maxX, minZ] = latLonToLocalXZ(origin, origin.bounds.maxLat, origin.bounds.maxLon);
  const widthM = Math.max(100, maxX - minX);
  const depthM = Math.max(100, maxZ - minZ);

  const tiles = await fetchStitchedTiles(
    origin.bounds,
    zoom,
    (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
    signal
  );

  const raw = new Float32Array(cols * rows);
  if (tiles && tiles.loadedCount > 0) {
    const sampleTileEle = (px: number, py: number): number => {
      const cx = Math.max(0, Math.min(tiles.width - 1, px));
      const cy = Math.max(0, Math.min(tiles.height - 1, py));
      const idx = (cy * tiles.width + cx) * 4;
      if (tiles.data[idx + 3] === 0) return 0;
      return decodeTerrariumPixel(tiles.data[idx], tiles.data[idx + 1], tiles.data[idx + 2]);
    };

    for (let r = 0; r < rows; r++) {
      const z = minZ + (r / (rows - 1)) * depthM;
      for (let c = 0; c < cols; c++) {
        const x = minX + (c / (cols - 1)) * widthM;
        const [lat, lon] = localXZToLatLon(origin, x, z);
        const [txF, tyF] = latLonToTileFloat(lat, lon, zoom);
        const fx = Math.max(0, Math.min(tiles.width - 1, (txF - tiles.minTileX) * 256));
        const fy = Math.max(0, Math.min(tiles.height - 1, (tyF - tiles.minTileY) * 256));
        const px0 = Math.floor(fx);
        const py0 = Math.floor(fy);
        const px1 = Math.min(tiles.width - 1, px0 + 1);
        const py1 = Math.min(tiles.height - 1, py0 + 1);
        const tx = fx - px0;
        const ty = fy - py0;

        const e00 = sampleTileEle(px0, py0);
        const e10 = sampleTileEle(px1, py0);
        const e01 = sampleTileEle(px0, py1);
        const e11 = sampleTileEle(px1, py1);
        const top = e00 + (e10 - e00) * tx;
        const bot = e01 + (e11 - e01) * tx;
        raw[r * cols + c] = top + (bot - top) * ty;
      }
    }
  }

  // Gentle 1-pass 3x3 smoothing to remove 8-bit DEM stair-stepping while preserving ridges
  const elevationsM = new Float32Array(cols * rows);
  let minEleM = Infinity;
  let maxEleM = -Infinity;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const center = raw[r * cols + c];
      let sum = 0;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const rr = Math.max(0, Math.min(rows - 1, r + dr));
        for (let dc = -1; dc <= 1; dc++) {
          const cc = Math.max(0, Math.min(cols - 1, c + dc));
          sum += raw[rr * cols + cc];
          count++;
        }
      }
      const val = center * 0.72 + (sum / count) * 0.28;
      elevationsM[r * cols + c] = val;
      if (val < minEleM) minEleM = val;
      if (val > maxEleM) maxEleM = val;
    }
  }

  if (!Number.isFinite(minEleM)) {
    minEleM = 0;
    maxEleM = 100;
  }

  return {
    origin,
    minX,
    maxX,
    minZ,
    maxZ,
    widthM,
    depthM,
    cols,
    rows,
    elevationsM,
    minEleM,
    maxEleM
  };
}

function getPisteStrokeWidthM(piste: ResortPisteWay): number {
  if (piste.isGlade) return 38;
  switch (piste.difficulty) {
    case 'green':
      return 28;
    case 'blue':
      return 22;
    case 'black':
      return 18;
    case 'double-black':
      return 16;
    default:
      return 20;
  }
}

export async function buildResortMasks(options: {
  grid: DemGrid;
  pistes: ResortPisteWay[];
  infra: ResortInfraData | null;
  tracks: SkiTrackDataset[];
  resortId: string;
  canopyMap?: CanopyHeightMap | null;
  signal?: AbortSignal;
}): Promise<ResortMasks> {
  const { grid, pistes, infra, tracks, resortId, canopyMap, signal } = options;
  const size = 2048;
  const splatData = new Uint8Array(size * size * 4);
  const hasRealChm = Boolean(canopyMap);

  const toPixel = (lat: number, lon: number): [number, number] => {
    const [x, z] = latLonToLocalXZ(grid.origin, lat, lon);
    const px = ((x - grid.minX) / grid.widthM) * size;
    const py = ((z - grid.minZ) / grid.depthM) * size;
    return [px, py];
  };
  const pxPerMeter = size / Math.max(1, (grid.widthM + grid.depthM) * 0.5);

  // 1. Rasterize pistes onto opaque RGB canvas (R=piste mask, G=roughness/glade, B=tangent angle)
  const pisteCanvas = document.createElement('canvas');
  pisteCanvas.width = size;
  pisteCanvas.height = size;
  const pCtx = pisteCanvas.getContext('2d', { willReadFrequently: true });
  if (pCtx) {
    pCtx.fillStyle = 'rgb(0, 0, 128)';
    pCtx.fillRect(0, 0, size, size);
    pCtx.lineCap = 'round';
    pCtx.lineJoin = 'round';

    // Glades first (G = 240, R = 0 so trees remain sparse inside glades)
    for (const p of pistes) {
      if (!p.isGlade || p.coords.length < 2) continue;
      pCtx.strokeStyle = 'rgb(0, 240, 128)';
      pCtx.fillStyle = 'rgb(0, 240, 128)';
      pCtx.lineWidth = Math.max(4, getPisteStrokeWidthM(p) * pxPerMeter);
      pCtx.beginPath();
      const [sx, sy] = toPixel(p.coords[0][0], p.coords[0][1]);
      pCtx.moveTo(sx, sy);
      for (let i = 1; i < p.coords.length; i++) {
        const [px, py] = toPixel(p.coords[i][0], p.coords[i][1]);
        pCtx.lineTo(px, py);
      }
      if (p.isArea) {
        pCtx.closePath();
        pCtx.fill();
      } else {
        pCtx.stroke();
      }
    }

    // Groomed/open pistes (outer shoulder feather first, then core)
    for (const pass of [0, 1]) {
      for (const p of pistes) {
        if (p.isGlade || p.coords.length < 2) continue;
        const rough =
          p.difficulty === 'black' || p.difficulty === 'double-black' ? 120 : 0;
        const rVal = pass === 0 ? 145 : 255;
        const widthM = getPisteStrokeWidthM(p) + (pass === 0 ? 6 : 0);

        if (p.isArea) {
          pCtx.fillStyle = `rgb(${rVal}, ${rough}, 128)`;
          pCtx.beginPath();
          const [sx, sy] = toPixel(p.coords[0][0], p.coords[0][1]);
          pCtx.moveTo(sx, sy);
          for (let i = 1; i < p.coords.length; i++) {
            const [px, py] = toPixel(p.coords[i][0], p.coords[i][1]);
            pCtx.lineTo(px, py);
          }
          pCtx.closePath();
          pCtx.fill();
          continue;
        }

        pCtx.lineWidth = Math.max(3, widthM * pxPerMeter);
        for (let i = 1; i < p.coords.length; i++) {
          const [x0, y0] = toPixel(p.coords[i - 1][0], p.coords[i - 1][1]);
          const [x1, y1] = toPixel(p.coords[i][0], p.coords[i][1]);
          const dx = x1 - x0;
          const dy = y1 - y0;
          if (Math.hypot(dx, dy) < 0.25) continue;
          let theta = Math.atan2(dy, dx);
          if (theta < 0) theta += Math.PI;
          if (theta >= Math.PI) theta -= Math.PI;
          const angleByte = Math.max(0, Math.min(255, Math.round((theta / Math.PI) * 255)));

          pCtx.strokeStyle = `rgb(${rVal}, ${rough}, ${angleByte})`;
          pCtx.beginPath();
          pCtx.moveTo(x0, y0);
          pCtx.lineTo(x1, y1);
          pCtx.stroke();
        }
      }
    }
  }

  // 2. Rasterize lift, building, and downhill GPX safety carve corridors
  const carveCanvas = document.createElement('canvas');
  carveCanvas.width = size;
  carveCanvas.height = size;
  const cCtx = carveCanvas.getContext('2d', { willReadFrequently: true });
  if (cCtx) {
    cCtx.fillStyle = 'rgb(0, 0, 0)';
    cCtx.fillRect(0, 0, size, size);
    cCtx.lineCap = 'round';
    cCtx.lineJoin = 'round';
    cCtx.strokeStyle = 'rgb(255, 0, 0)';
    cCtx.fillStyle = 'rgb(255, 0, 0)';

    if (infra) {
      if (!canopyMap) {
        cCtx.lineWidth = Math.max(3, 14 * pxPerMeter);
        for (const lift of infra.lifts) {
          if (lift.coords.length < 2) continue;
          cCtx.beginPath();
          const [sx, sy] = toPixel(lift.coords[0][0], lift.coords[0][1]);
          cCtx.moveTo(sx, sy);
          for (let i = 1; i < lift.coords.length; i++) {
            const [px, py] = toPixel(lift.coords[i][0], lift.coords[i][1]);
            cCtx.lineTo(px, py);
          }
          cCtx.stroke();
        }
      }

      cCtx.lineWidth = Math.max(2, 10 * pxPerMeter);
      for (const b of infra.buildings) {
        if (b.coords.length < 3) continue;
        cCtx.beginPath();
        const [sx, sy] = toPixel(b.coords[0][0], b.coords[0][1]);
        cCtx.moveTo(sx, sy);
        for (let i = 1; i < b.coords.length; i++) {
          const [px, py] = toPixel(b.coords[i][0], b.coords[i][1]);
          cCtx.lineTo(px, py);
        }
        cCtx.closePath();
        cCtx.fill();
        cCtx.stroke();
      }
    }

    // Carve tight 4.5 m (CHM) or 7 m (fallback) safety corridor along downhill GPX paths so camera never hits a branch
    cCtx.lineWidth = Math.max(2, (canopyMap ? 4.5 : 7) * pxPerMeter);
    for (const trk of tracks) {
      const pts = trk.points;
      if (!pts || pts.length < 2) continue;
      let drawing = false;
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        const prev = i > 0 ? pts[i - 1] : pt;
        const isGap =
          pt[4] === -1 ||
          pt[4] === 2 ||
          Math.abs(pt[0] - prev[0]) > 0.0025 ||
          Math.abs(pt[1] - prev[1]) > 0.003;
        if (isGap) {
          if (drawing) {
            cCtx.stroke();
            drawing = false;
          }
          continue;
        }
        const [px, py] = toPixel(pt[0], pt[1]);
        if (!drawing) {
          cCtx.beginPath();
          cCtx.moveTo(px, py);
          drawing = true;
        } else {
          cCtx.lineTo(px, py);
        }
      }
      if (drawing) cCtx.stroke();
    }
  }

  // 3. Use local 1m CHM map when available, otherwise fetch Esri World_Imagery tiles sized to <= 64 tiles
  const satZoom = chooseDemZoom(grid.origin.bounds, 64);
  const satTiles = canopyMap
    ? null
    : await fetchStitchedTiles(
        grid.origin.bounds,
        satZoom,
        (z, x, y) =>
          `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
        signal
      );

  let isWinterTile = false;
  const hasSatelliteCanopy = hasRealChm || Boolean(satTiles && satTiles.loadedCount > 0);
  if (satTiles && satTiles.loadedCount > 0) {
    let lumSum = 0;
    let lumCount = 0;
    const step = 16;
    for (let i = 0; i < satTiles.data.length; i += 4 * step) {
      if (satTiles.data[i + 3] === 0) continue;
      lumSum += 0.299 * satTiles.data[i] + 0.587 * satTiles.data[i + 1] + 0.114 * satTiles.data[i + 2];
      lumCount++;
    }
    if (lumCount > 0 && lumSum / lumCount > 165) {
      isWinterTile = true;
    }
  }

  const pData = pCtx ? pCtx.getImageData(0, 0, size, size).data : null;
  const cData = cCtx ? cCtx.getImageData(0, 0, size, size).data : null;
  const treelineM = getResortTreelineM(resortId);

  let chmXLut: Int32Array | null = null;
  let chmYLut: Int32Array | null = null;
  if (canopyMap) {
    const { minX: cMinX, maxX: cMaxX, minY: cMinY, maxY: cMaxY } = canopyMap.mercatorBounds;
    const cSpanX = cMaxX - cMinX;
    const cSpanY = cMaxY - cMinY;
    chmXLut = new Int32Array(size);
    for (let px = 0; px < size; px++) {
      const x = grid.minX + (px / (size - 1)) * grid.widthM;
      const [, lon] = localXZToLatLon(grid.origin, x, 0);
      const [mx] = latLonToMercator(grid.origin.originLat, lon);
      if (mx < cMinX || mx > cMaxX) {
        chmXLut[px] = -1;
      } else {
        chmXLut[px] = Math.max(
          0,
          Math.min(canopyMap.width - 1, Math.floor(((mx - cMinX) / cSpanX) * canopyMap.width))
        );
      }
    }
    chmYLut = new Int32Array(size);
    for (let py = 0; py < size; py++) {
      const z = grid.minZ + (py / (size - 1)) * grid.depthM;
      const [lat] = localXZToLatLon(grid.origin, 0, z);
      const [, my] = latLonToMercator(lat, grid.origin.originLon);
      if (my < cMinY || my > cMaxY) {
        chmYLut[py] = -1;
      } else {
        chmYLut[py] = Math.max(
          0,
          Math.min(canopyMap.height - 1, Math.floor(((cMaxY - my) / cSpanY) * canopyMap.height))
        );
      }
    }
  }

  // Precompute satellite luminance & 3x3 local texture variance (speckled canopy vs smooth grass)
  let satVar: Float32Array | null = null;
  let sxLut: Int32Array | null = null;
  let syLut: Int32Array | null = null;
  if (satTiles && satTiles.loadedCount > 0) {
    const sw = satTiles.width;
    const sh = satTiles.height;
    const satLum = new Float32Array(sw * sh);
    for (let i = 0; i < sw * sh; i++) {
      const p4 = i * 4;
      satLum[i] =
        satTiles.data[p4 + 3] > 0
          ? 0.299 * satTiles.data[p4] + 0.587 * satTiles.data[p4 + 1] + 0.114 * satTiles.data[p4 + 2]
          : -1;
    }

    satVar = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(sh - 1, y + 1);
      for (let x = 0; x < sw; x++) {
        const cIdx = y * sw + x;
        if (satLum[cIdx] < 0) continue;
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(sw - 1, x + 1);
        let sum = 0;
        let sumSq = 0;
        let cnt = 0;
        for (let yy = y0; yy <= y1; yy++) {
          const rowOff = yy * sw;
          for (let xx = x0; xx <= x1; xx++) {
            const l = satLum[rowOff + xx];
            if (l >= 0) {
              sum += l;
              sumSq += l * l;
              cnt++;
            }
          }
        }
        if (cnt > 1) {
          const mean = sum / cnt;
          const variance = Math.max(0, sumSq / cnt - mean * mean);
          satVar[cIdx] = Math.min(1, Math.sqrt(variance) / 42);
        }
      }
    }

    sxLut = new Int32Array(size);
    for (let px = 0; px < size; px++) {
      const x = grid.minX + (px / (size - 1)) * grid.widthM;
      const [, lon] = localXZToLatLon(grid.origin, x, 0);
      const [txF] = latLonToTileFloat(grid.origin.originLat, lon, satZoom);
      sxLut[px] = Math.max(0, Math.min(sw - 1, Math.round((txF - satTiles.minTileX) * 256)));
    }
    syLut = new Int32Array(size);
    for (let py = 0; py < size; py++) {
      const z = grid.minZ + (py / (size - 1)) * grid.depthM;
      const [lat] = localXZToLatLon(grid.origin, 0, z);
      const [, tyF] = latLonToTileFloat(lat, grid.origin.originLon, satZoom);
      syLut[py] = Math.max(0, Math.min(sh - 1, Math.round((tyF - satTiles.minTileY) * 256)));
    }
  }

  // Precompute DEM surface normal Y & bilinear index LUTs so 2048x2048 runs in <100ms
  const { cols, rows, elevationsM } = grid;
  const nyGrid = new Float32Array(cols * rows);
  const cellW = grid.widthM / Math.max(1, cols - 1);
  const cellD = grid.depthM / Math.max(1, rows - 1);
  for (let r = 0; r < rows; r++) {
    const rD = Math.max(0, r - 1);
    const rU = Math.min(rows - 1, r + 1);
    const dz = (rU - rD) * cellD || 1;
    for (let c = 0; c < cols; c++) {
      const cL = Math.max(0, c - 1);
      const cR = Math.min(cols - 1, c + 1);
      const dx = (cR - cL) * cellW || 1;
      const nx = (elevationsM[r * cols + cL] - elevationsM[r * cols + cR]) / dx;
      const nz = (elevationsM[rD * cols + c] - elevationsM[rU * cols + c]) / dz;
      nyGrid[r * cols + c] = 1 / (Math.hypot(nx, 1, nz) || 1);
    }
  }

  const gx0Lut = new Int32Array(size);
  const gx1Lut = new Int32Array(size);
  const gtxLut = new Float32Array(size);
  const gy0Lut = new Int32Array(size);
  const gy1Lut = new Int32Array(size);
  const gtyLut = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const fx = (i / (size - 1)) * (cols - 1);
    const c0 = Math.floor(fx);
    gx0Lut[i] = c0;
    gx1Lut[i] = Math.min(cols - 1, c0 + 1);
    gtxLut[i] = fx - c0;

    const fz = (i / (size - 1)) * (rows - 1);
    const r0 = Math.floor(fz);
    gy0Lut[i] = r0;
    gy1Lut[i] = Math.min(rows - 1, r0 + 1);
    gtyLut[i] = fz - r0;
  }

  const nyMinCliff = canopyMap ? 0.65 : 0.74;
  const nyMaxCliff = canopyMap ? 0.72 : 0.80;

  for (let py = 0; py < size; py++) {
    const sy = syLut ? syLut[py] : 0;
    const chy = chmYLut ? chmYLut[py] : -1;
    const r0 = gy0Lut[py];
    const r1 = gy1Lut[py];
    const ty = gtyLut[py];
    const row0 = r0 * cols;
    const row1 = r1 * cols;

    for (let px = 0; px < size; px++) {
      const idx = (py * size + px) * 4;

      let outPisteR = pData ? pData[idx] : 0;
      const roughG = pData ? pData[idx + 1] : 0;
      const angleB = pData ? pData[idx + 2] : 128;
      const carveR = cData ? cData[idx] : 0;

      let rawCanopy = 0.78;
      let canopy = 0;

      if (canopyMap && chmXLut && chy >= 0) {
        const chx = chmXLut[px];
        if (chx >= 0) {
          const cIdx = (chy * canopyMap.width + chx) * 4;
          const heightM = canopyMap.data[cIdx] * canopyMap.heightScale;
          const cover01 = canopyMap.data[cIdx + 1] / 255;
          rawCanopy =
            heightM >= 2.0 && cover01 >= 0.12
              ? cover01 * Math.max(0.28, Math.min(1, heightM / 6.0))
              : 0;
          if (cover01 > 0.55 && heightM >= 4.0) {
            outPisteR = 0; // Clip groomed corduroy where 1m CHM shows dense forest
          }
        } else {
          rawCanopy = 0;
        }
        canopy = carveR > 120 ? 0 : rawCanopy;
      } else {
        if (satTiles && satTiles.loadedCount > 0 && sxLut && syLut && satVar) {
          const sx = sxLut[px];
          const sIdxFlat = sy * satTiles.width + sx;
          const sIdx = sIdxFlat * 4;
          if (satTiles.data[sIdx + 3] > 0) {
            rawCanopy = classifySatelliteCanopy(
              satTiles.data[sIdx],
              satTiles.data[sIdx + 1],
              satTiles.data[sIdx + 2],
              isWinterTile,
              satVar[sIdxFlat]
            );
          }
        }

        // Fuse OSM piste/lift/building/GPX carving + DEM slope + treeline
        canopy = rawCanopy;
        const isGlade = roughG > 200;
        if (outPisteR > 90 || (!isGlade && carveR > 120)) {
          canopy = 0;
        } else if (isGlade) {
          canopy = Math.min(Math.max(canopy, 0.22), 0.36);
        }
      }

      if (canopy > 0) {
        const c0 = gx0Lut[px];
        const c1 = gx1Lut[px];
        const tx = gtxLut[px];

        const nyTop = nyGrid[row0 + c0] + (nyGrid[row0 + c1] - nyGrid[row0 + c0]) * tx;
        const nyBot = nyGrid[row1 + c0] + (nyGrid[row1 + c1] - nyGrid[row1 + c0]) * tx;
        const ny = nyTop + (nyBot - nyTop) * ty;

        if (ny < nyMinCliff) {
          canopy = 0;
        } else if (ny < nyMaxCliff) {
          canopy *= (ny - nyMinCliff) / (nyMaxCliff - nyMinCliff);
        }

        if (!canopyMap && canopy > 0) {
          const eTop = elevationsM[row0 + c0] + (elevationsM[row0 + c1] - elevationsM[row0 + c0]) * tx;
          const eBot = elevationsM[row1 + c0] + (elevationsM[row1 + c1] - elevationsM[row1 + c0]) * tx;
          const eleM = eTop + (eBot - eTop) * ty;
          if (eleM > treelineM) {
            canopy = 0;
          } else if (eleM > treelineM - 160) {
            canopy *= 1 - (eleM - (treelineM - 160)) / 160;
          }
        }
      }

      splatData[idx] = outPisteR;
      splatData[idx + 1] = roughG;
      splatData[idx + 2] = Math.round(Math.max(0, Math.min(1, canopy)) * 255);
      splatData[idx + 3] = angleB;
    }
  }

  return { size, splatData, hasSatelliteCanopy, hasRealChm };
}

export function generateTreePlacements(options: {
  grid: DemGrid;
  splatData: Uint8Array;
  splatSize: number;
  pistes: ResortPisteWay[];
  tracks: SkiTrackDataset[];
  nearRadiusM?: number;
  maxNear?: number;
  maxFar?: number;
  seed?: number;
}): TreePlacementResult {
  const {
    grid,
    splatData,
    splatSize,
    pistes,
    tracks,
    nearRadiusM = 650,
    maxNear = 12000,
    maxFar = 16000,
    seed = 4219
  } = options;

  // Build coarse 128x128 near-trail mask for fast near/far LOD partitioning
  const coarseN = 128;
  const nearMask = new Uint8Array(coarseN * coarseN);
  const stampNear = (lat: number, lon: number) => {
    const [x, z] = latLonToLocalXZ(grid.origin, lat, lon);
    const cu = Math.floor(((x - grid.minX) / grid.widthM) * coarseN);
    const cv = Math.floor(((z - grid.minZ) / grid.depthM) * coarseN);
    const radC = Math.ceil((nearRadiusM / grid.widthM) * coarseN);
    const radR = Math.ceil((nearRadiusM / grid.depthM) * coarseN);
    for (let r = Math.max(0, cv - radR); r <= Math.min(coarseN - 1, cv + radR); r++) {
      for (let c = Math.max(0, cu - radC); c <= Math.min(coarseN - 1, cu + radC); c++) {
        const cx = grid.minX + ((c + 0.5) / coarseN) * grid.widthM;
        const cz = grid.minZ + ((r + 0.5) / coarseN) * grid.depthM;
        if (Math.hypot(cx - x, cz - z) <= nearRadiusM) {
          nearMask[r * coarseN + c] = 1;
        }
      }
    }
  };

  for (const p of pistes) {
    for (let i = 0; i < p.coords.length; i += 2) {
      stampNear(p.coords[i][0], p.coords[i][1]);
    }
  }
  for (const trk of tracks) {
    const pts = trk.points || [];
    for (let i = 0; i < pts.length; i += 8) {
      stampNear(pts[i][0], pts[i][1]);
    }
  }

  const rand = mulberry32(seed);
  const nearTrees: TreePlacement[] = [];
  const farTrees: TreePlacement[] = [];

  // Pass 1: Dense ~6.2 m jittered grid inside near-trail zone
  const nearStep = 6.2;
  const farStep = 10.5;

  const sampleCanopy = (x: number, z: number): number => {
    const u = Math.max(0, Math.min(1, (x - grid.minX) / grid.widthM));
    const v = Math.max(0, Math.min(1, (z - grid.minZ) / grid.depthM));
    const px = Math.min(splatSize - 1, Math.round(u * (splatSize - 1)));
    const py = Math.min(splatSize - 1, Math.round(v * (splatSize - 1)));
    return splatData[(py * splatSize + px) * 4 + 2] / 255;
  };

  const isNearCell = (x: number, z: number): boolean => {
    const cu = Math.max(0, Math.min(coarseN - 1, Math.floor(((x - grid.minX) / grid.widthM) * coarseN)));
    const cv = Math.max(0, Math.min(coarseN - 1, Math.floor(((z - grid.minZ) / grid.depthM) * coarseN)));
    return nearMask[cv * coarseN + cu] === 1;
  };

  const pad = 25;
  for (let z = grid.minZ + pad; z < grid.maxZ - pad; z += nearStep) {
    for (let x = grid.minX + pad; x < grid.maxX - pad; x += nearStep) {
      const jx = x + (rand() - 0.5) * nearStep * 0.85;
      const jz = z + (rand() - 0.5) * nearStep * 0.85;
      if (!isNearCell(jx, jz)) continue;
      const canopy = sampleCanopy(jx, jz);
      if (canopy < 0.14 || rand() > canopy) continue;
      const [, ny] = sampleNormal(grid, jx, jz, 1.0);
      if (ny < 0.76) continue;

      const y = sampleElevation(grid, jx, jz) - 0.25;
      nearTrees.push({
        x: jx,
        y,
        z: jz,
        scale: 0.95 + rand() * 0.85,
        yaw: rand() * Math.PI * 2,
        seed: rand()
      });
    }
  }

  for (let z = grid.minZ + pad; z < grid.maxZ - pad; z += farStep) {
    for (let x = grid.minX + pad; x < grid.maxX - pad; x += farStep) {
      const jx = x + (rand() - 0.5) * farStep * 0.85;
      const jz = z + (rand() - 0.5) * farStep * 0.85;
      if (isNearCell(jx, jz)) continue;
      const canopy = sampleCanopy(jx, jz);
      if (canopy < 0.18 || rand() > canopy * 0.85) continue;
      const [, ny] = sampleNormal(grid, jx, jz, 1.0);
      if (ny < 0.76) continue;

      const y = sampleElevation(grid, jx, jz) - 0.25;
      farTrees.push({
        x: jx,
        y,
        z: jz,
        scale: 1.0 + rand() * 0.85,
        yaw: rand() * Math.PI * 2,
        seed: rand()
      });
    }
  }

  // Deterministic stride downsample if over cap
  const downsample = <T>(arr: T[], max: number): T[] => {
    if (arr.length <= max) return arr;
    const out: T[] = [];
    const stride = arr.length / max;
    for (let i = 0; i < max; i++) {
      out.push(arr[Math.floor(i * stride)]);
    }
    return out;
  };

  return {
    nearTrees: downsample(nearTrees, maxNear),
    farTrees: downsample(farTrees, maxFar)
  };
}

export type AlpineForestDensity = 'standard' | 'dense' | 'ultra' | 'extreme';

export const ALPINE_FOREST_DENSITY_PRESETS: Record<
  AlpineForestDensity,
  {
    label: string;
    shortLabel: string;
    chmCaps: [number, number, number];
    fallbackCaps: [number, number, number];
    chmSteps: [number, number, number];
    fallbackSteps: [number, number, number];
  }
> = {
  standard: {
    label: 'Standard',
    shortLabel: 'Std',
    chmCaps: [110000, 70000, 50000],
    fallbackCaps: [60000, 40000, 30000],
    chmSteps: [5.6, 8.0, 12.0],
    fallbackSteps: [4.2, 6.5, 10.5]
  },
  dense: {
    label: 'Dense',
    shortLabel: 'Dense',
    chmCaps: [185000, 120000, 85000],
    fallbackCaps: [95000, 60000, 45000],
    chmSteps: [4.4, 6.2, 9.4],
    fallbackSteps: [3.5, 5.4, 8.6]
  },
  ultra: {
    label: 'Ultra',
    shortLabel: 'Ultra',
    chmCaps: [290000, 185000, 135000],
    fallbackCaps: [150000, 95000, 70000],
    chmSteps: [3.6, 5.1, 7.8],
    fallbackSteps: [2.9, 4.5, 7.2]
  },
  extreme: {
    label: 'Extreme',
    shortLabel: 'Max',
    chmCaps: [440000, 280000, 220000],
    fallbackCaps: [220000, 140000, 105000],
    chmSteps: [3.0, 4.3, 6.5],
    fallbackSteps: [2.5, 3.8, 6.0]
  }
};

/**
 * Generates priority-banded trees and partitions them into an N x N grid of frustum-culled TreeChunks.
 * When a 1m LiDAR-trained CanopyHeightMap is provided, trees are placed at detected individual crown
 * peaks with real measured heights and forestry-allometric crown radii.
 */
export function generateChunkedTreePlacements(options: {
  grid: DemGrid;
  splatData: Uint8Array;
  splatSize: number;
  pistes: ResortPisteWay[];
  tracks: SkiTrackDataset[];
  resortId?: string;
  canopyMap?: CanopyHeightMap | null;
  density?: AlpineForestDensity;
  chunkDivs?: number;
  maxCorridor?: number;
  maxMid?: number;
  maxOuter?: number;
  seed?: number;
}): ChunkedForestResult {
  const {
    grid,
    splatData,
    splatSize,
    pistes,
    tracks,
    resortId,
    canopyMap = null,
    density = 'dense',
    seed = 4219
  } = options;
  const preset = ALPINE_FOREST_DENSITY_PRESETS[density];
  const chunkDivs =
    options.chunkDivs ??
    Math.max(14, Math.min(28, Math.round(Math.max(grid.widthM, grid.depthM) / 500)));
  const maxCorridor =
    options.maxCorridor ?? (canopyMap ? preset.chmCaps[0] : preset.fallbackCaps[0]);
  const maxMid = options.maxMid ?? (canopyMap ? preset.chmCaps[1] : preset.fallbackCaps[1]);
  const maxOuter = options.maxOuter ?? (canopyMap ? preset.chmCaps[2] : preset.fallbackCaps[2]);

  // 1. 256x256 2-pass Chamfer distance-to-trail field in meters
  const distN = 256;
  const distGrid = new Float32Array(distN * distN);
  distGrid.fill(1e9);
  let hasSeeds = false;

  const markSeedXZ = (x: number, z: number) => {
    const c = Math.max(0, Math.min(distN - 1, Math.floor(((x - grid.minX) / grid.widthM) * distN)));
    const r = Math.max(0, Math.min(distN - 1, Math.floor(((z - grid.minZ) / grid.depthM) * distN)));
    distGrid[r * distN + c] = 0;
    hasSeeds = true;
  };

  for (const p of pistes) {
    let prevX = 0;
    let prevZ = 0;
    for (let i = 0; i < p.coords.length; i++) {
      const [x, z] = latLonToLocalXZ(grid.origin, p.coords[i][0], p.coords[i][1]);
      markSeedXZ(x, z);
      if (i > 0) {
        const len = Math.hypot(x - prevX, z - prevZ);
        const steps = Math.ceil(len / 20);
        for (let k = 1; k < steps; k++) {
          const t = k / steps;
          markSeedXZ(prevX + (x - prevX) * t, prevZ + (z - prevZ) * t);
        }
      }
      prevX = x;
      prevZ = z;
    }
  }

  for (const trk of tracks) {
    const pts = trk.points || [];
    let hasPrev = false;
    let prevX = 0;
    let prevZ = 0;
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      if (pt[4] === 2 || pt[4] === -1) {
        hasPrev = false;
        continue;
      }
      const [x, z] = latLonToLocalXZ(grid.origin, pt[0], pt[1]);
      markSeedXZ(x, z);
      if (hasPrev) {
        const len = Math.hypot(x - prevX, z - prevZ);
        if (len > 20 && len < 250) {
          const steps = Math.ceil(len / 20);
          for (let k = 1; k < steps; k++) {
            const t = k / steps;
            markSeedXZ(prevX + (x - prevX) * t, prevZ + (z - prevZ) * t);
          }
        }
      }
      prevX = x;
      prevZ = z;
      hasPrev = true;
    }
  }

  const dxM = grid.widthM / distN;
  const dzM = grid.depthM / distN;
  const diagM = Math.hypot(dxM, dzM);

  if (hasSeeds) {
    for (let r = 0; r < distN; r++) {
      for (let c = 0; c < distN; c++) {
        let d = distGrid[r * distN + c];
        if (d === 0) continue;
        if (c > 0) d = Math.min(d, distGrid[r * distN + (c - 1)] + dxM);
        if (r > 0) {
          d = Math.min(d, distGrid[(r - 1) * distN + c] + dzM);
          if (c > 0) d = Math.min(d, distGrid[(r - 1) * distN + (c - 1)] + diagM);
          if (c < distN - 1) d = Math.min(d, distGrid[(r - 1) * distN + (c + 1)] + diagM);
        }
        distGrid[r * distN + c] = d;
      }
    }
    for (let r = distN - 1; r >= 0; r--) {
      for (let c = distN - 1; c >= 0; c--) {
        let d = distGrid[r * distN + c];
        if (c < distN - 1) d = Math.min(d, distGrid[r * distN + (c + 1)] + dxM);
        if (r < distN - 1) {
          d = Math.min(d, distGrid[(r + 1) * distN + c] + dzM);
          if (c < distN - 1) d = Math.min(d, distGrid[(r + 1) * distN + (c + 1)] + diagM);
          if (c > 0) d = Math.min(d, distGrid[(r + 1) * distN + (c - 1)] + diagM);
        }
        distGrid[r * distN + c] = d;
      }
    }
  } else {
    distGrid.fill(200);
  }

  const sampleDistM = (x: number, z: number): number => {
    const c = Math.max(0, Math.min(distN - 1, Math.floor(((x - grid.minX) / grid.widthM) * distN)));
    const r = Math.max(0, Math.min(distN - 1, Math.floor(((z - grid.minZ) / grid.depthM) * distN)));
    return distGrid[r * distN + c];
  };

  const sampleCanopy = (x: number, z: number): number => {
    const u = Math.max(0, Math.min(1, (x - grid.minX) / grid.widthM));
    const v = Math.max(0, Math.min(1, (z - grid.minZ) / grid.depthM));
    const px = Math.min(splatSize - 1, Math.round(u * (splatSize - 1)));
    const py = Math.min(splatSize - 1, Math.round(v * (splatSize - 1)));
    return splatData[(py * splatSize + px) * 4 + 2] / 255;
  };

  const rand = mulberry32(seed);
  const corridorList: TreePlacement[] = [];
  const midList: TreePlacement[] = [];
  const outerList: TreePlacement[] = [];

  const pad = 25;

  // Shared cell-skipping lattice iterator over distGrid so huge domains (350 km^2+) skip barren rock/glacier cells
  const visitBandLattice = (
    step: number,
    minDist: number,
    maxDist: number,
    onSample: (jx: number, jz: number, dM: number) => void
  ) => {
    const originX = grid.minX + pad;
    const originZ = grid.minZ + pad;
    const limitX = grid.maxX - pad;
    const limitZ = grid.maxZ - pad;
    const padMargin = diagM + step * 0.5;

    for (let r = 0; r < distN; r++) {
      const lowZ = Math.max(originZ, grid.minZ + r * dzM);
      const highZ = Math.min(limitZ, grid.minZ + (r + 1) * dzM);
      if (lowZ >= highZ) continue;
      let kz0 = Math.max(0, Math.floor((lowZ - originZ) / step));
      while (originZ + kz0 * step < lowZ) kz0++;

      for (let c = 0; c < distN; c++) {
        const cellD = distGrid[r * distN + c];
        if (cellD > maxDist + padMargin || cellD < minDist - padMargin) continue;

        const lowX = Math.max(originX, grid.minX + c * dxM);
        const highX = Math.min(limitX, grid.minX + (c + 1) * dxM);
        if (lowX >= highX) continue;
        let kx0 = Math.max(0, Math.floor((lowX - originX) / step));
        while (originX + kx0 * step < lowX) kx0++;

        for (let kz = kz0; ; kz++) {
          const z = originZ + kz * step;
          if (z >= highZ) break;
          for (let kx = kx0; ; kx++) {
            const x = originX + kx * step;
            if (x >= highX) break;
            const jx = x + (rand() - 0.5) * step * 0.85;
            const jz = z + (rand() - 0.5) * step * 0.85;
            const dM = sampleDistM(jx, jz);
            if (dM <= minDist || dM > maxDist) continue;
            onSample(jx, jz, dM);
          }
        }
      }
    }
  };

  if (canopyMap) {
    const { minX: cMinX, maxX: cMaxX, minY: cMinY, maxY: cMaxY } = canopyMap.mercatorBounds;
    const cSpanX = cMaxX - cMinX;
    const cSpanY = cMaxY - cMinY;
    const chmW = canopyMap.width;
    const chmH = canopyMap.height;
    const cellWM =
      (cSpanX / chmW) * Math.cos((grid.origin.originLat * Math.PI) / 180);
    const cellDM =
      (cSpanY / chmH) * Math.cos((grid.origin.originLat * Math.PI) / 180);

    const [latMinBound, lonMinBound] = localXZToLatLon(grid.origin, grid.minX + pad, grid.maxZ - pad);
    const [latMaxBound, lonMaxBound] = localXZToLatLon(grid.origin, grid.maxX - pad, grid.minZ + pad);
    const [mx0, my0] = latLonToMercator(latMinBound, lonMinBound);
    const [mx1, my1] = latLonToMercator(latMaxBound, lonMaxBound);

    const cx0 = Math.max(0, Math.floor(((mx0 - cMinX) / cSpanX) * chmW));
    const cx1 = Math.min(chmW - 1, Math.ceil(((mx1 - cMinX) / cSpanX) * chmW));
    const cy0 = Math.max(0, Math.floor(((cMaxY - my1) / cSpanY) * chmH));
    const cy1 = Math.min(chmH - 1, Math.ceil(((cMaxY - my0) / cSpanY) * chmH));

    // Precompute CHM pixel -> local XZ coordinate LUTs
    const xLut = new Float32Array(chmW);
    for (let cx = cx0; cx <= cx1; cx++) {
      const mx = cMinX + ((cx + 0.5) / chmW) * cSpanX;
      const [, lon] = mercatorToLatLon(mx, my0);
      const [lx] = latLonToLocalXZ(grid.origin, grid.origin.originLat, lon);
      xLut[cx] = lx;
    }
    const zLut = new Float32Array(chmH);
    for (let cy = cy0; cy <= cy1; cy++) {
      const my = cMaxY - ((cy + 0.5) / chmH) * cSpanY;
      const [lat] = mercatorToLatLon(mx0, my);
      const [, lz] = latLonToLocalXZ(grid.origin, lat, grid.origin.originLon);
      zLut[cy] = lz;
    }

    // Pass 1: Native 1m CHM individual crown peak anchoring
    for (let cy = cy0; cy <= cy1; cy++) {
      const bz = zLut[cy];
      for (let cx = cx0; cx <= cx1; cx++) {
        const cIdx = (cy * chmW + cx) * 4;
        const peakH = canopyMap.data[cIdx + 2] * canopyMap.heightScale;
        if (peakH < 2.0) continue;
        const cover01 = canopyMap.data[cIdx + 1] / 255;
        if (cover01 < 0.12) continue;

        const jx = xLut[cx] + (rand() - 0.5) * cellWM * 0.85;
        const jz = bz + (rand() - 0.5) * cellDM * 0.85;
        if (
          jx < grid.minX + pad ||
          jx > grid.maxX - pad ||
          jz < grid.minZ + pad ||
          jz > grid.maxZ - pad
        ) {
          continue;
        }
        if (sampleCanopy(jx, jz) < 0.08) continue;
        const [, ny] = sampleNormal(grid, jx, jz, 1.0);
        if (ny < 0.68) continue;

        const eleM = sampleElevation(grid, jx, jz);
        const y = eleM - 0.25;
        const { heightScale, widthScale } = computeAllometricTreeScales(peakH, rand());
        const decProb = resortId ? getDeciduousProbability(resortId, eleM, jx, jz) : 0;
        const species: 'conifer' | 'deciduous' =
          decProb > 0 && rand() < decProb ? 'deciduous' : 'conifer';
        const dM = sampleDistM(jx, jz);
        const tree: TreePlacement = {
          x: jx,
          y,
          z: jz,
          scale: heightScale,
          widthScale: species === 'deciduous' ? widthScale * 1.18 : widthScale,
          yaw: rand() * Math.PI * 2,
          seed: rand(),
          species
        };
        if (dM <= 160) corridorList.push(tree);
        else if (dM <= 480) midList.push(tree);
        else outerList.push(tree);
      }
    }

    // Pass 2: 3-band closed-canopy CHM infill strictly inside dense forest plateaus (keeps clearings & trails open)
    const runChmInfillBand = (
      step: number,
      minDist: number,
      maxDist: number,
      minCanopy: number,
      minCover: number,
      minHeightM: number,
      probMul: number,
      probCap: number,
      saplingFrac: number,
      baseHeightFrac: number,
      out: TreePlacement[]
    ) => {
      visitBandLattice(step, minDist, maxDist, (jx, jz) => {
        if (sampleCanopy(jx, jz) < minCanopy) return;

        const [lat, lon] = localXZToLatLon(grid.origin, jx, jz);
        const { heightM, cover01 } = sampleCanopyHeightMap(canopyMap, lat, lon);
        if (cover01 < minCover || heightM < minHeightM) return;
        if (rand() >= Math.min(probCap, cover01 * probMul)) return;

        const [, ny] = sampleNormal(grid, jx, jz, 1.0);
        if (ny < 0.68) return;
        const eleM = sampleElevation(grid, jx, jz);
        const isSapling = saplingFrac > 0 && rand() < saplingFrac;
        const treeH = isSapling
          ? Math.max(2.6, Math.min(6.6, heightM * (0.30 + rand() * 0.24)))
          : heightM * (baseHeightFrac + rand() * 0.26);
        const { heightScale, widthScale } = computeAllometricTreeScales(treeH, rand());
        const decProb = resortId ? getDeciduousProbability(resortId, eleM, jx, jz) : 0;
        const species: 'conifer' | 'deciduous' =
          decProb > 0 && rand() < decProb ? 'deciduous' : 'conifer';
        out.push({
          x: jx,
          y: eleM - 0.25,
          z: jz,
          scale: heightScale,
          widthScale: species === 'deciduous' ? widthScale * 1.18 : widthScale,
          yaw: rand() * Math.PI * 2,
          seed: rand(),
          species
        });
      });
    };

    runChmInfillBand(preset.chmSteps[0], -1, 180, 0.22, 0.48, 4.0, 0.94, 0.86, 0.30, 0.72, corridorList);
    runChmInfillBand(preset.chmSteps[1], 180, 550, 0.26, 0.54, 4.5, 0.78, 0.78, 0.0, 0.74, midList);
    runChmInfillBand(preset.chmSteps[2], 550, Infinity, 0.30, 0.60, 5.0, 0.65, 0.65, 0.0, 0.78, outerList);
  } else {
    const runBand = (
      step: number,
      minDist: number,
      maxDist: number,
      minCanopy: number,
      probMul: number,
      saplingFrac: number,
      scaleMin: number,
      scaleRange: number,
      out: TreePlacement[]
    ) => {
      visitBandLattice(step, minDist, maxDist, (jx, jz) => {
        const canopy = sampleCanopy(jx, jz);
        if (canopy < minCanopy || rand() > Math.min(1, canopy * probMul)) return;
        const [, ny] = sampleNormal(grid, jx, jz, 1.0);
        if (ny < 0.75) return;

        const eleM = sampleElevation(grid, jx, jz);
        const y = eleM - 0.25;
        const isSapling = saplingFrac > 0 && rand() < saplingFrac;
        const scale = isSapling ? 0.56 + rand() * 0.30 : scaleMin + rand() * scaleRange;
        const decProb = resortId ? getDeciduousProbability(resortId, eleM, jx, jz) : 0;
        const species: 'conifer' | 'deciduous' =
          decProb > 0 && rand() < decProb ? 'deciduous' : 'conifer';
        out.push({
          x: jx,
          y,
          z: jz,
          scale,
          widthScale: species === 'deciduous' ? scale * 1.18 : undefined,
          yaw: rand() * Math.PI * 2,
          seed: rand(),
          species
        });
      });
    };

    // Band 1: dense trailside corridor (0..140 m), 28% understory saplings
    runBand(preset.fallbackSteps[0], -1, 140, 0.14, 1.25, 0.28, 0.92, 0.92, corridorList);
    // Band 2: mid mountain flanks (140..420 m)
    runBand(preset.fallbackSteps[1], 140, 420, 0.16, 1.10, 0, 0.96, 0.88, midList);
    // Band 3: outer scenic ridges (> 420 m)
    runBand(preset.fallbackSteps[2], 420, Infinity, 0.20, 0.96, 0, 1.05, 0.90, outerList);
  }

  const downsample = <T>(arr: T[], max: number): T[] => {
    if (arr.length <= max) return arr;
    const out: T[] = [];
    const stride = arr.length / max;
    for (let i = 0; i < max; i++) {
      out.push(arr[Math.floor(i * stride)]);
    }
    return out;
  };

  const finalCorridor = downsample(corridorList, maxCorridor);
  const finalMid = downsample(midList, maxMid);
  const finalOuter = downsample(outerList, maxOuter);

  // 2. Partition into chunkDivs x chunkDivs spatial chunks
  const buckets: TreePlacement[][] = Array.from({ length: chunkDivs * chunkDivs }, () => []);
  const addToBucket = (list: TreePlacement[]) => {
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const ci = Math.max(
        0,
        Math.min(chunkDivs - 1, Math.floor(((t.x - grid.minX) / grid.widthM) * chunkDivs))
      );
      const ri = Math.max(
        0,
        Math.min(chunkDivs - 1, Math.floor(((t.z - grid.minZ) / grid.depthM) * chunkDivs))
      );
      buckets[ri * chunkDivs + ci].push(t);
    }
  };
  addToBucket(finalCorridor);
  addToBucket(finalMid);
  addToBucket(finalOuter);

  const chunkW = grid.widthM / chunkDivs;
  const chunkD = grid.depthM / chunkDivs;
  const chunks: TreeChunk[] = [];
  let totalTrees = 0;

  for (let ri = 0; ri < chunkDivs; ri++) {
    for (let ci = 0; ci < chunkDivs; ci++) {
      const trees = buckets[ri * chunkDivs + ci];
      if (trees.length === 0) continue;

      // Fisher-Yates shuffle so far LOD thinning via mesh.count is spatially uniform
      for (let i = trees.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = trees[i];
        trees[i] = trees[j];
        trees[j] = tmp;
      }

      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < trees.length; i++) {
        if (trees[i].y < minY) minY = trees[i].y;
        if (trees[i].y > maxY) maxY = trees[i].y;
      }

      chunks.push({
        id: `c_${ri}_${ci}`,
        cx: grid.minX + (ci + 0.5) * chunkW,
        cz: grid.minZ + (ri + 0.5) * chunkD,
        minY,
        maxY,
        halfX: chunkW * 0.5,
        halfZ: chunkD * 0.5,
        trees
      });
      totalTrees += trees.length;
    }
  }

  return {
    chunks,
    totalTrees,
    corridorTrees: finalCorridor.length,
    midTrees: finalMid.length,
    outerTrees: finalOuter.length
  };
}
