import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorMode,
  CompactPoint,
  FilterState,
  FogLevel,
  MapLayerId,
  MapViewMode,
  ResortPisteWay,
  SkiTrackDataset,
  TrackGeometryPayload,
  UnitSystem,
  getEffectiveTrack
} from './types/gpx';
import { buildResortClusters } from './utils/resorts';
import { matchResortForGpx, parseGpxXml } from './utils/gpxParser';
import { HeaderBar } from './components/HeaderBar';
import { FilterSidebar } from './components/FilterSidebar';
import { MapCanvas } from './components/MapCanvas';
import { Map3DCanvas } from './components/Map3DCanvas';
import { Alpine3DCanvas } from './components/Alpine3DCanvas';
import { ElevationProfile } from './components/ElevationProfile';
import { ReferenceGalleryModal } from './components/ReferenceGalleryModal';
import { AnalyticsModal } from './components/AnalyticsModal';
import { useTrackPlayback } from './hooks/useTrackPlayback';

const INITIAL_FILTERS: FilterState = {
  search: '',
  season: 'all',
  region: 'all',
  resortId: 'all',
  minTopSpeedKmh: 0,
  minDistanceKm: 0,
  deduplicate: true,
  hideChairlifts: false,
  useUnfiltered: false,
  sortBy: 'days'
};

