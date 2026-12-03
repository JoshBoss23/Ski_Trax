import { haversineMeters } from './resorts';

export interface RawTrackPoint {
  lat: number;
  lon: number;
  ele: number;
  timeMs: number;
  segIndex: number;
}

export interface KinematicsFilterResult {
  filteredPts: RawTrackPoint[];
  cleanPts: RawTrackPoint[];
  glitchCount: number;
  vehicleCount: number;
  trimmedCount: number;
  removedCount: number;
}

/**
 * General GPS kinematics filter for ski telemetry.
 * Removes GPS teleport glitches, isolated catch-up speed spikes, non-ski vehicle transport
 * (highway/canyon drives), and pre-lift / post-last-run idle or parking lot tails.
 */
export function filterSkiTrack(allPts: RawTrackPoint[]): KinematicsFilterResult {
  if (!allPts || allPts.length < 5) {
    return {
      filteredPts: allPts || [],
      cleanPts: allPts || [],
      glitchCount: 0,
      vehicleCount: 0,
      trimmedCount: 0,
      removedCount: 0
    };
  }

  let glitchCount = 0;

  // Step 1: Remove GPS teleport jumps and single-point position glitches
  const cleanPts: RawTrackPoint[] = [{ ...allPts[0] }];
  for (let i = 1; i < allPts.length; i++) {
    const prev = cleanPts[cleanPts.length - 1];
    const cur = allPts[i];
    const d = haversineMeters(prev.lat, prev.lon, cur.lat, cur.lon);
    const dt = (cur.timeMs - prev.timeMs) / 1000;
    const sameSeg = cur.segIndex === prev.segIndex;

    if (dt <= 0 && d > 15.0) {
      glitchCount++;
      continue;
    }
    if (sameSeg && dt > 0 && dt < 120.0 && d / dt > 36.0) {
      glitchCount++;
      continue;
    }
    if (sameSeg && dt >= 120.0 && d / dt > 50.0) {
      glitchCount++;
      continue;
    }
    // Check 1-point triangle glitch
    if (i < allPts.length - 1 && sameSeg && dt > 0 && dt < 15.0) {
      const next = allPts[i + 1];
      if (next.segIndex === cur.segIndex) {
        const dNext = haversineMeters(cur.lat, cur.lon, next.lat, next.lon);
        const dDirect = haversineMeters(prev.lat, prev.lon, next.lat, next.lon);
        const dtTotal = (next.timeMs - prev.timeMs) / 1000;
        const vStep = (d / dt) * 3.6;
        const vDirect = dtTotal > 0 ? (dDirect / dtTotal) * 3.6 : 0;
        if (vStep > 65.0 && d + dNext > dDirect * 1.8 && vDirect < vStep * 0.65) {
          glitchCount++;
          continue;
        }
      }
    }
    cleanPts.push({ ...cur });
  }

  const n = cleanPts.length;
  if (n < 5) {
    return {
      filteredPts: allPts,
      cleanPts: allPts,
      glitchCount,
      vehicleCount: 0,
      trimmedCount: 0,
      removedCount: 0
    };
  }

  // Step 1.5: Sanitize sub-zero barometer plunges and stationary indoor barometer excursions
  sanitizeBarometerGlitches(cleanPts);

  // Step 2: Gap-aware smoothed elevation (5-point window within segment) & step kinematics
  const smoothEle = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sumE = cleanPts[i].ele > 0 ? cleanPts[i].ele : 0;
    let cntE = cleanPts[i].ele > 0 ? 1 : 0;
    for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
      const dt = (cleanPts[j + 1].timeMs - cleanPts[j].timeMs) / 1000;
      const d = haversineMeters(cleanPts[j].lat, cleanPts[j].lon, cleanPts[j + 1].lat, cleanPts[j + 1].lon);
      if (cleanPts[j].segIndex !== cleanPts[i].segIndex || dt > 45.0 || d > 80.0) break;
      if (cleanPts[j].ele > 0) {
        sumE += cleanPts[j].ele;
        cntE++;
      }
    }
    for (let j = i + 1; j <= Math.min(n - 1, i + 2); j++) {
      const dt = (cleanPts[j].timeMs - cleanPts[j - 1].timeMs) / 1000;
      const d = haversineMeters(cleanPts[j - 1].lat, cleanPts[j - 1].lon, cleanPts[j].lat, cleanPts[j].lon);
      if (cleanPts[j].segIndex !== cleanPts[i].segIndex || dt > 45.0 || d > 80.0) break;
      if (cleanPts[j].ele > 0) {
        sumE += cleanPts[j].ele;
        cntE++;
      }
    }
    smoothEle[i] = cntE > 0 ? sumE / cntE : cleanPts[i].ele;
  }

  const stepDist = new Float64Array(n);
  const stepSpeedKmh = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    if (cleanPts[i].segIndex !== cleanPts[i - 1].segIndex) {
      stepDist[i] = 0;
      stepSpeedKmh[i] = 0;
      continue;
    }
    const d = haversineMeters(cleanPts[i - 1].lat, cleanPts[i - 1].lon, cleanPts[i].lat, cleanPts[i].lon);
    const dt = (cleanPts[i].timeMs - cleanPts[i - 1].timeMs) / 1000;
    stepDist[i] = d;
    if (dt >= 0.4 && dt <= 60.0) {
      stepSpeedKmh[i] = (d / dt) * 3.6;
    }
  }

  // Suppress isolated GPS catch-up speed spikes against surrounding median speed
  for (let i = 1; i < n - 1; i++) {
    if (stepSpeedKmh[i] > 50.0) {
      const nbrSpeeds: number[] = [];
      for (let k = Math.max(1, i - 6); k <= Math.min(n - 1, i + 6); k++) {
        if (Math.abs(k - i) <= 1) continue;
        if (cleanPts[k].segIndex !== cleanPts[i].segIndex) continue;
        const dt = (cleanPts[k].timeMs - cleanPts[k - 1].timeMs) / 1000;
        if (dt > 0 && dt <= 30.0) nbrSpeeds.push(stepSpeedKmh[k]);
      }
      if (nbrSpeeds.length >= 4) {
        nbrSpeeds.sort((a, b) => a - b);
        const medSpeed = nbrSpeeds[Math.floor(nbrSpeeds.length / 2)];
        if (stepSpeedKmh[i] > medSpeed * 1.45 && stepSpeedKmh[i] - medSpeed > 18.0) {
          const dt = (cleanPts[i].timeMs - cleanPts[i - 1].timeMs) / 1000;
          stepSpeedKmh[i] = medSpeed * 1.15;
          stepDist[i] = (stepSpeedKmh[i] / 3.6) * Math.max(0, dt);
          glitchCount++;
        }
      }
    }
  }

  // Step 3: ~30-40s sliding window kinematics (staying within the same segIndex)
  const winSpeedKmh = new Float64Array(n);
  const winGrade = new Float64Array(n);
  const winDEle = new Float64Array(n);
  const winDistM = new Float64Array(n);
  const winLinearity = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let l = i;
    while (
      l > 0 &&
      cleanPts[l - 1].segIndex === cleanPts[i].segIndex &&
      cleanPts[l].timeMs - cleanPts[l - 1].timeMs <= 60000 &&
      cleanPts[i].timeMs - cleanPts[l].timeMs < 20000 &&
      i - l < 25
    ) {
      l--;
    }
    let r = i;
    while (
      r < n - 1 &&
      cleanPts[r + 1].segIndex === cleanPts[i].segIndex &&
      cleanPts[r + 1].timeMs - cleanPts[r].timeMs <= 60000 &&
      cleanPts[r].timeMs - cleanPts[i].timeMs < 20000 &&
      r - i < 25
    ) {
      r++;
    }

    let dist = 0;
    for (let k = l + 1; k <= r; k++) dist += stepDist[k];
    const dt = (cleanPts[r].timeMs - cleanPts[l].timeMs) / 1000;
    const dEle = smoothEle[r] - smoothEle[l];
    const chord = haversineMeters(cleanPts[l].lat, cleanPts[l].lon, cleanPts[r].lat, cleanPts[r].lon);

    winDistM[i] = dist;
    winDEle[i] = dEle;
    winSpeedKmh[i] = dt >= 2.0 ? (dist / dt) * 3.6 : stepSpeedKmh[i];
    winGrade[i] = dist >= 25.0 ? dEle / dist : 0.0;
    winLinearity[i] = dist >= 25.0 ? Math.min(1, chord / dist) : 1.0;
  }

  // Step 4: Split into contiguous sub-sessions if time gap > 2 hours
  const sessions: Array<[number, number]> = [];
  let sessStart = 0;
  for (let i = 1; i < n; i++) {
    if (cleanPts[i].timeMs - cleanPts[i - 1].timeMs > 7200 * 1000) {
      sessions.push([sessStart, i - 1]);
      sessStart = i;
    }
  }
  sessions.push([sessStart, n - 1]);

  const keep = new Uint8Array(n);
  keep.fill(1);
  const isVehicle = new Uint8Array(n);

  for (const [s0, s1] of sessions) {
    if (s1 - s0 < 10) {
      if (sessions.length > 1) {
        for (let i = s0; i <= s1; i++) keep[i] = 0;
      }
      continue;
    }

    // Identify vehicle transport points inside the session:
    // 1. Uphill at vehicle speeds (> 26.5 km/h with grade > +1.8% and dEle > +4.5m)
    // 2. Flat/uphill road travel (> 32 km/h) with grade in (-2.5%, +6.2%) over >= 120m
    // 3. Fast downhill road travel (> 46 km/h) on gentle road grade (|grade| < 6.2%) over >= 160m
    // 4. Highway speed (> 58 km/h) on shallow road grade (|grade| < 8.2%) over >= 200m
    for (let i = s0; i <= s1; i++) {
      const fastUphill =
        winDistM[i] >= 90.0 && winDEle[i] > 4.5 && winGrade[i] > 0.018 && winSpeedKmh[i] > 26.5;
      const fastFlatRoad =
        winDistM[i] >= 120.0 &&
        winGrade[i] > -0.025 &&
        winGrade[i] < 0.062 &&
        winSpeedKmh[i] > 32.0 &&
        winLinearity[i] >= 0.65;
      const fastDownhillRoad =
        winDistM[i] >= 160.0 && Math.abs(winGrade[i]) < 0.062 && winSpeedKmh[i] > 46.0;
      const fastHighway =
        winDistM[i] >= 200.0 && Math.abs(winGrade[i]) < 0.082 && winSpeedKmh[i] > 58.0;
      if (fastUphill || fastFlatRoad || fastDownhillRoad || fastHighway) {
        isVehicle[i] = 1;
      }
    }

    // Propagate vehicle state forward and backward through non-skiing road motion
    for (let i = s0 + 1; i <= s1; i++) {
      if (
        isVehicle[i - 1] &&
        cleanPts[i].segIndex === cleanPts[i - 1].segIndex &&
        winSpeedKmh[i] >= 8.0 &&
        winGrade[i] > -0.085
      ) {
        isVehicle[i] = 1;
      }
    }
    for (let i = s1 - 1; i >= s0; i--) {
      if (
        isVehicle[i + 1] &&
        cleanPts[i].segIndex === cleanPts[i + 1].segIndex &&
        winSpeedKmh[i] >= 8.0 &&
        winGrade[i] > -0.085
      ) {
        isVehicle[i] = 1;
      }
    }

    // Identify confirmed chairlift points
    const isLift = new Uint8Array(n);
    for (let i = s0; i <= s1; i++) {
      if (
        !isVehicle[i] &&
        winDistM[i] >= 40.0 &&
        winDEle[i] >= 6.0 &&
        winGrade[i] >= 0.085 &&
        winSpeedKmh[i] >= 3.5 &&
        winSpeedKmh[i] <= 25.0 &&
        winLinearity[i] >= 0.85
      ) {
        isLift[i] = 1;
      }
    }

    // Group contiguous lift rides (allowing brief <90s stops) and verify straight aerial cable geometry
    const liftRides: Array<[number, number]> = [];
    let idx = s0;
    while (idx <= s1) {
      if (!isLift[idx]) {
        idx++;
        continue;
      }
      const lStart = idx;
      let lEnd = idx;
      while (idx <= s1) {
        if (isLift[idx]) {
          lEnd = idx;
          idx++;
        } else {
          let nextLift = -1;
          for (
            let m = idx;
            m <= s1 && cleanPts[m].timeMs - cleanPts[lEnd].timeMs <= 90000;
            m++
          ) {
            if (isVehicle[m] || smoothEle[m] < smoothEle[lEnd] - 6.0) break;
            if (isLift[m]) {
              nextLift = m;
              break;
            }
          }
          if (nextLift !== -1) {
            lEnd = nextLift;
            idx = nextLift + 1;
          } else {
            break;
          }
        }
      }

      const gain = smoothEle[lEnd] - smoothEle[lStart];
      let pathDist = 0;
      let hitVehicleNearLift = false;
      for (let k = lStart + 1; k <= lEnd; k++) pathDist += stepDist[k];
      for (let k = Math.max(s0, lStart - 5); k <= Math.min(s1, lEnd + 15); k++) {
        if (isVehicle[k]) {
          hitVehicleNearLift = true;
          break;
        }
      }
      const chord = haversineMeters(
        cleanPts[lStart].lat,
        cleanPts[lStart].lon,
        cleanPts[lEnd].lat,
        cleanPts[lEnd].lon
      );
      const fullLinearity = pathDist > 30.0 ? chord / pathDist : 0.0;
      const avgGrade = pathDist > 30.0 ? gain / pathDist : 0.0;

      // Verify that after this lift ride (before hitting vehicle transport), the skier actually skis downhill
      let followedBySkiRun = false;
      for (let m = lEnd + 1; m <= s1; m++) {
        if (isVehicle[m]) break;
        if (
          winDistM[m] >= 50.0 &&
          winDEle[m] <= -8.0 &&
          winGrade[m] <= -0.075 &&
          winSpeedKmh[m] >= 8.5 &&
          smoothEle[lEnd] - smoothEle[m] >= 20.0
        ) {
          followedBySkiRun = true;
          break;
        }
      }

      const validLiftGeometry =
        (gain >= 45.0 && avgGrade >= 0.105) || (gain >= 30.0 && avgGrade >= 0.13);
      if (validLiftGeometry && !hitVehicleNearLift && fullLinearity >= 0.92 && followedBySkiRun) {
        liftRides.push([lStart, lEnd]);
      }
    }

    // Session start trim (before first lift ride or first valid ski run, skipping any pre-lift vehicle segments)
    let searchStart = s0;
    if (liftRides.length > 0) {
      let lastPreLiftVehicle = -1;
      for (let i = liftRides[0][0] - 1; i >= s0; i--) {
        if (isVehicle[i]) {
          lastPreLiftVehicle = i;
          break;
        }
      }
      if (lastPreLiftVehicle >= 0) {
        searchStart = lastPreLiftVehicle + 1;
      }
    }

    let firstValidIdx = searchStart;
    for (let i = searchStart; i <= s1; i++) {
      const isValidStart =
        Boolean(isLift[i]) ||
        (!isVehicle[i] &&
          winDistM[i] >= 60.0 &&
          winDEle[i] <= -10.0 &&
          winGrade[i] <= -0.08 &&
          winSpeedKmh[i] >= 7.0);
      if (isValidStart) {
        firstValidIdx = i;
        while (
          firstValidIdx > searchStart &&
          !isVehicle[firstValidIdx - 1] &&
          cleanPts[i].timeMs - cleanPts[firstValidIdx - 1].timeMs <= 90000
        ) {
          firstValidIdx--;
        }
        break;
      }
    }
    for (let i = s0; i < firstValidIdx; i++) keep[i] = 0;

    // Session end trim after the last lift ride
    if (liftRides.length > 0) {
      const lastLiftEnd = liftRides[liftRides.length - 1][1];
      let lastSkiIdx = lastLiftEnd;
      let startedFinalDescent = false;
      let lowestEleReached = smoothEle[lastLiftEnd];

      for (let i = lastLiftEnd + 1; i <= s1; i++) {
        if (isVehicle[i]) break;
        if (startedFinalDescent && smoothEle[i] > lowestEleReached + 12.0) break;
        if (smoothEle[i] < lowestEleReached - 15.0) startedFinalDescent = true;
        if (smoothEle[i] < lowestEleReached) lowestEleReached = smoothEle[i];

        if (startedFinalDescent && smoothEle[lastLiftEnd] - smoothEle[i] >= 35.0) {
          const idleSec = (cleanPts[i].timeMs - cleanPts[lastSkiIdx].timeMs) / 1000;
          if (idleSec > 240.0) break;
        }

        const isActivelySkiingDown =
          winDistM[i] >= 45.0 &&
          winDEle[i] <= -6.0 &&
          winGrade[i] <= -0.055 &&
          winSpeedKmh[i] >= 8.0 &&
          stepSpeedKmh[i] >= 5.0;
        if (isActivelySkiingDown) {
          lastSkiIdx = i;
        }
      }

      const finalKeepIdx = Math.min(s1, lastSkiIdx + 3);
      for (let i = finalKeepIdx + 1; i <= s1; i++) keep[i] = 0;
    }

    for (let i = s0; i <= s1; i++) {
      if (isVehicle[i]) keep[i] = 0;
    }
  }

  const filteredPts: RawTrackPoint[] = [];
  let vehicleCount = 0;
  let trimmedCount = 0;
  let outSegIndex = 0;
  let prevKeptIdx = -1;
  let lastPauseEndTimeMs = -Infinity;

  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const stepDt = (cleanPts[i].timeMs - cleanPts[i - 1].timeMs) / 1000;
      if (stepDt > 30.0) {
        lastPauseEndTimeMs = cleanPts[i].timeMs;
      }
    }

    if (keep[i]) {
      if (prevKeptIdx !== -1) {
        const prev = cleanPts[prevKeptIdx];
        const cur = cleanPts[i];
        const d = haversineMeters(prev.lat, prev.lon, cur.lat, cur.lon);
        const dt = (cur.timeMs - prev.timeMs) / 1000;
        const origSegChanged = cur.segIndex !== prev.segIndex;
        const droppedGap = i > prevKeptIdx + 1 && (d > 40.0 || dt > 15.0);
        const rawDropout = dt > 45.0 && d > 80.0;
        const afterRecentPause = prev.timeMs - lastPauseEndTimeMs <= 15000;
        const wakeupSnap =
          afterRecentPause && dt > 0 && dt <= 15.0 && d > 70.0 && (d / dt) * 3.6 > 65.0;

        if (wakeupSnap) glitchCount++;
        if (origSegChanged || droppedGap || rawDropout || wakeupSnap) {
          outSegIndex++;
        }
      }
      filteredPts.push({ ...cleanPts[i], segIndex: outSegIndex });
      prevKeptIdx = i;
    } else if (isVehicle[i]) {
      vehicleCount++;
    } else {
      trimmedCount++;
    }
  }

  if (filteredPts.length < 5) {
    return {
      filteredPts: cleanPts,
      cleanPts,
      glitchCount,
      vehicleCount: 0,
      trimmedCount: 0,
      removedCount: allPts.length - cleanPts.length
    };
  }

  return {
    filteredPts,
    cleanPts,
    glitchCount,
    vehicleCount,
    trimmedCount,
    removedCount: allPts.length - filteredPts.length
  };
}

