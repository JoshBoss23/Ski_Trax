import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import resortsData from '../src/data/resorts.json';
import {
  ResortBuildingPoly,
  ResortInfraData,
  ResortLiftWay,
  ResortPisteWay
} from '../src/types/gpx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const tracksIndexPath = path.join(repoRoot, 'public', 'data', 'tracks-index.json');
const pistesDir = path.join(repoRoot, 'public', 'data', 'pistes');
const infraDir = path.join(repoRoot, 'public', 'data', 'infra');

const VALID_LIFT_TYPES = new Set([
  'chair_lift',
  'gondola',
  'cable_car',
  'mixed_lift',
  't-bar',
  'drag_lift',
  'platter',
  'magic_carpet'
]);

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
}

interface TrackIndexSummary {
  resortId: string;
  bounds?: [[number, number], [number, number]];
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function getResortInfraBounds(resort: (typeof resortsData.resorts)[number]): {
  w: number;
  s: number;
  e: number;
  n: number;
  pistes: ResortPisteWay[];
} {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  if (fs.existsSync(tracksIndexPath)) {
    const tracks = JSON.parse(fs.readFileSync(tracksIndexPath, 'utf8')) as TrackIndexSummary[];
    for (const trk of tracks) {
      if (trk.resortId !== resort.id || !trk.bounds) continue;
      const [[bMinLat, bMinLon], [bMaxLat, bMaxLon]] = trk.bounds;
      if (bMinLat < minLat) minLat = bMinLat;
      if (bMinLon < minLon) minLon = bMinLon;
      if (bMaxLat > maxLat) maxLat = bMaxLat;
      if (bMaxLon > maxLon) maxLon = bMaxLon;
    }
  }

  let pistes: ResortPisteWay[] = [];
  const pisteFile = path.join(pistesDir, `${resort.id}.json`);
  if (fs.existsSync(pisteFile)) {
    pistes = JSON.parse(fs.readFileSync(pisteFile, 'utf8')) as ResortPisteWay[];
    for (const p of pistes) {
      const [[bMinLat, bMinLon], [bMaxLat, bMaxLon]] = p.bounds;
      if (bMinLat < minLat) minLat = bMinLat;
      if (bMinLon < minLon) minLon = bMinLon;
      if (bMaxLat > maxLat) maxLat = bMaxLat;
      if (bMaxLon > maxLon) maxLon = bMaxLon;
    }
  }

  if (!Number.isFinite(minLat)) {
    const radKm = Math.min(resort.radiusKm, 4.5);
    const cosLat = Math.max(0.15, Math.cos((resort.lat * Math.PI) / 180));
    const dLat = (radKm * 1000) / 110540;
    const dLon = (radKm * 1000) / (111320 * cosLat);
    minLat = resort.lat - dLat;
    maxLat = resort.lat + dLat;
    minLon = resort.lon - dLon;
    maxLon = resort.lon + dLon;
  }

  const centerLat = (minLat + maxLat) * 0.5;
  const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
  const padLat = 350 / 110540;
  const padLon = 350 / (111320 * cosLat);

  return {
    s: Number((minLat - padLat).toFixed(5)),
    w: Number((minLon - padLon).toFixed(5)),
    n: Number((maxLat + padLat).toFixed(5)),
    e: Number((maxLon + padLon).toFixed(5)),
    pistes
  };
}

async function fetchOsmQuad(
  w: number,
  s: number,
  e: number,
  n: number,
  depth = 0
): Promise<OsmElement[]> {
  const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await sleep(250);
      const resp = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'SkiTraxExplorer/1.0'
        },
        signal: AbortSignal.timeout(25000)
      });

      if (resp.status === 400 && depth < 3) {
        const mx = (w + e) * 0.5;
        const my = (s + n) * 0.5;
        const out: OsmElement[] = [];
        for (const [qw, qs, qe, qn] of [
          [w, s, mx, my],
          [mx, s, e, my],
          [w, my, mx, n],
          [mx, my, e, n]
        ]) {
          const sub = await fetchOsmQuad(qw, qs, qe, qn, depth + 1);
          for (let i = 0; i < sub.length; i++) {
            out.push(sub[i]);
          }
        }
        return out;
      }

      if (resp.status === 429 || resp.status >= 500) {
        await sleep(1000 * (attempt + 1));
        continue;
      }

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }

      const json = (await resp.json()) as { elements?: OsmElement[] };
      return json.elements || [];
    } catch (err) {
      lastErr = err;
      await sleep(900 * (attempt + 1));
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('OSM API v0.6 request failed');
}

