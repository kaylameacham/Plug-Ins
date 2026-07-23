# Full-Dataset Line Chart — Sigma Plugin

A Grafana-style line chart for Sigma that renders **the entire dataset** — not
just the first 25,000 rows — with wheel/drag zoom to dig into raw values over
time. **No API keys, no backend.** It reads a normal Sigma element.

## How it beats the 25k limit

Sigma streams element data into a plugin 25,000 rows at a time. The SDK exposes
this directly:

```ts
const [data, fetchMore] = usePaginatedElementData(sourceId);
```

The plugin element runs its own query against the warehouse, and `fetchMore()`
pulls each next 25k chunk. This plugin calls it in a loop until the data stops
growing, so it accumulates every row, then renders with
[uPlot](https://github.com/leeoniya/uPlot) (a canvas renderer built for millions
of time-series points). Nothing is truncated; zoom/pan reveals every point.

## Use it

1. Add the plugin to a workbook (Administration → Plugins → register the URL,
   then add the element to a page).
2. In the editor panel:
   - **Element** — the table/query to chart.
   - **X — Timestamp** — the time column.
   - **Y — Value(s)** — one or more numeric columns (each becomes a line).
   - Optional **Title**, **Show Points**, and **Load Full Dataset** (on by
     default — turn off to load lazily with a "Load more" button).
3. The chart auto-loads all rows (a counter shows progress to authors). Then:
   - **scroll** to zoom the time axis, **drag** to zoom a region,
     **double-click** to reset, **hover** to read raw values in the legend.

## Interaction notes

- **Load Full Dataset ON** (default): pages through the whole element on load.
  A status bar (authors only) shows `N rows loaded … complete`.
- **Load Full Dataset OFF**: loads the first 25k; use **Load more** to page.
- Very large elements load in 25k round-trips, so multi-million-row sources take
  a few seconds and are bounded by browser memory. A safety cap stops paging at
  ~10M rows.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173 — register this as the plugin URL in Sigma
```

## Deploy

```bash
npm run build && netlify deploy --prod
```
Static hosting only — there is no server component.
