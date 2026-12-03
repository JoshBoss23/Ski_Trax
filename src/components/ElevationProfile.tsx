import React, { useEffect, useMemo, useState } from 'react';
import {
  CompactPoint,
  ResortCluster,
  SkiTrackDataset,
  UnitSystem
} from '../types/gpx';
import { TrackPlaybackController } from '../hooks/useTrackPlayback';
import {
  formatAltitude,
  formatDistance,
  formatDuration,
  formatSpeed
} from '../utils/resorts';
import { RunBreakdownTable } from './RunBreakdownTable';

interface ElevationProfileProps {
  selectedTrack: SkiTrackDataset | null;
  selectedResort: ResortCluster | null;
  selectedRunNumber: number | null;
  onSelectTrack: (trackId: string | null) => void;
  onSelectRun: (runNumber: number | null) => void;
  onStartRunPov: (runNumber: number) => void;
  onHoverPoint: (pt: CompactPoint | null) => void;
  playback: TrackPlaybackController;
  useUnfiltered: boolean;
  units: UnitSystem;
}

export const ElevationProfile: React.FC<ElevationProfileProps> = ({
  selectedTrack,
  selectedResort,
  selectedRunNumber,
  onSelectTrack,
  onSelectRun,
  onStartRunPov,
  onHoverPoint,
  playback,
  useUnfiltered,
  units
}) => {
  const [activeTab, setActiveTab] = useState<'profile' | 'runs'>('profile');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);

  // Active track to chart: either the explicitly selected track, or the most recent session of the selected resort
  const activeTrack = useMemo(() => {
    if (selectedTrack) return selectedTrack;
    if (selectedResort && selectedResort.tracks.length > 0) {
      return selectedResort.tracks[selectedResort.tracks.length - 1];
    }
    return null;
  }, [selectedTrack, selectedResort]);

  const points = activeTrack?.points || [];
  const runs = activeTrack?.runs || [];

  const activeRun = useMemo(
    () =>
      selectedRunNumber !== null
        ? runs.find((r) => r.runNumber === selectedRunNumber) || null
        : null,
    [runs, selectedRunNumber]
  );

  // Clear hover when track or unfiltered mode changes
  useEffect(() => {
    setHoverIdx(null);
    onHoverPoint(null);
  }, [activeTrack?.id, useUnfiltered]);

  useEffect(() => {
    if (isCollapsed) {
      setHoverIdx(null);
      onHoverPoint(null);
    }
  }, [isCollapsed]);

  // Sample points evenly across the track for lightweight SVG chart rendering
  const sampled = useMemo(() => {
    if (points.length === 0) return [];
    const maxSamples = 360;
    if (points.length <= maxSamples) {
      return points.map((pt, rawIdx) => ({ pt, rawIdx }));
    }
    const step = points.length / maxSamples;
    const out: Array<{ pt: CompactPoint; rawIdx: number }> = [];
    for (let i = 0; i < maxSamples; i++) {
      const rawIdx = Math.min(points.length - 1, Math.floor(i * step));
      out.push({ pt: points[rawIdx], rawIdx });
    }
    return out;
  }, [points]);

  if (!activeTrack) return null;

  const minEle = Math.max(0, activeTrack.minAltitudeM - 30);
  const maxEle = Math.max(minEle + 100, activeTrack.maxAltitudeM + 30);
  const maxSpd = Math.max(60, activeTrack.topSpeedKmh * 1.05);
  const totalTimeSpan = Math.max(1, points[points.length - 1]?.[5] ?? activeTrack.durationSec);

  const width = 900;
  const height = 115;

  const timeToX = (tSec: number) => Math.max(0, Math.min(width, (tSec / totalTimeSpan) * width));

  const elePointsStr = sampled
    .map(({ pt }) => {
      const x = timeToX(pt[5]);
      const y = height - ((pt[2] - minEle) / (maxEle - minEle)) * (height - 18) - 6;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPointsStr = sampled.length > 0 ? `0,${height} ${elePointsStr} ${width},${height}` : '';

  const speedPointsStr = sampled
    .map(({ pt }) => {
      const x = timeToX(pt[5]);
      const y = height - (pt[3] / maxSpd) * (height - 22) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const speedZones = activeTrack.speedZones || { slow: 25, cruise: 35, fast: 25, charge: 15 };

  const currentPlaybackPt = playback.playbackFrame?.compactPoint ?? null;

  const currentHoveredPt =
    hoverIdx !== null && sampled[hoverIdx] ? sampled[hoverIdx].pt : currentPlaybackPt;

  const scrubLineX =
    hoverIdx !== null && sampled[hoverIdx]
      ? timeToX(sampled[hoverIdx].pt[5])
      : currentPlaybackPt
      ? timeToX(currentPlaybackPt[5])
      : null;

  const drawerClass = isCollapsed
    ? 'telemetry-drawer collapsed'
    : activeTab === 'runs'
    ? 'telemetry-drawer expanded-runs'
    : 'telemetry-drawer';

  return (
    <div className={drawerClass}>
      <div className="telemetry-drawer-header">
        <div className="td-title-group">
          <span className="td-badge">TELEMETRY</span>
          <strong>
            {activeTrack.resortName} {activeTrack.resortState ? `(${activeTrack.resortState})` : ''}
          </strong>
          <span className="td-sep">—</span>
          <span className="td-date">
            {activeTrack.date} • {activeTrack.name}
          </span>
          {useUnfiltered ? (
            <span className="td-raw-pill" title="Showing unfiltered raw GPX points including car drives and GPS glitches">
              RAW UNFILTERED
            </span>
          ) : activeTrack.filteredPointsRemoved > 0 ? (
            <span
              className="td-clean-pill"
              title={`Filtered ${activeTrack.filteredPointsRemoved} non-ski/glitch points (${activeTrack.vehiclePointsRemoved} drive, ${activeTrack.glitchPointsRemoved} glitch)`}
            >
              -{activeTrack.filteredPointsRemoved} noise pts
            </span>
          ) : null}
        </div>

        <div className="td-tabs">
          <button
            className={`td-tab-btn ${activeTab === 'profile' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('profile');
              if (isCollapsed) setIsCollapsed(false);
            }}
          >
            Profile & Playback
          </button>
          <button
            className={`td-tab-btn ${activeTab === 'runs' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('runs');
              if (isCollapsed) setIsCollapsed(false);
            }}
          >
            Run Breakdown ({runs.length})
          </button>
        </div>

        {selectedResort && selectedResort.tracks.length > 1 && (
          <div className="td-day-switcher">
            <button
              className={`td-day-chip ${!selectedTrack ? 'active' : ''}`}
              onClick={() => {
                onSelectRun(null);
                onSelectTrack(null);
              }}
            >
              All {selectedResort.tracks.length}
            </button>
            {selectedResort.tracks.map((t, i) => (
              <button
                key={t.id}
                className={`td-day-chip ${selectedTrack?.id === t.id ? 'active' : ''}`}
                onClick={() => {
                  onSelectRun(null);
                  onSelectTrack(t.id);
                }}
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
              <span>
                Max: <b className="text-amber">{formatSpeed(activeTrack.topSpeedKmh, units, 1)}</b>
              </span>
              <span>
                Avg Ski: <b>{formatSpeed(activeTrack.avgSpeedKmh, units, 1)}</b>
              </span>
              <span>
                Summit: <b className="text-purple">{formatAltitude(activeTrack.maxAltitudeM, units)}</b>
              </span>
              <span>
                Base: <b>{formatAltitude(activeTrack.minAltitudeM, units)}</b>
              </span>
              <span>
                Vertical: <b className="text-emerald">{formatAltitude(activeTrack.verticalDropM, units)}</b>
              </span>
              <span>
                Distance: <b className="text-cyan">{formatDistance(activeTrack.totalDistanceKm, units, 1)}</b>
              </span>
            </div>
          )}

          <button
            className="btn-collapse-drawer"
            onClick={() => setIsCollapsed(!isCollapsed)}
            title={isCollapsed ? 'Expand Telemetry Drawer' : 'Minimize Telemetry Drawer'}
          >
            {isCollapsed ? '▲ Expand' : '▼ Minimize'}
          </button>
        </div>
      </div>

      {!isCollapsed && activeTab === 'profile' && (
        <div className="telemetry-drawer-body">
          <div className="profile-column">
            <div className="playback-bar">
              <button
                className={`playback-btn ${playback.isPlaying ? 'playing' : ''}`}
                disabled={!playback.canPlay}
                onClick={playback.togglePlay}
              >
                {playback.isPlaying ? '⏸ Pause' : '▶ Replay'}
              </button>
              <div className="playback-pov-group" title="3D Camera Replay Mode (auto-switches to 3D Terrain)">
                <button
                  className={`playback-pov-btn ${playback.cameraMode === 'pov' ? 'active' : ''}`}
                  disabled={!playback.canPlay}
                  onClick={() =>
                    playback.cameraMode === 'pov'
                      ? playback.exitPovReplay()
                      : playback.startPovReplay('pov')
                  }
                  title="First-person 3D ski POV replay (auto-switches to 3D)"
                >
                  🎥 3D POV
                </button>
                <button
                  className={`playback-pov-btn ${playback.cameraMode === 'chase' ? 'active' : ''}`}
                  disabled={!playback.canPlay}
                  onClick={() =>
                    playback.cameraMode === 'chase'
                      ? playback.exitPovReplay()
                      : playback.startPovReplay('chase')
                  }
                  title="3rd-person 3D chase camera replay"
                >
                  Chase
                </button>
              </div>
              <div className="playback-speeds">
                {playback.availableSpeeds.map((r) => (
                  <button
                    key={r}
                    className={`pb-rate-btn ${playback.playbackRate === r ? 'active' : ''}`}
                    onClick={() => playback.setPlaybackRate(r)}
                  >
                    {r}×
                  </button>
                ))}
              </div>
              <input
                type="range"
                className="playback-slider"
                min={playback.playStartSec}
                max={Math.max(playback.playStartSec + 1, playback.playEndSec)}
                step={0.5}
                value={Math.min(
                  playback.playEndSec,
                  Math.max(playback.playStartSec, playback.playbackTimeSec)
                )}
                onChange={(e) => playback.seekTo(Number(e.target.value))}
              />
              <span className="pb-time-readout">
                {activeRun ? `Run ${activeRun.runNumber} • ` : ''}
                {formatDuration(Math.max(0, playback.playbackTimeSec - playback.playStartSec))} /{' '}
                {formatDuration(Math.max(0, playback.playEndSec - playback.playStartSec))}
              </span>
            </div>

            <div
              className="profile-svg-wrap"
              onMouseMove={(e) => {
                if (sampled.length === 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                const targetTime = relX * totalTimeSpan;
                let bestIdx = 0;
                let bestDiff = Infinity;
                for (let i = 0; i < sampled.length; i++) {
                  const diff = Math.abs(sampled[i].pt[5] - targetTime);
                  if (diff < bestDiff) {
                    bestDiff = diff;
                    bestIdx = i;
                  }
                }
                setHoverIdx(bestIdx);
                onHoverPoint(sampled[bestIdx].pt);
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

                {/* Clickable Run Highlight Bands */}
                {runs.map((run) => {
                  const x1 = timeToX(run.startTimeOffsetSec);
                  const x2 = timeToX(run.endTimeOffsetSec);
                  const bandW = Math.max(3, x2 - x1);
                  const isSel = selectedRunNumber === run.runNumber;
                  return (
                    <rect
                      key={run.runNumber}
                      x={x1}
                      y={0}
                      width={bandW}
                      height={height}
                      className={`run-band ${isSel ? 'selected' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectRun(isSel ? null : run.runNumber);
                      }}
                    >
                      <title>
                        Run {run.runNumber}: -{formatAltitude(run.verticalDropM, units)} •{' '}
                        {formatSpeed(run.topSpeedKmh, units, 1)} max (Click to isolate)
                      </title>
                    </rect>
                  );
                })}

                {/* Elevation Polygon Fill & Line */}
                {areaPointsStr && <polygon points={areaPointsStr} fill="url(#eleFillGrad)" />}
                {elePointsStr && (
                  <polyline fill="none" stroke="#38bdf8" strokeWidth="2.2" points={elePointsStr} />
                )}

                {/* Speed Overlay Line */}
                {speedPointsStr && (
                  <polyline
                    fill="none"
                    stroke="#f97316"
                    strokeWidth="1.5"
                    strokeOpacity="0.85"
                    points={speedPointsStr}
                  />
                )}

                {/* Hover / Playback Scrub Line */}
                {scrubLineX !== null && (
                  <line
                    x1={scrubLineX}
                    y1={0}
                    x2={scrubLineX}
                    y2={height}
                    stroke="#ffffff"
                    strokeWidth="1.5"
                    strokeDasharray="3,3"
                  />
                )}
              </svg>
              <div className="profile-axis-labels">
                <span>
                  Summit: {formatAltitude(activeTrack.maxAltitudeM, units)} • Base:{' '}
                  {formatAltitude(activeTrack.minAltitudeM, units)}
                </span>
                <span className="axis-hint">
                  Elapsed Time Profile — Click shaded bands to isolate runs (Cyan = Altitude, Orange = Speed)
                </span>
                <span>Total Elapsed: {formatDuration(totalTimeSpan)}</span>
              </div>
            </div>
          </div>

          <div className="speed-zones-box">
            <div className="sz-title">DOWNHILL SPEED ZONES (TIME-WEIGHTED)</div>
            <div className="sz-bar">
              <div style={{ width: `${speedZones.slow}%`, background: '#0284c7' }} title={`Technical: ${speedZones.slow}%`} />
              <div style={{ width: `${speedZones.cruise}%`, background: '#10b981' }} title={`Cruising: ${speedZones.cruise}%`} />
              <div style={{ width: `${speedZones.fast}%`, background: '#eab308' }} title={`Fast: ${speedZones.fast}%`} />
              <div style={{ width: `${speedZones.charge}%`, background: '#ef4444' }} title={`Charging: ${speedZones.charge}%`} />
            </div>
            <div className="sz-legend">
              <span>
                <i style={{ background: '#0284c7' }} /> Tech {speedZones.slow}%
              </span>
              <span>
                <i style={{ background: '#10b981' }} /> Cruise {speedZones.cruise}%
              </span>
              <span>
                <i style={{ background: '#eab308' }} /> Fast {speedZones.fast}%
              </span>
              <span>
                <i style={{ background: '#ef4444' }} /> Charge {speedZones.charge}%
              </span>
            </div>
          </div>
        </div>
      )}

      {!isCollapsed && activeTab === 'runs' && (
        <RunBreakdownTable
          runs={runs}
          selectedRunNumber={selectedRunNumber}
          onSelectRun={onSelectRun}
          onStartRunPov={onStartRunPov}
          units={units}
        />
      )}
    </div>
  );
};
