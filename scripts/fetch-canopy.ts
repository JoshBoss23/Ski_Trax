import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import resortsData from '../src/data/resorts.json';
import { ResortPisteWay } from '../src/types/gpx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const tracksIndexPath = path.join(repoRoot, 'public', 'data', 'tracks-index.json');
const pistesDir = path.join(repoRoot, 'public', 'data', 'pistes');
const canopyDir = path.join(repoRoot, 'public', 'data', 'canopy');

const MERC_R = 6378137;
const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LON_EQ = 111320;
const CHM_BASE_URL =
  'https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm';

interface ResortEntry {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusKm: number;
}

interface TrackIndexSummary {
  resortId: string;
  bounds?: [[number, number], [number, number]];
}

interface BigTiffInfo {
  width: number;
  height: number;
  compression: number;
  predictor: number;
  rowsPerStrip: number;
  stripOffsets: BigUint64Array;
  stripByteCounts: BigUint64Array;
  pixelScaleX: number;
  pixelScaleY: number;
  tieX: number;
  tieY: number;
}

function latLonToMercator(lat: number, lon: number): [number, number] {
  const mx = ((lon * Math.PI) / 180) * MERC_R;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const my = Math.log(Math.tan(Math.PI / 4 + (clampedLat * Math.PI) / 360)) * MERC_R;
  return [mx, my];
}

function tileXYToQuadKey(tx: number, ty: number, zoom: number): string {
  let qk = '';
  for (let i = zoom; i > 0; i--) {
    let digit = 0;
    const mask = 1 << (i - 1);
    if ((tx & mask) !== 0) digit += 1;
    if ((ty & mask) !== 0) digit += 2;
    qk += digit;
  }
  return qk;
}

function latLonToTileInt(lat: number, lon: number, zoom: number): [number, number] {
  const n = 1 << zoom;
  const x = Math.max(0, Math.min(n - 1, Math.floor(((lon + 180) / 360) * n)));
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  const y = Math.max(
    0,
    Math.min(
      n - 1,
      Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)
    )
  );
  return [x, y];
}

function getCoveringQuadKeys(
  minLat: number,
  maxLat: number,
  minLon: number,
  maxLon: number,
  zoom = 9
): string[] {
  const [txMin, tyMin] = latLonToTileInt(maxLat, minLon, zoom);
  const [txMax, tyMax] = latLonToTileInt(minLat, maxLon, zoom);
  const keys: string[] = [];
  for (let ty = tyMin; ty <= tyMax; ty++) {
    for (let tx = txMin; tx <= txMax; tx++) {
      keys.push(tileXYToQuadKey(tx, ty, zoom));
    }
  }
  return keys;
}

async function fetchRangeWithRetry(
  url: string,
  startByte: number,
  endByte: number,
  retries = 3
): Promise<Buffer> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: { Range: `bytes=${startByte}-${endByte}` },
        signal: AbortSignal.timeout(45000)
      });
      if (!resp.ok && resp.status !== 206) {
        throw new Error(`HTTP ${resp.status} fetching range ${startByte}-${endByte}`);
      }
      return Buffer.from(await resp.arrayBuffer());
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Range fetch failed');
}

const TIFF_TYPE_BYTES: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
  16: 8,
  17: 8,
  18: 8
};

