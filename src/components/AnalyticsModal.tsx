import React, { useEffect, useMemo, useState } from 'react';
import { SkiRunDifficulty, SkiRunSegment, SkiTrackDataset, UnitSystem } from '../types/gpx';
import {
  formatAltitude,
  formatDistance,
  formatDuration,
  formatSpeed,
  gradePctToDegrees
} from '../utils/resorts';

interface AnalyticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  tracks: SkiTrackDataset[];
  useUnfiltered: boolean;
  units: UnitSystem;
  onJumpToResort: (resortId: string) => void;
  onJumpToRun: (resortId: string, trackId: string, runNumber: number) => void;
}

type SeasonMetric = 'vertical' | 'days' | 'runs' | 'distance' | 'topSpeed';
type RecordTab = 'speed' | 'vertical' | 'steep';

interface FlatRunRecord {
  track: SkiTrackDataset;
  run: SkiRunSegment;
}

export const AnalyticsModal: React.FC<AnalyticsModalProps> = ({
  isOpen,
  onClose,
  tracks,
  useUnfiltered,
  units,
  onJumpToResort,
  onJumpToRun
}) => {
  const [seasonMetric, setSeasonMetric] = useState<SeasonMetric>('vertical');
  const [recordTab, setRecordTab] = useState<RecordTab>('speed');

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const analytics = useMemo(() => {
    const uniqueDays = new Set<string>();
    const uniqueResorts = new Set<string>();
    let totalVerticalM = 0;
    let totalSkiDistKm = 0;
    let totalDistKm = 0;
    let totalRuns = 0;
    let topSpeedKmh = 0;
    let maxAltitudeM = 0;

    const seasonMap = new Map<
      string,
      {
        season: string;
        days: Set<string>;
        sessions: number;
        runs: number;
        verticalM: number;
        skiDistKm: number;
        topSpeedKmh: number;
      }
    >();

    const resortMap = new Map<
      string,
      {
        resortId: string;
        resortName: string;
        resortState: string;
        days: Set<string>;
        verticalM: number;
        runs: number;
        topSpeedKmh: number;
      }
    >();

    const diffCounts: Record<SkiRunDifficulty, number> = {
      green: 0,
      blue: 0,
      black: 0,
      'double-black': 0
    };
    let officialRunsCount = 0;
    let gladeRunsCount = 0;
    let calculatedRunsCount = 0;

    const allRunRecords: FlatRunRecord[] = [];
    let szSlowSum = 0;
    let szCruiseSum = 0;
    let szFastSum = 0;
    let szChargeSum = 0;
    let szWeightSum = 0;

    for (const t of tracks) {
      uniqueDays.add(t.date);
      uniqueResorts.add(t.resortId);
      totalVerticalM += t.verticalDropM;
      totalSkiDistKm += t.skiDistanceKm;
      totalDistKm += t.totalDistanceKm;
      totalRuns += t.runCount;
      if (t.topSpeedKmh > topSpeedKmh) topSpeedKmh = t.topSpeedKmh;
      if (t.maxAltitudeM > maxAltitudeM) maxAltitudeM = t.maxAltitudeM;

      // Season aggregation
      const sEntry = seasonMap.get(t.season) || {
        season: t.season,
        days: new Set<string>(),
        sessions: 0,
        runs: 0,
        verticalM: 0,
        skiDistKm: 0,
        topSpeedKmh: 0
      };
      sEntry.days.add(t.date);
      sEntry.sessions += 1;
      sEntry.runs += t.runCount;
      sEntry.verticalM += t.verticalDropM;
      sEntry.skiDistKm += t.skiDistanceKm;
      if (t.topSpeedKmh > sEntry.topSpeedKmh) sEntry.topSpeedKmh = t.topSpeedKmh;
      seasonMap.set(t.season, sEntry);

      // Resort aggregation
      const rEntry = resortMap.get(t.resortId) || {
        resortId: t.resortId,
        resortName: t.resortName,
        resortState: t.resortState,
        days: new Set<string>(),
        verticalM: 0,
        runs: 0,
        topSpeedKmh: 0
      };
      rEntry.days.add(t.date);
      rEntry.verticalM += t.verticalDropM;
      rEntry.runs += t.runCount;
      if (t.topSpeedKmh > rEntry.topSpeedKmh) rEntry.topSpeedKmh = t.topSpeedKmh;
      resortMap.set(t.resortId, rEntry);

      // Runs & difficulty distribution
      for (const run of t.runs || []) {
        diffCounts[run.difficulty]++;
        if (run.difficultySource === 'official') officialRunsCount++;
        else if (run.difficultySource === 'official-glade') gladeRunsCount++;
        else calculatedRunsCount++;
        allRunRecords.push({ track: t, run });
      }

      // Weighted speed zones
      const w = Math.max(1, t.movingTimeSec);
      const sz = t.speedZones || { slow: 25, cruise: 35, fast: 25, charge: 15 };
      szSlowSum += sz.slow * w;
      szCruiseSum += sz.cruise * w;
      szFastSum += sz.fast * w;
      szChargeSum += sz.charge * w;
      szWeightSum += w;
    }

    const seasons = Array.from(seasonMap.values())
      .map((s) => ({
        season: s.season,
        days: s.days.size,
        sessions: s.sessions,
        runs: s.runs,
        verticalM: s.verticalM,
        skiDistKm: s.skiDistKm,
        topSpeedKmh: s.topSpeedKmh
      }))
      .sort((a, b) => a.season.localeCompare(b.season));

    const resorts = Array.from(resortMap.values())
      .map((r) => ({
        resortId: r.resortId,
        resortName: r.resortName,
        resortState: r.resortState,
        days: r.days.size,
        verticalM: r.verticalM,
        runs: r.runs,
        topSpeedKmh: r.topSpeedKmh
      }))
      .sort((a, b) => b.verticalM - a.verticalM)
      .slice(0, 10);

    const fastestRuns = [...allRunRecords]
      .sort((a, b) => b.run.topSpeedKmh - a.run.topSpeedKmh)
      .slice(0, 10);

    const biggestVertRuns = [...allRunRecords]
      .sort((a, b) => b.run.verticalDropM - a.run.verticalDropM)
      .slice(0, 10);

    const steepestRuns = [...allRunRecords]
      .sort((a, b) => b.run.maxGradePct - a.run.maxGradePct)
      .slice(0, 10);

    const totalCategorizedRuns = Math.max(
      1,
      diffCounts.green + diffCounts.blue + diffCounts.black + diffCounts['double-black']
    );

    const speedZoneSummary =
      szWeightSum > 0
        ? {
            slow: Math.round(szSlowSum / szWeightSum),
            cruise: Math.round(szCruiseSum / szWeightSum),
            fast: Math.round(szFastSum / szWeightSum),
            charge: Math.round(szChargeSum / szWeightSum)
          }
        : { slow: 25, cruise: 35, fast: 25, charge: 15 };

    return {
      uniqueDays: uniqueDays.size,
      sessions: tracks.length,
      resortsVisited: uniqueResorts.size,
      totalVerticalM,
      totalSkiDistKm,
      totalDistKm,
      totalRuns,
      topSpeedKmh,
      maxAltitudeM,
      seasons,
      resorts,
      fastestRuns,
      biggestVertRuns,
      steepestRuns,
      diffCounts,
      officialRunsCount,
      gladeRunsCount,
      calculatedRunsCount,
      totalCategorizedRuns,
      speedZoneSummary
    };
  }, [tracks]);

  if (!isOpen) return null;

  const getSeasonVal = (s: (typeof analytics.seasons)[number]) => {
    switch (seasonMetric) {
      case 'days':
        return s.days;
      case 'runs':
        return s.runs;
      case 'distance':
        return s.skiDistKm;
      case 'topSpeed':
        return s.topSpeedKmh;
      case 'vertical':
      default:
        return s.verticalM;
    }
  };

  const formatSeasonVal = (s: (typeof analytics.seasons)[number]) => {
    switch (seasonMetric) {
      case 'days':
        return `${s.days}d`;
      case 'runs':
        return `${s.runs}`;
      case 'distance':
        return formatDistance(s.skiDistKm, units, 0);
      case 'topSpeed':
        return formatSpeed(s.topSpeedKmh, units, 1);
      case 'vertical':
      default:
        return formatAltitude(s.verticalM, units);
    }
  };

  const maxSeasonVal = Math.max(1, ...analytics.seasons.map(getSeasonVal));
  const maxResortVert = Math.max(1, ...analytics.resorts.map((r) => r.verticalM));

  const activeRecords =
    recordTab === 'speed'
      ? analytics.fastestRuns
      : recordTab === 'vertical'
      ? analytics.biggestVertRuns
      : analytics.steepestRuns;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window analytics-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>
              Career & Season Analytics{' '}
              {useUnfiltered && <span className="td-raw-pill">RAW UNFILTERED MODE</span>}
            </h3>
            <p className="modal-subtitle">
              Computed live across {tracks.length} filtered sessions ({analytics.uniqueDays} unique ski days,{' '}
              {analytics.totalRuns.toLocaleString()} downhill runs)
            </p>
          </div>
          <button className="btn-close-modal" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="analytics-body">
          {/* Career KPI Grid */}
          <div className="analytics-kpi-grid">
            <div className="akpi-card">
              <span className="akpi-label">UNIQUE SKI DAYS</span>
              <strong className="akpi-val">{analytics.uniqueDays}</strong>
              <span className="akpi-sub">
                {analytics.sessions} sessions • {analytics.resortsVisited} resorts
              </span>
            </div>
            <div className="akpi-card">
              <span className="akpi-label">DOWNHILL RUNS</span>
              <strong className="akpi-val text-cyan">{analytics.totalRuns.toLocaleString()}</strong>
              <span className="akpi-sub">
                {(analytics.totalRuns / Math.max(1, analytics.uniqueDays)).toFixed(1)} avg runs / day
              </span>
            </div>
            <div className="akpi-card">
              <span className="akpi-label">TOTAL VERTICAL DROP</span>
              <strong className="akpi-val text-emerald">
                {formatAltitude(analytics.totalVerticalM, units)}
              </strong>
              <span className="akpi-sub">
                {formatAltitude(analytics.totalVerticalM / Math.max(1, analytics.uniqueDays), units)} / day
              </span>
            </div>
            <div className="akpi-card">
              <span className="akpi-label">DOWNHILL SKI DISTANCE</span>
              <strong className="akpi-val text-cyan">
                {formatDistance(analytics.totalSkiDistKm, units, 0)}
              </strong>
              <span className="akpi-sub">
                {formatDistance(analytics.totalDistKm, units, 0)} incl. chairlifts
              </span>
            </div>
            <div className="akpi-card">
              <span className="akpi-label">ALL-TIME TOP SPEED</span>
              <strong className="akpi-val text-amber">
                {formatSpeed(analytics.topSpeedKmh, units, 1)}
              </strong>
              <span className="akpi-sub">Slope-verified downhill peak</span>
            </div>
            <div className="akpi-card">
              <span className="akpi-label">PEAK SUMMIT ALTITUDE</span>
              <strong className="akpi-val text-purple">
                {formatAltitude(analytics.maxAltitudeM, units)}
              </strong>
              <span className="akpi-sub">Highest point reached</span>
            </div>
          </div>

          <div className="analytics-two-col">
            {/* Season-over-Season Chart */}
            <div className="analytics-panel">
              <div className="ap-header">
                <h4>Season-over-Season Progression</h4>
                <div className="ap-metric-pills">
                  {(
                    [
                      ['vertical', 'Vertical'],
                      ['days', 'Days'],
                      ['runs', 'Runs'],
                      ['distance', 'Distance'],
                      ['topSpeed', 'Top Speed']
                    ] as Array<[SeasonMetric, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      className={`pill-btn ${seasonMetric === key ? 'active' : ''}`}
                      onClick={() => setSeasonMetric(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="season-bars-chart">
                {analytics.seasons.map((s) => {
                  const pct = Math.max(8, (getSeasonVal(s) / maxSeasonVal) * 100);
                  return (
                    <div key={s.season} className="season-bar-col">
                      <div className="sbc-value">{formatSeasonVal(s)}</div>
                      <div className="sbc-track">
                        <div className="sbc-fill" style={{ height: `${pct}%` }} />
                      </div>
                      <div className="sbc-label">{s.season}</div>
                      <div className="sbc-sub">
                        {s.days}d • {s.runs} runs
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Slope Difficulty & Speed Style Distribution */}
              <div className="style-breakdown-row">
                <div className="style-block">
                  <div className="sz-title">
                    SLOPE RATINGS ({analytics.officialRunsCount} OFFICIAL • {analytics.gladeRunsCount} GLADES • {analytics.calculatedRunsCount} NSAA EST.)
                  </div>
                  <div className="sz-bar">
                    <div
                      style={{
                        width: `${(analytics.diffCounts.green / analytics.totalCategorizedRuns) * 100}%`,
                        background: '#22c55e'
                      }}
                    />
                    <div
                      style={{
                        width: `${(analytics.diffCounts.blue / analytics.totalCategorizedRuns) * 100}%`,
                        background: '#3b82f6'
                      }}
                    />
                    <div
                      style={{
                        width: `${(analytics.diffCounts.black / analytics.totalCategorizedRuns) * 100}%`,
                        background: '#94a3b8'
                      }}
                    />
                    <div
                      style={{
                        width: `${(analytics.diffCounts['double-black'] / analytics.totalCategorizedRuns) * 100}%`,
                        background: '#ef4444'
                      }}
                    />
                  </div>
                  <div className="sz-legend">
                    <span>
                      <i style={{ background: '#22c55e' }} /> Green {analytics.diffCounts.green}
                    </span>
                    <span>
                      <i style={{ background: '#3b82f6' }} /> Blue {analytics.diffCounts.blue}
                    </span>
                    <span>
                      <i style={{ background: '#94a3b8' }} /> Black {analytics.diffCounts.black}
                    </span>
                    <span>
                      <i style={{ background: '#ef4444' }} /> 2×Black {analytics.diffCounts['double-black']}
                    </span>
                  </div>
                </div>

                <div className="style-block">
                  <div className="sz-title">CAREER SPEED ZONES</div>
                  <div className="sz-bar">
                    <div style={{ width: `${analytics.speedZoneSummary.slow}%`, background: '#0284c7' }} />
                    <div style={{ width: `${analytics.speedZoneSummary.cruise}%`, background: '#10b981' }} />
                    <div style={{ width: `${analytics.speedZoneSummary.fast}%`, background: '#eab308' }} />
                    <div style={{ width: `${analytics.speedZoneSummary.charge}%`, background: '#ef4444' }} />
                  </div>
                  <div className="sz-legend">
                    <span>
                      <i style={{ background: '#0284c7' }} /> Tech {analytics.speedZoneSummary.slow}%
                    </span>
                    <span>
                      <i style={{ background: '#10b981' }} /> Cruise {analytics.speedZoneSummary.cruise}%
                    </span>
                    <span>
                      <i style={{ background: '#eab308' }} /> Fast {analytics.speedZoneSummary.fast}%
                    </span>
                    <span>
                      <i style={{ background: '#ef4444' }} /> Charge {analytics.speedZoneSummary.charge}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Resort Leaderboard */}
            <div className="analytics-panel">
              <div className="ap-header">
                <h4>Top Resorts by Vertical Drop</h4>
                <span className="ap-sub">Click a resort to inspect on map</span>
              </div>
              <div className="resort-leaderboard">
                {analytics.resorts.map((r, i) => (
                  <div
                    key={r.resortId}
                    className="lb-row"
                    onClick={() => {
                      onJumpToResort(r.resortId);
                      onClose();
                    }}
                  >
                    <div className="lb-row-top">
                      <span>
                        <b>#{i + 1}</b> {r.resortName}{' '}
                        {r.resortState && <span className="state-badge">{r.resortState}</span>}
                      </span>
                      <span className="lb-metrics">
                        <b className="text-emerald">{formatAltitude(r.verticalM, units)}</b> • {r.days}d •{' '}
                        {r.runs} runs
                      </span>
                    </div>
                    <div className="lb-bar-bg">
                      <div
                        className="lb-bar-fill"
                        style={{ width: `${Math.max(4, (r.verticalM / maxResortVert) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Personal Records Table */}
          <div className="analytics-panel">
            <div className="ap-header">
              <h4>Run Personal Records (Top 10)</h4>
              <div className="ap-metric-pills">
                <button
                  className={`pill-btn ${recordTab === 'speed' ? 'active' : ''}`}
                  onClick={() => setRecordTab('speed')}
                >
                  ⚡ Fastest Runs
                </button>
                <button
                  className={`pill-btn ${recordTab === 'vertical' ? 'active' : ''}`}
                  onClick={() => setRecordTab('vertical')}
                >
                  ⛰ Biggest Vertical
                </button>
                <button
                  className={`pill-btn ${recordTab === 'steep' ? 'active' : ''}`}
                  onClick={() => setRecordTab('steep')}
                >
                  📐 Steepest Pitch
                </button>
              </div>
            </div>

            <div className="records-table-wrap">
              <table className="run-table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Resort</th>
                    <th>Date / Run</th>
                    <th>Top Speed</th>
                    <th>Vertical</th>
                    <th>Distance</th>
                    <th>Max Pitch</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {activeRecords.map(({ track, run }, idx) => (
                    <tr
                      key={`${track.id}-${run.runNumber}`}
                      onClick={() => {
                        onJumpToRun(track.resortId, track.id, run.runNumber);
                        onClose();
                      }}
                    >
                      <td>
                        <strong>#{idx + 1}</strong>
                      </td>
                      <td>
                        {track.resortName}{' '}
                        {track.resortState && <span className="state-badge">{track.resortState}</span>}
                      </td>
                      <td>
                        {track.date} • Run {run.runNumber} ({run.startClockTime})
                        {run.trailNames && run.trailNames.length > 0 && (
                          <span className="record-trail-sub"> — {run.trailNames.join(' → ')}</span>
                        )}
                        {run.isGlade && <span className="glade-pill">Glades</span>}
                      </td>
                      <td className="text-amber num-cell">
                        <strong>{formatSpeed(run.topSpeedKmh, units, 1)}</strong>
                      </td>
                      <td className="text-emerald num-cell">
                        {formatAltitude(run.verticalDropM, units)}
                      </td>
                      <td className="text-cyan num-cell">
                        {formatDistance(run.distanceKm, units, 2)}
                      </td>
                      <td className="num-cell">
                        {run.maxGradePct.toFixed(0)}% ({gradePctToDegrees(run.maxGradePct)}°)
                      </td>
                      <td className="num-cell">{formatDuration(run.durationSec)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
