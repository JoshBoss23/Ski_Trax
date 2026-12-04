import React from 'react';
import {
  ColorMode,
  FogLevel,
  MapLayerId,
  MapViewMode,
  UnitSystem
} from '../types/gpx';
import { SESSION_PALETTE } from '../utils/resorts';
import { PovCameraMode } from '../utils/povReplay';
import { AlpineLightingPresetId } from '../utils/alpineSceneBuilder';
import { ALPINE_FOREST_DENSITY_PRESETS, AlpineForestDensity } from '../utils/alpineTerrain';

interface MapOverlayControlsProps {
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
  colorMode: ColorMode;
  onChangeColorMode: (mode: ColorMode) => void;
  mapLayer: MapLayerId;
  onChangeMapLayer: (layer: MapLayerId) => void;
  showPisteOverlay: boolean;
  onTogglePisteOverlay: () => void;
  hideChairlifts: boolean;
  onToggleChairlifts: () => void;
  units: UnitSystem;
  isLoadingGeometry?: boolean;
  terrainExaggeration?: number;
  onChangeTerrainExaggeration?: (val: number) => void;
  onSetCameraPreset?: (preset: 'tilt' | 'top' | 'north') => void;
  cameraMode?: PovCameraMode;
  canStartPov?: boolean;
  onStartPovReplay?: () => void;
  alpineLighting?: AlpineLightingPresetId;
  onChangeAlpineLighting?: (preset: AlpineLightingPresetId) => void;
  showFlurries?: boolean;
  onToggleFlurries?: () => void;
  showLabels?: boolean;
  onToggleLabels?: () => void;
  forestDensity?: AlpineForestDensity;
  onCycleForestDensity?: () => void;
  fogLevel?: FogLevel;
  onChangeFogLevel?: (level: FogLevel) => void;
}

