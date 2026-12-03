import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import resortsData from '../src/data/resorts.json';
import { ResortPisteWay, SkiRunDifficulty } from '../src/types/gpx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const pistesDir = path.join(repoRoot, 'public', 'data', 'pistes');

const OVERPASS_ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter'
];

const GLADE_NAME_RE = /\b(glade|glades|woods|trees|forest|chute|chutes|bowl)\b/i;

function mapOsmDifficulty(raw?: string): SkiRunDifficulty | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'novice' || v === 'easy') return 'green';
  if (v === 'intermediate') return 'blue';
  if (v === 'advanced') return 'black';
  if (v === 'expert' || v === 'freeride' || v === 'extreme') return 'double-black';
  return null;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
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

async function queryOverpassWithRetry(
  lat: number,
  lon: number,
  radiusKm: number,
  preferredStartIdx: number
): Promise<OverpassElement[]> {
  const bbox = computeBoundingBox(lat, lon, radiusKm);
  const query = `[out:json][timeout:35];(way["piste:type"="downhill"](${bbox});way["piste:type"="freeride"](${bbox});way["piste:grooming"~"gladed|backcountry"](${bbox}););out geom;`;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const endpoint = OVERPASS_ENDPOINTS[(preferredStartIdx + attempt) % OVERPASS_ENDPOINTS.length];
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'SkiTraxExplorer/1.0'
        },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(40000)
      });

      if (resp.status === 429 || resp.status >= 500) {
        await sleep(1200 * (attempt + 1));
        continue;
      }

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }

      const json = (await resp.json()) as { elements?: OverpassElement[] };
      return json.elements || [];
    } catch (err) {
      lastErr = err;
      await sleep(1200 * (attempt + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Overpass API failed');
}

function convertElementsToWays(elements: OverpassElement[]): ResortPisteWay[] {
  const ways: ResortPisteWay[] = [];

  for (const el of elements) {
    if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
    const tags = el.tags || {};
    const name = (tags.name || tags['piste:name'] || '').trim();
    const difficulty = mapOsmDifficulty(tags['piste:difficulty']);
    const pisteType = (tags['piste:type'] || '').toLowerCase();
    const grooming = (tags['piste:grooming'] || '').toLowerCase();

    const isGlade =
      pisteType === 'freeride' ||
      /gladed|backcountry/.test(grooming) ||
      GLADE_NAME_RE.test(name);

    const coords: [number, number][] = el.geometry.map((pt) => [
      Number(pt.lat.toFixed(5)),
      Number(pt.lon.toFixed(5))
    ]);

    let minLat = 90;
    let maxLat = -90;
    let minLon = 180;
    let maxLon = -180;
    for (const [lat, lon] of coords) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }

    const first = coords[0];
    const last = coords[coords.length - 1];
    const isArea =
      coords.length >= 4 &&
      Math.abs(first[0] - last[0]) < 1e-5 &&
      Math.abs(first[1] - last[1]) < 1e-5;

    ways.push({
      name,
      difficulty,
      isGlade,
      isArea,
      bounds: [
        [minLat, minLon],
        [maxLat, maxLon]
      ],
      coords
    });
  }

  return ways;
}

async function main() {
  const force = process.argv.includes('--force');
  fs.mkdirSync(pistesDir, { recursive: true });

  const resorts = resortsData.resorts;
  console.log(`Fetching official OSM piste & glade ratings for ${resorts.length} resorts...`);

  const pending: Array<{ idx: number; resort: (typeof resorts)[number] }> = [];
  for (let i = 0; i < resorts.length; i++) {
    const r = resorts[i];
    const outFile = path.join(pistesDir, `${r.id}.json`);
    if (!force && fs.existsSync(outFile)) {
      const existing = JSON.parse(fs.readFileSync(outFile, 'utf8')) as ResortPisteWay[];
      console.log(`[${i + 1}/${resorts.length}] ${r.name}: cached (${existing.length} pistes)`);
    } else {
      pending.push({ idx: i, resort: r });
    }
  }

  // Run 2 workers in parallel across separate Overpass mirrors
  let cursor = 0;
  async function worker(workerId: number) {
    while (cursor < pending.length) {
      const item = pending[cursor++];
      const { idx, resort: r } = item;
      const outFile = path.join(pistesDir, `${r.id}.json`);
      try {
        const elements = await queryOverpassWithRetry(r.lat, r.lon, r.radiusKm, workerId);
        const ways = convertElementsToWays(elements);
        const withDiff = ways.filter((w) => w.difficulty !== null).length;
        const glades = ways.filter((w) => w.isGlade).length;
        fs.writeFileSync(outFile, JSON.stringify(ways), 'utf8');
        console.log(
          `[${idx + 1}/${resorts.length}] ${r.name}: ${ways.length} pistes (${withDiff} rated, ${glades} glades/freeride)`
        );
      } catch (err) {
        console.error(
          `[${idx + 1}/${resorts.length}] ${r.name}: FAILED (${err instanceof Error ? err.message : String(err)})`
        );
      }
      await sleep(500);
    }
  }

  await Promise.all([worker(0), worker(1)]);
}

main();
