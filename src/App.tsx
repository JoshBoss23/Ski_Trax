import React, { useCallback, useMemo, useState } from 'react';
import {
  ColorMode,
  CompactPoint,
  FilterState,
  MapLayerId,
  SkiTrackDataset,
  UnitSystem
} from './types/gpx';
import { buildResortClusters } from './utils/resorts';
import { parseGpxXml } from './utils/gpxParser';
import { HeaderBar } from './components/HeaderBar';
import { FilterSidebar } from './components/FilterSidebar';
import { MapCanvas } from './components/MapCanvas';
import { ElevationProfile } from './components/ElevationProfile';
import { ReferenceGalleryModal } from './components/ReferenceGalleryModal';

const INITIAL_FILTERS: FilterState = {
  search: '',
  season: 'all',
  region: 'all',
  resortId: 'all',
  minTopSpeedKmh: 0,
  minDistanceKm: 0,
  deduplicate: true,
  hideChairlifts: false
};

export const App: React.FC = () => {
  const [tracks, setTracks] = useState<SkiTrackDataset[]>(() => window.PRELOADED_SKI_TRACKS || []);
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [selectedResortId, setSelectedResortId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [colorMode, setColorMode] = useState<ColorMode>('speed-whistler');
  const [mapLayer, setMapLayer] = useState<MapLayerId>('satellite-hybrid');
  const [showPisteOverlay, setShowPisteOverlay] = useState<boolean>(true);
  const [units, setUnits] = useState<UnitSystem>('imperial');
  const [hoveredPoint, setHoveredPoint] = useState<CompactPoint | null>(null);
  const [isGalleryOpen, setIsGalleryOpen] = useState<boolean>(false);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [uploadToast, setUploadToast] = useState<string | null>(null);

  const updateFilters = useCallback((partial: Partial<FilterState>) => {
    setFilters((prev) => ({ ...prev, ...partial }));
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(INITIAL_FILTERS);
  }, []);

  // Filter tracks based on current filter state
  const filteredTracks = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return tracks.filter((t) => {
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
  }, [tracks, filters]);

  // Group filtered tracks into Resort Location Clusters
  const clusters = useMemo(() => buildResortClusters(filteredTracks), [filteredTracks]);

  const selectedResort = useMemo(
    () => (selectedResortId ? clusters.find((c) => c.resortId === selectedResortId) || null : null),
    [clusters, selectedResortId]
  );

  const selectedTrack = useMemo(
    () => (selectedTrackId ? filteredTracks.find((t) => t.id === selectedTrackId) || null : null),
    [filteredTracks, selectedTrackId]
  );

  // Handle GPX file upload / drag-and-drop
  const handleUploadFiles = useCallback(async (fileList: FileList) => {
    const newTracks: SkiTrackDataset[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      if (!file.name.toLowerCase().endsWith('.gpx')) continue;
      const text = await file.text();
      const parsed = parseGpxXml(text, file.name, 'user-gpx');
      if (parsed) newTracks.push(parsed);
    }

    if (newTracks.length > 0) {
      setTracks((prev) => [...newTracks, ...prev]);
      const first = newTracks[0];
      setSelectedResortId(first.resortId);
      setSelectedTrackId(first.id);
      setUploadToast(`Imported ${newTracks.length} GPX file(s) — zoomed to ${first.resortName}`);
      setTimeout(() => setUploadToast(null), 4500);
    }
  }, []);

  const handleResetOverview = useCallback(() => {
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
        setSelectedTrackId(null);
        setSelectedResortId(target.resortId);
      }
    },
    [clusters]
  );

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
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
        onToggleUnits={() => setUnits((u) => (u === 'imperial' ? 'metric' : 'imperial'))}
        onResetOverview={handleResetOverview}
        onOpenGallery={() => setIsGalleryOpen(true)}
        onUploadFiles={handleUploadFiles}
      />

      <div className="main-workspace">
        <FilterSidebar
          allTracks={tracks.filter((t) => !filters.deduplicate || !t.isDuplicate)}
          filteredTracks={filteredTracks}
          clusters={clusters}
          filters={filters}
          onChangeFilters={updateFilters}
          onResetFilters={resetFilters}
          selectedResortId={selectedResortId}
          selectedTrackId={selectedTrackId}
          onSelectResort={setSelectedResortId}
          onSelectTrack={setSelectedTrackId}
          units={units}
        />

        <div className="map-and-drawer-column">
          <MapCanvas
            clusters={clusters}
            visibleTracks={filteredTracks}
            selectedResort={selectedResort}
            selectedTrack={selectedTrack}
            onSelectResort={setSelectedResortId}
            onSelectTrack={setSelectedTrackId}
            colorMode={colorMode}
            onChangeColorMode={setColorMode}
            mapLayer={mapLayer}
            onChangeMapLayer={setMapLayer}
            showPisteOverlay={showPisteOverlay}
            onTogglePisteOverlay={() => setShowPisteOverlay((v) => !v)}
            hideChairlifts={filters.hideChairlifts}
            onToggleChairlifts={() =>
              updateFilters({ hideChairlifts: !filters.hideChairlifts })
            }
            hoveredPoint={hoveredPoint}
            units={units}
          />

          <ElevationProfile
            selectedTrack={selectedTrack}
            selectedResort={selectedResort}
            onSelectTrack={setSelectedTrackId}
            onHoverPoint={setHoveredPoint}
            units={units}
          />
        </div>
      </div>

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

      {uploadToast && <div className="toast-banner">{uploadToast}</div>}
    </div>
  );
};
