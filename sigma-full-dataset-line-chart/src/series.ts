// Transform Sigma's column-oriented element data into sorted numeric series
// for uPlot. Handles millions of rows: we only keep the X (time) column plus
// the chosen Y columns, drop rows with an invalid timestamp, and sort by X.

export type WorkbookElementData = Record<string, (string | number | boolean | null)[]>;

export interface MultiSeries {
  x: number[];                                   // unix seconds, ascending
  ys: { label: string; values: (number | null)[] }[];
  extras: { label: string; values: (string | number | boolean | null)[] }[];
  total: number;                                 // rows scanned
  used: number;                                  // rows with a valid timestamp
}

/** Parse a value into a Unix-seconds timestamp for uPlot's time axis. */
function toTime(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return v > 1e11 ? v / 1000 : v; // ms vs s
  if (v instanceof Date) return v.getTime() / 1000;
  const s = String(v).trim();
  if (s === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = parseFloat(s);
    return n > 1e11 ? n / 1000 : n;
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms / 1000;
}

function toNum(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (s === '') return null;
  const n = parseFloat(s.replace(/[$,%\s]/g, ''));
  return Number.isNaN(n) ? null : n;
}

export function buildSeries(
  data: WorkbookElementData,
  xCol: string,
  yCols: string[],
  labels: Record<string, string>,
  extraCols: string[] = []
): MultiSeries {
  const xRaw = data[xCol] || [];
  const yRaw = yCols.map((c) => data[c] || []);
  const eRaw = extraCols.map((c) => data[c] || []);
  const n = xRaw.length;

  // Parse timestamps once; collect indices of rows with a valid X.
  const parsedX: (number | null)[] = new Array(n);
  const keep: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = toTime(xRaw[i]);
    parsedX[i] = t;
    if (t !== null) keep.push(i);
  }

  // Sort surviving rows by timestamp.
  keep.sort((a, b) => (parsedX[a] as number) - (parsedX[b] as number));

  const x = new Array<number>(keep.length);
  const ys = yCols.map((c) => ({
    label: labels[c] || c,
    values: new Array<number | null>(keep.length),
  }));
  const extras = extraCols.map((c) => ({
    label: labels[c] || c,
    values: new Array<string | number | boolean | null>(keep.length),
  }));

  for (let k = 0; k < keep.length; k++) {
    const i = keep[k];
    x[k] = parsedX[i] as number;
    for (let s = 0; s < yCols.length; s++) {
      ys[s].values[k] = toNum(yRaw[s][i]);
    }
    for (let s = 0; s < extraCols.length; s++) {
      extras[s].values[k] = eRaw[s][i] ?? null;
    }
  }

  return { x, ys, extras, total: n, used: keep.length };
}
