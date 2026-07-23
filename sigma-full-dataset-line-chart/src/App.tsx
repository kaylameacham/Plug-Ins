import { useEffect, useMemo, useRef, useState } from 'react';
import {
  client,
  useConfig,
  useElementColumns,
  usePaginatedElementData,
} from '@sigmacomputing/plugin';
import Chart, { PALETTE } from './Chart';
import { buildSeries } from './series';

// ---------------------------------------------------------------------------
// Editor panel — the NORMAL Sigma element/column pickers.
//
// The plugin element runs its own query against the warehouse. Sigma streams
// it to us 25k rows at a time; `usePaginatedElementData` gives a `fetchMore()`
// that pulls each next chunk. We loop it until the data stops growing, so we
// render the FULL dataset — no REST API, no credentials.
// ---------------------------------------------------------------------------
client.config.configureEditorPanel([
  { name: 'source', type: 'element' },
  {
    name: 'x',
    type: 'column',
    source: 'source',
    allowMultiple: false,
    label: 'X — Timestamp',
  },
  {
    name: 'y',
    type: 'column',
    source: 'source',
    allowMultiple: true,
    allowedTypes: ['number', 'integer'],
    label: 'Y — Value(s)',
  },
  {
    name: 'tooltipCols',
    type: 'column',
    source: 'source',
    allowMultiple: true,
    label: 'Extra Tooltip Fields',
  },
  { name: 'title', type: 'text', label: 'Title' },
  { name: 'xAxisLabel', type: 'text', label: 'X Axis Label (blank = column name)' },
  { name: 'yAxisLabel', type: 'text', label: 'Y Axis Label (blank = column name)' },
  { name: 'syncGroup', type: 'text', label: 'Sync Group (match on paired charts)' },
  { name: 'showPoints', type: 'toggle', label: 'Show Points' },
  { name: 'loadAll', type: 'toggle', label: 'Load Full Dataset', defaultValue: true },
]);

const CHUNK = 25_000;
const MAX_CHUNKS = 400; // safety backstop (~10M rows)

export default function App() {
  const config = useConfig();
  const sourceId = config.source || '';
  const xCol = config.x || '';
  const yCols: string[] = Array.isArray(config.y) ? config.y : config.y ? [config.y] : [];
  const extraCols: string[] = Array.isArray(config.tooltipCols)
    ? config.tooltipCols
    : config.tooltipCols ? [config.tooltipCols] : [];
  const loadAll = config.loadAll !== false; // default on
  const isAuthor = client.sigmaEnv === 'author';

  const [data, fetchMore] = usePaginatedElementData(sourceId);
  const columns = useElementColumns(sourceId);

  // How many rows we currently hold.
  const rowCount = useMemo(() => {
    const first = Object.values(data || {})[0];
    return Array.isArray(first) ? first.length : 0;
  }, [data]);

  // --- Auto-paginate until the whole dataset is loaded --------------------
  const seenRef = useRef(0);
  const chunksRef = useRef(0);
  const [done, setDone] = useState(false);

  // Reset when the source element changes.
  useEffect(() => {
    seenRef.current = 0;
    chunksRef.current = 0;
    setDone(false);
  }, [sourceId]);

  useEffect(() => {
    if (!sourceId || !loadAll) return;
    if (rowCount === 0) return;
    if (rowCount <= seenRef.current) return; // no growth since last request → finished
    seenRef.current = rowCount;

    // A full-sized chunk means there may be more; a partial chunk is the end.
    const chunkFull = rowCount % CHUNK === 0;
    if (chunkFull && chunksRef.current < MAX_CHUNKS) {
      chunksRef.current += 1;
      setDone(false);
      fetchMore();
    } else {
      setDone(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowCount, sourceId, loadAll]);

  const loading = !!sourceId && loadAll && !done && rowCount > 0 && rowCount % CHUNK === 0;

  // --- Build chart series --------------------------------------------------
  const labels = useMemo(() => {
    const m: Record<string, string> = {};
    for (const id of Object.keys(columns || {})) m[id] = columns[id]?.name || id;
    return m;
  }, [columns]);

  const chart = useMemo(() => {
    if (!xCol || yCols.length === 0 || rowCount === 0) return null;
    const s = buildSeries(data, xCol, yCols, labels, extraCols);
    return {
      x: s.x,
      series: s.ys.map((y, i) => ({ label: y.label, values: y.values, color: PALETTE[i % PALETTE.length] })),
      extras: s.extras,
      total: s.total,
      used: s.used,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, xCol, yCols.join(','), extraCols.join(','), labels, rowCount]);

  // --- Render --------------------------------------------------------------
  const configured = sourceId && xCol && yCols.length > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%' }}>
      {isAuthor && configured && (
        <div style={bar}>
          <span>
            {rowCount.toLocaleString()} rows loaded
            {chart && chart.used !== chart.total ? ` · ${chart.used.toLocaleString()} plotted` : ''}
          </span>
          {loading && <span style={{ color: '#2563eb' }}>· loading more…</span>}
          {loadAll && done && <span style={{ color: '#16a34a' }}>· complete</span>}
          {!loadAll && rowCount % CHUNK === 0 && rowCount > 0 && (
            <button style={btn} onClick={() => { seenRef.current = 0; fetchMore(); }}>Load more</button>
          )}
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        {!configured && (
          <Overlay>Select an element, then a Timestamp column (X) and one or more Value columns (Y).</Overlay>
        )}
        {configured && !chart && loading && <Overlay>Loading data…</Overlay>}
        {configured && chart && chart.x.length === 0 && (
          <Overlay tone="error">No rows had a valid timestamp for the selected X column.</Overlay>
        )}
        {chart && chart.x.length > 0 && (
          <Chart
            x={chart.x}
            series={chart.series}
            title={config.title || undefined}
            showPoints={!!config.showPoints}
            xLabel={config.xAxisLabel || labels[xCol] || 'Time'}
            yLabel={config.yAxisLabel || (chart.series.length === 1 ? chart.series[0].label : 'Value')}
            extras={chart.extras}
            syncGroup={config.syncGroup || undefined}
          />
        )}
      </div>
    </div>
  );
}

function Overlay({ children, tone }: { children: React.ReactNode; tone?: 'error' }) {
  return (
    <div style={{
      position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: 24, textAlign: 'center', fontSize: 14,
      color: tone === 'error' ? '#fca5a5' : '#e5e7eb',
    }}>
      {children}
    </div>
  );
}

const bar: React.CSSProperties = {
  display: 'flex', gap: 8, alignItems: 'center', padding: '6px 12px',
  borderBottom: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.06)',
  fontSize: 12, color: '#e5e7eb',
};
const btn: React.CSSProperties = {
  padding: '2px 8px', border: 'none', borderRadius: 6, background: '#2563eb',
  color: 'white', cursor: 'pointer', fontSize: 12,
};
