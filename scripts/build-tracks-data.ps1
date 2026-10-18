$ErrorActionPreference = "Stop"

$csharpCode = @"
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Xml;

public class GpxProcessor {
    public class RawPt {
        public double lat;
        public double lon;
        public double ele;
        public long timeMs;
        public string segName = "";
    }

    public class ResortDef {
        public string id;
        public string name;
        public string state;
        public string country;
        public string region;
        public double lat;
        public double lon;
        public double radiusKm;
    }

    public static List<ResortDef> GetResorts() {
        return new List<ResortDef> {
            new ResortDef { id="whistler", name="Whistler Blackcomb", state="BC", country="Canada", region="Pacific Northwest", lat=50.095, lon=-122.935, radiusKm=11.0 },
            new ResortDef { id="hunter", name="Hunter Mountain", state="NY", country="USA", region="Northeast", lat=42.198, lon=-74.222, radiusKm=6.0 },
            new ResortDef { id="mammoth", name="Mammoth Mountain", state="CA", country="USA", region="West / Sierra", lat=37.642, lon=-119.018, radiusKm=8.5 },
            new ResortDef { id="blue-mtn", name="Blue Mountain Resort", state="PA", country="USA", region="Mid-Atlantic", lat=40.812, lon=-75.515, radiusKm=5.0 },
            new ResortDef { id="timberline-wv", name="Timberline Mountain", state="WV", country="USA", region="Mid-Atlantic", lat=39.035, lon=-79.392, radiusKm=4.5 },
            new ResortDef { id="canaan-valley", name="Canaan Valley Resort", state="WV", country="USA", region="Mid-Atlantic", lat=39.000, lon=-79.435, radiusKm=4.5 },
            new ResortDef { id="stratton", name="Stratton Mountain", state="VT", country="USA", region="Northeast", lat=43.105, lon=-72.915, radiusKm=6.5 },
            new ResortDef { id="mt-bachelor", name="Mt. Bachelor", state="OR", country="USA", region="Pacific Northwest", lat=43.988, lon=-121.688, radiusKm=7.5 },
            new ResortDef { id="sugarbush", name="Sugarbush Resort", state="VT", country="USA", region="Northeast", lat=44.145, lon=-72.908, radiusKm=7.5 },
            new ResortDef { id="camelback", name="Camelback Mountain", state="PA", country="USA", region="Mid-Atlantic", lat=41.048, lon=-75.352, radiusKm=5.0 },
            new ResortDef { id="breckenridge", name="Breckenridge", state="CO", country="USA", region="Rockies", lat=39.475, lon=-106.078, radiusKm=7.5 },
            new ResortDef { id="vail", name="Vail Ski Resort", state="CO", country="USA", region="Rockies", lat=39.606, lon=-106.355, radiusKm=7.5 },
            new ResortDef { id="elk-mtn", name="Elk Mountain", state="PA", country="USA", region="Mid-Atlantic", lat=41.720, lon=-75.558, radiusKm=3.5 },
            new ResortDef { id="park-city", name="Park City Mountain", state="UT", country="USA", region="Rockies", lat=40.652, lon=-111.540, radiusKm=9.5 },
            new ResortDef { id="snowbasin", name="Snowbasin Resort", state="UT", country="USA", region="Rockies", lat=41.194, lon=-111.872, radiusKm=4.8 },
            new ResortDef { id="smugglers-notch", name="Smugglers' Notch", state="VT", country="USA", region="Northeast", lat=44.573, lon=-72.776, radiusKm=6.5 },
            new ResortDef { id="killington", name="Killington Resort", state="VT", country="USA", region="Northeast", lat=43.615, lon=-72.808, radiusKm=8.0 },
            new ResortDef { id="keystone", name="Keystone Resort", state="CO", country="USA", region="Rockies", lat=39.580, lon=-105.925, radiusKm=8.0 },
            new ResortDef { id="heavenly", name="Heavenly Mountain", state="CA/NV", country="USA", region="West / Sierra", lat=38.928, lon=-119.915, radiusKm=8.0 },
            new ResortDef { id="northstar", name="Northstar California", state="CA", country="USA", region="West / Sierra", lat=39.262, lon=-120.125, radiusKm=7.0 }
        };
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

    public static string EscapeJson(string s) {
        if (s == null) return "";
        return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", " ");
    }

    public static string ProcessDirectory(string repoRoot) {
        string dataDir = Path.Combine(repoRoot, "Data_and_images");
        string[] gpxFiles = Directory.GetFiles(dataDir, "*.gpx", SearchOption.AllDirectories);
        Array.Sort(gpxFiles);

        var resorts = GetResorts();
        StringBuilder sb = new StringBuilder();
        sb.Append("window.PRELOADED_SKI_TRACKS = [\n");

        bool firstTrack = true;
        int trackIdx = 0;

        foreach (string file in gpxFiles) {
            string relPath = file.Substring(repoRoot.Length + 1).Replace("\\", "/");
            string fileName = Path.GetFileNameWithoutExtension(file);

            // Detect known duplicates or merged rollup files
            bool isDuplicate = false;
            string duplicateReason = "";
            if (fileName.EndsWith("(1)")) {
                isDuplicate = true;
                duplicateReason = "Exact duplicate file (1)";
            } else if (fileName == "Northstar_2022-2023_2-2") {
                isDuplicate = true;
                duplicateReason = "Exact duplicate of Day_6_2022-2023_Northstar";
            } else if (fileName == "Day_4_Session_1_2023-2024" || fileName == "Day_4_Session_2_2023-2024") {
                isDuplicate = true;
                duplicateReason = "Included in combined Day_4_2023-2024.gpx";
            } else if (fileName == "Heavenly_2022-2023_1-31_2-1") {
                isDuplicate = true;
                duplicateReason = "Combined rollup of Day 4 & Day 5 Heavenly";
            } else if (fileName == "Keystone_2022-2023_1-27_1-29") {
                isDuplicate = true;
                duplicateReason = "Combined rollup of Day 1-3 Keystone";
            } else if (fileName.StartsWith("Jan-") && fileName.EndsWith("-2022-Tracks")) {
                isDuplicate = true;
                duplicateReason = "Secondary barometer recording of Smugglers Notch (covered by Day 6-8)";
            }

            List<RawPt> allPts = new List<RawPt>();
            string gpxName = "";

            try {
                XmlReaderSettings settings = new XmlReaderSettings();
                settings.IgnoreWhitespace = true;
                settings.IgnoreComments = true;
                using (XmlReader reader = XmlReader.Create(file, settings)) {
                    string currentTrkName = "";
                    string activeTag = "";
                    double curLat = 0, curLon = 0, curEle = 0;
                    long curTimeMs = 0;
                    bool inTrkpt = false;
                    bool inTrk = false;

                    while (reader.Read()) {
                        if (reader.NodeType == XmlNodeType.Element) {
                            activeTag = reader.LocalName;
                            if (activeTag == "trk") {
                                inTrk = true;
                                currentTrkName = "";
                            } else if (activeTag == "trkpt") {
                                inTrkpt = true;
                                double.TryParse(reader.GetAttribute("lat"), NumberStyles.Float, CultureInfo.InvariantCulture, out curLat);
                                double.TryParse(reader.GetAttribute("lon"), NumberStyles.Float, CultureInfo.InvariantCulture, out curLon);
                                curEle = 0;
                                curTimeMs = 0;
                                if (reader.IsEmptyElement) {
                                    allPts.Add(new RawPt { lat = curLat, lon = curLon, ele = curEle, timeMs = curTimeMs, segName = currentTrkName });
                                    inTrkpt = false;
                                }
                            }
                        } else if (reader.NodeType == XmlNodeType.Text) {
                            string val = reader.Value;
                            if (inTrkpt) {
                                if (activeTag == "ele") {
                                    double.TryParse(val, NumberStyles.Float, CultureInfo.InvariantCulture, out curEle);
                                } else if (activeTag == "time") {
                                    DateTimeOffset dto;
                                    if (DateTimeOffset.TryParse(val, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out dto)) {
                                        curTimeMs = dto.ToUnixTimeMilliseconds();
                                    }
                                }
                            } else if (inTrk && activeTag == "name") {
                                currentTrkName = val;
                                if (string.IsNullOrEmpty(gpxName) && currentTrkName != "gpx.studio") {
                                    gpxName = currentTrkName;
                                }
                            }
                        } else if (reader.NodeType == XmlNodeType.EndElement) {
                            string endName = reader.LocalName;
                            if (endName == "trkpt" && inTrkpt) {
                                allPts.Add(new RawPt { lat = curLat, lon = curLon, ele = curEle, timeMs = curTimeMs, segName = currentTrkName });
                                inTrkpt = false;
                            } else if (endName == "trk") {
                                inTrk = false;
                            }
                            activeTag = "";
                        }
                    }
                }
            } catch (Exception) {
                continue;
            }

            if (allPts.Count < 5) continue;

            // Match resort using the starting region (first 10% of points)
            int sampleIdx = Math.Min(allPts.Count - 1, Math.Max(0, allPts.Count / 10));
            double startLat = allPts[sampleIdx].lat;
            double startLon = allPts[sampleIdx].lon;

            ResortDef matchedResort = null;
            double bestDistKm = 999999;
            foreach (var r in resorts) {
                double dKm = HaversineMeters(startLat, startLon, r.lat, r.lon) / 1000.0;
                if (dKm < 20.0 && dKm < bestDistKm) {
                    bestDistKm = dKm;
                    matchedResort = r;
                }
            }

            // Filter out accidental post-ski car drives (> radiusKm from resort center, or trailing car drive at end of day)
            double anchorLat = matchedResort != null ? matchedResort.lat : startLat;
            double anchorLon = matchedResort != null ? matchedResort.lon : startLon;
            double maxRadiusMeters = matchedResort != null ? (matchedResort.radiusKm * 1000.0) : 8000.0;

            List<RawPt> rawPts = new List<RawPt>(allPts.Count);
            foreach (var p in allPts) {
                if (HaversineMeters(p.lat, p.lon, anchorLat, anchorLon) <= maxRadiusMeters) {
                    // Exclude I-70 highway corridor north/east of Vail ski boundary
                    if (matchedResort != null && matchedResort.id == "vail" && (p.lat > 39.6392 || p.lon > -106.312 || (p.lon > -106.352 && p.ele > 0 && p.ele < 2760.0))) continue;
                    // Exclude canyon road below Snowbasin Earl's Lodge base (1945m)
                    if (matchedResort != null && matchedResort.id == "snowbasin" && p.ele > 0 && p.ele < 1938.0) continue;
                    // Exclude highway road below Elk Mountain base lodge (515m)
                    if (matchedResort != null && matchedResort.id == "elk-mtn" && p.ele > 0 && p.ele < 505.0) continue;
                    rawPts.Add(p);
                }
            }
            if (rawPts.Count < 5) rawPts = allPts;

            // Compute bounds and center
            double minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
            double minEle = 99999, maxEle = -99999;
            long startTimeMs = 0;
            long endTimeMs = 0;

            foreach (var p in rawPts) {
                if (p.lat < minLat) minLat = p.lat;
                if (p.lat > maxLat) maxLat = p.lat;
                if (p.lon < minLon) minLon = p.lon;
                if (p.lon > maxLon) maxLon = p.lon;
                if (p.ele > 1 && p.ele < minEle) minEle = p.ele;
                if (p.ele > maxEle) maxEle = p.ele;
                if (p.timeMs > 0 && (startTimeMs == 0 || p.timeMs < startTimeMs)) startTimeMs = p.timeMs;
                if (p.timeMs > endTimeMs) endTimeMs = p.timeMs;
            }
            if (minEle > maxEle) { minEle = 0; maxEle = 0; }

            double centerLat = (minLat + maxLat) / 2.0;
            double centerLon = (minLon + maxLon) / 2.0;

            string resortId = matchedResort != null ? matchedResort.id : "custom";
            string resortName = matchedResort != null ? matchedResort.name : "Mountain Resort";
            string resortState = matchedResort != null ? matchedResort.state : "";
            string resortCountry = matchedResort != null ? matchedResort.country : "USA";
            string resortRegion = matchedResort != null ? matchedResort.region : "Other";

            // Determine Season & Date
            DateTimeOffset startDto = startTimeMs > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(startTimeMs) : DateTimeOffset.UtcNow;
            int year = startDto.Year;
            int month = startDto.Month;
            int seasonStartYear = month >= 9 ? year : year - 1;
            string season = string.Format("{0}/{1}", seasonStartYear, seasonStartYear + 1);
            string dateStr = startDto.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

            int n = rawPts.Count;
            double[] distM = new double[n];
            double[] instSpeedKmh = new double[n];
            double[] smoothSpeedKmh = new double[n];
            double[] smoothEle = new double[n];

            // Smooth elevation slightly (window of 5 points)
            for (int i = 0; i < n; i++) {
                double sumE = 0;
                int cntE = 0;
                for (int j = Math.Max(0, i - 2); j <= Math.Min(n - 1, i + 2); j++) {
                    if (rawPts[j].ele > 0) { sumE += rawPts[j].ele; cntE++; }
                }
                smoothEle[i] = cntE > 0 ? sumE / cntE : rawPts[i].ele;
            }

            for (int i = 1; i < n; i++) {
                double d = HaversineMeters(rawPts[i - 1].lat, rawPts[i - 1].lon, rawPts[i].lat, rawPts[i].lon);
                double dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000.0;

                // Filter GPS teleport glitches (> 38 m/s = 136 km/h)
                if (dt > 0 && d / dt > 38.0) {
                    d = 0;
                } else if (dt <= 0 && d > 25.0) {
                    d = 0;
                }
                distM[i] = d;

                if (dt >= 0.5 && dt <= 60.0) {
                    double spKmh = (d / dt) * 3.6;
                    instSpeedKmh[i] = spKmh <= 125.0 ? spKmh : 0;
                }
            }

            // Rolling ~6-second window for accurate ski speed
            for (int i = 0; i < n; i++) {
                int left = i;
                while (left > 0 && (rawPts[i].timeMs - rawPts[left].timeMs) < 3000 && (i - left) < 6) left--;
                int right = i;
                while (right < n - 1 && (rawPts[right].timeMs - rawPts[i].timeMs) < 3000 && (right - i) < 6) right++;

                double winDist = 0;
                for (int k = left + 1; k <= right; k++) winDist += distM[k];
                double winDt = (rawPts[right].timeMs - rawPts[left].timeMs) / 1000.0;

                double sp = instSpeedKmh[i];
                if (winDt >= 2.0) {
                    sp = (winDist / winDt) * 3.6;
                }
                if (sp > 118.0) sp = 0;
                smoothSpeedKmh[i] = sp;
            }

            // Segment classification: 1 = Downhill Ski Run, 2 = Chairlift / Uphill
            int[] segType = new int[n];
            double maxSpeedSmoothed = 0;
            double maxSpeedRaw = 0;
            int maxSpeedIdx = 0;

            for (int i = 0; i < n; i++) {
                int l = i;
                while (l > 0 && (rawPts[i].timeMs - rawPts[l].timeMs) < 15000 && (i - l) < 20) l--;
                int r = i;
                while (r < n - 1 && (rawPts[r].timeMs - rawPts[i].timeMs) < 15000 && (r - i) < 20) r++;
                double dEle = smoothEle[r] - smoothEle[l];
                if (dEle < -5.0) {
                    segType[i] = 1; // Downhill
                } else if (dEle > 5.0) {
                    segType[i] = 2; // Lift / Uphill
                } else {
                    segType[i] = i > 0 ? segType[i - 1] : 1;
                }

                // Require net downhill slope over local window (-3m drop) to count as ski top speed
                int sl = Math.Max(0, i - 4);
                int sr = Math.Min(n - 1, i + 4);
                bool isDescendingNow = (smoothEle[sr] - smoothEle[sl]) < -3.0;

                if (segType[i] == 1 && isDescendingNow) {
                    if (smoothSpeedKmh[i] > maxSpeedSmoothed) {
                        maxSpeedSmoothed = smoothSpeedKmh[i];
                        maxSpeedIdx = i;
                    }
                    if (instSpeedKmh[i] > maxSpeedRaw) {
                        maxSpeedRaw = instSpeedKmh[i];
                    }
                }
            }
            if (maxSpeedRaw < maxSpeedSmoothed) maxSpeedRaw = maxSpeedSmoothed;

            // Compute total distance, ski distance, vertical drop, ascent, moving time, and run count
            double totalDistKm = 0;
            double skiDistKm = 0;
            double totalDescentM = 0;
            double totalAscentM = 0;
            double movingTimeSec = 0;
            double speedSum = 0;
            int movingSpeedSamples = 0;

            double lastHysteresisEle = smoothEle[0];
            int runCount = 0;
            double currentRunDescent = 0;
            double currentLiftAscent = 0;
            bool inRun = false;

            for (int i = 1; i < n; i++) {
                double dKm = distM[i] / 1000.0;
                totalDistKm += dKm;
                if (segType[i] == 1) {
                    skiDistKm += dKm;
                }

                double dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000.0;
                if (dt > 0 && dt < 60 && smoothSpeedKmh[i] > 2.5) {
                    movingTimeSec += dt;
                    if (segType[i] == 1) {
                        speedSum += smoothSpeedKmh[i];
                        movingSpeedSamples++;
                    }
                }

                double diffE = smoothEle[i] - lastHysteresisEle;
                if (diffE <= -3.5) {
                    totalDescentM += (-diffE);
                    currentRunDescent += (-diffE);
                    lastHysteresisEle = smoothEle[i];
                    if (currentRunDescent >= 45.0) {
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
                    if (currentLiftAscent >= 35.0) {
                        inRun = false;
                        currentRunDescent = 0;
                    }
                }
            }
            if (runCount == 0 && totalDescentM > 30) runCount = 1;

            double avgSkiSpeedKmh = movingSpeedSamples > 0 ? (speedSum / movingSpeedSamples) : 0;
            double durationSec = endTimeMs > startTimeMs ? (endTimeMs - startTimeMs) / 1000.0 : movingTimeSec;

            // Downsample points smartly for smooth interactive rendering
            List<int> keptIndices = new List<int>();
            keptIndices.Add(0);
            double accumDist = 0;
            double minStepM = n > 6000 ? 7.5 : (n > 3000 ? 4.5 : 2.0);

            for (int i = 1; i < n - 1; i++) {
                accumDist += distM[i];
                bool isSpecial = (i == maxSpeedIdx) || (segType[i] != segType[i - 1]);
                if (isSpecial || accumDist >= minStepM) {
                    keptIndices.Add(i);
                    accumDist = 0;
                }
            }
            if (n > 1) keptIndices.Add(n - 1);

            string displayTitle = gpxName;
            if (string.IsNullOrEmpty(displayTitle) || displayTitle == "Village Lift" || displayTitle == "Unknown Lift") {
                displayTitle = fileName.Replace("_", " ");
            }

            if (!firstTrack) sb.Append(",\n");
            firstTrack = false;
            trackIdx++;

            sb.Append("  {");
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"id\":\"trk-{0}\",", trackIdx);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"fileName\":\"{0}\",", EscapeJson(Path.GetFileName(file)));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"relPath\":\"{0}\",", EscapeJson(relPath));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"name\":\"{0}\",", EscapeJson(displayTitle));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"resortId\":\"{0}\",", EscapeJson(resortId));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"resortName\":\"{0}\",", EscapeJson(resortName));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"resortState\":\"{0}\",", EscapeJson(resortState));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"resortCountry\":\"{0}\",", EscapeJson(resortCountry));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"resortRegion\":\"{0}\",", EscapeJson(resortRegion));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"season\":\"{0}\",", EscapeJson(season));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"date\":\"{0}\",", EscapeJson(dateStr));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"startTimeMs\":{0},", startTimeMs);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"durationSec\":{0:F0},", durationSec);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"movingTimeSec\":{0:F0},", movingTimeSec);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"isDuplicate\":{0},", isDuplicate ? "true" : "false");
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"duplicateReason\":\"{0}\",", EscapeJson(duplicateReason));
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"center\":[{0:F5},{1:F5}],", centerLat, centerLon);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"bounds\":[[{0:F5},{1:F5}],[{2:F5},{3:F5}]],", minLat, minLon, maxLat, maxLon);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"totalDistanceKm\":{0:F2},", totalDistKm);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"skiDistanceKm\":{0:F2},", skiDistKm > 0 ? skiDistKm : totalDistKm);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"topSpeedKmh\":{0:F1},", maxSpeedSmoothed);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"rawTopSpeedKmh\":{0:F1},", maxSpeedRaw);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"avgSpeedKmh\":{0:F1},", avgSkiSpeedKmh);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"maxAltitudeM\":{0:F1},", maxEle);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"minAltitudeM\":{0:F1},", minEle);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"verticalDropM\":{0:F0},", totalDescentM);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"totalAscentM\":{0:F0},", totalAscentM);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"runCount\":{0},", runCount);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"rawPointCount\":{0},", n);
            sb.AppendFormat(CultureInfo.InvariantCulture, "\"topSpeedPoint\":[{0:F5},{1:F5},{2:F1}],", rawPts[maxSpeedIdx].lat, rawPts[maxSpeedIdx].lon, smoothEle[maxSpeedIdx]);

            // Output points array: [lat, lon, ele, speedKmh, segType, timeOffsetSec]
            sb.Append("\"points\":[");
            for (int k = 0; k < keptIndices.Count; k++) {
                int idx = keptIndices[k];
                if (k > 0) sb.Append(",");
                long tOff = rawPts[idx].timeMs > startTimeMs ? (rawPts[idx].timeMs - startTimeMs) / 1000 : 0;
                sb.AppendFormat(CultureInfo.InvariantCulture, "[{0:F5},{1:F5},{2:F1},{3:F1},{4},{5}]",
                    rawPts[idx].lat, rawPts[idx].lon, smoothEle[idx], smoothSpeedKmh[idx], segType[idx], tOff);
            }
            sb.Append("]}");
        }

        sb.Append("\n];\n");
        return sb.ToString();
    }
}
"@

Add-Type -TypeDefinition $csharpCode -Language CSharp -ReferencedAssemblies "System.Xml"

$repoRoot = (Resolve-Path "$PSScriptRoot\..").Path
$outDir = Join-Path $repoRoot "public\data"
if (!(Test-Path $outDir)) {
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}

Write-Host "Parsing all GPX files in Data_and_images..."
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$jsContent = [GpxProcessor]::ProcessDirectory($repoRoot)
$outFile = Join-Path $outDir "preloaded-tracks.js"
[System.IO.File]::WriteAllText($outFile, $jsContent, [System.Text.Encoding]::UTF8)
$sw.Stop()

$fileInfo = Get-Item $outFile
Write-Host ("Done in {0} ms! Generated {1} ({2:N2} MB)" -f $sw.ElapsedMilliseconds, $outFile, ($fileInfo.Length / 1MB))
