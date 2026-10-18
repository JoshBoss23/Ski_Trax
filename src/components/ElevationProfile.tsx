import React, { useMemo, useState } from 'react';
import { CompactPoint, ResortCluster, SkiTrackDataset, UnitSystem } from '../types/gpx';
import {
  formatAltitude,
  formatDistance,
  formatDuration,
  formatSpeed
} from '../utils/resorts';

interface ElevationProfileProps {
  selectedTrack: SkiTrackDataset | null;
  selectedResort: ResortCluster | null;
  onSelectTrack: (trackId: string | null) => void;
  onHoverPoint: (pt: CompactPoint | null) => void;
  units: UnitSystem;
}

export const ElevationProfile: React.FC<ElevationProfileProps> = ({
  selectedTrack,
  selectedResort,
  onSelectTrack,
  onHoverPoint,
  units
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);

  // Active track to chart: either the explicitly selected track, or the most recent session of the selected resort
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
    const result: CompactPoint[] = [];
    for (let i = 0; i < maxSamples; i++) {
      result.push(pts[Math.min(pts.length - 1, Math.floor(i * step))]);
    }
    return result;
  }, [activeTrack]);

  // Speed distribution breakdown on downhill segments
  const speedZones = useMemo(() => {
    if (!activeTrack) return { slow: 25, cruise: 35, fast: 25, charge: 15 };
    let slow = 0,
      cruise = 0,
      fast = 0,
      charge = 0;
    for (const pt of activeTrack.points) {
      if (pt[4] !== 1) continue; // Only downhill runs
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

  return (
    <div className={`telemetry-drawer ${isCollapsed ? 'collapsed' : ''}`}>
      <div className="telemetry-drawer-header">
        <div className="td-title-group">
          <span className="td-badge">SESSION TELEMETRY</span>
          <strong>
            {activeTrack.resortName} ({activeTrack.resortState})
          </strong>
          <span className="td-sep">—</span>
          <span className="td-date">
            {activeTrack.date} • {activeTrack.name}
          </span>
        </div>

        {selectedResort && selectedResort.tracks.length > 1 && (
          <div className="td-day-switcher">
            <span className="td-switch-label">Session:</span>
            <button
              className={`td-day-chip ${!selectedTrack ? 'active' : ''}`}
              onClick={() => onSelectTrack(null)}
            >
              All {selectedResort.tracks.length} Days
            </button>
            {selectedResort.tracks.map((t, i) => (
              <button
                key={t.id}
                className={`td-day-chip ${selectedTrack?.id === t.id ? 'active' : ''}`}
                onClick={() => onSelectTrack(t.id)}
              >
                Day {i + 1} ({t.date.slice(5)})
              </button>
            ))}
          </div>
        )}

        <div className="td-header-right">
          {currentHoveredPt ? (
            <div className="live-scrub-readout">
              <span className="scrub-pill speed">{formatSpeed(currentHoveredPt[3], units, 1)}</span>
              <span className="scrub-pill ele">{formatAltitude(currentHoveredPt[2], units)}</span>
              <span className="scrub-pill seg">
                {currentHoveredPt[4] === 2 ? '▲ Chairlift' : '▼ Downhill Run'}
              </span>
              <span className="scrub-pill time">+{formatDuration(currentHoveredPt[5])}</span>
            </div>
          ) : (
            <div className="td-summary-pills">
              <span>Max: <b className="text-amber">{formatSpeed(activeTrack.topSpeedKmh, units, 1)}</b></span>
              <span>Avg Ski: <b>{formatSpeed(activeTrack.avgSpeedKmh, units, 1)}</b></span>
              <span>Summit: <b className="text-purple">{formatAltitude(activeTrack.maxAltitudeM, units)}</b></span>
              <span>Base: <b>{formatAltitude(activeTrack.minAltitudeM, units)}</b></span>
              <span>Vertical: <b className="text-emerald">{formatAltitude(activeTrack.verticalDropM, units)}</b></span>
              <span>Distance: <b className="text-cyan">{formatDistance(activeTrack.totalDistanceKm, units, 1)}</b></span>
            </div>
          )}

          <button
            className="btn-collapse-drawer"
            onClick={() => setIsCollapsed(!isCollapsed)}
            title={isCollapsed ? 'Expand Elevation & Speed Chart' : 'Minimize Chart'}
          >
            {isCollapsed ? '▲ Show Profile' : '▼ Minimize'}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="telemetry-drawer-body">
          <div
            className="profile-svg-wrap"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const idx = Math.min(
                sampledPoints.length - 1,
                Math.floor(relX * sampledPoints.length)
              );
              setHoverIdx(idx);
              onHoverPoint(sampledPoints[idx]);
            }}
            onMouseLeave={() => {
              setHoverIdx(null);
              onHoverPoint(null);
            }}
          >
            <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="profile-svg">
              <defs>
                <linearGradient id="eleFillGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#0f172a" stopOpacity="0.05" />
                </linearGradient>
              </defs>

              {/* Elevation Polygon Fill & Line */}
              <polygon points={areaPointsStr} fill="url(#eleFillGrad)" />
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.2"
                points={elePointsStr}
              />

              {/* Speed Overlay Line */}
              <polyline
                fill="none"
                stroke="#f97316"
                strokeWidth="1.5"
                strokeOpacity="0.85"
                points={speedPointsStr}
              />

              {/* Hover Scrub Line */}
              {hoverIdx !== null && (
                <line
                  x1={(hoverIdx / Math.max(1, sampledPoints.length - 1)) * width}
                  y1={0}
                  x2={(hoverIdx / Math.max(1, sampledPoints.length - 1)) * width}
                  y2={height}
                  stroke="#ffffff"
                  strokeWidth="1.5"
                  strokeDasharray="3,3"
                />
              )}
            </svg>
            <div className="profile-axis-labels">
              <span>Summit: {formatAltitude(activeTrack.maxAltitudeM, units)}</span>
              <span className="axis-hint">Hover chart to scrub GPS path on map (Cyan = Altitude, Orange = Speed)</span>
              <span>Base: {formatAltitude(activeTrack.minAltitudeM, units)}</span>
            </div>
          </div>

          <div className="speed-zones-box">
            <div className="sz-title">DOWNHILL SPEED ZONES</div>
            <div className="sz-bar">
              <div style={{ width: `${speedZones.slow}%`, background: '#0284c7' }} title={`Slow: ${speedZones.slow}%`} />
              <div style={{ width: `${speedZones.cruise}%`, background: '#10b981' }} title={`Cruising: ${speedZones.cruise}%`} />
              <div style={{ width: `${speedZones.fast}%`, background: '#eab308' }} title={`Fast: ${speedZones.fast}%`} />
              <div style={{ width: `${speedZones.charge}%`, background: '#ef4444' }} title={`Charging: ${speedZones.charge}%`} />
            </div>
            <div className="sz-legend">
              <span><i style={{ background: '#0284c7' }} /> Technical {speedZones.slow}%</span>
              <span><i style={{ background: '#10b981' }} /> Cruise {speedZones.cruise}%</span>
              <span><i style={{ background: '#eab308' }} /> Fast {speedZones.fast}%</span>
              <span><i style={{ background: '#ef4444' }} /> Charging {speedZones.charge}%</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