/**
 * Sanitizes impossible sub-zero barometer plunges and stationary indoor barometer excursions
 * in place on cloned `cleanPts` without clamping legitimate low-elevation ski bases.
 */
function sanitizeBarometerGlitches(pts: RawTrackPoint[]): void {
  const n = pts.length;
  const posEles = pts
    .filter((p) => p.ele > 1)
    .map((p) => p.ele)
    .sort((a, b) => a - b);
  if (posEles.length < 10) return;

  const medianEle = posEles[Math.floor(posEles.length / 2)];

  // Pass A: Sub-zero barometer plunges when the track is well above sea level
  if (medianEle > 50) {
    for (let i = 0; i < n; i++) {
      if (pts[i].ele > 0) continue;

      let zeroEnd = i;
      while (zeroEnd + 1 < n && pts[zeroEnd + 1].segIndex === pts[i].segIndex && pts[zeroEnd + 1].ele <= 0) {
        zeroEnd++;
      }

      let l = i;
      while (l > 0 && pts[l - 1].segIndex === pts[i].segIndex) {
        const d = haversineMeters(pts[l - 1].lat, pts[l - 1].lon, pts[i].lat, pts[i].lon);
        const dtMs = pts[i].timeMs - pts[l - 1].timeMs;
        if (d > 120.0 || dtMs > 900_000) break;
        if (pts[l].ele >= 35.0 && pts[l - 1].ele <= pts[l].ele) break;
        if (pts[l - 1].ele < pts[l].ele - 3.0) break;
        l--;
      }

      let r = zeroEnd;
      while (r + 1 < n && pts[r + 1].segIndex === pts[i].segIndex) {
        const d = haversineMeters(pts[r + 1].lat, pts[r + 1].lon, pts[zeroEnd].lat, pts[zeroEnd].lon);
        const dtMs = pts[r + 1].timeMs - pts[zeroEnd].timeMs;
        if (d > 120.0 || dtMs > 900_000) break;
        if (pts[l].ele > 0 && pts[r].ele >= pts[l].ele - 10.0) break;
        if (pts[r].ele >= 35.0 && pts[r + 1].ele < pts[r].ele - 3.0) break;
        r++;
      }

      const leftValid = pts[l].ele > 0;
      const rightValid = pts[r].ele > 0;
      if (leftValid && rightValid && r > l) {
        for (let k = l + 1; k < r; k++) {
          const frac = (k - l) / (r - l);
          pts[k].ele = pts[l].ele + frac * (pts[r].ele - pts[l].ele);
        }
      } else if (rightValid) {
        for (let k = l; k < r; k++) pts[k].ele = pts[r].ele;
      } else if (leftValid) {
        for (let k = l + 1; k <= r; k++) pts[k].ele = pts[l].ele;
      }
      i = r;
    }
  }

  // Pass B: Stationary indoor barometer excursions (>= 25m spike/drop that recovers within 50m radius)
  for (let i = 0; i < n; i++) {
    let b = i;
    while (
      b + 1 < n &&
      pts[b + 1].segIndex === pts[i].segIndex &&
      haversineMeters(pts[i].lat, pts[i].lon, pts[b + 1].lat, pts[b + 1].lon) <= 50.0
    ) {
      b++;
    }
    if (b - i >= 4 && pts[b].timeMs - pts[i].timeMs >= 30_000) {
      let maxDev = 0;
      for (let k = i + 1; k < b; k++) {
        const dev = Math.abs(pts[k].ele - pts[i].ele);
        if (dev > maxDev) maxDev = dev;
      }
      if (maxDev >= 25.0 && Math.abs(pts[b].ele - pts[i].ele) <= 20.0) {
        for (let k = i + 1; k < b; k++) {
          const frac = (k - i) / (b - i);
          pts[k].ele = pts[i].ele + frac * (pts[b].ele - pts[i].ele);
        }
        i = b;
      }
    }
  }
}
