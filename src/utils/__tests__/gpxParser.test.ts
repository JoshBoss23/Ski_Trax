import { describe, expect, it } from 'vitest';
import { extractGpxPoints, parseGpxXml } from '../gpxParser';
import { buildResortClusters, escapeHtml } from '../resorts';

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Test">
  <trk>
    <name>Whistler Late Afternoon</name>
    <trkseg>
      ${Array.from({ length: 40 }, (_, i) => {
        const lat = (50.095 - i * 0.00012).toFixed(6);
        const lon = (-122.935 + (i % 2) * 0.00003).toFixed(6);
        const ele = (1850 - i * 4.5).toFixed(1);
        const sec = String(i % 60).padStart(2, '0');
        return `<trkpt lat="${lat}" lon="${lon}"><ele>${ele}</ele><time>2024-01-26T18:15:${sec}.000-08:00</time></trkpt>`;
      }).join('\n      ')}
    </trkseg>
  </trk>
</gpx>`;

describe('gpxParser & resorts helpers', () => {
  it('preserves local timezone calendar date instead of shifting to UTC next day', () => {
    // 2024-01-26T18:15:00-08:00 is 2024-01-27T02:15:00Z in UTC, so local date MUST be 2024-01-26
    const parsed = parseGpxXml(SAMPLE_GPX, 'Whistler_Test.gpx');
    expect(parsed).not.toBeNull();
    expect(parsed!.track.date).toBe('2024-01-26');
    expect(parsed!.track.season).toBe('2023/2024');
    expect(parsed!.track.resortId).toBe('whistler');
    expect(parsed!.track.runs.length).toBeGreaterThanOrEqual(1);
    expect(parsed!.geometry.points.length).toBeGreaterThan(5);
  });

  it('tracks <trkseg> segment indices accurately', () => {
    const multiSeg = `
      <gpx><trk><trkseg>
        <trkpt lat="50.09" lon="-122.93"><ele>1500</ele><time>2024-01-26T10:00:00-08:00</time></trkpt>
        <trkpt lat="50.091" lon="-122.93"><ele>1495</ele><time>2024-01-26T10:00:05-08:00</time></trkpt>
      </trkseg><trkseg>
        <trkpt lat="50.092" lon="-122.93"><ele>1490</ele><time>2024-01-26T11:00:00-08:00</time></trkpt>
      </trkseg></trk></gpx>
    `;
    const extracted = extractGpxPoints(multiSeg);
    expect(extracted.points.length).toBe(3);
    expect(extracted.points[0].segIndex).toBe(0);
    expect(extracted.points[2].segIndex).toBe(1);
  });

  it('counts unique ski days separately from total sessions in buildResortClusters', () => {
    const p1 = parseGpxXml(SAMPLE_GPX, 'Morning.gpx', { id: 't1' })!.track;
    const p2 = parseGpxXml(SAMPLE_GPX, 'Afternoon.gpx', { id: 't2' })!.track;
    const clusters = buildResortClusters([p1, p2]);
    expect(clusters.length).toBe(1);
    expect(clusters[0].totalDays).toBe(1);
    expect(clusters[0].totalSessions).toBe(2);
  });

  it('escapes HTML entities safely for Leaflet/MapLibre tooltips', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'
    );
  });

  it('does not smear smoothed elevation across large time/distance gaps', () => {
    const t0 = Date.parse('2022-03-18T10:00:00-04:00');
    const trkpts: string[] = [];
    // 10 points at 764m moving slowly
    for (let i = 0; i < 10; i++) {
      const lat = (43.615 - i * 0.00004).toFixed(6);
      const iso = new Date(t0 + i * 2000).toISOString();
      trkpts.push(`<trkpt lat="${lat}" lon="-72.807"><ele>764</ele><time>${iso}</time></trkpt>`);
    }
    // 400s / 1400m jump to 1226m (same trkseg, simulates paused/dropped recording)
    for (let i = 0; i < 10; i++) {
      const lat = (43.602 - i * 0.00004).toFixed(6);
      const iso = new Date(t0 + 420_000 + i * 2000).toISOString();
      trkpts.push(`<trkpt lat="${lat}" lon="-72.818"><ele>1226</ele><time>${iso}</time></trkpt>`);
    }
    const gpx = `<gpx version="1.1"><trk><name>Gap Test</name><trkseg>${trkpts.join('')}</trkseg></trk></gpx>`;
    const parsed = parseGpxXml(gpx, 'GapTest.gpx');
    expect(parsed).not.toBeNull();
    const pts = parsed!.geometry.points;
    const preGap = pts.filter((p) => p[5] < 100 && p[4] !== -1);
    const postGap = pts.filter((p) => p[5] >= 400);
    expect(Math.max(...preGap.map((p) => p[2]))).toBeLessThan(770);
    expect(Math.min(...postGap.map((p) => p[2]))).toBeGreaterThan(1220);
  });

  it('classifies straight constant-speed downhill gondola spans as lift (segType=2) and excludes from runs', () => {
    const t0 = Date.parse('2024-01-30T11:00:00-08:00');
    const trkpts: string[] = [];
    let curMs = t0;
    let lat = 50.095;
    let ele = 1850;
    // 1. Real ski run: 45s at 13 m/s south, dropping 135m
    for (let i = 0; i < 45; i++) {
      lat -= 13.0 / 111195;
      ele -= 3.0;
      const lon = (-122.90 + (i % 4) * 0.00008).toFixed(6);
      trkpts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon}"><ele>${ele.toFixed(1)}</ele><time>${new Date(curMs).toISOString()}</time></trkpt>`);
      curMs += 1000;
    }
    // 2. Uphill chairlift: 60s at 4.5 m/s north, climbing 150m
    for (let i = 0; i < 60; i++) {
      lat += 4.5 / 111195;
      ele += 2.5;
      trkpts.push(`<trkpt lat="${lat.toFixed(6)}" lon="-122.900000"><ele>${ele.toFixed(1)}</ele><time>${new Date(curMs).toISOString()}</time></trkpt>`);
      curMs += 1000;
    }
    // 3. Straight constant-speed downhill gondola: 110s at exact 5.5 m/s (19.8 km/h) dropping 220m
    for (let i = 0; i < 110; i++) {
      lat -= 5.5 / 111195;
      ele -= 2.0;
      trkpts.push(`<trkpt lat="${lat.toFixed(6)}" lon="-122.900000"><ele>${ele.toFixed(1)}</ele><time>${new Date(curMs).toISOString()}</time></trkpt>`);
      curMs += 1000;
    }

    const gpx = `<gpx version="1.1"><trk><name>Gondola Download</name><trkseg>${trkpts.join('')}</trkseg></trk></gpx>`;
    const parsed = parseGpxXml(gpx, 'Whistler_Gondola.gpx');
    expect(parsed).not.toBeNull();
    // Only the real ski run should be counted; the downhill gondola download should not be a run
    expect(parsed!.track.runs.length).toBe(1);
    expect(parsed!.track.runs[0].topSpeedKmh).toBeGreaterThan(35);
    const lastPts = parsed!.geometry.points.slice(-15);
    expect(lastPts.some((p) => p[4] === 2)).toBe(true);
  });
});