export const MapOverlayControls: React.FC<MapOverlayControlsProps> = ({
  mapViewMode,
  onChangeMapViewMode,
  colorMode,
  onChangeColorMode,
  mapLayer,
  onChangeMapLayer,
  showPisteOverlay,
  onTogglePisteOverlay,
  hideChairlifts,
  onToggleChairlifts,
  units,
  isLoadingGeometry = false,
  terrainExaggeration,
  onChangeTerrainExaggeration,
  onSetCameraPreset,
  cameraMode = 'free',
  canStartPov = false,
  onStartPovReplay,
  alpineLighting = 'tactical',
  onChangeAlpineLighting,
  showFlurries = true,
  onToggleFlurries,
  showLabels = true,
  onToggleLabels,
  forestDensity = 'dense',
  onCycleForestDensity,
  fogLevel = 'light',
  onChangeFogLevel
}) => {
  const isAlpine = mapViewMode === 'alpine';
  const is3D = mapViewMode === '3d' || mapViewMode === 'alpine';

  return (
    <>
      <div className="map-overlay-top-left">
        <div className="map-control-pill view-mode-pill">
          <button
            className={`pill-btn ${mapViewMode === '2d' ? 'active' : ''}`}
            onClick={() => onChangeMapViewMode('2d')}
            title="Fast 2D Leaflet Canvas Map"
          >
            2D Map
          </button>
          <button
            className={`pill-btn ${mapViewMode === '3d' ? 'active' : ''}`}
            onClick={() => onChangeMapViewMode('3d')}
            title="Interactive 3D Satellite Terrain (MapLibre GL + DEM Elevation)"
          >
            3D Satellite
          </button>
          <button
            className={`pill-btn ${mapViewMode === 'alpine' ? 'active' : ''}`}
            onClick={() => onChangeMapViewMode('alpine')}
            title="Realistic Three.js Tactical Alpine 3D (Snow, Conifers, Chairlifts & POV)"
          >
            3D Alpine
          </button>
        </div>

        <div className="map-control-pill">
          <span className="control-label">PATH COLOR:</span>
          <button
            className={`pill-btn ${colorMode === 'speed-whistler' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('speed-whistler')}
            title="Cool Blue -> Cyan -> Green -> Yellow -> Red speed heatmap"
          >
            Speed (Cool)
          </button>
          <button
            className={`pill-btn ${colorMode === 'speed-parkcity' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('speed-parkcity')}
            title="Warm Purple -> Red -> Orange -> Yellow -> Green speed heatmap"
          >
            Speed (Warm)
          </button>
          <button
            className={`pill-btn ${colorMode === 'elevation' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('elevation')}
            title="Color GPS paths by mountain elevation from base to summit"
          >
            Altitude
          </button>
          <button
            className={`pill-btn ${colorMode === 'activity' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('activity')}
            title="Highlight downhill ski runs vs dashed chairlift rides"
          >
            Runs vs Lifts
          </button>
          <button
            className={`pill-btn ${colorMode === 'session' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('session')}
            title="Assign a distinct color to each ski day/session"
          >
            By Day
          </button>
        </div>

        <button
          className={`map-toggle-chip ${!hideChairlifts ? 'active' : ''}`}
          onClick={onToggleChairlifts}
          title="Toggle visibility of uphill chairlift segments"
        >
          {hideChairlifts ? 'Chairlifts: Hidden' : 'Chairlifts: Visible'}
        </button>

        {isLoadingGeometry && (
          <div className="map-loading-chip">Loading GPS tracks...</div>
        )}
      </div>

      <div className="map-overlay-top-right">
        {isAlpine && onChangeAlpineLighting && (
          <div className="map-control-pill">
            <span className="control-label">STYLE:</span>
            <button
              className={`pill-btn ${alpineLighting === 'tactical' ? 'active' : ''}`}
              onClick={() => onChangeAlpineLighting('tactical')}
              title="Crisp Tactical Winter Sun + Topo Contours"
            >
              Tactical
            </button>
            <button
              className={`pill-btn ${alpineLighting === 'tac-gold' ? 'active' : ''}`}
              onClick={() => onChangeAlpineLighting('tac-gold')}
              title="Golden Hour Alpenglow + Tactical Contours"
            >
              Tac-Gold
            </button>
          </div>
        )}

        {isAlpine && onToggleFlurries && (
          <button
            className={`map-toggle-chip ${showFlurries ? 'active-piste' : ''}`}
            onClick={onToggleFlurries}
            title="Toggle snow flurries"
          >
            Flurries: {showFlurries ? 'ON' : 'OFF'}
          </button>
        )}

        {isAlpine && onToggleLabels && (
          <button
            className={`map-toggle-chip ${showLabels ? 'active-piste' : ''}`}
            onClick={onToggleLabels}
            title="Toggle Tactical summit, lift, and trail callouts"
          >
            Labels: {showLabels ? 'ON' : 'OFF'}
          </button>
        )}

        {isAlpine && onCycleForestDensity && (
          <button
            className="map-toggle-chip active-piste"
            onClick={onCycleForestDensity}
            title="Cycle 3D forest tree density: Std / Dense / Ultra / Max"
          >
            Trees: {ALPINE_FOREST_DENSITY_PRESETS[forestDensity].shortLabel}
          </button>
        )}

        {is3D && onChangeFogLevel && (
          <div className="map-control-pill" title="Adjust 3D atmospheric distance fog">
            <span className="control-label">FOG:</span>
            {(['off', 'light', 'medium', 'heavy'] as const).map((lvl) => (
              <button
                key={lvl}
                className={`pill-btn ${fogLevel === lvl ? 'active' : ''}`}
                onClick={() => onChangeFogLevel(lvl)}
                title={`Set 3D distance fog to ${lvl}`}
              >
                {lvl === 'off' ? 'Off' : lvl === 'light' ? 'Light' : lvl === 'medium' ? 'Med' : 'Heavy'}
              </button>
            ))}
          </div>
        )}

        {!isAlpine && (
          <>
            <div className="map-control-pill">
              <span className="control-label">BASE MAP:</span>
              <button
                className={`pill-btn ${mapLayer === 'satellite-hybrid' ? 'active' : ''}`}
                onClick={() => onChangeMapLayer('satellite-hybrid')}
              >
                Satellite
              </button>
              <button
                className={`pill-btn ${mapLayer === 'topo-terrain' ? 'active' : ''}`}
                onClick={() => onChangeMapLayer('topo-terrain')}
              >
                Topo
              </button>
              <button
                className={`pill-btn ${mapLayer === 'light-piste' ? 'active' : ''}`}
                onClick={() => onChangeMapLayer('light-piste')}
              >
                Clean
              </button>
              <button
                className={`pill-btn ${mapLayer === 'dark-alpine' ? 'active' : ''}`}
                onClick={() => onChangeMapLayer('dark-alpine')}
              >
                Dark
              </button>
            </div>

            <button
              className={`map-toggle-chip ${showPisteOverlay ? 'active-piste' : ''}`}
              onClick={onTogglePisteOverlay}
              title="Overlay OpenSnowMap official ski trail difficulties and chairlift lines"
            >
              Ski Trails: {showPisteOverlay ? 'ON' : 'OFF'}
            </button>
          </>
        )}

        {is3D && onChangeTerrainExaggeration && onSetCameraPreset && (
          <div className="map-control-pill">
            <span className="control-label">3D:</span>
            {[1.0, 1.35, 1.8].map((ex) => (
              <button
                key={ex}
                className={`pill-btn ${terrainExaggeration === ex ? 'active' : ''}`}
                onClick={() => onChangeTerrainExaggeration(ex)}
                title={`Set 3D terrain vertical exaggeration to ${ex}x`}
              >
                {ex}×
              </button>
            ))}
            <span className="pill-divider" />
            <button
              className="pill-btn"
              onClick={() => onSetCameraPreset('tilt')}
              title="Tilt camera to 60° 3D alpine angle"
            >
              Tilt 60°
            </button>
            <button
              className="pill-btn"
              onClick={() => onSetCameraPreset('top')}
              title="Switch to top-down 0° angle"
            >
              Top
            </button>
            <button
              className="pill-btn"
              onClick={() => onSetCameraPreset('north')}
              title="Reset bearing to North"
            >
              N↑
            </button>
            {onStartPovReplay && canStartPov && (
              <>
                <span className="pill-divider" />
                <button
                  className={`pill-btn pov-launch-pill ${cameraMode !== 'free' ? 'active' : ''}`}
                  onClick={onStartPovReplay}
                  title={
                    cameraMode !== 'free'
                      ? 'Exit 3D POV Replay (Esc)'
                      : 'Launch First-Person 3D POV Replay'
                  }
                >
                  {cameraMode !== 'free' ? '● POV Live' : '🎥 3D POV'}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Floating Legend (hidden during active 3D POV HUD to prevent bottom-center overlap) */}
      {cameraMode === 'free' && (
      <div className="map-legend-box">
        {colorMode === 'speed-whistler' && (
          <div className="legend-row">
            <span className="legend-title">Speed ({units === 'imperial' ? 'mph' : 'km/h'}):</span>
            <span className="legend-stop"><i style={{ background: '#1d4ed8' }} /> Slow</span>
            <span className="legend-stop"><i style={{ background: '#06b6d4' }} /> {units === 'imperial' ? '15' : '25'}</span>
            <span className="legend-stop"><i style={{ background: '#10b981' }} /> {units === 'imperial' ? '25' : '40'}</span>
            <span className="legend-stop"><i style={{ background: '#eab308' }} /> {units === 'imperial' ? '38' : '60'}</span>
            <span className="legend-stop"><i style={{ background: '#f97316' }} /> {units === 'imperial' ? '45' : '72'}</span>
            <span className="legend-stop"><i style={{ background: '#ef4444' }} /> Max</span>
          </div>
        )}
        {colorMode === 'speed-parkcity' && (
          <div className="legend-row">
            <span className="legend-title">Speed ({units === 'imperial' ? 'mph' : 'km/h'}):</span>
            <span className="legend-stop"><i style={{ background: '#9333ea' }} /> Lift/Slow</span>
            <span className="legend-stop"><i style={{ background: '#e11d48' }} /> {units === 'imperial' ? '12' : '20'}</span>
            <span className="legend-stop"><i style={{ background: '#f97316' }} /> {units === 'imperial' ? '20' : '32'}</span>
            <span className="legend-stop"><i style={{ background: '#facc15' }} /> {units === 'imperial' ? '28' : '45'}</span>
            <span className="legend-stop"><i style={{ background: '#22c55e' }} /> {units === 'imperial' ? '38+' : '60+'}</span>
          </div>
        )}
        {colorMode === 'elevation' && (
          <div className="legend-row">
            <span className="legend-title">Altitude:</span>
            <span className="legend-stop"><i style={{ background: '#10b981' }} /> Base</span>
            <span className="legend-stop"><i style={{ background: '#06b6d4' }} /> Lower</span>
            <span className="legend-stop"><i style={{ background: '#3b82f6' }} /> Mid</span>
            <span className="legend-stop"><i style={{ background: '#8b5cf6' }} /> Upper</span>
            <span className="legend-stop"><i style={{ background: '#f43f5e' }} /> Summit</span>
          </div>
        )}
        {colorMode === 'activity' && (
          <div className="legend-row">
            <span className="legend-title">Segment Type:</span>
            <span className="legend-stop"><i style={{ background: '#38bdf8' }} /> Downhill Ski Run</span>
            <span className="legend-stop"><i style={{ background: '#94a3b8' }} /> Chairlift / Gondola</span>
          </div>
        )}
        {colorMode === 'session' && (
          <div className="legend-row">
            <span className="legend-title">Sessions:</span>
            {SESSION_PALETTE.slice(0, 6).map((c, idx) => (
              <span key={c} className="legend-stop">
                <i style={{ background: c }} /> Day {idx + 1}
              </span>
            ))}
          </div>
        )}
      </div>
      )}
    </>
  );
};