async function readBigTiffHeader(url: string): Promise<BigTiffInfo> {
  const head = await fetchRangeWithRetry(url, 0, 65535);
  const endian = head.subarray(0, 2).toString('ascii');
  const version = head.readUInt16LE(2);
  if (endian !== 'II' || version !== 43) {
    throw new Error(`Expected little-endian BigTIFF (II/43), got ${endian}/${version}`);
  }

  const ifdOffset = Number(head.readBigUInt64LE(8));
  let ifdBuf = head;
  let ifdRel = ifdOffset;
  if (ifdOffset + 16 > head.length) {
    ifdBuf = await fetchRangeWithRetry(url, ifdOffset, ifdOffset + 4095);
    ifdRel = 0;
  }

  const numEntries = Number(ifdBuf.readBigUInt64LE(ifdRel));
  if (ifdRel + 8 + numEntries * 20 > ifdBuf.length) {
    ifdBuf = await fetchRangeWithRetry(
      url,
      ifdOffset,
      ifdOffset + 8 + numEntries * 20 + 64
    );
    ifdRel = 0;
  }

  interface TagEntry {
    tag: number;
    type: number;
    count: number;
    inlineBytes: Buffer;
    valueOffset: number;
  }

  const tags = new Map<number, TagEntry>();
  for (let i = 0; i < numEntries; i++) {
    const o = ifdRel + 8 + i * 20;
    const tag = ifdBuf.readUInt16LE(o);
    const type = ifdBuf.readUInt16LE(o + 2);
    const count = Number(ifdBuf.readBigUInt64LE(o + 4));
    const inlineBytes = ifdBuf.subarray(o + 12, o + 20);
    const valueOffset = Number(ifdBuf.readBigUInt64LE(o + 12));
    tags.set(tag, { tag, type, count, inlineBytes, valueOffset });
  }

  const readScalar = (tag: number, fallback = 0): number => {
    const entry = tags.get(tag);
    if (!entry) return fallback;
    if (entry.type === 3) return entry.inlineBytes.readUInt16LE(0);
    if (entry.type === 4) return entry.inlineBytes.readUInt32LE(0);
    if (entry.type === 16) return Number(entry.inlineBytes.readBigUInt64LE(0));
    return entry.valueOffset;
  };

  const readBytesForTag = async (tag: number): Promise<{ entry: TagEntry; buf: Buffer }> => {
    const entry = tags.get(tag);
    if (!entry) throw new Error(`Missing required TIFF tag ${tag}`);
    const elemSize = TIFF_TYPE_BYTES[entry.type] ?? 1;
    const byteLen = entry.count * elemSize;
    if (byteLen <= 8) {
      return { entry, buf: entry.inlineBytes.subarray(0, byteLen) };
    }
    if (entry.valueOffset + byteLen <= head.length) {
      return { entry, buf: head.subarray(entry.valueOffset, entry.valueOffset + byteLen) };
    }
    const buf = await fetchRangeWithRetry(
      url,
      entry.valueOffset,
      entry.valueOffset + byteLen - 1
    );
    return { entry, buf };
  };

  const width = readScalar(256);
  const height = readScalar(257);
  const compression = readScalar(259, 1);
  const predictor = readScalar(317, 1);
  const rowsPerStrip = Math.max(1, readScalar(278, 1));

  const [scaleTag, tieTag] = await Promise.all([readBytesForTag(33550), readBytesForTag(33922)]);
  const pixelScaleX = scaleTag.buf.readDoubleLE(0);
  const pixelScaleY = scaleTag.buf.readDoubleLE(8);
  const tieX = tieTag.buf.readDoubleLE(24);
  const tieY = tieTag.buf.readDoubleLE(32);

  const offsetsEntry = tags.get(273);
  const countsEntry = tags.get(279);
  if (!offsetsEntry || !countsEntry) {
    throw new Error('Missing StripOffsets or StripByteCounts');
  }

  const readUint64Array = async (entry: TagEntry): Promise<BigUint64Array> => {
    const elemSize = TIFF_TYPE_BYTES[entry.type] ?? 8;
    const byteLen = entry.count * elemSize;
    const raw =
      entry.valueOffset + byteLen <= head.length
        ? head.subarray(entry.valueOffset, entry.valueOffset + byteLen)
        : await fetchRangeWithRetry(url, entry.valueOffset, entry.valueOffset + byteLen - 1);

    const out = new BigUint64Array(entry.count);
    for (let i = 0; i < entry.count; i++) {
      out[i] = elemSize === 8 ? raw.readBigUInt64LE(i * 8) : BigInt(raw.readUInt32LE(i * 4));
    }
    return out;
  };

  const [stripOffsets, stripByteCounts] = await Promise.all([
    readUint64Array(offsetsEntry),
    readUint64Array(countsEntry)
  ]);

  return {
    width,
    height,
    compression,
    predictor,
    rowsPerStrip,
    stripOffsets,
    stripByteCounts,
    pixelScaleX,
    pixelScaleY,
    tieX,
    tieY
  };
}

