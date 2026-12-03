import React, { useMemo, useState } from 'react';
import { DifficultySource, SkiRunDifficulty, SkiRunSegment, UnitSystem } from '../types/gpx';
import {
  formatAltitude,
  formatDistance,
  formatDuration,
  formatSpeed,
  gradePctToDegrees
} from '../utils/resorts';

interface RunBreakdownTableProps {
  runs: SkiRunSegment[];
  selectedRunNumber: number | null;
  onSelectRun: (runNumber: number | null) => void;
  onStartRunPov?: (runNumber: number) => void;
  units: UnitSystem;
}

type RunSortKey =
  | 'runNumber'
  | 'verticalDropM'
  | 'distanceKm'
  | 'topSpeedKmh'
  | 'avgSpeedKmh'
  | 'maxGradePct'
  | 'durationSec';

const DIFFICULTY_META: Record<SkiRunDifficulty, { label: string; symbol: string; cls: string }> = {
  green: { label: 'Green', symbol: '●', cls: 'diff-green' },
  blue: { label: 'Blue', symbol: '■', cls: 'diff-blue' },
  black: { label: 'Black', symbol: '◆', cls: 'diff-black' },
  'double-black': { label: '2× Black', symbol: '◆◆', cls: 'diff-double-black' }
};

const SOURCE_LABEL: Record<DifficultySource, string> = {
  official: 'Official Resort Rating (OSM)',
  'official-glade': 'Official Trail + Off-Piste Glades Adjustment',
  calculated: 'NSAA Sustained Pitch Estimate'
};

export const RunBreakdownTable: React.FC<RunBreakdownTableProps> = ({
  runs,
  selectedRunNumber,
  onSelectRun,
  onStartRunPov,
  units
}) => {
  const [sortKey, setSortKey] = useState<RunSortKey>('runNumber');
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const sortedRuns = useMemo(() => {
    const copy = [...runs];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      return sortAsc ? av - bv : bv - av;
    });
    return copy;
  }, [runs, sortKey, sortAsc]);

  const handleSort = (key: RunSortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'runNumber');
    }
  };

  if (runs.length === 0) {
    return (
      <div className="run-table-empty">
        No individual downhill runs exceeded the 35m vertical threshold for this session.
      </div>
    );
  }

  const arrow = (key: RunSortKey) => (sortKey === key ? (sortAsc ? ' ▲' : ' ▼') : '');

  return (
    <div className="run-table-container">
      <div className="run-table-toolbar">
        <span className="run-table-hint">
          Click any run row to isolate & zoom on the 2D/3D map. Ratings match official OSM resort trails when mapped (with glades & NSAA pitch fallback).
        </span>
        {selectedRunNumber !== null && (
          <button className="btn-clear-run" onClick={() => onSelectRun(null)}>
            Show Full Session ({runs.length} runs)
          </button>
        )}
      </div>

      <div className="run-table-scroll">
        <table className="run-table">
          <thead>
            <tr>
              <th onClick={() => handleSort('runNumber')}>Run{arrow('runNumber')}</th>
              <th>Start</th>
              <th>Trail / Zone</th>
              <th>Rating</th>
              <th onClick={() => handleSort('verticalDropM')}>Vertical{arrow('verticalDropM')}</th>
              <th onClick={() => handleSort('distanceKm')}>Distance{arrow('distanceKm')}</th>
              <th onClick={() => handleSort('topSpeedKmh')}>Top Speed{arrow('topSpeedKmh')}</th>
              <th onClick={() => handleSort('avgSpeedKmh')}>Avg Speed{arrow('avgSpeedKmh')}</th>
              <th onClick={() => handleSort('maxGradePct')}>Avg / Max Pitch{arrow('maxGradePct')}</th>
              <th onClick={() => handleSort('durationSec')}>Duration{arrow('durationSec')}</th>
              {onStartRunPov && <th>3D POV</th>}
            </tr>
          </thead>
          <tbody>
            {sortedRuns.map((run) => {
              const isSelected = selectedRunNumber === run.runNumber;
              const diff = DIFFICULTY_META[run.difficulty];
              const sourceText = SOURCE_LABEL[run.difficultySource || 'calculated'];
              const trailText =
                run.trailNames && run.trailNames.length > 0
                  ? run.trailNames.join(' → ')
                  : run.isGlade
                  ? 'Off-Piste / Unmapped Trees'
                  : '—';

              return (
                <tr
                  key={run.runNumber}
                  className={isSelected ? 'selected' : ''}
                  onClick={() => onSelectRun(isSelected ? null : run.runNumber)}
                >
                  <td className="run-num-cell">
                    <strong>Run {run.runNumber}</strong>
                  </td>
                  <td>{run.startClockTime}</td>
                  <td className="trail-cell" title={trailText}>
                    <span className="trail-name-text">{trailText}</span>
                    {run.isGlade && (
                      <span
                        className="glade-pill"
                        title={
                          run.offPistePct !== undefined
                            ? `${run.offPistePct}% of run off mapped pistes / glades`
                            : 'Includes glades / freeride terrain'
                        }
                      >
                        Glades
                      </span>
                    )}
                  </td>
                  <td>
                    <span className={`diff-pill ${diff.cls}`} title={sourceText}>
                      <span>{diff.symbol}</span> {diff.label}
                      <span className="diff-src-tag">
                        {run.difficultySource === 'official'
                          ? 'OSM'
                          : run.difficultySource === 'official-glade'
                          ? 'OSM+'
                          : 'Est'}
                      </span>
                    </span>
                  </td>
                  <td className="text-emerald num-cell">
                    {formatAltitude(run.verticalDropM, units)}
                  </td>
                  <td className="text-cyan num-cell">
                    {formatDistance(run.distanceKm, units, 2)}
                  </td>
                  <td className="text-amber num-cell">
                    <strong>{formatSpeed(run.topSpeedKmh, units, 1)}</strong>
                  </td>
                  <td className="num-cell">{formatSpeed(run.avgSpeedKmh, units, 1)}</td>
                  <td className="num-cell">
                    {run.avgGradePct.toFixed(0)}% / {run.maxGradePct.toFixed(0)}% ({gradePctToDegrees(run.maxGradePct)}°)
                  </td>
                  <td className="num-cell">{formatDuration(run.durationSec)}</td>
                  {onStartRunPov && (
                    <td>
                      <button
                        className="btn-run-pov"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartRunPov(run.runNumber);
                        }}
                        title={`Launch 3D POV replay of Run ${run.runNumber}`}
                      >
                        ▶ POV
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
