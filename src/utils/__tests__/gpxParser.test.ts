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
});
