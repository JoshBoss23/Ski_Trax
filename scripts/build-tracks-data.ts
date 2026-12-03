import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ResortPisteWay, SkiTrackDataset } from '../src/types/gpx';
import { matchResortForGpx, parseGpxXml } from '../src/utils/gpxParser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const dataDir = path.join(repoRoot, 'Data_and_images');
const outDir = path.join(repoRoot, 'public', 'data');
const pistesDir = path.join(outDir, 'pistes');
const tracksOutDir = path.join(outDir, 'tracks');

const pisteCache = new Map<string, ResortPisteWay[]>();

function loadResortPistes(resortId: string): ResortPisteWay[] | undefined {
  if (pisteCache.has(resortId)) return pisteCache.get(resortId);
  const file = path.join(pistesDir, `${resortId}.json`);
  if (!fs.existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as ResortPisteWay[];
    pisteCache.set(resortId, parsed);
    return parsed;
  } catch {
    return undefined;
  }
}

function walkGpxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkGpxFiles(fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.gpx')) {
      results.push(fullPath);
    }
  }
  return results;
}

function detectKnownDuplicate(baseName: string): { isDuplicate: boolean; duplicateReason: string } {
  if (baseName.endsWith('(1)')) {
    return { isDuplicate: true, duplicateReason: 'Exact duplicate file (1)' };
  }
  if (baseName === 'Northstar_2022-2023_2-2') {
    return { isDuplicate: true, duplicateReason: 'Exact duplicate of Day_6_2022-2023_Northstar' };
  }
  if (baseName === 'Day_4_Session_1_2023-2024' || baseName === 'Day_4_Session_2_2023-2024') {
    return { isDuplicate: true, duplicateReason: 'Included in combined Day_4_2023-2024.gpx' };
  }
  if (baseName === 'Heavenly_2022-2023_1-31_2-1') {
    return { isDuplicate: true, duplicateReason: 'Combined rollup of Day 4 & Day 5 Heavenly' };
  }
  if (baseName === 'Keystone_2022-2023_1-27_1-29') {
    return { isDuplicate: true, duplicateReason: 'Combined rollup of Day 1-3 Keystone' };
  }
  if (baseName.startsWith('Jan-') && baseName.endsWith('-2022-Tracks')) {
    return {
      isDuplicate: true,
      duplicateReason: 'Secondary barometer recording of Smugglers Notch (covered by Day 6-8)'
    };
  }
  return { isDuplicate: false, duplicateReason: '' };
}

function main() {
  const t0 = Date.now();
  const gpxFiles = walkGpxFiles(dataDir).sort((a, b) => a.localeCompare(b));

  fs.rmSync(tracksOutDir, { recursive: true, force: true });
  fs.mkdirSync(tracksOutDir, { recursive: true });

  const tracksIndex: SkiTrackDataset[] = [];
  const seenSignatures = new Map<string, string>();
  let totalPointsBytes = 0;
  let trackSeq = 0;

  for (const filePath of gpxFiles) {
    const relPath = path.relative(repoRoot, filePath).replace(/\\/g, '/');
    const fileName = path.basename(filePath);
    const baseName = path.basename(filePath, path.extname(filePath));
    const xmlText = fs.readFileSync(filePath, 'utf8');

    const dupInfo = detectKnownDuplicate(baseName);
    trackSeq++;
    const id = `trk-${trackSeq}`;
    const resortMatch = matchResortForGpx(xmlText);
    const pistes = resortMatch ? loadResortPistes(resortMatch.id) : undefined;

    const parsed = parseGpxXml(xmlText, fileName, {
      id,
      relPath,
      isDuplicate: dupInfo.isDuplicate,
      duplicateReason: dupInfo.duplicateReason,
      pistes
    });
    if (!parsed) continue;

    // Automatic exact-duplicate fallback detection (same resort + start timestamp + raw point count)
    const sig = `${parsed.track.resortId}|${parsed.track.startTimeMs}|${parsed.track.rawPointCount}`;
    if (!parsed.track.isDuplicate && parsed.track.startTimeMs > 0) {
      const existingName = seenSignatures.get(sig);
      if (existingName) {
        parsed.track.isDuplicate = true;
        parsed.track.duplicateReason = `Exact duplicate of ${existingName}`;
      } else {
        seenSignatures.set(sig, parsed.track.fileName);
      }
    }

    tracksIndex.push(parsed.track);
    const geomJson = JSON.stringify(parsed.geometry);
    totalPointsBytes += Buffer.byteLength(geomJson, 'utf8');
    fs.writeFileSync(path.join(tracksOutDir, `${id}.json`), geomJson, 'utf8');
  }

  const indexPath = path.join(outDir, 'tracks-index.json');
  const indexJson = JSON.stringify(tracksIndex);
  fs.writeFileSync(indexPath, indexJson, 'utf8');

  const elapsedMs = Date.now() - t0;
  const indexKb = (Buffer.byteLength(indexJson, 'utf8') / 1024).toFixed(1);
  const geomMb = (totalPointsBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `Parsed ${tracksIndex.length}/${gpxFiles.length} GPX files in ${elapsedMs} ms -> ` +
      `tracks-index.json (${indexKb} KB), ${tracksIndex.length} track geometry files (${geomMb} MB total)`
  );
}

main();
