$ErrorActionPreference = "Stop"

$csSource = @"
using System;
using System.IO;
using System.Xml;
using System.Text;
using System.Globalization;
using System.Collections.Generic;

public class TestGeneralFilterV2 {
    public struct RawPt {
        public double lat;
        public double lon;
        public double ele;
        public long timeMs;
    }

    public static double HaversineMeters(double lat1, double lon1, double lat2, double lon2) {
        double R = 6371000.0;
        double dLat = (lat2 - lat1) * Math.PI / 180.0;
        double dLon = (lon2 - lon1) * Math.PI / 180.0;
        double a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                   Math.Cos(lat1 * Math.PI / 180.0) * Math.Cos(lat2 * Math.PI / 180.0) *
                   Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        double c = 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));
        return R * c;
    }

    public static List<RawPt> FilterSkiTrack(List<RawPt> allPts, out int glitchCount) {
        glitchCount = 0;
        if (allPts == null || allPts.Count < 5) return allPts;

        // Step 1: Remove GPS teleport jumps and single-point position glitches
        List<RawPt> cleanPts = new List<RawPt>(allPts.Count);
        cleanPts.Add(allPts[0]);
        for (int i = 1; i < allPts.Count; i++) {
            RawPt prev = cleanPts[cleanPts.Count - 1];
            RawPt cur = allPts[i];
            double d = HaversineMeters(prev.lat, prev.lon, cur.lat, cur.lon);
            double dt = (cur.timeMs - prev.timeMs) / 1000.0;

            if (dt <= 0 && d > 15.0) {
                glitchCount++;
                continue;
            }
            if (dt > 0 && dt < 120.0 && (d / dt) > 36.0) {
                glitchCount++;
                continue;
            }
            // Check 1-point triangle glitch
            if (i < allPts.Count - 1 && dt > 0 && dt < 15.0) {
                RawPt next = allPts[i + 1];
                double dNext = HaversineMeters(cur.lat, cur.lon, next.lat, next.lon);
                double dDirect = HaversineMeters(prev.lat, prev.lon, next.lat, next.lon);
                double dtTotal = (next.timeMs - prev.timeMs) / 1000.0;
                double vStep = (d / dt) * 3.6;
                double vDirect = dtTotal > 0 ? (dDirect / dtTotal) * 3.6 : 0;
                if (vStep > 65.0 && (d + dNext) > dDirect * 1.8 && vDirect < vStep * 0.65) {
                    glitchCount++;
                    continue;
                }
            }
            cleanPts.Add(cur);
        }

        int n = cleanPts.Count;
        if (n < 5) return allPts;

        // Step 2: Compute smoothed elevation and local/windowed kinematics
        double[] smoothEle = new double[n];
        for (int i = 0; i < n; i++) {
            double sumE = 0;
            int cntE = 0;
            for (int j = Math.Max(0, i - 2); j <= Math.Min(n - 1, i + 2); j++) {
                if (cleanPts[j].ele > 0) { sumE += cleanPts[j].ele; cntE++; }
            }
            smoothEle[i] = cntE > 0 ? sumE / cntE : cleanPts[i].ele;
        }

        double[] stepDist = new double[n];
        double[] stepSpeedKmh = new double[n];
        for (int i = 1; i < n; i++) {
            double d = HaversineMeters(cleanPts[i - 1].lat, cleanPts[i - 1].lon, cleanPts[i].lat, cleanPts[i].lon);
            double dt = (cleanPts[i].timeMs - cleanPts[i - 1].timeMs) / 1000.0;
            stepDist[i] = d;
            if (dt >= 0.4 && dt <= 60.0) {
                stepSpeedKmh[i] = (d / dt) * 3.6;
            }
        }

        // Suppress isolated GPS catch-up speed spikes against surrounding median speed
        for (int i = 1; i < n - 1; i++) {
            if (stepSpeedKmh[i] > 50.0) {
                List<double> nbrSpeeds = new List<double>();
                for (int k = Math.Max(1, i - 6); k <= Math.Min(n - 1, i + 6); k++) {
                    if (Math.Abs(k - i) <= 1) continue;
                    double dt = (cleanPts[k].timeMs - cleanPts[k - 1].timeMs) / 1000.0;
                    if (dt > 0 && dt <= 30.0) nbrSpeeds.Add(stepSpeedKmh[k]);
                }
                if (nbrSpeeds.Count >= 4) {
                    nbrSpeeds.Sort();
                    double medSpeed = nbrSpeeds[nbrSpeeds.Count / 2];
                    if (stepSpeedKmh[i] > medSpeed * 1.45 && stepSpeedKmh[i] - medSpeed > 18.0) {
                        double dt = (cleanPts[i].timeMs - cleanPts[i - 1].timeMs) / 1000.0;
                        stepSpeedKmh[i] = medSpeed * 1.15;
                        stepDist[i] = (stepSpeedKmh[i] / 3.6) * Math.Max(0, dt);
                        glitchCount++;
                    }
                }
            }
        }

        // Compute ~30-second window kinematics for activity classification
        double[] winSpeedKmh = new double[n];
        double[] winGrade = new double[n];
        double[] winDEle = new double[n];
        double[] winDistM = new double[n];
        double[] winLinearity = new double[n];

        for (int i = 0; i < n; i++) {
            int l = i;
            while (l > 0 && (cleanPts[i].timeMs - cleanPts[l].timeMs) < 20000 && (i - l) < 25) l--;
            int r = i;
            while (r < n - 1 && (cleanPts[r].timeMs - cleanPts[i].timeMs) < 20000 && (r - i) < 25) r++;

            double dist = 0;
            for (int k = l + 1; k <= r; k++) dist += stepDist[k];
            double dt = (cleanPts[r].timeMs - cleanPts[l].timeMs) / 1000.0;
            double dEle = smoothEle[r] - smoothEle[l];
            double chord = HaversineMeters(cleanPts[l].lat, cleanPts[l].lon, cleanPts[r].lat, cleanPts[r].lon);

            winDistM[i] = dist;
            winDEle[i] = dEle;
            winSpeedKmh[i] = dt >= 2.0 ? (dist / dt) * 3.6 : stepSpeedKmh[i];
            winGrade[i] = dist >= 25.0 ? (dEle / dist) : 0.0;
            winLinearity[i] = dist >= 25.0 ? (chord / dist) : 1.0;
        }

        // Step 3: Split into contiguous sub-sessions if time gap > 2 hours
        List<int[]> sessions = new List<int[]>();
        int sessStart = 0;
        for (int i = 1; i < n; i++) {
            if (cleanPts[i].timeMs - cleanPts[i - 1].timeMs > 7200 * 1000) {
                sessions.Add(new int[] { sessStart, i - 1 });
                sessStart = i;
            }
        }
        sessions.Add(new int[] { sessStart, n - 1 });

        bool[] keep = new bool[n];
        for (int i = 0; i < n; i++) keep[i] = true;

        foreach (var sess in sessions) {
            int s0 = sess[0];
            int s1 = sess[1];
            if (s1 - s0 < 10) continue;

            // Identify vehicle transport points inside the session first:
            // 1. Uphill at vehicle speeds (> 26.5 km/h with grade > +1.8% and dEle > +4.5m)
            // 2. Fast travel (> 32 km/h) on flat/gentle road grade (|grade| < 6.2%) over >= 120m
            // 3. Highway speed (> 58 km/h) on shallow road grade (|grade| < 8.2%) over >= 200m
            bool[] isVehicle = new bool[n];
            for (int i = s0; i <= s1; i++) {
                bool fastUphill = winDistM[i] >= 90.0 && winDEle[i] > 4.5 && winGrade[i] > 0.018 && winSpeedKmh[i] > 26.5;
                bool fastFlatRoad = winDistM[i] >= 120.0 && Math.Abs(winGrade[i]) < 0.062 && winSpeedKmh[i] > 32.0;
                bool fastHighway = winDistM[i] >= 200.0 && Math.Abs(winGrade[i]) < 0.082 && winSpeedKmh[i] > 58.0;
                if (fastUphill || fastFlatRoad || fastHighway) {
                    isVehicle[i] = true;
                }
            }

            // Propagate vehicle state forward and backward through non-skiing road motion
            // (cannot propagate across steep downhill ski slopes or chairlifts, or across stops)
            for (int i = s0 + 1; i <= s1; i++) {
                if (isVehicle[i - 1] && winSpeedKmh[i] >= 8.0 && winGrade[i] > -0.085) {
                    isVehicle[i] = true;
                }
            }
            for (int i = s1 - 1; i >= s0; i--) {
                if (isVehicle[i + 1] && winSpeedKmh[i] >= 8.0 && winGrade[i] > -0.085) {
                    isVehicle[i] = true;
                }
            }

            // Identify confirmed chairlift points
            bool[] isLift = new bool[n];
            for (int i = s0; i <= s1; i++) {
                if (!isVehicle[i] && winDistM[i] >= 40.0 && winDEle[i] >= 6.0 && winGrade[i] >= 0.085 &&
                    winSpeedKmh[i] >= 3.5 && winSpeedKmh[i] <= 25.0 && winLinearity[i] >= 0.85) {
                    isLift[i] = true;
                }
            }

            // Group contiguous lift rides (allowing brief <90s stops on lift) and require chairlift geometry:
            // straight aerial cable (fullLinearity >= 0.92), mountain lift grade (avgGrade >= 10.5% with gain >= 45m, or avgGrade >= 13% with gain >= 30m),
            // no immediate vehicle transition, and followed by a ski descent
            List<int[]> liftRides = new List<int[]>();
            int idx = s0;
            while (idx <= s1) {
                if (!isLift[idx]) { idx++; continue; }
                int lStart = idx;
                int lEnd = idx;
                while (idx <= s1) {
                    if (isLift[idx]) {
                        lEnd = idx;
                        idx++;
                    } else {
                        int nextLift = -1;
                        for (int m = idx; m <= s1 && (cleanPts[m].timeMs - cleanPts[lEnd].timeMs) <= 90000; m++) {
                            if (isVehicle[m] || smoothEle[m] < smoothEle[lEnd] - 6.0) break;
                            if (isLift[m]) { nextLift = m; break; }
                        }
                        if (nextLift != -1) {
                            lEnd = nextLift;
                            idx = nextLift + 1;
                        } else {
                            break;
                        }
                    }
                }
                double gain = smoothEle[lEnd] - smoothEle[lStart];
                double pathDist = 0;
                bool hitVehicleNearLift = false;
                for (int k = lStart + 1; k <= lEnd; k++) pathDist += stepDist[k];
                for (int k = Math.Max(s0, lStart - 5); k <= Math.Min(s1, lEnd + 15); k++) {
                    if (isVehicle[k]) { hitVehicleNearLift = true; break; }
                }
                double chord = HaversineMeters(cleanPts[lStart].lat, cleanPts[lStart].lon, cleanPts[lEnd].lat, cleanPts[lEnd].lon);
                double fullLinearity = pathDist > 30.0 ? (chord / pathDist) : 0.0;
                double avgGrade = pathDist > 30.0 ? (gain / pathDist) : 0.0;

                // Verify that after this lift ride (before hitting vehicle transport), the skier actually skis downhill
                bool followedBySkiRun = false;
                for (int m = lEnd + 1; m <= s1; m++) {
                    if (isVehicle[m]) break;
                    if (winDistM[m] >= 50.0 && winDEle[m] <= -8.0 && winGrade[m] <= -0.075 && winSpeedKmh[m] >= 8.5 &&
                        (smoothEle[lEnd] - smoothEle[m]) >= 20.0) {
                        followedBySkiRun = true;
                        break;
                    }
                }

                bool validLiftGeometry = (gain >= 45.0 && avgGrade >= 0.105) || (gain >= 30.0 && avgGrade >= 0.13);
                if (validLiftGeometry && !hitVehicleNearLift && fullLinearity >= 0.92 && followedBySkiRun) {
                    liftRides.Add(new int[] { lStart, lEnd });
                }
            }

            // Determine session start trim (before first lift ride or first valid ski run)
            int firstValidIdx = s0;
            for (int i = s0; i <= s1; i++) {
                bool isValidStart = isLift[i] || (!isVehicle[i] && winDistM[i] >= 60.0 && winDEle[i] <= -10.0 && winGrade[i] <= -0.08 && winSpeedKmh[i] >= 7.0);
                if (isValidStart) {
                    firstValidIdx = i;
                    while (firstValidIdx > s0 && !isVehicle[firstValidIdx - 1] && (cleanPts[i].timeMs - cleanPts[firstValidIdx - 1].timeMs) <= 90000) {
                        firstValidIdx--;
                    }
                    break;
                }
            }
            for (int i = s0; i < firstValidIdx; i++) keep[i] = false;

            // Determine session end trim after the last lift ride
            if (liftRides.Count > 0) {
                int lastLiftEnd = liftRides[liftRides.Count - 1][1];
                int lastSkiIdx = lastLiftEnd;
                bool startedFinalDescent = false;
                double lowestEleReached = smoothEle[lastLiftEnd];

                for (int i = lastLiftEnd + 1; i <= s1; i++) {
                    if (isVehicle[i]) {
                        break;
                    }
                    if (startedFinalDescent && smoothEle[i] > lowestEleReached + 12.0) {
                        break;
                    }
                    if (smoothEle[i] < lowestEleReached - 15.0) {
                        startedFinalDescent = true;
                    }
                    if (smoothEle[i] < lowestEleReached) {
                        lowestEleReached = smoothEle[i];
                    }

                    if (startedFinalDescent && (smoothEle[lastLiftEnd] - smoothEle[i]) >= 35.0) {
                        double idleSec = (cleanPts[i].timeMs - cleanPts[lastSkiIdx].timeMs) / 1000.0;
                        if (idleSec > 240.0) {
                            break;
                        }
                    }

                    bool isActivelySkiingDown = winDistM[i] >= 45.0 && winDEle[i] <= -6.0 && winGrade[i] <= -0.055 && winSpeedKmh[i] >= 8.0 && stepSpeedKmh[i] >= 5.0;
                    if (isActivelySkiingDown) {
                        lastSkiIdx = i;
                    }
                }

                int finalKeepIdx = Math.Min(s1, lastSkiIdx + 3);
                for (int i = finalKeepIdx + 1; i <= s1; i++) keep[i] = false;
            }

            for (int i = s0; i <= s1; i++) {
                if (isVehicle[i]) keep[i] = false;
            }
        }

        List<RawPt> filtered = new List<RawPt>(n);
        for (int i = 0; i < n; i++) {
            if (keep[i]) filtered.Add(cleanPts[i]);
        }
        return filtered.Count >= 5 ? filtered : cleanPts;
    }

    public static void ComputeMetrics(List<RawPt> rawPts, bool isFilteredMode, out double topSpeedKmh, out double rawTopSpeedKmh, out double distKm, out int runCount, out double vertDropM, out double minEle, out double maxEle) {
        int n = rawPts.Count;
        double[] distM = new double[n];
        double[] instSpeedKmh = new double[n];
        double[] smoothSpeedKmh = new double[n];
        double[] smoothEle = new double[n];

        minEle = 99999; maxEle = -99999;
        for (int i = 0; i < n; i++) {
            if (rawPts[i].ele > 1 && rawPts[i].ele < minEle) minEle = rawPts[i].ele;
            if (rawPts[i].ele > maxEle) maxEle = rawPts[i].ele;
            double sumE = 0; int cntE = 0;
            for (int j = Math.Max(0, i - 2); j <= Math.Min(n - 1, i + 2); j++) {
                if (rawPts[j].ele > 0) { sumE += rawPts[j].ele; cntE++; }
            }
            smoothEle[i] = cntE > 0 ? sumE / cntE : rawPts[i].ele;
        }
        if (minEle > maxEle) { minEle = 0; maxEle = 0; }

        for (int i = 1; i < n; i++) {
            double d = HaversineMeters(rawPts[i - 1].lat, rawPts[i - 1].lon, rawPts[i].lat, rawPts[i].lon);
            double dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000.0;
            if (isFilteredMode) {
                if (dt > 0 && d / dt > 36.0) d = 0;
                else if (dt <= 0 && d > 20.0) d = 0;
            }
            distM[i] = d;
            if (dt >= 0.5 && dt <= 60.0) {
                double sp = (d / dt) * 3.6;
                instSpeedKmh[i] = (!isFilteredMode || sp <= 125.0) ? sp : 0;
            }
        }

        if (isFilteredMode) {
            for (int i = 1; i < n - 1; i++) {
                if (instSpeedKmh[i] > 50.0) {
                    List<double> nbrs = new List<double>();
                    for (int k = Math.Max(1, i - 6); k <= Math.Min(n - 1, i + 6); k++) {
                        if (Math.Abs(k - i) <= 1) continue;
                        double dt = (rawPts[k].timeMs - rawPts[k - 1].timeMs) / 1000.0;
                        if (dt > 0 && dt <= 30.0) nbrs.Add(instSpeedKmh[k]);
                    }
                    if (nbrs.Count >= 4) {
                        nbrs.Sort();
                        double med = nbrs[nbrs.Count / 2];
                        if (instSpeedKmh[i] > med * 1.45 && instSpeedKmh[i] - med > 18.0) {
                            double dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000.0;
                            instSpeedKmh[i] = med * 1.15;
                            distM[i] = (instSpeedKmh[i] / 3.6) * Math.Max(0, dt);
                        }
                    }
                }
            }
        }

        for (int i = 0; i < n; i++) {
            int left = i;
            while (left > 0 && (rawPts[i].timeMs - rawPts[left].timeMs) < 3000 && (i - left) < 6) left--;
            int right = i;
            while (right < n - 1 && (rawPts[right].timeMs - rawPts[i].timeMs) < 3000 && (right - i) < 6) right++;
            double winDist = 0;
            for (int k = left + 1; k <= right; k++) winDist += distM[k];
            double winDt = (rawPts[right].timeMs - rawPts[left].timeMs) / 1000.0;
            double sp = instSpeedKmh[i];
            if (winDt >= 2.0) sp = (winDist / winDt) * 3.6;
            if (isFilteredMode && sp > 118.0) sp = 0;
            smoothSpeedKmh[i] = sp;
        }

        int[] segType = new int[n];
        topSpeedKmh = 0;
        rawTopSpeedKmh = 0;
        for (int i = 0; i < n; i++) {
            int l = i;
            while (l > 0 && (rawPts[i].timeMs - rawPts[l].timeMs) < 15000 && (i - l) < 20) l--;
            int r = i;
            while (r < n - 1 && (rawPts[r].timeMs - rawPts[i].timeMs) < 15000 && (r - i) < 20) r++;
            double dEle = smoothEle[r] - smoothEle[l];
            double wDist = 0;
            for (int k = l + 1; k <= r; k++) wDist += distM[k];
            double grade = wDist > 20.0 ? (dEle / wDist) : 0;

            if (dEle < -5.0) segType[i] = 1;
            else if (dEle > 5.0) segType[i] = 2;
            else segType[i] = i > 0 ? segType[i - 1] : 1;

            int sl = Math.Max(0, i - 4);
            int sr = Math.Min(n - 1, i + 4);
            bool isDescendingNow = isFilteredMode
                ? ((smoothEle[sr] - smoothEle[sl]) < -3.5 && grade <= -0.065)
                : ((smoothEle[sr] - smoothEle[sl]) < -2.0);

            if (segType[i] == 1 && isDescendingNow) {
                if (smoothSpeedKmh[i] > topSpeedKmh) topSpeedKmh = smoothSpeedKmh[i];
                if (instSpeedKmh[i] > rawTopSpeedKmh) rawTopSpeedKmh = instSpeedKmh[i];
            }
        }
        if (rawTopSpeedKmh < topSpeedKmh) rawTopSpeedKmh = topSpeedKmh;

        distKm = 0;
        vertDropM = 0;
        runCount = 0;
        double lastHysteresisEle = smoothEle[0];
        double currentRunDescent = 0;
        double currentLiftAscent = 0;
        bool inRun = false;

        for (int i = 1; i < n; i++) {
            distKm += distM[i] / 1000.0;
            double diffE = smoothEle[i] - lastHysteresisEle;
            if (diffE <= -3.5) {
                vertDropM += (-diffE);
                currentRunDescent += (-diffE);
                lastHysteresisEle = smoothEle[i];
                if (currentRunDescent >= 45.0) {
                    currentLiftAscent = 0;
                    if (!inRun) { inRun = true; runCount++; }
                }
            } else if (diffE >= 3.5) {
                currentLiftAscent += diffE;
                lastHysteresisEle = smoothEle[i];
                if (currentLiftAscent >= 35.0) {
                    inRun = false;
                    currentRunDescent = 0;
                }
            }
        }
        if (runCount == 0 && vertDropM > 30) runCount = 1;
    }

    public static void Main(string[] args) {
        string dataRoot = args[0];
        string outReport = args[1];
        string[] files = Directory.GetFiles(dataRoot, "*.gpx", SearchOption.AllDirectories);
        Array.Sort(files);

        StringBuilder sb = new StringBuilder();
        sb.AppendLine("FILE | RAW_PTS -> FILT_PTS (REMOVED) | RAW_MAX -> FILT_MAX (MPH) | RAW_DIST -> FILT_DIST | RUNS | ELE_RANGE");
        sb.AppendLine(new string('-', 120));

        foreach (string f in files) {
            string rel = f.Substring(dataRoot.Length).TrimStart('\\', '/');
            List<RawPt> allPts = new List<RawPt>();
            try {
                XmlReaderSettings settings = new XmlReaderSettings { IgnoreComments = true, IgnoreWhitespace = true };
                using (XmlReader reader = XmlReader.Create(f, settings)) {
                    double lat = 0, lon = 0, ele = 0; long tMs = 0;
                    bool inPt = false; string tag = "";
                    while (reader.Read()) {
                        if (reader.NodeType == XmlNodeType.Element) {
                            tag = reader.LocalName;
                            if (tag == "trkpt") {
                                inPt = true; ele = 0; tMs = 0;
                                double.TryParse(reader.GetAttribute("lat"), NumberStyles.Float, CultureInfo.InvariantCulture, out lat);
                                double.TryParse(reader.GetAttribute("lon"), NumberStyles.Float, CultureInfo.InvariantCulture, out lon);
                            }
                        } else if (reader.NodeType == XmlNodeType.Text && inPt) {
                            if (tag == "ele") double.TryParse(reader.Value.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out ele);
                            else if (tag == "time") {
                                DateTimeOffset dto;
                                if (DateTimeOffset.TryParse(reader.Value.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out dto))
                                    tMs = dto.ToUnixTimeMilliseconds();
                            }
                        } else if (reader.NodeType == XmlNodeType.EndElement && reader.LocalName == "trkpt") {
                            allPts.Add(new RawPt { lat = lat, lon = lon, ele = ele, timeMs = tMs });
                            inPt = false;
                        }
                    }
                }
            } catch { continue; }
            if (allPts.Count < 5) continue;

            int glitches;
            List<RawPt> filtPts = FilterSkiTrack(allPts, out glitches);

            double rawTop, rawInst, rawDist, rawVert, rawMinE, rawMaxE; int rawRuns;
            ComputeMetrics(allPts, false, out rawTop, out rawInst, out rawDist, out rawRuns, out rawVert, out rawMinE, out rawMaxE);

            double filtTop, filtInst, filtDist, filtVert, filtMinE, filtMaxE; int filtRuns;
            ComputeMetrics(filtPts, true, out filtTop, out filtInst, out filtDist, out filtRuns, out filtVert, out filtMinE, out filtMaxE);

            int removed = allPts.Count - filtPts.Count;
            string flag = (removed > 20 || Math.Abs(rawTop - filtTop) > 3.0) ? " *** FILTERED ***" : "";
            sb.AppendFormat(CultureInfo.InvariantCulture,
                "{0,-48} | {1,5} -> {2,5} (-{3,4}, g:{4,2}) | {5,5:F1} -> {6,5:F1} km/h ({7,4:F1} -> {8,4:F1} mph) | {9,5:F1} -> {10,5:F1} km | {11,2}->{12,2} | {13:F0}-{14:F0}m{15}\n",
                rel, allPts.Count, filtPts.Count, removed, glitches,
                rawTop, filtTop, rawTop * 0.621371, filtTop * 0.621371,
                rawDist, filtDist, rawRuns, filtRuns, filtMinE, filtMaxE, flag);

            if (rel.Contains("Day_7_2020-2021") || rel.Contains("Day_8_2020-2021") || rel.Contains("Day_1_2024-2025") || rel.Contains("Day_5_2021-2022") || rel.Contains("Day_5_2022-2023_Heavenly")) {
                var lastPt = filtPts[filtPts.Count - 1];
                var firstPt = filtPts[0];
                sb.AppendFormat(CultureInfo.InvariantCulture, "   -> KEPT TIME: {0} to {1} | lastEle: {2:F1}m\n",
                    DateTimeOffset.FromUnixTimeMilliseconds(firstPt.timeMs).ToString("HH:mm:ss"),
                    DateTimeOffset.FromUnixTimeMilliseconds(lastPt.timeMs).ToString("HH:mm:ss"),
                    lastPt.ele);
            }
            if (rel.Contains("Day_8_2020-2021")) {
                for (int k = 4052; k <= 4068 && k < allPts.Count; k++) {
                    double d = HaversineMeters(allPts[k-1].lat, allPts[k-1].lon, allPts[k].lat, allPts[k].lon);
                    double dt = (allPts[k].timeMs - allPts[k-1].timeMs) / 1000.0;
                    sb.AppendFormat(CultureInfo.InvariantCulture, "   [4052..4068] k={0} dt={1:F1}s d={2:F1}m v={3:F1}km/h ele={4:F1}m\n",
                        k, dt, d, dt > 0 ? (d/dt)*3.6 : 0, allPts[k].ele);
                }
            }
        }
        File.WriteAllText(outReport, sb.ToString());
    }
}
"@

Add-Type -TypeDefinition $csSource -Language CSharp -ReferencedAssemblies "System.Xml"
$outFile = "C:\Users\ftpan\.gemini\antigravity\brain\6bc01a36-a6e4-4fcb-962c-a457d70d8f4a\scratch\filter_test_report.txt"
[TestGeneralFilterV2]::Main(@("c:\repos\Ski_Trax\Data_and_images", $outFile))
Write-Host "Done V2."
