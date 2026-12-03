import React, { useMemo, useState } from 'react';
import {
  FilterState,
  ResortCluster,
  SkiTrackDataset,
  SortByOption,
  UnitSystem
} from '../types/gpx';
import {
  formatAltitude,
  formatDistance,
  formatDuration,
  formatSpeed,
  SESSION_PALETTE
} from '../utils/resorts';

interface FilterSidebarProps {
  allTracks: SkiTrackDataset[];
  filteredTracks: SkiTrackDataset[];
  clusters: ResortCluster[];
  filters: FilterState;
  onChangeFilters: (next: Partial<FilterState>) => void;
  onResetFilters: () => void;
  selectedResortId: string | null;
  selectedTrackId: string | null;
  onSelectResort: (resortId: string | null) => void;
  onSelectTrack: (trackId: string | null) => void;
  units: UnitSystem;
}

export const FilterSidebar: React.FC<FilterSidebarProps> = ({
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
}) => {
  const [activeTab, setActiveTab] = useState<'resorts' | 'sessions'>('resorts');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(false);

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
        new Map(
          allTracks.map((t) => [t.resortId, { id: t.resortId, name: t.resortName, state: t.resortState }])
        ).values()
      ).sort((a, b) => a.name.localeCompare(b.name)),
    [allTracks]
  );

  const sortedSessions = useMemo(() => {
    const copy = [...filteredTracks];
    copy.sort((a, b) => {
      switch (filters.sortBy) {
        case 'vertical':
          return b.verticalDropM - a.verticalDropM;
        case 'distance':
          return b.totalDistanceKm - a.totalDistanceKm;
        case 'topSpeed':
          return b.topSpeedKmh - a.topSpeedKmh;
        case 'runs':
          return b.runCount - a.runCount;
        case 'date':
        case 'days':
        default:
          return b.startTimeMs - a.startTimeMs;
      }
    });
    return copy;
  }, [filteredTracks, filters.sortBy]);

  const activeResortCluster = selectedResortId
    ? clusters.find((c) => c.resortId === selectedResortId) || null
    : null;

  const hasActiveFilterChanges =
    filters.search !== '' ||
    filters.season !== 'all' ||
    filters.region !== 'all' ||
    filters.resortId !== 'all' ||
    filters.minTopSpeedKmh > 0 ||
    filters.minDistanceKm > 0 ||
    filters.useUnfiltered ||
    !filters.deduplicate;

  return (
    <aside className="sidebar-panel">
      {/* Search & Filter Controls */}
      <div className="sidebar-filters">
        <div className="search-input-wrap">
          <svg
            className="search-icon"
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="text"
            className="search-input"
            placeholder="Search resort, state, date, or track..."
            value={filters.search}
            onChange={(e) => onChangeFilters({ search: e.target.value })}
          />
          {filters.search && (
            <button className="clear-search-btn" onClick={() => onChangeFilters({ search: '' })}>
              ×
            </button>
          )}
        </div>

        <div className="filter-grid-2">
          <div className="filter-field">
            <label>WINTER SEASON</label>
            <select
              value={filters.season}
              onChange={(e) => onChangeFilters({ season: e.target.value })}
            >
              <option value="all">All Seasons ({allSeasons.length})</option>
              {allSeasons.map((s) => (
                <option key={s} value={s}>
                  {s} Season
                </option>
              ))}
            </select>
          </div>

          <div className="filter-field">
            <label>REGION</label>
            <select
              value={filters.region}
              onChange={(e) => onChangeFilters({ region: e.target.value })}
            >
              <option value="all">All Regions</option>
              {allRegions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="filter-grid-2">
          <div className="filter-field">
            <label>SKI RESORT</label>
            <select
              value={filters.resortId}
              onChange={(e) => {
                const val = e.target.value;
                onChangeFilters({ resortId: val });
                onSelectTrack(null);
                onSelectResort(val !== 'all' ? val : null);
              }}
            >
              <option value="all">All ({allResorts.length})</option>
              {allResorts.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} {r.state ? `(${r.state})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-field">
            <label>SORT BY</label>
            <select
              value={filters.sortBy}
              onChange={(e) => onChangeFilters({ sortBy: e.target.value as SortByOption })}
            >
              <option value="days">Most Ski Days</option>
              <option value="vertical">Vertical Drop</option>
              <option value="topSpeed">Top Speed</option>
              <option value="distance">Total Distance</option>
              <option value="runs">Most Runs</option>
              <option value="date">Most Recent</option>
            </select>
          </div>
        </div>

        <div className="filter-toggle-row">
          <button
            className={`btn-filter-expand ${showAdvancedFilters ? 'active' : ''}`}
            onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
            {showAdvancedFilters ? 'Hide Advanced Filters' : 'Speed, Distance & Raw Data Filters'}
          </button>

          {hasActiveFilterChanges && (
            <button className="btn-reset-link" onClick={onResetFilters}>
              Reset All
            </button>
          )}
        </div>

        {showAdvancedFilters && (
          <div className="advanced-filters-drawer">
            <div className="slider-control">
              <div className="slider-header">
                <span>Min Top Speed</span>
                <strong>{formatSpeed(filters.minTopSpeedKmh, units, 0)}</strong>
              </div>
              <input
                type="range"
                min={0}
                max={90}
                step={5}
                value={filters.minTopSpeedKmh}
                onChange={(e) => onChangeFilters({ minTopSpeedKmh: Number(e.target.value) })}
              />
            </div>

            <div className="slider-control">
              <div className="slider-header">
                <span>Min Session Distance</span>
                <strong>{formatDistance(filters.minDistanceKm, units, 0)}</strong>
              </div>
              <input
                type="range"
                min={0}
                max={60}
                step={5}
                value={filters.minDistanceKm}
                onChange={(e) => onChangeFilters({ minDistanceKm: Number(e.target.value) })}
              />
            </div>

            <label
              className="checkbox-row"
              title="Excludes duplicate (1).gpx files and combined multi-day rollups so distance & vertical are not double-counted"
            >
              <input
                type="checkbox"
                checked={filters.deduplicate}
                onChange={(e) => onChangeFilters({ deduplicate: e.target.checked })}
              />
              <span>Smart Deduplicate Rollup/Duplicate GPX</span>
            </label>

            <label
              className="checkbox-row"
              title="Hide chairlift uphill lines on the map and only draw downhill ski runs"
            >
              <input
                type="checkbox"
                checked={filters.hideChairlifts}
                onChange={(e) => onChangeFilters({ hideChairlifts: e.target.checked })}
              />
              <span>Hide Uphill Chairlift Segments on Map</span>
            </label>

            <label
              className="checkbox-row"
              title="Toggle between kinematics-cleaned ski data and original raw GPX points (restores trimmed car drives and GPS glitches)"
            >
              <input
                type="checkbox"
                checked={filters.useUnfiltered}
                onChange={(e) => onChangeFilters({ useUnfiltered: e.target.checked })}
              />
              <span>Show Raw Unfiltered GPS Data</span>
            </label>
          </div>
        )}
      </div>

      {/* Navigation Tabs */}
      <div className="sidebar-tabs">
        <button
          className={`sidebar-tab ${activeTab === 'resorts' ? 'active' : ''}`}
          onClick={() => setActiveTab('resorts')}
        >
          Visited Locations ({clusters.length})
        </button>
        <button
          className={`sidebar-tab ${activeTab === 'sessions' ? 'active' : ''}`}
          onClick={() => setActiveTab('sessions')}
        >
          GPS Sessions ({filteredTracks.length})
        </button>
      </div>

      {/* Selected Resort Focused Banner when zoomed into a resort */}
      {activeResortCluster && activeTab === 'resorts' && (
        <div className="focused-resort-banner">
          <div className="focused-resort-header">
            <div>
              <span className="focused-eyebrow">ZOOMED LOCATION</span>
              <h4>
                {activeResortCluster.resortName}{' '}
                {activeResortCluster.resortState && (
                  <span className="state-pill">{activeResortCluster.resortState}</span>
                )}
              </h4>
            </div>
            <button
              className="btn-clear-focus"
              onClick={() => {
                onSelectTrack(null);
                onSelectResort(null);
                if (filters.resortId !== 'all') onChangeFilters({ resortId: 'all' });
              }}
            >
              ← All Locations
            </button>
          </div>

          <div className="focused-sessions-list">
            <div className="focused-sessions-label">
              Click a day below to isolate its GPS track, runs & elevation chart:
            </div>
            {activeResortCluster.tracks.map((trk, idx) => {
              const isSelected = selectedTrackId === trk.id;
              const sessionColor = SESSION_PALETTE[idx % SESSION_PALETTE.length];
              return (
                <div
                  key={trk.id}
                  className={`mini-session-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectTrack(isSelected ? null : trk.id)}
                >
                  <span className="session-color-dot" style={{ backgroundColor: sessionColor }} />
                  <div className="mini-session-main">
                    <div className="mini-session-title">
                      {trk.date} — {trk.name}
                    </div>
                    <div className="mini-session-meta">
                      <span>{formatDistance(trk.totalDistanceKm, units, 1)}</span>
                      <span>•</span>
                      <span className="text-amber">{formatSpeed(trk.topSpeedKmh, units, 1)}</span>
                      <span>•</span>
                      <span>{formatAltitude(trk.verticalDropM, units)} vert</span>
                      <span>•</span>
                      <span>{trk.runCount} runs</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* List Content */}
      <div className="sidebar-list">
        {activeTab === 'resorts' ? (
          clusters.length === 0 ? (
            <div className="empty-state">No ski locations match current filters.</div>
          ) : (
            clusters.map((cluster) => {
              const isSelected = selectedResortId === cluster.resortId;
              return (
                <div
                  key={cluster.resortId}
                  className={`resort-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => {
                    onSelectTrack(null);
                    onSelectResort(isSelected ? null : cluster.resortId);
                  }}
                >
                  <div className="resort-card-top">
                    <div>
                      <div className="resort-card-title">
                        {cluster.resortName}
                        {cluster.resortState && (
                          <span className="state-badge">{cluster.resortState}</span>
                        )}
                      </div>
                      <div className="resort-card-region">
                        {cluster.resortRegion} • {cluster.totalRuns} runs • Seasons:{' '}
                        {cluster.seasons.join(', ')}
                      </div>
                    </div>
                    <div className="days-pill">
                      {cluster.totalDays} {cluster.totalDays === 1 ? 'Day' : 'Days'}
                      {cluster.totalSessions !== cluster.totalDays
                        ? ` (${cluster.totalSessions}s)`
                        : ''}
                    </div>
                  </div>

                  <div className="resort-metrics-grid">
                    <div className="rm-cell">
                      <span className="rm-label">DISTANCE</span>
                      <span className="rm-val text-cyan">
                        {formatDistance(cluster.totalDistanceKm, units, 1)}
                      </span>
                    </div>
                    <div className="rm-cell">
                      <span className="rm-label">TOP SPEED</span>
                      <span className="rm-val text-amber">
                        {formatSpeed(cluster.topSpeedKmh, units, 1)}
                      </span>
                    </div>
                    <div className="rm-cell">
                      <span className="rm-label">PEAK ALT</span>
                      <span className="rm-val text-purple">
                        {formatAltitude(cluster.maxAltitudeM, units)}
                      </span>
                    </div>
                    <div className="rm-cell">
                      <span className="rm-label">VERTICAL</span>
                      <span className="rm-val text-emerald">
                        {formatAltitude(cluster.totalVerticalDropM, units)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )
        ) : sortedSessions.length === 0 ? (
          <div className="empty-state">No GPS sessions match current filters.</div>
        ) : (
          sortedSessions.map((trk) => {
            const isSelected = selectedTrackId === trk.id;
            return (
              <div
                key={trk.id}
                className={`session-card ${isSelected ? 'selected' : ''}`}
                onClick={() => {
                  onSelectResort(trk.resortId);
                  onSelectTrack(isSelected ? null : trk.id);
                }}
              >
                <div className="session-card-header">
                  <div>
                    <div className="session-card-resort">
                      {trk.resortName}{' '}
                      {trk.resortState && <span className="state-badge">{trk.resortState}</span>}
                    </div>
                    <div className="session-card-name">
                      {trk.date} • {trk.name}
                    </div>
                  </div>
                  <span className="season-tag">{trk.season}</span>
                </div>

                {trk.isDuplicate && (
                  <div className="dup-warning-pill" title={trk.duplicateReason}>
                    Rollup / Duplicate: {trk.duplicateReason}
                  </div>
                )}

                <div className="resort-metrics-grid">
                  <div className="rm-cell">
                    <span className="rm-label">DISTANCE</span>
                    <span className="rm-val text-cyan">
                      {formatDistance(trk.totalDistanceKm, units, 1)}
                    </span>
                  </div>
                  <div className="rm-cell">
                    <span className="rm-label">TOP SPEED</span>
                    <span className="rm-val text-amber">
                      {formatSpeed(trk.topSpeedKmh, units, 1)}
                    </span>
                  </div>
                  <div className="rm-cell">
                    <span className="rm-label">VERTICAL</span>
                    <span className="rm-val text-emerald">
                      {formatAltitude(trk.verticalDropM, units)}
                    </span>
                  </div>
                  <div className="rm-cell">
                    <span className="rm-label">RUNS / TIME</span>
                    <span className="rm-val">
                      {trk.runCount} runs • {formatDuration(trk.movingTimeSec)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