function buildInfraFromOsm(
  elements: OsmElement[],
  pistes: ResortPisteWay[],
  bounds: { w: number; s: number; e: number; n: number }
): { lifts: ResortLiftWay[]; buildings: ResortBuildingPoly[] } {
  const nodes = new Map<number, [number, number]>();
  const ways = new Map<number, OsmElement>();

  for (const el of elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodes.set(el.id, [Number(el.lat.toFixed(5)), Number(el.lon.toFixed(5))]);
    } else if (el.type === 'way' && Array.isArray(el.nodes) && el.nodes.length >= 2) {
      ways.set(el.id, el);
    }
  }

  const resolveCoords = (way: OsmElement): [number, number][] => {
    const out: [number, number][] = [];
    for (const nid of way.nodes || []) {
      const pt = nodes.get(nid);
      if (pt) out.push(pt);
    }
    return out;
  };

  const lifts: ResortLiftWay[] = [];
  const skiFeaturePts: Array<[number, number]> = [];
  for (const p of pistes) {
    for (let i = 0; i < p.coords.length; i += 2) {
      skiFeaturePts.push(p.coords[i]);
    }
  }

  for (const way of ways.values()) {
    const tags = way.tags || {};
    const aerialType = (tags.aerialway || '').toLowerCase();
    if (!VALID_LIFT_TYPES.has(aerialType)) continue;
    const coords = resolveCoords(way);
    if (coords.length < 2) continue;
    const name = (tags.name || tags['aerialway:name'] || '').trim();
    lifts.push({ name, type: aerialType, coords });
    for (let i = 0; i < coords.length; i++) {
      skiFeaturePts.push(coords[i]);
    }
  }

  const midLat = (bounds.s + bounds.n) * 0.5;
  const cosLat = Math.max(0.15, Math.cos((midLat * Math.PI) / 180));
  const isNearSkiArea = (lat: number, lon: number, maxDistM = 220): boolean => {
    for (let i = 0; i < skiFeaturePts.length; i++) {
      const dx = (lon - skiFeaturePts[i][1]) * 111320 * cosLat;
      const dy = (lat - skiFeaturePts[i][0]) * 110540;
      if (dx * dx + dy * dy <= maxDistM * maxDistM) return true;
    }
    return false;
  };

  interface BuildingCandidate {
    coords: [number, number][];
    heightM: number;
    area: number;
    priority: number;
  }

  const candidates: BuildingCandidate[] = [];
  for (const way of ways.values()) {
    const tags = way.tags || {};
    if (!tags.building) continue;
    const coords = resolveCoords(way);
    if (coords.length < 4) continue;

    let cLat = 0;
    let cLon = 0;
    for (const [lat, lon] of coords) {
      cLat += lat;
      cLon += lon;
    }
    cLat /= coords.length;
    cLon /= coords.length;
    if (cLat < bounds.s || cLat > bounds.n || cLon < bounds.w || cLon > bounds.e) continue;

    const area = approxAreaSqM(coords);
    if (area < 45) continue;

    const rawHeight = parseFloat(tags.height || '');
    const levels = parseFloat(tags['building:levels'] || '');
    const heightM = Number.isFinite(rawHeight)
      ? Math.max(4, Math.min(30, rawHeight))
      : Number.isFinite(levels)
      ? Math.max(4, Math.min(30, levels * 3.8))
      : area > 500
      ? 11.5
      : 7.5;

    const isStationOrLodge =
      Boolean(tags.aerialway) ||
      Boolean(tags.name) ||
      tags.building === 'commercial' ||
      tags.building === 'hotel' ||
      tags.amenity === 'restaurant' ||
      tags.tourism === 'alpine_hut';

    let priority = 0;
    if (isStationOrLodge) priority += 2;
    if (isNearSkiArea(cLat, cLon, 220)) priority += 2;

    candidates.push({
      coords,
      heightM: Number(heightM.toFixed(1)),
      area,
      priority
    });
  }

  candidates.sort((a, b) => b.priority - a.priority || b.area - a.area);
  const buildings = candidates.slice(0, 280).map(({ coords, heightM }) => ({ coords, heightM }));

  return { lifts, buildings };
}

async function fetchResortInfra(resort: (typeof resortsData.resorts)[number]): Promise<ResortInfraData> {
  const { w, s, e, n, pistes } = getResortInfraBounds(resort);
  const elements = await fetchOsmQuad(w, s, e, n, 0);
  const { lifts, buildings } = buildInfraFromOsm(elements, pistes, { w, s, e, n });
  return {
    resortId: resort.id,
    lifts,
    buildings
  };
}

function parseTargetResortId(argv: string[]): string | null {
  const eqArg = argv.find((a) => a.startsWith('--resort='));
  if (eqArg) return eqArg.split('=')[1].trim();
  const idx = argv.indexOf('--resort');
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('-')) {
    return argv[idx + 1].trim();
  }
  return null;
}

async function main() {
  const force = process.argv.includes('--force');
  const targetId = parseTargetResortId(process.argv.slice(2));

  fs.mkdirSync(infraDir, { recursive: true });
  const resorts = targetId
    ? resortsData.resorts.filter((r) => r.id === targetId)
    : resortsData.resorts;

  if (resorts.length === 0) {
    console.error(`No matching resort found for "${targetId}".`);
    process.exit(1);
  }

  console.log(`Fetching OSM v0.6 lifts & buildings for ${resorts.length} resort(s)...`);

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
      const data = await fetchResortInfra(r);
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
