import { CompactPoint, SkiTrackDataset } from '../types/gpx';
import { KNOWN_RESORTS } from './resorts';

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

interface RawPoint {
  lat: number;
  lon: number;
  ele: number;
  timeMs: number;
}

export function parseGpxXml(xmlText: string, fileName: string, idPrefix = 'upload'): SkiTrackDataset | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const trkpts = Array.from(doc.getElementsByTagName('trkpt'));
  if (trkpts.length < 5) return null;

  let gpxName = '';
  const nameNodes = Array.from(doc.getElementsByTagName('name'));
  for (const node of nameNodes) {
    const txt = node.textContent?.trim() || '';
    if (txt && txt !== 'gpx.studio' && txt !== 'Village Lift' && txt !== 'Unknown Lift') {
      gpxName = txt;
      break;
    }
  }

  const allPts: RawPoint[] = [];
  for (const pt of trkpts) {
    const lat = parseFloat(pt.getAttribute('lat') || '0');
    const lon = parseFloat(pt.getAttribute('lon') || '0');
    if (!lat && !lon) continue;

    const eleNode = pt.getElementsByTagName('ele')[0];
    const timeNode = pt.getElementsByTagName('time')[0];
    const ele = eleNode ? parseFloat(eleNode.textContent || '0') : 0;
    const timeMs = timeNode && timeNode.textContent ? Date.parse(timeNode.textContent) || 0 : 0;
    allPts.push({ lat, lon, ele, timeMs });
  }

  if (allPts.length < 5) return null;

  // Match closest known resort or create custom resort cluster
  const sampleIdx = Math.min(allPts.length - 1, Math.floor(allPts.length * 0.1));
  const startLat = allPts[sampleIdx].lat;
  const startLon = allPts[sampleIdx].lon;

  let matchedResort = KNOWN_RESORTS.find(() => false);
  let bestDistKm = 999999;
  for (const r of KNOWN_RESORTS) {
    const dKm = haversineMeters(startLat, startLon, r.lat, r.lon) / 1000;
    if (dKm < 20 && dKm < bestDistKm) {
      bestDistKm = dKm;
      matchedResort = r;
    }
  }

  const anchorLat = matchedResort ? matchedResort.lat : startLat;
  const anchorLon = matchedResort ? matchedResort.lon : startLon;
  const maxRadiusMeters = matchedResort ? matchedResort.radiusKm * 1000 : 12000;

  let rawPts = allPts.filter((p) => haversineMeters(p.lat, p.lon, anchorLat, anchorLon) <= maxRadiusMeters);
  if (rawPts.length < 5) rawPts = allPts;

  let minLat = 90,
    maxLat = -90,
    minLon = 180,
    maxLon = -180;
  let minEle = 99999,
    maxEle = -99999;
  let startTimeMs = 0,
    endTimeMs = 0;

  for (const p of rawPts) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
    if (p.ele > 1 && p.ele < minEle) minEle = p.ele;
    if (p.ele > maxEle) maxEle = p.ele;
    if (p.timeMs > 0 && (startTimeMs === 0 || p.timeMs < startTimeMs)) startTimeMs = p.timeMs;
    if (p.timeMs > endTimeMs) endTimeMs = p.timeMs;
  }
  if (minEle > maxEle) {
    minEle = 0;
    maxEle = 0;
  }

  const n = rawPts.length;
  const distM = new Float64Array(n);
  const instSpeedKmh = new Float64Array(n);
  const smoothSpeedKmh = new Float64Array(n);
  const smoothEle = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let sumE = 0,
      cntE = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) {
      if (rawPts[j].ele > 0) {
        sumE += rawPts[j].ele;
        cntE++;
      }
    }
    smoothEle[i] = cntE > 0 ? sumE / cntE : rawPts[i].ele;
  }

  for (let i = 1; i < n; i++) {
    let d = haversineMeters(rawPts[i - 1].lat, rawPts[i - 1].lon, rawPts[i].lat, rawPts[i].lon);
    const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
    if (dt > 0 && d / dt > 38) d = 0;
    distM[i] = d;
    if (dt >= 0.5 && dt <= 60) {
      const sp = (d / dt) * 3.6;
      instSpeedKmh[i] = sp <= 125 ? sp : 0;
    }
  }

  for (let i = 0; i < n; i++) {
    let left = i;
    while (left > 0 && rawPts[i].timeMs - rawPts[left].timeMs < 3000 && i - left < 6) left--;
    let right = i;
    while (right < n - 1 && rawPts[right].timeMs - rawPts[i].timeMs < 3000 && right - i < 6) right++;

    let winDist = 0;
    for (let k = left + 1; k <= right; k++) winDist += distM[k];
    const winDt = (rawPts[right].timeMs - rawPts[left].timeMs) / 1000;
    let sp = instSpeedKmh[i];
    if (winDt >= 2.0) sp = (winDist / winDt) * 3.6;
    if (sp > 118) sp = 0;
    smoothSpeedKmh[i] = sp;
  }

  const segType = new Int8Array(n);
  let maxSpeedSmoothed = 0;
  let maxSpeedRaw = 0;
  let maxSpeedIdx = 0;

  for (let i = 0; i < n; i++) {
    let l = i;
    while (l > 0 && rawPts[i].timeMs - rawPts[l].timeMs < 15000 && i - l < 20) l--;
    let r = i;
    while (r < n - 1 && rawPts[r].timeMs - rawPts[i].timeMs < 15000 && r - i < 20) r++;
    const dEle = smoothEle[r] - smoothEle[l];
    if (dEle < -5) segType[i] = 1;
    else if (dEle > 5) segType[i] = 2;
    else segType[i] = i > 0 ? segType[i - 1] : 1;

    const sl = Math.max(0, i - 4);
    const sr = Math.min(n - 1, i + 4);
    const isDescendingNow = smoothEle[sr] - smoothEle[sl] < -3.0;
    if (segType[i] === 1 && isDescendingNow) {
      if (smoothSpeedKmh[i] > maxSpeedSmoothed) {
        maxSpeedSmoothed = smoothSpeedKmh[i];
        maxSpeedIdx = i;
      }
      if (instSpeedKmh[i] > maxSpeedRaw) maxSpeedRaw = instSpeedKmh[i];
    }
  }
  if (maxSpeedRaw < maxSpeedSmoothed) maxSpeedRaw = maxSpeedSmoothed;

  let totalDistKm = 0;
  let skiDistKm = 0;
  let totalDescentM = 0;
  let totalAscentM = 0;
  let movingTimeSec = 0;
  let speedSum = 0;
  let movingSpeedSamples = 0;
  let lastHysteresisEle = smoothEle[0];
  let runCount = 0;
  let currentRunDescent = 0;
  let currentLiftAscent = 0;
  let inRun = false;

  for (let i = 1; i < n; i++) {
    const dKm = distM[i] / 1000;
    totalDistKm += dKm;
    if (segType[i] === 1) skiDistKm += dKm;

    const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
    if (dt > 0 && dt < 60 && smoothSpeedKmh[i] > 2.5) {
      movingTimeSec += dt;
      if (segType[i] === 1) {
        speedSum += smoothSpeedKmh[i];
        movingSpeedSamples++;
      }
    }

    const diffE = smoothEle[i] - lastHysteresisEle;
    if (diffE <= -3.5) {
      totalDescentM += -diffE;
      currentRunDescent += -diffE;
      lastHysteresisEle = smoothEle[i];
      if (currentRunDescent >= 45) {
        currentLiftAscent = 0;
        if (!inRun) {
          inRun = true;
          runCount++;
        }
      }
    } else if (diffE >= 3.5) {
      totalAscentM += diffE;
      currentLiftAscent += diffE;
      lastHysteresisEle = smoothEle[i];
      if (currentLiftAscent >= 35) {
        inRun = false;
        currentRunDescent = 0;
      }
    }
  }
  if (runCount === 0 && totalDescentM > 30) runCount = 1;

  const points: CompactPoint[] = [];
  const minStepM = n > 6000 ? 7.5 : n > 3000 ? 4.5 : 2.0;
  let accumDist = 0;

  for (let i = 0; i < n; i++) {
    if (i > 0) accumDist += distM[i];
    const isSpecial = i === 0 || i === n - 1 || i === maxSpeedIdx || (i > 0 && segType[i] !== segType[i - 1]);
    if (isSpecial || accumDist >= minStepM) {
      const tOff = rawPts[i].timeMs > startTimeMs ? Math.round((rawPts[i].timeMs - startTimeMs) / 1000) : 0;
      points.push([
        Number(rawPts[i].lat.toFixed(5)),
        Number(rawPts[i].lon.toFixed(5)),
        Number(smoothEle[i].toFixed(1)),
        Number(smoothSpeedKmh[i].toFixed(1)),
        segType[i],
        tOff
      ]);
      accumDist = 0;
    }
  }

  const startDate = startTimeMs > 0 ? new Date(startTimeMs) : new Date();
  const year = startDate.getFullYear();
  const month = startDate.getMonth() + 1;
  const seasonStart = month >= 9 ? year : year - 1;
  const season = `${seasonStart}/${seasonStart + 1}`;
  const dateStr = startDate.toISOString().slice(0, 10);

  const cleanFileBase = fileName.replace(/\.gpx$/i, '');

  return {
    id: `${idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    relPath: `uploaded/${fileName}`,
    name: gpxName || cleanFileBase.replace(/_/g, ' '),
    resortId: matchedResort ? matchedResort.id : `custom-${cleanFileBase.slice(0, 12).toLowerCase()}`,
    resortName: matchedResort ? matchedResort.name : cleanFileBase.replace(/_/g, ' '),
    resortState: matchedResort ? matchedResort.state : '',
    resortCountry: matchedResort ? matchedResort.country : 'Uploaded',
    resortRegion: matchedResort ? matchedResort.region : 'Custom',
    season,
    date: dateStr,
    startTimeMs,
    durationSec: endTimeMs > startTimeMs ? Math.round((endTimeMs - startTimeMs) / 1000) : Math.round(movingTimeSec),
    movingTimeSec: Math.round(movingTimeSec),
    isDuplicate: false,
    duplicateReason: '',
    center: [(minLat + maxLat) / 2, (minLon + maxLon) / 2],
    bounds: [
      [minLat, minLon],
      [maxLat, maxLon]
    ],
    totalDistanceKm: Number(totalDistKm.toFixed(2)),
    skiDistanceKm: Number((skiDistKm > 0 ? skiDistKm : totalDistKm).toFixed(2)),
    topSpeedKmh: Number(maxSpeedSmoothed.toFixed(1)),
    rawTopSpeedKmh: Number(maxSpeedRaw.toFixed(1)),
    avgSpeedKmh: Number((movingSpeedSamples > 0 ? speedSum / movingSpeedSamples : 0).toFixed(1)),
    maxAltitudeM: Number(maxEle.toFixed(1)),
    minAltitudeM: Number(minEle.toFixed(1)),
    verticalDropM: Math.round(totalDescentM),
    totalAscentM: Math.round(totalAscentM),
    runCount,
    rawPointCount: n,
    topSpeedPoint: [
      Number(rawPts[maxSpeedIdx].lat.toFixed(5)),
      Number(rawPts[maxSpeedIdx].lon.toFixed(5)),
      Number(smoothEle[maxSpeedIdx].toFixed(1))
    ],
    points
  };
}