function getResortExpandedBounds(resort: ResortEntry): {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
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

  const pisteFile = path.join(pistesDir, `${resort.id}.json`);
  if (fs.existsSync(pisteFile)) {
    const pistes = JSON.parse(fs.readFileSync(pisteFile, 'utf8')) as ResortPisteWay[];
    for (const p of pistes) {
      const [[bMinLat, bMinLon], [bMaxLat, bMaxLon]] = p.bounds;
      if (bMinLat < minLat) minLat = bMinLat;
      if (bMinLon < minLon) minLon = bMinLon;
      if (bMaxLat > maxLat) maxLat = bMaxLat;
      if (bMaxLon > maxLon) maxLon = bMaxLon;
    }
  }

  if (!Number.isFinite(minLat)) {
    const cosLat = Math.max(0.15, Math.cos((resort.lat * Math.PI) / 180));
    const rLat = (resort.radiusKm * 1000) / METERS_PER_DEG_LAT;
    const rLon = (resort.radiusKm * 1000) / (METERS_PER_DEG_LON_EQ * cosLat);
    minLat = resort.lat - rLat;
    maxLat = resort.lat + rLat;
    minLon = resort.lon - rLon;
    maxLon = resort.lon + rLon;
  }

  // Expand by 1500 m (> 1350 m DEM margin so 1m CHM covers the full rendered terrain)
  const centerLat = (minLat + maxLat) * 0.5;
  const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
  const padLat = 1500 / METERS_PER_DEG_LAT;
  const padLon = 1500 / (METERS_PER_DEG_LON_EQ * cosLat);

  return {
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
    minLon: minLon - padLon,
    maxLon: maxLon + padLon
  };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  data.copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(crc, 8 + data.length);
  return chunk;
}

