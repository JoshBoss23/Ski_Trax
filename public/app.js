(function () {
  'use strict';

  const { useState, useEffect, useMemo, useRef, useCallback } = React;
  const h = React.createElement;

  const KNOWN_RESORTS = [
    { id: 'whistler', name: 'Whistler Blackcomb', state: 'BC', country: 'Canada', region: 'Pacific Northwest', lat: 50.095, lon: -122.935, radiusKm: 11.0 },
    { id: 'hunter', name: 'Hunter Mountain', state: 'NY', country: 'USA', region: 'Northeast', lat: 42.198, lon: -74.222, radiusKm: 6.0 },
    { id: 'mammoth', name: 'Mammoth Mountain', state: 'CA', country: 'USA', region: 'West / Sierra', lat: 37.642, lon: -119.018, radiusKm: 8.5 },
    { id: 'blue-mtn', name: 'Blue Mountain Resort', state: 'PA', country: 'USA', region: 'Mid-Atlantic', lat: 40.812, lon: -75.515, radiusKm: 5.0 },
    { id: 'timberline-wv', name: 'Timberline Mountain', state: 'WV', country: 'USA', region: 'Mid-Atlantic', lat: 39.035, lon: -79.392, radiusKm: 4.5 },
    { id: 'canaan-valley', name: 'Canaan Valley Resort', state: 'WV', country: 'USA', region: 'Mid-Atlantic', lat: 39.000, lon: -79.435, radiusKm: 4.5 },
    { id: 'stratton', name: 'Stratton Mountain', state: 'VT', country: 'USA', region: 'Northeast', lat: 43.105, lon: -72.915, radiusKm: 6.5 },
    { id: 'mt-bachelor', name: 'Mt. Bachelor', state: 'OR', country: 'USA', region: 'Pacific Northwest', lat: 43.988, lon: -121.688, radiusKm: 7.5 },
    { id: 'sugarbush', name: 'Sugarbush Resort', state: 'VT', country: 'USA', region: 'Northeast', lat: 44.145, lon: -72.908, radiusKm: 7.5 },
    { id: 'camelback', name: 'Camelback Mountain', state: 'PA', country: 'USA', region: 'Mid-Atlantic', lat: 41.048, lon: -75.352, radiusKm: 5.0 },
    { id: 'breckenridge', name: 'Breckenridge', state: 'CO', country: 'USA', region: 'Rockies', lat: 39.475, lon: -106.078, radiusKm: 7.5 },
    { id: 'vail', name: 'Vail Ski Resort', state: 'CO', country: 'USA', region: 'Rockies', lat: 39.606, lon: -106.355, radiusKm: 7.5 },
    { id: 'elk-mtn', name: 'Elk Mountain', state: 'PA', country: 'USA', region: 'Mid-Atlantic', lat: 41.720, lon: -75.558, radiusKm: 3.5 },
    { id: 'park-city', name: 'Park City Mountain', state: 'UT', country: 'USA', region: 'Rockies', lat: 40.652, lon: -111.540, radiusKm: 9.5 },
    { id: 'snowbasin', name: 'Snowbasin Resort', state: 'UT', country: 'USA', region: 'Rockies', lat: 41.194, lon: -111.872, radiusKm: 4.8 },
    { id: 'smugglers-notch', name: "Smugglers' Notch", state: 'VT', country: 'USA', region: 'Northeast', lat: 44.573, lon: -72.776, radiusKm: 6.5 },
    { id: 'killington', name: 'Killington Resort', state: 'VT', country: 'USA', region: 'Northeast', lat: 43.615, lon: -72.808, radiusKm: 8.0 },
    { id: 'keystone', name: 'Keystone Resort', state: 'CO', country: 'USA', region: 'Rockies', lat: 39.580, lon: -105.925, radiusKm: 8.0 },
    { id: 'heavenly', name: 'Heavenly Mountain', state: 'CA/NV', country: 'USA', region: 'West / Sierra', lat: 38.928, lon: -119.915, radiusKm: 8.0 },
    { id: 'northstar', name: 'Northstar California', state: 'CA', country: 'USA', region: 'West / Sierra', lat: 39.262, lon: -120.125, radiusKm: 7.0 }
  ];

  const REFERENCE_IMAGES = [
    {
      id: 'whistler-sat-labels',
      title: 'Whistler Blackcomb — Satellite + Labels',
      resortName: 'Whistler Blackcomb',
      season: '2023/2024',
      category: 'Satellite Hybrid',
      path: './Data_and_images/2024/Whistler_All_Days_Satellite_Labels.png'
    },
    {
      id: 'whistler-terrain',
      title: 'Whistler Blackcomb — Topo Terrain & Pistes',
      resortName: 'Whistler Blackcomb',
      season: '2023/2024',
      category: 'Terrain Map',
      path: './Data_and_images/2024/Whistler_All_Days_Map_Terrain.png'
    },
    {
      id: 'whistler-sat',
      title: 'Whistler Blackcomb — Pure Satellite',
      resortName: 'Whistler Blackcomb',
      season: '2023/2024',
      category: 'Satellite',
      path: './Data_and_images/2024/Whistler_All_Days_Satellite.png'
    },
    {
      id: 'whistler-map',
      title: 'Whistler Blackcomb — Vector Piste Map',
      resortName: 'Whistler Blackcomb',
      season: '2023/2024',
      category: 'Standard Map',
      path: './Data_and_images/2024/Whistler_All_Days_Map.png'
    },
    {
      id: 'hunter-terrain',
      title: 'Hunter Mountain — Terrain & Trails',
      resortName: 'Hunter Mountain',
      season: '2023/2024',
      category: 'Terrain Map',
      path: './Data_and_images/2024/Hunter_All_Days_Map_Terrain.png'
    },
    {
      id: 'hunter-sat-labels',
      title: 'Hunter Mountain — Satellite + Labels',
      resortName: 'Hunter Mountain',
      season: '2023/2024',
      category: 'Satellite Hybrid',
      path: './Data_and_images/2024/Hunter_All_Days_Satellite_Labels.png'
    },
    {
      id: 'hunter-sat',
      title: 'Hunter Mountain — Pure Satellite',
      resortName: 'Hunter Mountain',
      season: '2023/2024',
      category: 'Satellite',
      path: './Data_and_images/2024/Hunter_All_Days_Satellite.png'
    },
    {
      id: 'hunter-map',
      title: 'Hunter Mountain — Standard Map',
      resortName: 'Hunter Mountain',
      season: '2023/2024',
      category: 'Standard Map',
      path: './Data_and_images/2024/Hunter_All_Days_Map.png'
    },
    {
      id: 'park-city-map',
      title: 'Park City Mountain — Full Resort Satellite + Pistes',
      resortName: 'Park City Mountain',
      season: '2021/2022',
      category: 'Satellite Hybrid',
      path: './Data_and_images/2022-Park-City-Map.png'
    },
    {
      id: 'park-city-zoom',
      title: 'Park City Mountain — Canyons & Peaks Detail',
      resortName: 'Park City Mountain',
      season: '2021/2022',
      category: 'Satellite',
      path: './Data_and_images/2022-Park-City.png'
    },
    {
      id: 'snowbasin-2022',
      title: 'Snowbasin Resort — Speed Heatmap Tracks',
      resortName: 'Snowbasin Resort',
      season: '2021/2022',
      category: 'Satellite',
      path: './Data_and_images/2022-Snowbasin.png'
    },
    {
      id: 'smugglers-notch-2022',
      title: "Smugglers' Notch — 3-Peak GPS Paths",
      resortName: "Smugglers' Notch",
      season: '2021/2022',
      category: 'Satellite',
      path: './Data_and_images/2022-Smugglers-Notch.png'
    }
  ];

  const SESSION_PALETTE = [
    '#38bdf8',
    '#f97316',
    '#a855f7',
    '#22c55e',
    '#f43f5e',
    '#eab308',
    '#14b8a6',
    '#ec4899',
    '#6366f1',
    '#84cc16'
  ];

  function getWhistlerSpeedColor(speedKmh) {
    if (speedKmh <= 8) return '#1d4ed8';
    if (speedKmh <= 18) return '#0284c7';
    if (speedKmh <= 28) return '#06b6d4';
    if (speedKmh <= 40) return '#10b981';
    if (speedKmh <= 52) return '#84cc16';
    if (speedKmh <= 64) return '#eab308';
    if (speedKmh <= 76) return '#f97316';
    return '#ef4444';
  }

  function getParkCitySpeedColor(speedKmh) {
    if (speedKmh <= 10) return '#9333ea';
    if (speedKmh <= 20) return '#e11d48';
    if (speedKmh <= 32) return '#f97316';
    if (speedKmh <= 45) return '#facc15';
    if (speedKmh <= 60) return '#84cc16';
    return '#22c55e';
  }

  function getElevationColor(eleM, minEleM, maxEleM) {
    const span = Math.max(100, maxEleM - minEleM);
    const ratio = Math.max(0, Math.min(1, (eleM - minEleM) / span));
    if (ratio < 0.2) return '#10b981';
    if (ratio < 0.4) return '#06b6d4';
    if (ratio < 0.6) return '#3b82f6';
    if (ratio < 0.8) return '#8b5cf6';
    return '#f43f5e';
  }

  function getPointColor(mode, speedKmh, eleM, segType, minEleM, maxEleM, sessionIndex) {
    if (mode === 'activity') {
      return segType === 2 ? '#94a3b8' : '#38bdf8';
    }
    if (mode === 'session') {
      return SESSION_PALETTE[sessionIndex % SESSION_PALETTE.length];
    }
    if (mode === 'elevation') {
      return getElevationColor(eleM, minEleM, maxEleM);
    }
    if (mode === 'speed-parkcity') {
      return getParkCitySpeedColor(speedKmh);
    }
    return getWhistlerSpeedColor(speedKmh);
  }

  function buildResortClusters(tracks) {
    const map = new Map();
    for (const t of tracks) {
      const list = map.get(t.resortId) || [];
      list.push(t);
      map.set(t.resortId, list);
    }

    const clusters = [];
    for (const [resortId, list] of map.entries()) {
      const first = list[0];
      let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
      let totalDistanceKm = 0;
      let skiDistanceKm = 0;
      let topSpeedKmh = 0;
      let maxAltitudeM = 0;
      let minAltitudeM = 99999;
      let totalVerticalDropM = 0;
      let totalRuns = 0;
      const seasonSet = new Set();

      for (const t of list) {
        if (t.bounds[0][0] < minLat) minLat = t.bounds[0][0];
        if (t.bounds[0][1] < minLon) minLon = t.bounds[0][1];
        if (t.bounds[1][0] > maxLat) maxLat = t.bounds[1][0];
        if (t.bounds[1][1] > maxLon) maxLon = t.bounds[1][1];

        totalDistanceKm += t.totalDistanceKm;
        skiDistanceKm += t.skiDistanceKm;
        if (t.topSpeedKmh > topSpeedKmh) topSpeedKmh = t.topSpeedKmh;
        if (t.maxAltitudeM > maxAltitudeM) maxAltitudeM = t.maxAltitudeM;
        if (t.minAltitudeM > 0 && t.minAltitudeM < minAltitudeM) minAltitudeM = t.minAltitudeM;
        totalVerticalDropM += t.verticalDropM;
        totalRuns += t.runCount;
        seasonSet.add(t.season);
      }

      if (minAltitudeM > maxAltitudeM) minAltitudeM = 0;

      clusters.push({
        resortId,
        resortName: first.resortName,
        resortState: first.resortState,
        resortCountry: first.resortCountry,
        resortRegion: first.resortRegion,
        center: [(minLat + maxLat) / 2, (minLon + maxLon) / 2],
        bounds: [[minLat, minLon], [maxLat, maxLon]],
        tracks: list.slice().sort((a, b) => b.startTimeMs - a.startTimeMs),
        totalDays: list.length,
        totalDistanceKm,
        skiDistanceKm,
        topSpeedKmh,
        maxAltitudeM,
        minAltitudeM,
        totalVerticalDropM,
        totalRuns,
        seasons: Array.from(seasonSet).sort().reverse()
      });
    }

    return clusters.sort((a, b) => b.totalDays - a.totalDays || b.totalDistanceKm - a.totalDistanceKm);
  }

  function formatDistance(km, units, decimals = 1) {
    if (units === 'imperial') {
      return `${(km * 0.621371).toFixed(decimals)} mi`;
    }
    return `${km.toFixed(decimals)} km`;
  }

  function formatSpeed(kmh, units, decimals = 1) {
    if (units === 'imperial') {
      return `${(kmh * 0.621371).toFixed(decimals)} mph`;
    }
    return `${kmh.toFixed(decimals)} km/h`;
  }

  function formatAltitude(meters, units) {
    if (units === 'imperial') {
      return `${Math.round(meters * 3.28084).toLocaleString()} ft`;
    }
    return `${Math.round(meters).toLocaleString()} m`;
  }

  function formatDuration(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${mins}m`;
    return `${mins}m`;
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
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

  function parseGpxXml(xmlText, fileName, idPrefix = 'upload') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const trkpts = Array.from(doc.getElementsByTagName('trkpt'));
    if (trkpts.length < 5) return null;

    let gpxName = '';
    const nameNodes = Array.from(doc.getElementsByTagName('name'));
    for (const node of nameNodes) {
      const txt = (node.textContent || '').trim();
      if (txt && txt !== 'gpx.studio' && txt !== 'Village Lift' && txt !== 'Unknown Lift') {
        gpxName = txt;
        break;
      }
    }

    const allPts = [];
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

    const sampleIdx = Math.min(allPts.length - 1, Math.floor(allPts.length * 0.1));
    const startLat = allPts[sampleIdx].lat;
    const startLon = allPts[sampleIdx].lon;

    let matchedResort = null;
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

    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    let minEle = 99999, maxEle = -99999;
    let startTimeMs = 0, endTimeMs = 0;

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
    if (minEle > maxEle) { minEle = 0; maxEle = 0; }

    const n = rawPts.length;
    const distM = new Float64Array(n);
    const instSpeedKmh = new Float64Array(n);
    const smoothSpeedKmh = new Float64Array(n);
    const smoothEle = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      let sumE = 0, cntE = 0;
      for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) {
        if (rawPts[j].ele > 0) { sumE += rawPts[j].ele; cntE++; }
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

    let totalDistKm = 0, skiDistKm = 0, totalDescentM = 0, totalAscentM = 0;
    let movingTimeSec = 0, speedSum = 0, movingSpeedSamples = 0;
    let lastHysteresisEle = smoothEle[0];
    let runCount = 0, currentRunDescent = 0, currentLiftAscent = 0;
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

    const points = [];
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
      bounds: [[minLat, minLon], [maxLat, maxLon]],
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

  // --- HeaderBar Component ---
  function HeaderBar({
    tracks,
    clusters,
    selectedResort,
    selectedTrack,
    units,
    onToggleUnits,
    onResetOverview,
    onOpenGallery,
    onUploadFiles
  }) {
    const activeTracks = selectedTrack
      ? [selectedTrack]
      : selectedResort
      ? selectedResort.tracks
      : tracks;

    const totalDistanceKm = activeTracks.reduce((acc, t) => acc + t.totalDistanceKm, 0);
    const skiDistanceKm = activeTracks.reduce((acc, t) => acc + t.skiDistanceKm, 0);
    const topSpeedKmh = activeTracks.reduce((max, t) => (t.topSpeedKmh > max ? t.topSpeedKmh : max), 0);
    const maxAltitudeM = activeTracks.reduce((max, t) => (t.maxAltitudeM > max ? t.maxAltitudeM : max), 0);
    const totalVerticalM = activeTracks.reduce((acc, t) => acc + t.verticalDropM, 0);
    const totalRuns = activeTracks.reduce((acc, t) => acc + t.runCount, 0);

    const scopeLabel = selectedTrack
      ? `${selectedTrack.resortName} • ${selectedTrack.date}`
      : selectedResort
      ? `${selectedResort.resortName} (${selectedResort.resortState})`
      : `All Filtered Locations (${clusters.length} Resorts)`;

    return h(
      'header',
      { className: 'top-header' },
      h(
        'div',
        { className: 'brand-block', onClick: onResetOverview, title: 'Click to return to North America Map Overview' },
        h(
          'div',
          { className: 'brand-icon' },
          h(
            'svg',
            { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2 },
            h('path', { d: 'm8 3 4 8 5-5 5 15H2L8 3z' }),
            h('path', { d: 'M4.14 15.08c2.62-1.57 5.24-1.43 7.86.42 2.74 1.94 5.49 2 8.23.19' })
          )
        ),
        h(
          'div',
          null,
          h('div', { className: 'brand-title' }, 'SKI TRAX ', h('span', { className: 'brand-badge' }, 'GPS TELEMETRY')),
          h('div', { className: 'brand-subtitle' }, scopeLabel)
        )
      ),
      h(
        'div',
        { className: 'kpi-strip' },
        h(
          'div',
          { className: 'kpi-card' },
          h('span', { className: 'kpi-label' }, 'LOCATIONS / DAYS'),
          h(
            'span',
            { className: 'kpi-value' },
            selectedTrack ? '1 Day' : selectedResort ? `${selectedResort.totalDays} Days` : `${clusters.length} Resorts`
          ),
          h(
            'span',
            { className: 'kpi-sub' },
            selectedTrack ? `${selectedTrack.runCount} downhill runs` : `${activeTracks.length} GPS sessions`
          )
        ),
        h(
          'div',
          { className: 'kpi-card' },
          h('span', { className: 'kpi-label' }, 'TOTAL DISTANCE'),
          h('span', { className: 'kpi-value accent-cyan' }, formatDistance(totalDistanceKm, units, 1)),
          h('span', { className: 'kpi-sub' }, `${formatDistance(skiDistanceKm, units, 1)} downhill skiing`)
        ),
        h(
          'div',
          { className: 'kpi-card' },
          h('span', { className: 'kpi-label' }, 'TOP SPEED'),
          h('span', { className: 'kpi-value accent-amber' }, formatSpeed(topSpeedKmh, units, 1)),
          h('span', { className: 'kpi-sub' }, 'GPS spike-filtered peak')
        ),
        h(
          'div',
          { className: 'kpi-card' },
          h('span', { className: 'kpi-label' }, 'HIGHEST ALTITUDE'),
          h('span', { className: 'kpi-value accent-purple' }, formatAltitude(maxAltitudeM, units)),
          h('span', { className: 'kpi-sub' }, 'Peak summit elevation')
        ),
        h(
          'div',
          { className: 'kpi-card' },
          h('span', { className: 'kpi-label' }, 'VERTICAL DESCENT'),
          h('span', { className: 'kpi-value accent-emerald' }, formatAltitude(totalVerticalM, units)),
          h('span', { className: 'kpi-sub' }, `${totalRuns.toLocaleString()} total downhill runs`)
        )
      ),
      h(
        'div',
        { className: 'header-actions' },
        (selectedResort || selectedTrack) &&
          h(
            'button',
            { className: 'btn btn-primary-outline', onClick: onResetOverview, title: 'Zoom out to all visited resorts' },
            '🌐 World Overview'
          ),
        h(
          'button',
          { className: 'btn btn-secondary', onClick: onOpenGallery, title: 'View repo reference track map screenshots' },
          '🖼️ Reference Maps (12)'
        ),
        h(
          'label',
          { className: 'btn btn-secondary upload-btn', title: 'Import or drag & drop additional .gpx files' },
          '📂 Import GPX',
          h('input', {
            type: 'file',
            accept: '.gpx',
            multiple: true,
            style: { display: 'none' },
            onChange: (e) => e.target.files && e.target.files.length > 0 && onUploadFiles(e.target.files)
          })
        ),
        h(
          'button',
          {
            className: 'btn btn-unit-toggle',
            onClick: onToggleUnits,
            title: 'Switch between Imperial (mph, ft, mi) and Metric (km/h, m, km)'
          },
          units === 'imperial' ? 'IMPERIAL (MPH / FT)' : 'METRIC (KM/H / M)'
        )
      )
    );
  }

  // --- FilterSidebar Component ---
  function FilterSidebar({
    allTracks,
    filteredTracks,
    clusters,
    filters,
    onChangeFilters,
    onResetFilters,
    selectedResortId,
    selectedTrackId,
    onSelectResort,
    onSelectTrack,
    units
  }) {
    const [activeTab, setActiveTab] = useState('resorts');
    const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

    const allSeasons = useMemo(
      () => Array.from(new Set(allTracks.map((t) => t.season))).sort().reverse(),
      [allTracks]
    );
    const allRegions = useMemo(
      () => Array.from(new Set(allTracks.map((t) => t.resortRegion))).sort(),
      [allTracks]
    );
    const allResorts = useMemo(
      () =>
        Array.from(
          new Map(allTracks.map((t) => [t.resortId, { id: t.resortId, name: t.resortName, state: t.resortState }])).values()
        ).sort((a, b) => a.name.localeCompare(b.name)),
      [allTracks]
    );

    const activeResortCluster = selectedResortId
      ? clusters.find((c) => c.resortId === selectedResortId) || null
      : null;

    return h(
      'aside',
      { className: 'sidebar-panel' },
      h(
        'div',
        { className: 'sidebar-filters' },
        h(
          'div',
          { className: 'search-input-wrap' },
          h(
            'svg',
            { className: 'search-icon', width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2 },
            h('circle', { cx: 11, cy: 11, r: 8 }),
            h('path', { d: 'm21 21-4.3-4.3' })
          ),
          h('input', {
            type: 'text',
            className: 'search-input',
            placeholder: 'Search resort, state, date, or track...',
            value: filters.search,
            onChange: (e) => onChangeFilters({ search: e.target.value })
          }),
          filters.search &&
            h(
              'button',
              { className: 'clear-search-btn', onClick: () => onChangeFilters({ search: '' }) },
              '×'
            )
        ),
        h(
          'div',
          { className: 'filter-grid-2' },
          h(
            'div',
            { className: 'filter-field' },
            h('label', null, 'WINTER SEASON'),
            h(
              'select',
              { value: filters.season, onChange: (e) => onChangeFilters({ season: e.target.value }) },
              h('option', { value: 'all' }, `All Seasons (${allSeasons.length})`),
              allSeasons.map((s) => h('option', { key: s, value: s }, `${s} Season`))
            )
          ),
          h(
            'div',
            { className: 'filter-field' },
            h('label', null, 'REGION'),
            h(
              'select',
              { value: filters.region, onChange: (e) => onChangeFilters({ region: e.target.value }) },
              h('option', { value: 'all' }, 'All Regions'),
              allRegions.map((r) => h('option', { key: r, value: r }, r))
            )
          )
        ),
        h(
          'div',
          { className: 'filter-field' },
          h('label', null, 'SKI RESORT / LOCATION'),
          h(
            'select',
            {
              value: filters.resortId,
              onChange: (e) => {
                const val = e.target.value;
                onChangeFilters({ resortId: val });
                if (val !== 'all') onSelectResort(val);
                else onSelectResort(null);
              }
            },
            h('option', { value: 'all' }, `All Visited Resorts (${allResorts.length})`),
            allResorts.map((r) =>
              h('option', { key: r.id, value: r.id }, `${r.name} ${r.state ? `(${r.state})` : ''}`)
            )
          )
        ),
        h(
          'div',
          { className: 'filter-toggle-row' },
          h(
            'button',
            {
              className: `btn-filter-expand ${showAdvancedFilters ? 'active' : ''}`,
              onClick: () => setShowAdvancedFilters(!showAdvancedFilters)
            },
            showAdvancedFilters ? '▴ Hide Range Filters' : '▾ Speed, Distance & Deduplication'
          ),
          (filters.search !== '' ||
            filters.season !== 'all' ||
            filters.region !== 'all' ||
            filters.resortId !== 'all' ||
            filters.minTopSpeedKmh > 0 ||
            filters.minDistanceKm > 0) &&
            h('button', { className: 'btn-reset-link', onClick: onResetFilters }, 'Reset All')
        ),
        showAdvancedFilters &&
          h(
            'div',
            { className: 'advanced-filters-drawer' },
            h(
              'div',
              { className: 'slider-control' },
              h(
                'div',
                { className: 'slider-header' },
                h('span', null, 'Min Top Speed'),
                h('strong', null, formatSpeed(filters.minTopSpeedKmh, units, 0))
              ),
              h('input', {
                type: 'range',
                min: 0,
                max: 90,
                step: 5,
                value: filters.minTopSpeedKmh,
                onChange: (e) => onChangeFilters({ minTopSpeedKmh: Number(e.target.value) })
              })
            ),
            h(
              'div',
              { className: 'slider-control' },
              h(
                'div',
                { className: 'slider-header' },
                h('span', null, 'Min Session Distance'),
                h('strong', null, formatDistance(filters.minDistanceKm, units, 0))
              ),
              h('input', {
                type: 'range',
                min: 0,
                max: 60,
                step: 5,
                value: filters.minDistanceKm,
                onChange: (e) => onChangeFilters({ minDistanceKm: Number(e.target.value) })
              })
            ),
            h(
              'label',
              { className: 'checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: filters.deduplicate,
                onChange: (e) => onChangeFilters({ deduplicate: e.target.checked })
              }),
              h('span', null, 'Smart Deduplicate Rollup/Duplicate GPX Files')
            ),
            h(
              'label',
              { className: 'checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: filters.hideChairlifts,
                onChange: (e) => onChangeFilters({ hideChairlifts: e.target.checked })
              }),
              h('span', null, 'Hide Uphill Chairlift Segments on Map')
            )
          )
      ),
      h(
        'div',
        { className: 'sidebar-tabs' },
        h(
          'button',
          {
            className: `sidebar-tab ${activeTab === 'resorts' ? 'active' : ''}`,
            onClick: () => setActiveTab('resorts')
          },
          `Visited Locations (${clusters.length})`
        ),
        h(
          'button',
          {
            className: `sidebar-tab ${activeTab === 'sessions' ? 'active' : ''}`,
            onClick: () => setActiveTab('sessions')
          },
          `GPS Sessions (${filteredTracks.length})`
        )
      ),
      activeResortCluster &&
        activeTab === 'resorts' &&
        h(
          'div',
          { className: 'focused-resort-banner' },
          h(
            'div',
            { className: 'focused-resort-header' },
            h(
              'div',
              null,
              h('span', { className: 'focused-eyebrow' }, 'ZOOMED LOCATION'),
              h(
                'h4',
                null,
                activeResortCluster.resortName,
                ' ',
                h('span', { className: 'state-pill' }, activeResortCluster.resortState)
              )
            ),
            h(
              'button',
              {
                className: 'btn-clear-focus',
                onClick: () => {
                  onSelectTrack(null);
                  onSelectResort(null);
                  if (filters.resortId !== 'all') onChangeFilters({ resortId: 'all' });
                }
              },
              '← All Locations'
            )
          ),
          h(
            'div',
            { className: 'focused-sessions-list' },
            h('div', { className: 'focused-sessions-label' }, 'Click a day below to isolate its GPS path & profile:'),
            activeResortCluster.tracks.map((trk, idx) => {
              const isSelected = selectedTrackId === trk.id;
              const sessionColor = SESSION_PALETTE[idx % SESSION_PALETTE.length];
              return h(
                'div',
                {
                  key: trk.id,
                  className: `mini-session-item ${isSelected ? 'selected' : ''}`,
                  onClick: () => onSelectTrack(isSelected ? null : trk.id)
                },
                h('span', { className: 'session-color-dot', style: { backgroundColor: sessionColor } }),
                h(
                  'div',
                  { className: 'mini-session-main' },
                  h('div', { className: 'mini-session-title' }, `${trk.date} — ${trk.name}`),
                  h(
                    'div',
                    { className: 'mini-session-meta' },
                    h('span', null, formatDistance(trk.totalDistanceKm, units, 1)),
                    h('span', null, '•'),
                    h('span', { className: 'text-amber' }, formatSpeed(trk.topSpeedKmh, units, 1)),
                    h('span', null, '•'),
                    h('span', null, `${formatAltitude(trk.verticalDropM, units)} vert`),
                    h('span', null, '•'),
                    h('span', null, `${trk.runCount} runs`)
                  )
                )
              );
            })
          )
        ),
      h(
        'div',
        { className: 'sidebar-list' },
        activeTab === 'resorts'
          ? clusters.length === 0
            ? h('div', { className: 'empty-state' }, 'No ski locations match current filters.')
            : clusters.map((cluster) => {
                const isSelected = selectedResortId === cluster.resortId;
                return h(
                  'div',
                  {
                    key: cluster.resortId,
                    className: `resort-card ${isSelected ? 'selected' : ''}`,
                    onClick: () => {
                      onSelectTrack(null);
                      onSelectResort(isSelected ? null : cluster.resortId);
                    }
                  },
                  h(
                    'div',
                    { className: 'resort-card-top' },
                    h(
                      'div',
                      null,
                      h(
                        'div',
                        { className: 'resort-card-title' },
                        cluster.resortName,
                        cluster.resortState && h('span', { className: 'state-badge' }, cluster.resortState)
                      ),
                      h(
                        'div',
                        { className: 'resort-card-region' },
                        `${cluster.resortRegion} • Seasons: ${cluster.seasons.join(', ')}`
                      )
                    ),
                    h(
                      'div',
                      { className: 'days-pill' },
                      `${cluster.totalDays} ${cluster.totalDays === 1 ? 'Day' : 'Days'}`
                    )
                  ),
                  h(
                    'div',
                    { className: 'resort-metrics-grid' },
                    h(
                      'div',
                      { className: 'rm-cell' },
                      h('span', { className: 'rm-label' }, 'DISTANCE'),
                      h('span', { className: 'rm-val text-cyan' }, formatDistance(cluster.totalDistanceKm, units, 1))
                    ),
                    h(
                      'div',
                      { className: 'rm-cell' },
                      h('span', { className: 'rm-label' }, 'TOP SPEED'),
                      h('span', { className: 'rm-val text-amber' }, formatSpeed(cluster.topSpeedKmh, units, 1))
                    ),
                    h(
                      'div',
                      { className: 'rm-cell' },
                      h('span', { className: 'rm-label' }, 'PEAK ALT'),
                      h('span', { className: 'rm-val text-purple' }, formatAltitude(cluster.maxAltitudeM, units))
                    ),
                    h(
                      'div',
                      { className: 'rm-cell' },
                      h('span', { className: 'rm-label' }, 'VERTICAL'),
                      h('span', { className: 'rm-val text-emerald' }, formatAltitude(cluster.totalVerticalDropM, units))
                    )
                  )
                );
              })
          : filteredTracks.length === 0
          ? h('div', { className: 'empty-state' }, 'No GPS sessions match current filters.')
          : filteredTracks.map((trk) => {
              const isSelected = selectedTrackId === trk.id;
              return h(
                'div',
                {
                  key: trk.id,
                  className: `session-card ${isSelected ? 'selected' : ''}`,
                  onClick: () => {
                    onSelectResort(trk.resortId);
                    onSelectTrack(isSelected ? null : trk.id);
                  }
                },
                h(
                  'div',
                  { className: 'session-card-header' },
                  h(
                    'div',
                    null,
                    h(
                      'div',
                      { className: 'session-card-resort' },
                      trk.resortName,
                      ' ',
                      h('span', { className: 'state-badge' }, trk.resortState)
                    ),
                    h('div', { className: 'session-card-name' }, `${trk.date} • ${trk.name}`)
                  ),
                  h('span', { className: 'season-tag' }, trk.season)
                ),
                trk.isDuplicate &&
                  h('div', { className: 'dup-warning-pill' }, `Rollup / Duplicate: ${trk.duplicateReason}`),
                h(
                  'div',
                  { className: 'resort-metrics-grid' },
                  h(
                    'div',
                    { className: 'rm-cell' },
                    h('span', { className: 'rm-label' }, 'DISTANCE'),
                    h('span', { className: 'rm-val text-cyan' }, formatDistance(trk.totalDistanceKm, units, 1))
                  ),
                  h(
                    'div',
                    { className: 'rm-cell' },
                    h('span', { className: 'rm-label' }, 'TOP SPEED'),
                    h('span', { className: 'rm-val text-amber' }, formatSpeed(trk.topSpeedKmh, units, 1))
                  ),
                  h(
                    'div',
                    { className: 'rm-cell' },
                    h('span', { className: 'rm-label' }, 'PEAK ALT'),
                    h('span', { className: 'rm-val text-purple' }, formatAltitude(trk.maxAltitudeM, units))
                  ),
                  h(
                    'div',
                    { className: 'rm-cell' },
                    h('span', { className: 'rm-label' }, 'RUNS / TIME'),
                    h('span', { className: 'rm-val' }, `${trk.runCount} runs • ${formatDuration(trk.movingTimeSec)}`)
                  )
                )
              );
            })
      )
    );
  }

  // --- MapCanvas Component ---
  function MapCanvas({
    clusters,
    visibleTracks,
    selectedResort,
    selectedTrack,
    onSelectResort,
    onSelectTrack,
    colorMode,
    onChangeColorMode,
    mapLayer,
    onChangeMapLayer,
    showPisteOverlay,
    onTogglePisteOverlay,
    hideChairlifts,
    onToggleChairlifts,
    hoveredPoint,
    units
  }) {
    const mapContainerRef = useRef(null);
    const mapRef = useRef(null);
    const baseLayerGroupRef = useRef(null);
    const pisteLayerRef = useRef(null);
    const pinsLayerGroupRef = useRef(null);
    const tracksLayerGroupRef = useRef(null);
    const hoverMarkerRef = useRef(null);
    const canvasRendererRef = useRef(null);

    const [currentZoom, setCurrentZoom] = useState(4);

    useEffect(() => {
      if (!mapContainerRef.current || mapRef.current) return;
      const canvasRenderer = L.canvas({ padding: 0.5 });
      canvasRendererRef.current = canvasRenderer;

      const map = L.map(mapContainerRef.current, {
        center: [42.5, -98.5],
        zoom: 4,
        zoomControl: false,
        preferCanvas: true,
        renderer: canvasRenderer
      });

      L.control.zoom({ position: 'bottomright' }).addTo(map);
      L.control.scale({ position: 'bottomleft', imperial: true, metric: true }).addTo(map);

      baseLayerGroupRef.current = L.layerGroup().addTo(map);
      tracksLayerGroupRef.current = L.layerGroup().addTo(map);
      pinsLayerGroupRef.current = L.layerGroup().addTo(map);

      map.on('zoomend', () => {
        setCurrentZoom(map.getZoom());
      });

      mapRef.current = map;

      return () => {
        map.remove();
        mapRef.current = null;
      };
    }, []);

    useEffect(() => {
      const map = mapRef.current;
      const baseGroup = baseLayerGroupRef.current;
      if (!map || !baseGroup) return;

      baseGroup.clearLayers();

      if (mapLayer === 'satellite-hybrid') {
        L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          {
            maxZoom: 19,
            attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics'
          }
        ).addTo(baseGroup);

        L.tileLayer(
          'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          {
            maxZoom: 19,
            opacity: 0.9
          }
        ).addTo(baseGroup);
      } else if (mapLayer === 'topo-terrain') {
        L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
          maxZoom: 17,
          attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; OpenTopoMap'
        }).addTo(baseGroup);
      } else if (mapLayer === 'light-piste') {
        L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
        }).addTo(baseGroup);
      } else {
        L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
        }).addTo(baseGroup);
      }
    }, [mapLayer]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (pisteLayerRef.current) {
        map.removeLayer(pisteLayerRef.current);
        pisteLayerRef.current = null;
      }

      if (showPisteOverlay) {
        pisteLayerRef.current = L.tileLayer('https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', {
          maxZoom: 18,
          opacity: 0.85,
          attribution: 'Ski pistes &copy; OpenSnowMap.org'
        }).addTo(map);
      }
    }, [showPisteOverlay]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (selectedTrack) {
        const b = L.latLngBounds(selectedTrack.bounds[0], selectedTrack.bounds[1]);
        map.flyToBounds(b, { padding: [55, 55], maxZoom: 15, duration: 0.9 });
      } else if (selectedResort) {
        const b = L.latLngBounds(selectedResort.bounds[0], selectedResort.bounds[1]);
        map.flyToBounds(b, { padding: [55, 55], maxZoom: 14, duration: 0.9 });
      } else if (clusters.length > 0) {
        const allBounds = L.latLngBounds(clusters[0].bounds[0], clusters[0].bounds[1]);
        for (const c of clusters) {
          allBounds.extend(c.bounds[0]);
          allBounds.extend(c.bounds[1]);
        }
        map.flyToBounds(allBounds, { padding: [60, 60], maxZoom: 12, duration: 0.9 });
      }
    }, [selectedResort && selectedResort.resortId, selectedTrack && selectedTrack.id]);

    useEffect(() => {
      const map = mapRef.current;
      const pinsGroup = pinsLayerGroupRef.current;
      const tracksGroup = tracksLayerGroupRef.current;
      const canvasRenderer = canvasRendererRef.current;
      if (!map || !pinsGroup || !tracksGroup || !canvasRenderer) return;

      pinsGroup.clearLayers();
      tracksGroup.clearLayers();

      const tracksToDraw = selectedTrack
        ? [selectedTrack]
        : selectedResort
        ? selectedResort.tracks
        : visibleTracks;

      let globalMinEle = 99999;
      let globalMaxEle = 0;
      for (const t of tracksToDraw) {
        if (t.minAltitudeM > 0 && t.minAltitudeM < globalMinEle) globalMinEle = t.minAltitudeM;
        if (t.maxAltitudeM > globalMaxEle) globalMaxEle = t.maxAltitudeM;
      }
      if (globalMinEle > globalMaxEle) globalMinEle = 0;

      tracksToDraw.forEach((trk, sessionIdx) => {
        const pts = trk.points;
        if (pts.length < 2) return;

        let segCoords = [[pts[0][0], pts[0][1]]];
        let currentColor = getPointColor(
          colorMode,
          pts[0][3],
          pts[0][2],
          pts[0][4],
          globalMinEle,
          globalMaxEle,
          sessionIdx
        );
        let currentSegType = pts[0][4];

        const flushSegment = (coords, color, segType) => {
          if (coords.length < 2) return;
          if (hideChairlifts && segType === 2) return;

          const isLift = segType === 2 && colorMode === 'activity';
          const line = L.polyline(coords, {
            renderer: canvasRenderer,
            color,
            weight: selectedTrack ? 3.5 : currentZoom >= 12 ? 2.8 : 2.2,
            opacity: isLift ? 0.55 : 0.92,
            dashArray: isLift ? '5, 6' : undefined,
            smoothFactor: 1.0
          });

          line.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            onSelectResort(trk.resortId);
            onSelectTrack(trk.id);
          });

          line.bindTooltip(
            `<div class="map-track-tooltip">
              <strong>${trk.resortName}</strong> — ${trk.date}<br/>
              <span>${trk.name}</span> • <b>${formatSpeed(trk.topSpeedKmh, units, 1)}</b> max • <b>${formatDistance(trk.totalDistanceKm, units, 1)}</b>
            </div>`,
            { sticky: true, direction: 'top', offset: [0, -8] }
          );

          line.addTo(tracksGroup);
        };

        for (let i = 1; i < pts.length; i++) {
          const pt = pts[i];
          const prev = pts[i - 1];
          const latDiff = Math.abs(pt[0] - prev[0]);
          const lonDiff = Math.abs(pt[1] - prev[1]);
          const isGap = latDiff > 0.015 || lonDiff > 0.015;

          const nextColor = getPointColor(
            colorMode,
            pt[3],
            pt[2],
            pt[4],
            globalMinEle,
            globalMaxEle,
            sessionIdx
          );
          const nextSegType = pt[4];

          if (isGap) {
            flushSegment(segCoords, currentColor, currentSegType);
            segCoords = [[pt[0], pt[1]]];
            currentColor = nextColor;
            currentSegType = nextSegType;
          } else if (nextColor !== currentColor || (hideChairlifts && nextSegType !== currentSegType)) {
            segCoords.push([pt[0], pt[1]]);
            flushSegment(segCoords, currentColor, currentSegType);
            segCoords = [[pt[0], pt[1]]];
            currentColor = nextColor;
            currentSegType = nextSegType;
          } else {
            segCoords.push([pt[0], pt[1]]);
          }
        }
        flushSegment(segCoords, currentColor, currentSegType);
      });

      if (selectedTrack || (selectedResort && currentZoom >= 12)) {
        const bestTrack = selectedTrack
          ? selectedTrack
          : selectedResort.tracks.reduce(
              (best, t) => (t.topSpeedKmh > best.topSpeedKmh ? t : best),
              selectedResort.tracks[0]
            );

        if (bestTrack && bestTrack.topSpeedPoint && bestTrack.topSpeedPoint[0] !== 0) {
          const [lat, lon, ele] = bestTrack.topSpeedPoint;
          const speedBadgeIcon = L.divIcon({
            className: 'custom-speed-pin-wrapper',
            html: `
              <div class="speed-callout-pin">
                <div class="speed-callout-tag">⚡ MAX ${formatSpeed(bestTrack.topSpeedKmh, units, 1)}</div>
                <div class="speed-callout-dot"></div>
              </div>
            `,
            iconSize: [120, 36],
            iconAnchor: [60, 32]
          });

          L.marker([lat, lon], { icon: speedBadgeIcon, zIndexOffset: 900 })
            .bindTooltip(
              `<strong>Top Speed Point</strong><br/>Speed: ${formatSpeed(bestTrack.topSpeedKmh, units, 1)}<br/>Altitude: ${formatAltitude(ele, units)}<br/>Session: ${bestTrack.date}`,
              { direction: 'top', offset: [0, -28] }
            )
            .addTo(pinsGroup);
        }
      }

      clusters.forEach((cluster) => {
        const isSelected = selectedResort && selectedResort.resortId === cluster.resortId;
        if (isSelected && currentZoom >= 13) return;

        const pinHtml = `
          <div class="resort-map-pin ${isSelected ? 'active' : ''}">
            <div class="pin-badge-days">${cluster.totalDays}d</div>
            <div class="pin-body">
              <div class="pin-title">${cluster.resortName}</div>
              <div class="pin-metrics">
                <span>${formatSpeed(cluster.topSpeedKmh, units, 0)}</span>
                <span>•</span>
                <span>${formatDistance(cluster.totalDistanceKm, units, 0)}</span>
              </div>
            </div>
            <div class="pin-arrow"></div>
          </div>
        `;

        const icon = L.divIcon({
          className: 'resort-pin-container',
          html: pinHtml,
          iconSize: [160, 48],
          iconAnchor: [80, 48]
        });

        const marker = L.marker(cluster.center, {
          icon,
          zIndexOffset: isSelected ? 1000 : cluster.totalDays * 10
        });

        marker.on('click', () => {
          onSelectTrack(null);
          onSelectResort(cluster.resortId);
        });

        marker.bindTooltip(
          `<div class="resort-pin-tooltip">
            <div class="rpt-head"><strong>${cluster.resortName}</strong> (${cluster.resortState})</div>
            <div class="rpt-row"><span>Ski Days:</span> <b>${cluster.totalDays} sessions</b></div>
            <div class="rpt-row"><span>Total Distance:</span> <b>${formatDistance(cluster.totalDistanceKm, units, 1)}</b></div>
            <div class="rpt-row"><span>Top Speed:</span> <b>${formatSpeed(cluster.topSpeedKmh, units, 1)}</b></div>
            <div class="rpt-row"><span>Peak Altitude:</span> <b>${formatAltitude(cluster.maxAltitudeM, units)}</b></div>
            <div class="rpt-row"><span>Total Vertical:</span> <b>${formatAltitude(cluster.totalVerticalDropM, units)}</b></div>
            <div class="rpt-cta">Click pin to zoom into GPS tracks →</div>
          </div>`,
          { direction: 'top', offset: [0, -46] }
        );

        marker.addTo(pinsGroup);
      });
    }, [clusters, visibleTracks, selectedResort, selectedTrack, colorMode, hideChairlifts, currentZoom, units]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (hoverMarkerRef.current) {
        map.removeLayer(hoverMarkerRef.current);
        hoverMarkerRef.current = null;
      }

      if (hoveredPoint) {
        const [lat, lon, ele, speed, segType] = hoveredPoint;
        const marker = L.circleMarker([lat, lon], {
          radius: 8,
          color: '#ffffff',
          weight: 3,
          fillColor: '#f97316',
          fillOpacity: 1
        }).addTo(map);

        marker
          .bindTooltip(
            `<strong>${formatSpeed(speed, units, 1)}</strong> • ${formatAltitude(ele, units)}<br/><span>${
              segType === 2 ? 'Chairlift / Ascent' : 'Downhill Run'
            }</span>`,
            { permanent: true, direction: 'top', offset: [0, -10], className: 'ChartHoverTooltip' }
          )
          .openTooltip();

        hoverMarkerRef.current = marker;
      }
    }, [hoveredPoint, units]);

    return h(
      'div',
      { className: 'map-stage' },
      h('div', { ref: mapContainerRef, className: 'leaflet-map-container' }),
      h(
        'div',
        { className: 'map-overlay-top-left' },
        h(
          'div',
          { className: 'map-control-pill' },
          h('span', { className: 'control-label' }, 'PATH COLOR:'),
          h(
            'button',
            {
              className: `pill-btn ${colorMode === 'speed-whistler' ? 'active' : ''}`,
              onClick: () => onChangeColorMode('speed-whistler'),
              title: 'Cool Blue → Cyan → Green → Yellow → Red speed heatmap (Whistler 2024 style)'
            },
            'Speed (Cool)'
          ),
          h(
            'button',
            {
              className: `pill-btn ${colorMode === 'speed-parkcity' ? 'active' : ''}`,
              onClick: () => onChangeColorMode('speed-parkcity'),
              title: 'Warm Purple → Red → Orange → Yellow → Green speed heatmap (Park City 2022 style)'
            },
            'Speed (Warm)'
          ),
          h(
            'button',
            {
              className: `pill-btn ${colorMode === 'elevation' ? 'active' : ''}`,
              onClick: () => onChangeColorMode('elevation')
            },
            'Altitude'
          ),
          h(
            'button',
            {
              className: `pill-btn ${colorMode === 'activity' ? 'active' : ''}`,
              onClick: () => onChangeColorMode('activity')
            },
            'Runs vs Lifts'
          ),
          h(
            'button',
            {
              className: `pill-btn ${colorMode === 'session' ? 'active' : ''}`,
              onClick: () => onChangeColorMode('session')
            },
            'By Day'
          )
        ),
        h(
          'button',
          {
            className: `map-toggle-chip ${!hideChairlifts ? 'active' : ''}`,
            onClick: onToggleChairlifts
          },
          hideChairlifts ? 'Chairlifts: Hidden' : 'Chairlifts: Visible'
        )
      ),
      h(
        'div',
        { className: 'map-overlay-top-right' },
        h(
          'div',
          { className: 'map-control-pill' },
          h('span', { className: 'control-label' }, 'BASE MAP:'),
          h(
            'button',
            {
              className: `pill-btn ${mapLayer === 'satellite-hybrid' ? 'active' : ''}`,
              onClick: () => onChangeMapLayer('satellite-hybrid')
            },
            'Satellite + Labels'
          ),
          h(
            'button',
            {
              className: `pill-btn ${mapLayer === 'topo-terrain' ? 'active' : ''}`,
              onClick: () => onChangeMapLayer('topo-terrain')
            },
            'Topo Terrain'
          ),
          h(
            'button',
            {
              className: `pill-btn ${mapLayer === 'light-piste' ? 'active' : ''}`,
              onClick: () => onChangeMapLayer('light-piste')
            },
            'Clean Map'
          ),
          h(
            'button',
            {
              className: `pill-btn ${mapLayer === 'dark-alpine' ? 'active' : ''}`,
              onClick: () => onChangeMapLayer('dark-alpine')
            },
            'Dark Alpine'
          )
        ),
        h(
          'button',
          {
            className: `map-toggle-chip ${showPisteOverlay ? 'active-piste' : ''}`,
            onClick: onTogglePisteOverlay
          },
          `🎿 Ski Trail Overlay: ${showPisteOverlay ? 'ON' : 'OFF'}`
        )
      ),
      h(
        'div',
        { className: 'map-legend-box' },
        colorMode === 'speed-whistler' &&
          h(
            'div',
            { className: 'legend-row' },
            h('span', { className: 'legend-title' }, `Speed (${units === 'imperial' ? 'mph' : 'km/h'}):`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#1d4ed8' } }), ' Slow'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#06b6d4' } }), ` ${units === 'imperial' ? '15' : '25'}`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#10b981' } }), ` ${units === 'imperial' ? '25' : '40'}`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#eab308' } }), ` ${units === 'imperial' ? '38' : '60'}`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#f97316' } }), ` ${units === 'imperial' ? '45' : '72'}`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#ef4444' } }), ' Max')
          ),
        colorMode === 'speed-parkcity' &&
          h(
            'div',
            { className: 'legend-row' },
            h('span', { className: 'legend-title' }, `Speed (${units === 'imperial' ? 'mph' : 'km/h'}):`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#9333ea' } }), ' Lift/Slow'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#e11d48' } }), ` ${units === 'imperial' ? '12' : '20'}`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#f97316' } }), ` ${units === 'imperial' ? '20' : '32'}`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#facc15' } }), ` ${units === 'imperial' ? '28' : '45'}`),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#22c55e' } }), ` ${units === 'imperial' ? '38+' : '60+'}`)
          ),
        colorMode === 'elevation' &&
          h(
            'div',
            { className: 'legend-row' },
            h('span', { className: 'legend-title' }, 'Altitude:'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#10b981' } }), ' Base'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#06b6d4' } }), ' Lower'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#3b82f6' } }), ' Mid'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#8b5cf6' } }), ' Upper'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#f43f5e' } }), ' Summit')
          ),
        colorMode === 'activity' &&
          h(
            'div',
            { className: 'legend-row' },
            h('span', { className: 'legend-title' }, 'Segment Type:'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#38bdf8' } }), ' Downhill Ski Run'),
            h('span', { className: 'legend-stop' }, h('i', { style: { background: '#94a3b8' } }), ' Chairlift / Gondola')
          ),
        colorMode === 'session' &&
          h(
            'div',
            { className: 'legend-row' },
            h('span', { className: 'legend-title' }, 'Sessions:'),
            SESSION_PALETTE.slice(0, 6).map((c, idx) =>
              h('span', { key: c, className: 'legend-stop' }, h('i', { style: { background: c } }), ` Day ${idx + 1}`)
            )
          )
      )
    );
  }

  // --- ElevationProfile Component ---
  function ElevationProfile({ selectedTrack, selectedResort, onSelectTrack, onHoverPoint, units }) {
    const [hoverIdx, setHoverIdx] = useState(null);
    const [isCollapsed, setIsCollapsed] = useState(false);

    const activeTrack = useMemo(() => {
      if (selectedTrack) return selectedTrack;
      if (selectedResort && selectedResort.tracks.length > 0) return selectedResort.tracks[0];
      return null;
    }, [selectedTrack, selectedResort]);

    const sampledPoints = useMemo(() => {
      if (!activeTrack || activeTrack.points.length === 0) return [];
      const pts = activeTrack.points;
      const maxSamples = 320;
      if (pts.length <= maxSamples) return pts;
      const step = pts.length / maxSamples;
      const result = [];
      for (let i = 0; i < maxSamples; i++) {
        result.push(pts[Math.min(pts.length - 1, Math.floor(i * step))]);
      }
      return result;
    }, [activeTrack]);

    const speedZones = useMemo(() => {
      if (!activeTrack) return { slow: 25, cruise: 35, fast: 25, charge: 15 };
      let slow = 0, cruise = 0, fast = 0, charge = 0;
      for (const pt of activeTrack.points) {
        if (pt[4] !== 1) continue;
        const sp = pt[3];
        if (sp < 20) slow++;
        else if (sp < 40) cruise++;
        else if (sp < 60) fast++;
        else charge++;
      }
      const total = Math.max(1, slow + cruise + fast + charge);
      return {
        slow: Math.round((slow / total) * 100),
        cruise: Math.round((cruise / total) * 100),
        fast: Math.round((fast / total) * 100),
        charge: Math.round((charge / total) * 100)
      };
    }, [activeTrack]);

    if (!activeTrack) return null;

    const minEle = Math.max(0, activeTrack.minAltitudeM - 30);
    const maxEle = Math.max(minEle + 100, activeTrack.maxAltitudeM + 30);
    const maxSpd = Math.max(60, activeTrack.topSpeedKmh * 1.05);
    const width = 900;
    const height = 115;

    const elePointsStr = sampledPoints
      .map((pt, idx) => {
        const x = (idx / Math.max(1, sampledPoints.length - 1)) * width;
        const y = height - ((pt[2] - minEle) / (maxEle - minEle)) * (height - 18) - 6;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    const areaPointsStr = `0,${height} ${elePointsStr} ${width},${height}`;

    const speedPointsStr = sampledPoints
      .map((pt, idx) => {
        const x = (idx / Math.max(1, sampledPoints.length - 1)) * width;
        const y = height - (pt[3] / maxSpd) * (height - 22) - 4;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    const currentHoveredPt = hoverIdx !== null && sampledPoints[hoverIdx] ? sampledPoints[hoverIdx] : null;

    return h(
      'div',
      { className: `telemetry-drawer ${isCollapsed ? 'collapsed' : ''}` },
      h(
        'div',
        { className: 'telemetry-drawer-header' },
        h(
          'div',
          { className: 'td-title-group' },
          h('span', { className: 'td-badge' }, 'SESSION TELEMETRY'),
          h('strong', null, `${activeTrack.resortName} (${activeTrack.resortState})`),
          h('span', { className: 'td-sep' }, '—'),
          h('span', { className: 'td-date' }, `${activeTrack.date} • ${activeTrack.name}`)
        ),
        selectedResort &&
          selectedResort.tracks.length > 1 &&
          h(
            'div',
            { className: 'td-day-switcher' },
            h('span', { className: 'td-switch-label' }, 'Session:'),
            h(
              'button',
              {
                className: `td-day-chip ${!selectedTrack ? 'active' : ''}`,
                onClick: () => onSelectTrack(null)
              },
              `All ${selectedResort.tracks.length} Days`
            ),
            selectedResort.tracks.map((t, i) =>
              h(
                'button',
                {
                  key: t.id,
                  className: `td-day-chip ${selectedTrack && selectedTrack.id === t.id ? 'active' : ''}`,
                  onClick: () => onSelectTrack(t.id)
                },
                `Day ${i + 1} (${t.date.slice(5)})`
              )
            )
          ),
        h(
          'div',
          { className: 'td-header-right' },
          currentHoveredPt
            ? h(
                'div',
                { className: 'live-scrub-readout' },
                h('span', { className: 'scrub-pill speed' }, formatSpeed(currentHoveredPt[3], units, 1)),
                h('span', { className: 'scrub-pill ele' }, formatAltitude(currentHoveredPt[2], units)),
                h('span', { className: 'scrub-pill seg' }, currentHoveredPt[4] === 2 ? '▲ Chairlift' : '▼ Downhill Run'),
                h('span', { className: 'scrub-pill time' }, `+${formatDuration(currentHoveredPt[5])}`)
              )
            : h(
                'div',
                { className: 'td-summary-pills' },
                h('span', null, 'Max: ', h('b', { className: 'text-amber' }, formatSpeed(activeTrack.topSpeedKmh, units, 1))),
                h('span', null, 'Avg Ski: ', h('b', null, formatSpeed(activeTrack.avgSpeedKmh, units, 1))),
                h('span', null, 'Summit: ', h('b', { className: 'text-purple' }, formatAltitude(activeTrack.maxAltitudeM, units))),
                h('span', null, 'Vertical: ', h('b', { className: 'text-emerald' }, formatAltitude(activeTrack.verticalDropM, units))),
                h('span', null, 'Distance: ', h('b', { className: 'text-cyan' }, formatDistance(activeTrack.totalDistanceKm, units, 1)))
              ),
          h(
            'button',
            {
              className: 'btn-collapse-drawer',
              onClick: () => setIsCollapsed(!isCollapsed)
            },
            isCollapsed ? '▲ Show Profile' : '▼ Minimize'
          )
        )
      ),
      !isCollapsed &&
        h(
          'div',
          { className: 'telemetry-drawer-body' },
          h(
            'div',
            {
              className: 'profile-svg-wrap',
              onMouseMove: (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                const idx = Math.min(sampledPoints.length - 1, Math.floor(relX * sampledPoints.length));
                setHoverIdx(idx);
                onHoverPoint(sampledPoints[idx]);
              },
              onMouseLeave: () => {
                setHoverIdx(null);
                onHoverPoint(null);
              }
            },
            h(
              'svg',
              { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', className: 'profile-svg' },
              h(
                'defs',
                null,
                h(
                  'linearGradient',
                  { id: 'eleFillGrad', x1: '0', y1: '0', x2: '0', y2: '1' },
                  h('stop', { offset: '0%', stopColor: '#38bdf8', stopOpacity: '0.45' }),
                  h('stop', { offset: '100%', stopColor: '#0f172a', stopOpacity: '0.05' })
                )
              ),
              h('polygon', { points: areaPointsStr, fill: 'url(#eleFillGrad)' }),
              h('polyline', { fill: 'none', stroke: '#38bdf8', strokeWidth: '2.2', points: elePointsStr }),
              h('polyline', { fill: 'none', stroke: '#f97316', strokeWidth: '1.5', strokeOpacity: '0.85', points: speedPointsStr }),
              hoverIdx !== null &&
                h('line', {
                  x1: (hoverIdx / Math.max(1, sampledPoints.length - 1)) * width,
                  y1: 0,
                  x2: (hoverIdx / Math.max(1, sampledPoints.length - 1)) * width,
                  y2: height,
                  stroke: '#ffffff',
                  strokeWidth: '1.5',
                  strokeDasharray: '3,3'
                })
            ),
            h(
              'div',
              { className: 'profile-axis-labels' },
              h('span', null, `Summit: ${formatAltitude(activeTrack.maxAltitudeM, units)}`),
              h('span', { className: 'axis-hint' }, 'Hover chart to scrub GPS path on map (Cyan = Altitude, Orange = Speed)'),
              h('span', null, `Base: ${formatAltitude(activeTrack.minAltitudeM, units)}`)
            )
          ),
          h(
            'div',
            { className: 'speed-zones-box' },
            h('div', { className: 'sz-title' }, 'DOWNHILL SPEED ZONES'),
            h(
              'div',
              { className: 'sz-bar' },
              h('div', { style: { width: `${speedZones.slow}%`, background: '#0284c7' } }),
              h('div', { style: { width: `${speedZones.cruise}%`, background: '#10b981' } }),
              h('div', { style: { width: `${speedZones.fast}%`, background: '#eab308' } }),
              h('div', { style: { width: `${speedZones.charge}%`, background: '#ef4444' } })
            ),
            h(
              'div',
              { className: 'sz-legend' },
              h('span', null, h('i', { style: { background: '#0284c7' } }), ` Tech ${speedZones.slow}%`),
              h('span', null, h('i', { style: { background: '#10b981' } }), ` Cruise ${speedZones.cruise}%`),
              h('span', null, h('i', { style: { background: '#eab308' } }), ` Fast ${speedZones.fast}%`),
              h('span', null, h('i', { style: { background: '#ef4444' } }), ` Charge ${speedZones.charge}%`)
            )
          )
        )
    );
  }

  // --- ReferenceGalleryModal Component ---
  function ReferenceGalleryModal({ isOpen, onClose, onJumpToResort }) {
    const [selectedImgId, setSelectedImgId] = useState(REFERENCE_IMAGES[0].id);
    if (!isOpen) return null;

    const activeImg = REFERENCE_IMAGES.find((img) => img.id === selectedImgId) || REFERENCE_IMAGES[0];

    return h(
      'div',
      { className: 'modal-backdrop', onClick: onClose },
      h(
        'div',
        { className: 'modal-window', onClick: (e) => e.stopPropagation() },
        h(
          'div',
          { className: 'modal-header' },
          h(
            'div',
            null,
            h('h3', null, 'Reference Track Map Snapshots (from Data_and_images)'),
            h('p', { className: 'modal-subtitle' }, 'Compare original static track renders with the interactive live GPS telemetry map')
          ),
          h(
            'div',
            { className: 'modal-header-actions' },
            h(
              'button',
              {
                className: 'btn btn-primary-outline',
                onClick: () => {
                  onJumpToResort(activeImg.resortName);
                  onClose();
                }
              },
              `Zoom Live Map to ${activeImg.resortName} →`
            ),
            h('button', { className: 'btn-close-modal', onClick: onClose }, '×')
          )
        ),
        h(
          'div',
          { className: 'modal-body' },
          h(
            'div',
            { className: 'gallery-sidebar' },
            REFERENCE_IMAGES.map((img) =>
              h(
                'div',
                {
                  key: img.id,
                  className: `gallery-thumb-card ${img.id === activeImg.id ? 'active' : ''}`,
                  onClick: () => setSelectedImgId(img.id)
                },
                h('div', { className: 'gtc-title' }, img.title),
                h(
                  'div',
                  { className: 'gtc-meta' },
                  h('span', null, img.resortName),
                  ' • ',
                  h('span', null, img.season),
                  ' • ',
                  h('span', { className: 'gtc-tag' }, img.category)
                )
              )
            )
          ),
          h(
            'div',
            { className: 'gallery-stage' },
            h('img', { src: activeImg.path, alt: activeImg.title, className: 'gallery-full-img' }),
            h('div', { className: 'gallery-caption' }, h('strong', null, activeImg.title), ' — ', h('code', null, activeImg.path))
          )
        )
      )
    );
  }

  // --- Main App Component ---
  const INITIAL_FILTERS = {
    search: '',
    season: 'all',
    region: 'all',
    resortId: 'all',
    minTopSpeedKmh: 0,
    minDistanceKm: 0,
    deduplicate: true,
    hideChairlifts: false
  };

  function App() {
    const [tracks, setTracks] = useState(() => window.PRELOADED_SKI_TRACKS || []);
    const [filters, setFilters] = useState(INITIAL_FILTERS);
    const [selectedResortId, setSelectedResortId] = useState(null);
    const [selectedTrackId, setSelectedTrackId] = useState(null);
    const [colorMode, setColorMode] = useState('speed-whistler');
    const [mapLayer, setMapLayer] = useState('satellite-hybrid');
    const [showPisteOverlay, setShowPisteOverlay] = useState(true);
    const [units, setUnits] = useState('imperial');
    const [hoveredPoint, setHoveredPoint] = useState(null);
    const [isGalleryOpen, setIsGalleryOpen] = useState(false);
    const [isDraggingOver, setIsDraggingOver] = useState(false);
    const [uploadToast, setUploadToast] = useState(null);

    const updateFilters = useCallback((partial) => {
      setFilters((prev) => Object.assign({}, prev, partial));
    }, []);

    const resetFilters = useCallback(() => {
      setFilters(INITIAL_FILTERS);
    }, []);

    const filteredTracks = useMemo(() => {
      const q = filters.search.trim().toLowerCase();
      return tracks.filter((t) => {
        if (filters.deduplicate && t.isDuplicate) return false;
        if (filters.season !== 'all' && t.season !== filters.season) return false;
        if (filters.region !== 'all' && t.resortRegion !== filters.region) return false;
        if (filters.resortId !== 'all' && t.resortId !== filters.resortId) return false;
        if (t.topSpeedKmh < filters.minTopSpeedKmh) return false;
        if (t.totalDistanceKm < filters.minDistanceKm) return false;
        if (q) {
          const hay = `${t.name} ${t.fileName} ${t.resortName} ${t.resortState} ${t.date} ${t.season}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }, [tracks, filters]);

    const clusters = useMemo(() => buildResortClusters(filteredTracks), [filteredTracks]);

    const selectedResort = useMemo(
      () => (selectedResortId ? clusters.find((c) => c.resortId === selectedResortId) || null : null),
      [clusters, selectedResortId]
    );

    const selectedTrack = useMemo(
      () => (selectedTrackId ? filteredTracks.find((t) => t.id === selectedTrackId) || null : null),
      [filteredTracks, selectedTrackId]
    );

    const handleUploadFiles = useCallback(async (fileList) => {
      const newTracks = [];
      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        if (!file.name.toLowerCase().endsWith('.gpx')) continue;
        const text = await file.text();
        const parsed = parseGpxXml(text, file.name, 'user-gpx');
        if (parsed) newTracks.push(parsed);
      }

      if (newTracks.length > 0) {
        setTracks((prev) => newTracks.concat(prev));
        const first = newTracks[0];
        setSelectedResortId(first.resortId);
        setSelectedTrackId(first.id);
        setUploadToast(`Imported ${newTracks.length} GPX file(s) — zoomed to ${first.resortName}`);
        setTimeout(() => setUploadToast(null), 4500);
      }
    }, []);

    const handleResetOverview = useCallback(() => {
      setSelectedTrackId(null);
      setSelectedResortId(null);
      if (filters.resortId !== 'all') {
        setFilters((prev) => Object.assign({}, prev, { resortId: 'all' }));
      }
    }, [filters.resortId]);

    const handleJumpToResortByName = useCallback(
      (resortName) => {
        const target = clusters.find((c) => c.resortName.toLowerCase() === resortName.toLowerCase());
        if (target) {
          setSelectedTrackId(null);
          setSelectedResortId(target.resortId);
        }
      },
      [clusters]
    );

    return h(
      'div',
      {
        className: 'app-shell',
        onDragOver: (e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        },
        onDragLeave: (e) => {
          if (e.currentTarget === e.target) setIsDraggingOver(false);
        },
        onDrop: (e) => {
          e.preventDefault();
          setIsDraggingOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleUploadFiles(e.dataTransfer.files);
          }
        }
      },
      h(HeaderBar, {
        tracks: filteredTracks,
        clusters,
        selectedResort,
        selectedTrack,
        units,
        onToggleUnits: () => setUnits((u) => (u === 'imperial' ? 'metric' : 'imperial')),
        onResetOverview: handleResetOverview,
        onOpenGallery: () => setIsGalleryOpen(true),
        onUploadFiles: handleUploadFiles
      }),
      h(
        'div',
        { className: 'main-workspace' },
        h(FilterSidebar, {
          allTracks: tracks.filter((t) => !filters.deduplicate || !t.isDuplicate),
          filteredTracks,
          clusters,
          filters,
          onChangeFilters: updateFilters,
          onResetFilters: resetFilters,
          selectedResortId,
          selectedTrackId,
          onSelectResort: setSelectedResortId,
          onSelectTrack: setSelectedTrackId,
          units
        }),
        h(
          'div',
          { className: 'map-and-drawer-column' },
          h(MapCanvas, {
            clusters,
            visibleTracks: filteredTracks,
            selectedResort,
            selectedTrack,
            onSelectResort: setSelectedResortId,
            onSelectTrack: setSelectedTrackId,
            colorMode,
            onChangeColorMode: setColorMode,
            mapLayer,
            onChangeMapLayer: setMapLayer,
            showPisteOverlay,
            onTogglePisteOverlay: () => setShowPisteOverlay((v) => !v),
            hideChairlifts: filters.hideChairlifts,
            onToggleChairlifts: () => updateFilters({ hideChairlifts: !filters.hideChairlifts }),
            hoveredPoint,
            units
          }),
          h(ElevationProfile, {
            selectedTrack,
            selectedResort,
            onSelectTrack: setSelectedTrackId,
            onHoverPoint: setHoveredPoint,
            units
          })
        )
      ),
      h(ReferenceGalleryModal, {
        isOpen: isGalleryOpen,
        onClose: () => setIsGalleryOpen(false),
        onJumpToResort: handleJumpToResortByName
      }),
      isDraggingOver &&
        h(
          'div',
          { className: 'dropzone-overlay' },
          h(
            'div',
            { className: 'dropzone-box' },
            h('h3', null, 'Drop GPX Files to Plot on Map'),
            h('p', null, 'Supports Ski Tracks, Slopes, Strava, Garmin, and standard GPX 1.1 files')
          )
        ),
      uploadToast && h('div', { className: 'toast-banner' }, uploadToast)
    );
  }

  const rootEl = document.getElementById('root');
  if (rootEl) {
    ReactDOM.createRoot(rootEl).render(h(App));
  }
})();
