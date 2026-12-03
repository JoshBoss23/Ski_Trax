import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import resortsData from '../src/data/resorts.json';
import { ResortBuildingPoly, ResortInfraData, ResortLiftWay } from '../src/types/gpx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const infraDir = path.join(repoRoot, 'public', 'data', 'infra');

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBoundingBox(lat: number, lon: number, radiusKm: number): string {
  const dLat = radiusKm / 111.195;
  const dLon = radiusKm / (111.195 * Math.cos((lat * Math.PI) / 180));
  const s = (lat - dLat).toFixed(4);
  const w = (lon - dLon).toFixed(4);
  const n = (lat + dLat).toFixed(4);
  const e = (lon + dLon).toFixed(4);
  return `${s},${w},${n},${e}`;
}

function approxAreaSqM(coords: [number, number][]): number {
  if (coords.length < 3) return 0;
  const lat0 = coords[0][0];
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  let area = 0;
  for (let i = 0; i < coords.length; i++) {
    const j = (i + 1) % coords.length;
    const x1 = coords[i][1] * 111320 * cosLat;
    const y1 = coords[i][0] * 110540;
    const x2 = coords[j][1] * 111320 * cosLat;
    const y2 = coords[j][0] * 110540;
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) * 0.5;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function runOverpass(query: string, preferredIdx = 0): Promise<OverpassElement[]> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const endpoint = OVERPASS_ENDPOINTS[(preferredIdx + attempt) % OVERPASS_ENDPOINTS.length];
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'SkiTraxExplorer/1.0'
        },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(25000)
      });

      if (resp.status === 429 || resp.status >= 500) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }
      const json = (await resp.json()) as { elements?: OverpassElement[] };
      return json.elements || [];
    } catch (err) {
      lastErr = err;
      await sleep(1000 * (attempt + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Overpass API failed');
}

function parseLifts(elements: OverpassElement[]): ResortLiftWay[] {
  const lifts: ResortLiftWay[] = [];
  for (const el of elements) {
    if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
    const tags = el.tags || {};
    const type = (tags.aerialway || '').toLowerCase();
    if (!type || type === 'pylon' || type === 'station') continue;
    const name = (tags.name || tags['aerialway:name'] || '').trim();
    const coords: [number, number][] = el.geometry.map((pt) => [
      Number(pt.lat.toFixed(5)),
      Number(pt.lon.toFixed(5))
    ]);
    lifts.push({ name, type, coords });
  }
  return lifts;
}

function parseBuildings(
  elements: OverpassElement[],
  centerLat: number,
  centerLon: number
): ResortBuildingPoly[] {
  const candidates: Array<ResortBuildingPoly & { area: number }> = [];
  for (const el of elements) {
    if (el.type !== 'way' || !el.geometry || el.geometry.length < 4) continue;
    const tags = el.tags || {};
    if (!tags.building) continue;
    const coords: [number, number][] = el.geometry.map((pt) => [
      Number(pt.lat.toFixed(5)),
      Number(pt.lon.toFixed(5))
    ]);
    const distKm = haversineKm(centerLat, centerLon, coords[0][0], coords[0][1]);
    if (distKm > 3.5) continue;
    const area = approxAreaSqM(coords);
    if (area < 36) continue; // skip tiny sheds

    const rawHeight = parseFloat(tags.height || '');
    const levels = parseFloat(tags['building:levels'] || '');
    const heightM = Number.isFinite(rawHeight)
      ? Math.max(4, Math.min(28, rawHeight))
      : Number.isFinite(levels)
      ? Math.max(4, Math.min(28, levels * 3.8))
      : area > 450
      ? 11
      : 7.5;

    candidates.push({ coords, heightM: Number(heightM.toFixed(1)), area });
  }
  candidates.sort((a, b) => b.area - a.area);
  return candidates.slice(0, 250).map(({ coords, heightM }) => ({ coords, heightM }));
}

async function fetchResortInfra(
  resort: (typeof resortsData.resorts)[number],
  idx: number
): Promise<ResortInfraData> {
  const bbox = computeBoundingBox(resort.lat, resort.lon, Math.min(resort.radiusKm, 6.5));
  const liftFilter = 'chair_lift|gondola|cable_car|t-bar|drag_lift|platter|magic_carpet|mixed_lift';

  // Priority 1: Lifts (small, fast query)
  let lifts: ResortLiftWay[] = [];
  try {
    const liftQuery = `[out:json][timeout:25];way["aerialway"~"${liftFilter}"](${bbox});out geom;`;
    const liftEls = await runOverpass(liftQuery, idx);
    lifts = parseLifts(liftEls);
  } catch {
    if (resort.id === 'hunter') {
      const tightBbox = '42.190,-74.252,42.216,-74.198';
      const liftQuery = `[out:json][timeout:25];way["aerialway"~"${liftFilter}"](${tightBbox});out geom;`;
      const liftEls = await runOverpass(liftQuery, idx + 1);
      lifts = parseLifts(liftEls);
    }
  }

  // Priority 2: Buildings (best-effort; do not fail lifts if buildings time out)
  let buildings: ResortBuildingPoly[] = [];
  try {
    const bldgBbox =
      resort.id === 'hunter'
        ? '42.190,-74.252,42.216,-74.198'
        : computeBoundingBox(resort.lat, resort.lon, 3.2);
    const bldgQuery = `[out:json][timeout:25];way["building"](${bldgBbox});out geom;`;
    const bldgEls = await runOverpass(bldgQuery, idx + 1);
    buildings = parseBuildings(bldgEls, resort.lat, resort.lon);
  } catch (err) {
    console.warn(
      `  [${resort.name}] buildings skipped (${err instanceof Error ? err.message : String(err)})`
    );
  }

  return {
    resortId: resort.id,
    lifts,
    buildings
  };
}

async function main() {
  const force = process.argv.includes('--force');
  const resortArg = process.argv.find((a) => a.startsWith('--resort='));
  const targetId = resortArg ? resortArg.split('=')[1].trim() : null;

  fs.mkdirSync(infraDir, { recursive: true });
  const resorts = targetId
    ? resortsData.resorts.filter((r) => r.id === targetId)
    : resortsData.resorts;

  if (resorts.length === 0) {
    console.error(`No matching resort found for "${targetId}".`);
    process.exit(1);
  }

  console.log(`Fetching OSM lifts & buildings for ${resorts.length} resort(s)...`);

  for (let i = 0; i < resorts.length; i++) {
    const r = resorts[i];
    const outFile = path.join(infraDir, `${r.id}.json`);
    if (!force && fs.existsSync(outFile)) {
      const existing = JSON.parse(fs.readFileSync(outFile, 'utf8')) as ResortInfraData;
      console.log(
        `[${i + 1}/${resorts.length}] ${r.name}: cached (${existing.lifts.length} lifts, ${existing.buildings.length} buildings)`
      );
      continue;
    }

    try {
      const data = await fetchResortInfra(r, i);
      fs.writeFileSync(outFile, JSON.stringify(data), 'utf8');
      console.log(
        `[${i + 1}/${resorts.length}] ${r.name}: ${data.lifts.length} lifts, ${data.buildings.length} buildings`
      );
    } catch (err) {
      console.error(
        `[${i + 1}/${resorts.length}] ${r.name}: FAILED (${err instanceof Error ? err.message : String(err)})`
      );
    }
  }
}

main();