function writeOpaqueRgbPng(filePath: string, width: number, height: number, rgbData: Uint8Array) {
  // Use PNG Sub filter (filter byte = 1) for compact lossless compression without premultiplied alpha
  const rowStride = width * 3;
  const raw = Buffer.allocUnsafe(height * (1 + rowStride));
  for (let y = 0; y < height; y++) {
    const outRow = y * (1 + rowStride);
    const inRow = y * rowStride;
    raw[outRow] = 1; // Sub filter
    for (let i = 0; i < rowStride; i++) {
      const left = i >= 3 ? rgbData[inRow + i - 3] : 0;
      raw[outRow + 1 + i] = (rgbData[inRow + i] - left) & 0xff;
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type 2 = opaque RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const out = Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);

  fs.writeFileSync(filePath, out);
}

async function fetchResortChm(resort: ResortEntry) {
  const t0 = Date.now();
  const bounds = getResortExpandedBounds(resort);
  const [minX, minY] = latLonToMercator(bounds.minLat, bounds.minLon);
  const [maxX, maxY] = latLonToMercator(bounds.maxLat, bounds.maxLon);

  const quadkeys = getCoveringQuadKeys(bounds.minLat, bounds.maxLat, bounds.minLon, bounds.maxLon, 9);
  console.log(
    `[${resort.id}] Fetching 1m CHM quadkeys=${quadkeys.join(', ')} mercator=(${minX.toFixed(0)}..${maxX.toFixed(0)}, ${minY.toFixed(0)}..${maxY.toFixed(0)})`
  );

  // Inspect headers for covering quadkey tiles
  const metas = await Promise.all(
    quadkeys.map(async (qk) => {
      const url = `${CHM_BASE_URL}/${qk}.tif`;
      try {
        const info = await readBigTiffHeader(url);
        return { qk, url, info };
      } catch (err) {
        console.warn(`[${resort.id}] Skipping quadkey ${qk}: ${(err as Error).message}`);
        return null;
      }
    })
  );
  const validTiles = metas.filter((m): m is NonNullable<typeof m> => m !== null);
  if (validTiles.length === 0) {
    throw new Error(`No CHM tiles available for ${resort.id}`);
  }

  const refScaleX = validTiles[0].info.pixelScaleX;
  const refScaleY = validTiles[0].info.pixelScaleY;
  const rawW = Math.ceil((maxX - minX) / refScaleX);
  const rawH = Math.ceil((maxY - minY) / refScaleY);
  const rawChm = new Uint8Array(rawW * rawH);

  console.log(
    `[${resort.id}] Native crop grid: ${rawW}x${rawH} (${(refScaleX * Math.cos((resort.lat * Math.PI) / 180)).toFixed(2)} m/px ground)`
  );

  for (const tile of validTiles) {
    const { info, url, qk } = tile;
    const x0 = Math.max(0, Math.floor((minX - info.tieX) / info.pixelScaleX));
    const x1 = Math.min(info.width - 1, Math.ceil((maxX - info.tieX) / info.pixelScaleX));
    const y0 = Math.max(0, Math.floor((info.tieY - maxY) / info.pixelScaleY));
    const y1 = Math.min(info.height - 1, Math.ceil((info.tieY - minY) / info.pixelScaleY));
    if (x1 < x0 || y1 < y0) continue;

    const strip0 = Math.floor(y0 / info.rowsPerStrip);
    const strip1 = Math.floor(y1 / info.rowsPerStrip);

    // Group contiguous strips into ~5 MB Range chunks for fast parallel download
    interface StripBatch {
      startStrip: number;
      endStrip: number;
      byteStart: number;
      byteEnd: number;
    }
    const batches: StripBatch[] = [];
    const MAX_BATCH_BYTES = 5 * 1024 * 1024;
    let cur: StripBatch | null = null;

    for (let s = strip0; s <= strip1; s++) {
      const off = Number(info.stripOffsets[s]);
      const cnt = Number(info.stripByteCounts[s]);
      if (cnt === 0) continue;
      if (!cur) {
        cur = { startStrip: s, endStrip: s, byteStart: off, byteEnd: off + cnt - 1 };
      } else {
        const gap = off - (cur.byteEnd + 1);
        const newSize = off + cnt - cur.byteStart;
        if (gap >= 0 && gap <= 262144 && newSize <= MAX_BATCH_BYTES) {
          cur.endStrip = s;
          cur.byteEnd = off + cnt - 1;
        } else {
          batches.push(cur);
          cur = { startStrip: s, endStrip: s, byteStart: off, byteEnd: off + cnt - 1 };
        }
      }
    }
    if (cur) batches.push(cur);

    console.log(
      `[${resort.id}] Tile ${qk}: rows ${y0}..${y1} (${batches.length} range batches, ${(
        batches.reduce((a, b) => a + (b.byteEnd - b.byteStart + 1), 0) /
        (1024 * 1024)
      ).toFixed(2)} MB compressed)`
    );

    const rowSpan = x1 - x0 + 1;
    const dstStartX = Math.max(
      0,
      Math.round((info.tieX + x0 * info.pixelScaleX - minX) / refScaleX)
    );

    let batchCursor = 0;
    const worker = async () => {
      while (batchCursor < batches.length) {
        const b = batches[batchCursor++];
        const buf = await fetchRangeWithRetry(url, b.byteStart, b.byteEnd);
        for (let s = b.startStrip; s <= b.endStrip; s++) {
          const off = Number(info.stripOffsets[s]);
          const cnt = Number(info.stripByteCounts[s]);
          if (cnt === 0) continue;
          const relStart = off - b.byteStart;
          const compressed = buf.subarray(relStart, relStart + cnt);
          const decoded =
            info.compression === 8 ? zlib.inflateSync(compressed) : Buffer.from(compressed);

          const stripStartRow = s * info.rowsPerStrip;
          const localRows = Math.min(info.rowsPerStrip, info.height - stripStartRow);
          for (let lr = 0; lr < localRows; lr++) {
            const tileY = stripStartRow + lr;
            if (tileY < y0 || tileY > y1) continue;
            const rowOff = lr * info.width;
            if (info.predictor === 2) {
              for (let c = 1; c < info.width; c++) {
                decoded[rowOff + c] = (decoded[rowOff + c] + decoded[rowOff + c - 1]) & 0xff;
              }
            }
            const worldY = info.tieY - tileY * info.pixelScaleY;
            const rawY = Math.round((maxY - worldY) / refScaleY);
            if (rawY < 0 || rawY >= rawH) continue;
            const maxCopy = Math.min(rowSpan, rawW - dstStartX);
            if (maxCopy > 0) {
              rawChm.set(decoded.subarray(rowOff + x0, rowOff + x0 + maxCopy), rawY * rawW + dstStartX);
            }
          }
        }
      }
    };

    const workers = Array.from({ length: Math.min(4, Math.max(1, batches.length)) }, () =>
      worker()
    );
    await Promise.all(workers);
  }

  // 2. Native ~1m Popescu & Wynne Variable-Window Crown Peak Detection
  const centerLat = (bounds.minLat + bounds.maxLat) * 0.5;
  const groundMPerPx = refScaleX * Math.cos((centerLat * Math.PI) / 180);

  // Integer fixed-point smoothed height + tiebreaker (zero precision loss)
  const smoothScore = new Int32Array(rawW * rawH);
  for (let y = 0; y < rawH; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(rawH - 1, y + 1);
    for (let x = 0; x < rawW; x++) {
      const idx = y * rawW + x;
      const hC = rawChm[idx];
      if (hC < 2) continue;

      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(rawW - 1, x + 1);
      let wSum = 0;
      let valSum = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const wy = yy === y ? 2 : 1;
        const rOff = yy * rawW;
        for (let xx = x0; xx <= x1; xx++) {
          const v = rawChm[rOff + xx];
          if (v < 2) continue; // never blur across zero-height trail edges
          const w = wy * (xx === x ? 2 : 1);
          wSum += w;
          valSum += v * w;
        }
      }
      const meanFixed = Math.round((valSum * 256) / Math.max(1, wSum));
      const tie = ((x * 73856093) ^ (y * 19349663)) & 1023;
      smoothScore[idx] = (meanFixed << 10) | tie;
    }
  }

  // Precompute circular kernel offsets for rPx = 1..5
  const kernels = new Map<number, Array<[number, number]>>();
  for (let r = 1; r <= 5; r++) {
    const list: Array<[number, number]> = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (dx * dx + dy * dy <= r * r) list.push([dx, dy]);
      }
    }
    kernels.set(r, list);
  }

  const peakChm = new Uint8Array(rawW * rawH);
  let detectedCrownPeaks = 0;
  let treedPixels = 0;
  let heightSum = 0;
  let maxH = 0;

  for (let y = 0; y < rawH; y++) {
    const rOff = y * rawW;
    for (let x = 0; x < rawW; x++) {
      const idx = rOff + x;
      const h = rawChm[idx];
      if (h < 2) continue;
      treedPixels++;
      heightSum += h;
      if (h > maxH) maxH = h;

      const rM = Math.max(1.4, Math.min(3.6, 0.115 * h + 0.95));
      const rPx = Math.max(1, Math.min(5, Math.round(rM / groundMPerPx)));
      const sc = smoothScore[idx];
      const offsets = kernels.get(rPx)!;

      let isPeak = true;
      for (let k = 0; k < offsets.length; k++) {
        const nx = x + offsets[k][0];
        const ny = y + offsets[k][1];
        if (nx < 0 || nx >= rawW || ny < 0 || ny >= rawH) continue;
        if (smoothScore[ny * rawW + nx] > sc) {
          isPeak = false;
          break;
        }
      }
      if (isPeak) {
        peakChm[idx] = h;
        detectedCrownPeaks++;
      }
    }
  }

  // 3. Downsample & bake lossless 2048x2048 opaque RGB PNG
  const outW = 2048;
  const outH = 2048;
  const rgbData = new Uint8Array(outW * outH * 3);

  for (let oy = 0; oy < outH; oy++) {
    const sy0 = Math.floor((oy * rawH) / outH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((oy + 1) * rawH) / outH));
    for (let ox = 0; ox < outW; ox++) {
      const sx0 = Math.floor((ox * rawW) / outW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((ox + 1) * rawW) / outW));

      let cellTotal = 0;
      let cellTreed = 0;
      let cellHeightSum = 0;
      let cellMaxPeak = 0;

      for (let sy = sy0; sy < sy1 && sy < rawH; sy++) {
        const sRow = sy * rawW;
        for (let sx = sx0; sx < sx1 && sx < rawW; sx++) {
          cellTotal++;
          const h = rawChm[sRow + sx];
          if (h >= 2) {
            cellTreed++;
            cellHeightSum += h;
            const pk = peakChm[sRow + sx];
            if (pk > cellMaxPeak) cellMaxPeak = pk;
          }
        }
      }

      const oIdx = (oy * outW + ox) * 3;
      const meanTreedH = cellTreed > 0 ? cellHeightSum / cellTreed : 0;
      const coverFrac = cellTotal > 0 ? cellTreed / cellTotal : 0;
      rgbData[oIdx + 0] = cellTreed > 0 ? Math.min(255, Math.round(meanTreedH * 4)) : 0;
      rgbData[oIdx + 1] = Math.min(255, Math.round(coverFrac * 255));
      rgbData[oIdx + 2] = cellMaxPeak > 0 ? Math.min(255, Math.round(cellMaxPeak * 4)) : 0;
    }
  }

  fs.mkdirSync(canopyDir, { recursive: true });
  const pngPath = path.join(canopyDir, `${resort.id}.png`);
  const jsonPath = path.join(canopyDir, `${resort.id}.json`);
  writeOpaqueRgbPng(pngPath, outW, outH, rgbData);

  const treedFraction = treedPixels / Math.max(1, rawW * rawH);
  const meanCanopyHeightM = treedPixels > 0 ? heightSum / treedPixels : 0;
  const meta = {
    resortId: resort.id,
    source: 'Meta/WRI Global Canopy Height Map (1m CHM)',
    quadkeys: validTiles.map((t) => t.qk),
    width: outW,
    height: outH,
    mercatorBounds: { minX, maxX, minY, maxY },
    geoBounds: bounds,
    heightScale: 0.25,
    stats: {
      treedFraction: Number(treedFraction.toFixed(4)),
      meanCanopyHeightM: Number(meanCanopyHeightM.toFixed(2)),
      maxCanopyHeightM: maxH,
      detectedCrownPeaks
    }
  };
  fs.writeFileSync(jsonPath, JSON.stringify(meta, null, 2));

  const pngKb = (fs.statSync(pngPath).size / 1024).toFixed(0);
  console.log(
    `[${resort.id}] Baked ${pngPath} (${pngKb} KB) | treed=${(treedFraction * 100).toFixed(1)}% meanH=${meanCanopyHeightM.toFixed(1)}m maxH=${maxH}m peaks=${detectedCrownPeaks} in ${((Date.now() - t0) / 1000).toFixed(1)}s`
  );
}

async function main() {
  const args = process.argv.slice(2);
  const allFlag = args.includes('--all');
  const resortFlagIdx = args.indexOf('--resort');
  const targetId = resortFlagIdx >= 0 ? args[resortFlagIdx + 1] : 'hunter';

  const resorts = (resortsData.resorts as ResortEntry[]).filter(
    (r) => allFlag || r.id === targetId
  );
  if (resorts.length === 0) {
    console.error(`No matching resort found for "${targetId}".`);
    process.exit(1);
  }

  for (const r of resorts) {
    await fetchResortChm(r);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