function readStoredPref<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const val = localStorage.getItem(key) as T | null;
    if (val && allowed.includes(val)) return val;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export const App: React.FC = () => {
  const [tracks, setTracks] = useState<SkiTrackDataset[]>([]);
  const [indexLoading, setIndexLoading] = useState<boolean>(true);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [geometryCache, setGeometryCache] = useState<Record<string, TrackGeometryPayload>>({});
  const [loadingGeometry, setLoadingGeometry] = useState<boolean>(false);

  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [selectedResortId, setSelectedResortId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [selectedRunNumber, setSelectedRunNumber] = useState<number | null>(null);

  const [mapViewMode, setMapViewMode] = useState<MapViewMode>(() =>
    readStoredPref('skitrax.viewMode', '2d', ['2d', '3d', 'alpine'] as const)
  );
  const [colorMode, setColorMode] = useState<ColorMode>(() =>
    readStoredPref(
      'skitrax.colorMode',
      'speed-whistler',
      ['speed-whistler', 'speed-parkcity', 'elevation', 'activity', 'session'] as const
    )
  );
  const [mapLayer, setMapLayer] = useState<MapLayerId>(() =>
    readStoredPref(
      'skitrax.mapLayer',
      'satellite-hybrid',
      ['satellite-hybrid', 'topo-terrain', 'light-piste', 'dark-alpine'] as const
    )
  );
  const [units, setUnits] = useState<UnitSystem>(() =>
    readStoredPref('skitrax.units', 'imperial', ['imperial', 'metric'] as const)
  );
  const [fogLevel, setFogLevel] = useState<FogLevel>(() =>
    readStoredPref('skitrax.fogLevel', 'light', ['off', 'light', 'medium', 'heavy'] as const)
  );
  const [showPisteOverlay, setShowPisteOverlay] = useState<boolean>(true);

  const [hoveredPoint, setHoveredPoint] = useState<CompactPoint | null>(null);
  const [isGalleryOpen, setIsGalleryOpen] = useState<boolean>(false);
  const [isAnalyticsOpen, setIsAnalyticsOpen] = useState<boolean>(false);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const dragCounterRef = useRef<number>(0);
  const inflightIdsRef = useRef<Set<string>>(new Set());

  // Persist user preferences
  useEffect(() => {
    try {
      localStorage.setItem('skitrax.viewMode', mapViewMode);
      localStorage.setItem('skitrax.colorMode', colorMode);
      localStorage.setItem('skitrax.mapLayer', mapLayer);
      localStorage.setItem('skitrax.units', units);
      localStorage.setItem('skitrax.fogLevel', fogLevel);
    } catch {
      // ignore
    }
  }, [mapViewMode, colorMode, mapLayer, units, fogLevel]);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    setTimeout(() => setToast(null), 4500);
  }, []);

  // Load lightweight tracks index on mount
  useEffect(() => {
    let cancelled = false;
    setIndexLoading(true);
    fetch('./data/tracks-index.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: SkiTrackDataset[]) => {
        if (!cancelled) {
          setTracks(data);
          setIndexLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setIndexError(err instanceof Error ? err.message : 'Failed to load tracks-index.json');
          setIndexLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateFilters = useCallback((partial: Partial<FilterState>) => {
    setFilters((prev) => ({ ...prev, ...partial }));
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(INITIAL_FILTERS);
  }, []);

  // Apply Filtered vs Raw effective stats + cached geometry
  const effectiveTracks = useMemo(
    () => tracks.map((t) => getEffectiveTrack(t, filters.useUnfiltered, geometryCache[t.id])),
    [tracks, filters.useUnfiltered, geometryCache]
  );

  const filteredTracks = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return effectiveTracks.filter((t) => {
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
  }, [effectiveTracks, filters]);

  const clusters = useMemo(
    () => buildResortClusters(filteredTracks, filters.sortBy),
    [filteredTracks, filters.sortBy]
  );

  // Clear stale selections if filters exclude the selected resort or track
  useEffect(() => {
    if (selectedResortId && !clusters.some((c) => c.resortId === selectedResortId)) {
      setSelectedResortId(null);
      setSelectedTrackId(null);
      setSelectedRunNumber(null);
    } else if (selectedTrackId && !filteredTracks.some((t) => t.id === selectedTrackId)) {
      setSelectedTrackId(null);
      setSelectedRunNumber(null);
    }
  }, [clusters, filteredTracks, selectedResortId, selectedTrackId]);

  const selectedResort = useMemo(
    () => (selectedResortId ? clusters.find((c) => c.resortId === selectedResortId) || null : null),
    [clusters, selectedResortId]
  );

  const selectedTrack = useMemo(
    () => (selectedTrackId ? filteredTracks.find((t) => t.id === selectedTrackId) || null : null),
    [filteredTracks, selectedTrackId]
  );

  const activeTrack = useMemo(
    () => selectedTrack || (selectedResort?.tracks[selectedResort.tracks.length - 1] ?? null),
    [selectedTrack, selectedResort]
  );

  const selectedRun = useMemo(() => {
    if (selectedRunNumber === null) return null;
    return activeTrack?.runs.find((r) => r.runNumber === selectedRunNumber) || null;
  }, [activeTrack, selectedRunNumber]);

  const playback = useTrackPlayback({
    activeTrack,
    activeRun: selectedRun,
    useUnfiltered: filters.useUnfiltered,
    mapViewMode,
    onChangeMapViewMode: setMapViewMode
  });

  // Lazy-load point geometry for tracks in the focused resort or selected track
  useEffect(() => {
    const neededTracks = selectedTrack
      ? [selectedTrack]
      : selectedResort
      ? selectedResort.tracks
      : [];

    const missingIds = neededTracks
      .map((t) => t.id)
      .filter(
        (id) => !geometryCache[id] && !inflightIdsRef.current.has(id) && !id.startsWith('user-gpx-')
      );

    if (missingIds.length === 0) return;

    missingIds.forEach((id) => inflightIdsRef.current.add(id));
    setLoadingGeometry(true);

    Promise.all(
      missingIds.map(async (id) => {
        try {
          const res = await fetch(`./data/tracks/${id}.json`);
          if (!res.ok) return null;
          const payload = (await res.json()) as TrackGeometryPayload;
          return payload;
        } catch {
          return null;
        } finally {
          inflightIdsRef.current.delete(id);
        }
      })
    ).then((results) => {
      const additions: Record<string, TrackGeometryPayload> = {};
      for (const r of results) {
        if (r) additions[r.id] = r;
      }
      if (Object.keys(additions).length > 0) {
        setGeometryCache((prev) => ({ ...prev, ...additions }));
      }
      setLoadingGeometry(false);
    });
  }, [selectedResort, selectedTrack, geometryCache]);

  const handleSelectResort = useCallback((resortId: string | null) => {
    setSelectedResortId(resortId);
    setSelectedRunNumber(null);
  }, []);

  const handleSelectTrack = useCallback((trackId: string | null) => {
    setSelectedTrackId(trackId);
    setSelectedRunNumber(null);
  }, []);

  // Handle GPX file upload / drag-and-drop
  const handleUploadFiles = useCallback(
    async (fileList: FileList) => {
      const newTracks: SkiTrackDataset[] = [];
      const newGeom: Record<string, TrackGeometryPayload> = {};
      let skippedCount = 0;

      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        if (!file.name.toLowerCase().endsWith('.gpx')) {
          skippedCount++;
          continue;
        }
        const text = await file.text();
        let pistes: ResortPisteWay[] | undefined;
        const matched = matchResortForGpx(text);
        if (matched) {
          try {
            const resp = await fetch(`./data/pistes/${matched.id}.json`);
            if (resp.ok) {
              pistes = (await resp.json()) as ResortPisteWay[];
            }
          } catch {
            // ignore missing piste cache
          }
        }
        const parsed = parseGpxXml(text, file.name, { idPrefix: 'user-gpx', pistes });
        if (parsed) {
          newTracks.push(parsed.track);
          newGeom[parsed.track.id] = parsed.geometry;
        } else {
          skippedCount++;
        }
      }

      if (newTracks.length > 0) {
        setGeometryCache((prev) => ({ ...prev, ...newGeom }));
        setTracks((prev) => [...newTracks, ...prev]);
        const first = newTracks[0];
        setSelectedResortId(first.resortId);
        setSelectedTrackId(first.id);
        setSelectedRunNumber(null);
        showToast(
          `Imported ${newTracks.length} GPX file(s) — zoomed to ${first.resortName}${
            skippedCount > 0 ? ` (${skippedCount} invalid/non-GPX skipped)` : ''
          }`
        );
      } else if (skippedCount > 0) {
        showToast('Could not parse valid GPX track points (< 5 trkpts or invalid XML).', true);
      }
    },
    [showToast]
  );

  const handleResetOverview = useCallback(() => {
    setSelectedRunNumber(null);
    setSelectedTrackId(null);
    setSelectedResortId(null);
    if (filters.resortId !== 'all') {
      setFilters((prev) => ({ ...prev, resortId: 'all' }));
    }
  }, [filters.resortId]);

  const handleJumpToResortByName = useCallback(
    (resortName: string) => {
      const target = clusters.find(
        (c) => c.resortName.toLowerCase() === resortName.toLowerCase()
      );
      if (target) {
        setSelectedRunNumber(null);
        setSelectedTrackId(null);
        setSelectedResortId(target.resortId);
      }
    },
    [clusters]
  );

  const handleJumpToRun = useCallback((resortId: string, trackId: string, runNumber: number) => {
    setSelectedResortId(resortId);
    setSelectedTrackId(trackId);
    setSelectedRunNumber(runNumber);
  }, []);

  const handleStartRunPov = useCallback(
    (runNumber: number) => {
      if (selectedRunNumber === runNumber) {
        playback.startPovReplay('pov');
      } else {
        playback.queueAutoPovOnNextRun('pov');
        setSelectedRunNumber(runNumber);
      }
    },
    [selectedRunNumber, playback]
  );

  const handleChangeMapViewMode = useCallback(
    (mode: MapViewMode) => {
      setMapViewMode(mode);
      if (mode === 'alpine' && !selectedResortId && clusters.length > 0) {
        const hunter = clusters.find((c) => c.resortId === 'hunter');
        setSelectedResortId(hunter ? hunter.resortId : clusters[0].resortId);
        setSelectedTrackId(null);
        setSelectedRunNumber(null);
      }
    },
    [selectedResortId, clusters]
  );

  // If persisted viewMode starts as 'alpine' with no resort selected, default to Hunter once loaded
  useEffect(() => {
    if (mapViewMode === 'alpine' && !selectedResortId && clusters.length > 0) {
      const hunter = clusters.find((c) => c.resortId === 'hunter');
      setSelectedResortId(hunter ? hunter.resortId : clusters[0].resortId);
    }
  }, [mapViewMode, selectedResortId, clusters]);

  const effectiveHoveredPoint = hoveredPoint ?? playback.playbackFrame?.compactPoint ?? null;

  const sharedMapProps = {
    clusters,
    visibleTracks: filteredTracks,
    selectedResort,
    selectedTrack,
    selectedRun,
    onSelectResort: handleSelectResort,
    onSelectTrack: handleSelectTrack,
    mapViewMode,
    onChangeMapViewMode: handleChangeMapViewMode,
    colorMode,
    onChangeColorMode: setColorMode,
    mapLayer,
    onChangeMapLayer: setMapLayer,
    showPisteOverlay,
    onTogglePisteOverlay: () => setShowPisteOverlay((v) => !v),
    hideChairlifts: filters.hideChairlifts,
    onToggleChairlifts: () => updateFilters({ hideChairlifts: !filters.hideChairlifts }),
    hoveredPoint: effectiveHoveredPoint,
    units,
    isLoadingGeometry: loadingGeometry
  };

  return (
    <div
      className="app-shell"
      onDragEnter={(e) => {
        e.preventDefault();
        dragCounterRef.current += 1;
        setIsDraggingOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
        if (dragCounterRef.current === 0) setIsDraggingOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragCounterRef.current = 0;
        setIsDraggingOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <HeaderBar
        tracks={filteredTracks}
        clusters={clusters}
        selectedResort={selectedResort}
        selectedTrack={selectedTrack}
        units={units}
        useUnfiltered={filters.useUnfiltered}
        onToggleUnits={() => setUnits((u) => (u === 'imperial' ? 'metric' : 'imperial'))}
        onResetOverview={handleResetOverview}
        onOpenAnalytics={() => setIsAnalyticsOpen(true)}
        onOpenGallery={() => setIsGalleryOpen(true)}
        onUploadFiles={handleUploadFiles}
      />

      {indexLoading ? (
        <div className="app-loading-state">
          <div className="loading-spinner" />
          <p>Loading Ski Trax GPS Telemetry Dataset...</p>
        </div>
      ) : indexError ? (
        <div className="app-loading-state error">
          <h3>Failed to load dataset</h3>
          <p>{indexError}</p>
          <p className="modal-subtitle">Run <code>npm run build:data</code> to generate tracks-index.json.</p>
        </div>
      ) : (
        <div className="main-workspace">
          <FilterSidebar
            allTracks={effectiveTracks.filter((t) => !filters.deduplicate || !t.isDuplicate)}
            filteredTracks={filteredTracks}
            clusters={clusters}
            filters={filters}
            onChangeFilters={updateFilters}
            onResetFilters={resetFilters}
            selectedResortId={selectedResortId}
            selectedTrackId={selectedTrackId}
            onSelectResort={handleSelectResort}
            onSelectTrack={handleSelectTrack}
            units={units}
          />

          <div className="map-and-drawer-column">
            {mapViewMode === 'alpine' ? (
              <Alpine3DCanvas
                {...sharedMapProps}
                hoveredPoint={hoveredPoint}
                playback={playback}
                fogLevel={fogLevel}
                onChangeFogLevel={setFogLevel}
              />
            ) : mapViewMode === '3d' ? (
              <Map3DCanvas
                {...sharedMapProps}
                hoveredPoint={hoveredPoint}
                playback={playback}
                fogLevel={fogLevel}
                onChangeFogLevel={setFogLevel}
              />
            ) : (
              <MapCanvas {...sharedMapProps} />
            )}

            <ElevationProfile
              selectedTrack={selectedTrack}
              selectedResort={selectedResort}
              selectedRunNumber={selectedRunNumber}
              onSelectTrack={handleSelectTrack}
              onSelectRun={setSelectedRunNumber}
              onStartRunPov={handleStartRunPov}
              onHoverPoint={setHoveredPoint}
              playback={playback}
              useUnfiltered={filters.useUnfiltered}
              units={units}
            />
          </div>
        </div>
      )}

      <AnalyticsModal
        isOpen={isAnalyticsOpen}
        onClose={() => setIsAnalyticsOpen(false)}
        tracks={filteredTracks}
        useUnfiltered={filters.useUnfiltered}
        units={units}
        onJumpToResort={handleSelectResort}
        onJumpToRun={handleJumpToRun}
      />

      <ReferenceGalleryModal
        isOpen={isGalleryOpen}
        onClose={() => setIsGalleryOpen(false)}
        onJumpToResort={handleJumpToResortByName}
      />

      {isDraggingOver && (
        <div className="dropzone-overlay">
          <div className="dropzone-box">
            <h3>Drop GPX Files to Plot on Map</h3>
            <p>Supports Ski Tracks, Slopes, Strava, Garmin, and standard GPX 1.1 files</p>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast-banner ${toast.isError ? 'error' : ''}`}>{toast.text}</div>
      )}
    </div>
  );
};
