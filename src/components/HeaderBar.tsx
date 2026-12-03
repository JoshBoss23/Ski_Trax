import React from 'react';
import { ResortCluster, SkiTrackDataset, UnitSystem } from '../types/gpx';
import { formatAltitude, formatDistance, formatSpeed } from '../utils/resorts';

interface HeaderBarProps {
  tracks: SkiTrackDataset[];
  clusters: ResortCluster[];
  selectedResort: ResortCluster | null;
  selectedTrack: SkiTrackDataset | null;
  units: UnitSystem;
  useUnfiltered: boolean;
  onToggleUnits: () => void;
  onResetOverview: () => void;
  onOpenAnalytics: () => void;
  onOpenGallery: () => void;
  onUploadFiles: (files: FileList) => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  tracks,
  clusters,
  selectedResort,
  selectedTrack,
  units,
  useUnfiltered,
  onToggleUnits,
  onResetOverview,
  onOpenAnalytics,
  onOpenGallery,
  onUploadFiles
}) => {
  const activeTracks = selectedTrack
    ? [selectedTrack]
    : selectedResort
    ? selectedResort.tracks
    : tracks;

  const uniqueDayCount = new Set(activeTracks.map((t) => t.date)).size;
  const totalDistanceKm = activeTracks.reduce((acc, t) => acc + t.totalDistanceKm, 0);
  const skiDistanceKm = activeTracks.reduce((acc, t) => acc + t.skiDistanceKm, 0);
  const topSpeedKmh = activeTracks.reduce((max, t) => (t.topSpeedKmh > max ? t.topSpeedKmh : max), 0);
  const maxAltitudeM = activeTracks.reduce((max, t) => (t.maxAltitudeM > max ? t.maxAltitudeM : max), 0);
  const totalVerticalM = activeTracks.reduce((acc, t) => acc + t.verticalDropM, 0);
  const totalRuns = activeTracks.reduce((acc, t) => acc + t.runCount, 0);

  const scopeLabel = selectedTrack
    ? `${selectedTrack.resortName} • ${selectedTrack.date}`
    : selectedResort
    ? `${selectedResort.resortName}${selectedResort.resortState ? ` (${selectedResort.resortState})` : ''}`
    : `All Filtered Locations (${clusters.length} Resorts)`;

  return (
    <header className="top-header">
      <div
        className="brand-block"
        onClick={onResetOverview}
        title="Click to return to North America Map Overview"
      >
        <div className="brand-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="m8 3 4 8 5-5 5 15H2L8 3z" />
            <path d="M4.14 15.08c2.62-1.57 5.24-1.43 7.86.42 2.74 1.94 5.49 2 8.23.19" />
          </svg>
        </div>
        <div>
          <div className="brand-title">
            SKI TRAX <span className="brand-badge">GPS TELEMETRY</span>
            {useUnfiltered && <span className="brand-raw-badge">RAW</span>}
          </div>
          <div className="brand-subtitle">{scopeLabel}</div>
        </div>
      </div>

      <div className="kpi-strip">
        <div className="kpi-card">
          <span className="kpi-label">LOCATIONS / DAYS</span>
          <span className="kpi-value">
            {selectedTrack
              ? '1 Day'
              : selectedResort
              ? `${selectedResort.totalDays} Days`
              : `${clusters.length} Resorts`}
          </span>
          <span className="kpi-sub">
            {selectedTrack
              ? `${selectedTrack.runCount} downhill runs`
              : `${uniqueDayCount} days • ${activeTracks.length} sessions`}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">TOTAL DISTANCE</span>
          <span className="kpi-value accent-cyan">{formatDistance(totalDistanceKm, units, 1)}</span>
          <span className="kpi-sub">{formatDistance(skiDistanceKm, units, 1)} downhill skiing</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">TOP SPEED</span>
          <span className="kpi-value accent-amber">{formatSpeed(topSpeedKmh, units, 1)}</span>
          <span className="kpi-sub">
            {useUnfiltered ? 'Unfiltered raw peak' : 'Kinematics spike-filtered'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">HIGHEST ALTITUDE</span>
          <span className="kpi-value accent-purple">{formatAltitude(maxAltitudeM, units)}</span>
          <span className="kpi-sub">Peak summit elevation</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">VERTICAL DESCENT</span>
          <span className="kpi-value accent-emerald">{formatAltitude(totalVerticalM, units)}</span>
          <span className="kpi-sub">{totalRuns.toLocaleString()} total downhill runs</span>
        </div>
      </div>

      <div className="header-actions">
        {(selectedResort || selectedTrack) && (
          <button
            className="btn btn-primary-outline"
            onClick={onResetOverview}
            title="Zoom out to all visited resorts"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <path d="M2 12h20" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
            Overview
          </button>
        )}

        <button
          className="btn btn-primary-outline"
          onClick={onOpenAnalytics}
          title="Open Career & Season Analytics Dashboard"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 3v18h18" />
            <path d="m19 9-5 5-4-4-3 3" />
          </svg>
          Analytics
        </button>

        <button
          className="btn btn-secondary"
          onClick={onOpenGallery}
          title="View repo reference track map screenshots"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
            <circle cx="9" cy="9" r="2" />
            <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
          </svg>
          Ref Maps (12)
        </button>

        <label className="btn btn-secondary upload-btn" title="Import or drag & drop additional .gpx files">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" x2="12" y1="3" y2="15" />
          </svg>
          Import GPX
          <input
            type="file"
            accept=".gpx"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
        </label>

        <button
          className="btn btn-unit-toggle"
          onClick={onToggleUnits}
          title="Switch between Imperial (mph, ft, mi) and Metric (km/h, m, km)"
        >
          {units === 'imperial' ? 'IMPERIAL (MPH / FT)' : 'METRIC (KM/H / M)'}
        </button>
      </div>
    </header>
  );
};
