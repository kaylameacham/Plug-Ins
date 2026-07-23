import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

// Grafana-style palette (color-blind-friendly, works on light bg).
// Purple leads so a single-series chart is purple by default.
export const PALETTE = ['#7c3aed', '#16a34a', '#dc2626', '#d97706', '#2563eb', '#0891b2', '#db2777', '#65a30d'];

// Short axis ticks (1.2K / 3.4M / 1.2B); precise, grouped values in the legend.
const compactFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const preciseFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const fmtTick = (v: number | null) => (v == null ? '' : compactFmt.format(v));
const fmtValue = (v: number | null) => (v == null ? '—' : preciseFmt.format(v));

// Format a unix-seconds timestamp for the tooltip header (local time).
function fmtTime(sec: number): string {
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export interface ExtraField {
  label: string;
  values: (string | number | boolean | null)[];
}

const fmtExtra = (v: string | number | boolean | null) =>
  v == null ? '—' : typeof v === 'number' ? preciseFmt.format(v) : String(v);

// Floating tooltip: timestamp + each series' value + extra field columns.
function tooltipPlugin(series: ChartSeries[], xLabel?: string, extras: ExtraField[] = []): uPlot.Plugin {
  let el: HTMLDivElement | null = null;
  return {
    hooks: {
      init(u) {
        el = document.createElement('div');
        Object.assign(el.style, {
          position: 'absolute', pointerEvents: 'none', zIndex: '100', display: 'none',
          background: 'rgba(17,17,17,0.92)', color: '#fff', padding: '6px 9px', borderRadius: '6px',
          font: '12px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          boxShadow: '0 2px 10px rgba(0,0,0,0.45)', whiteSpace: 'nowrap',
        });
        u.over.appendChild(el);
      },
      setCursor(u) {
        if (!el) return;
        const idx = u.cursor.idx;
        const left = u.cursor.left ?? -1;
        const top = u.cursor.top ?? -1;
        if (idx == null || left < 0) { el.style.display = 'none'; return; }

        const xv = u.data[0][idx] as number;
        const timeHeader = xLabel ? `${xLabel}: ${fmtTime(xv)}` : fmtTime(xv);
        let html = `<div style="opacity:0.75;margin-bottom:3px">${timeHeader}</div>`;
        for (let s = 0; s < series.length; s++) {
          const v = (u.data[s + 1]?.[idx] ?? null) as number | null;
          html +=
            `<div><span style="display:inline-block;width:8px;height:8px;border-radius:50%;` +
            `background:${series[s].color};margin-right:6px"></span>` +
            `${series[s].label}: <b>${fmtValue(v)}</b></div>`;
        }
        for (let e = 0; e < extras.length; e++) {
          const v = extras[e].values[idx] ?? null;
          html += `<div style="opacity:0.85;margin-left:14px">${extras[e].label}: <b>${fmtExtra(v)}</b></div>`;
        }
        el.innerHTML = html;
        el.style.display = 'block';

        // Keep the tooltip inside the plot area.
        const w = el.offsetWidth, h = el.offsetHeight;
        const bw = u.over.clientWidth, bh = u.over.clientHeight;
        let x = left + 14; if (x + w > bw) x = left - w - 14; if (x < 0) x = 0;
        let y = top + 14; if (y + h > bh) y = top - h - 14; if (y < 0) y = 0;
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
      },
      destroy() { el?.remove(); el = null; },
    },
  };
}

// Cursor-anchored wheel zoom on X; drag selects a region to zoom;
// double-click resets to full extent (uPlot default).
function wheelZoomPlugin(factor = 0.9): uPlot.Plugin {
  return {
    hooks: {
      ready(u) {
        const over = u.over;
        let rect = over.getBoundingClientRect();
        over.addEventListener('mouseenter', () => { rect = over.getBoundingClientRect(); });
        over.addEventListener(
          'wheel',
          (e: WheelEvent) => {
            e.preventDefault();
            const width = rect.width || 1;
            const cursorLeft = e.clientX - rect.left;
            const xVal = u.posToVal(cursorLeft, 'x');
            const xMin = u.scales.x.min ?? 0;
            const xMax = u.scales.x.max ?? 1;
            const range = xMax - xMin;
            const nRange = e.deltaY < 0 ? range * factor : range / factor;
            const leftPct = cursorLeft / width;
            const nMin = xVal - leftPct * nRange;
            u.setScale('x', { min: nMin, max: nMin + nRange });
          },
          { passive: false }
        );
      },
    },
  };
}

export interface ChartSeries {
  label: string;
  values: (number | null)[];
  color: string;
}

// Cross-instance cursor sync over BroadcastChannel. Charts sharing a group
// name mirror each other's hovered timestamp — even in separate plugin iframes
// (same origin), where uPlot's in-memory sync can't reach.
function syncPlugin(group: string): uPlot.Plugin {
  let ch: BroadcastChannel | null = null;
  let u_: uPlot | null = null;
  let mirroring = false;
  const onMsg = (ev: MessageEvent) => {
    if (!u_) return;
    const t = ev.data?.t;
    mirroring = true;
    try {
      if (t == null) {
        u_.setCursor({ left: -10, top: -10 });
      } else {
        const left = u_.valToPos(t, 'x');
        const w = u_.over.clientWidth;
        if (left < 0 || left > w) u_.setCursor({ left: -10, top: -10 });
        else u_.setCursor({ left, top: u_.over.clientHeight / 2 });
      }
    } finally {
      mirroring = false;
    }
  };
  return {
    hooks: {
      init(u) {
        u_ = u;
        try { ch = new BroadcastChannel(`ttsync:${group}`); ch.onmessage = onMsg; } catch { /* unsupported */ }
      },
      setCursor(u) {
        if (mirroring || !ch) return;
        const idx = u.cursor.idx;
        const left = u.cursor.left ?? -1;
        if (idx == null || left < 0) { ch.postMessage({ t: null }); return; }
        ch.postMessage({ t: u.data[0][idx] });
      },
      destroy() { ch?.close(); ch = null; u_ = null; },
    },
  };
}

export interface ChartProps {
  x: number[];
  series: ChartSeries[];
  title?: string;
  showPoints?: boolean;
  xLabel?: string;
  yLabel?: string;
  syncGroup?: string;
  extras?: ExtraField[];
}

export default function Chart({ x, series, title, showPoints, xLabel, yLabel, syncGroup, extras }: ChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    plotRef.current?.destroy();

    const opts: uPlot.Options = {
      title,
      width: el.clientWidth || 800,
      height: el.clientHeight || 400,
      scales: { x: { time: true } },
      cursor: {
        drag: { x: true, y: false, uni: 10 },
        focus: { prox: 30 },
        points: { show: true },
      },
      legend: { live: false },
      series: [
        { value: '{YYYY}-{MM}-{DD} {HH}:{mm}:{ss}' },
        ...series.map((s) => ({
          label: s.label,
          stroke: s.color,
          width: 1,
          points: { show: !!showPoints, size: 3 },
          value: (_u: uPlot, v: number | null) => fmtValue(v),
        })),
      ],
      axes: [
        {
          label: xLabel || undefined,
          labelSize: xLabel ? 30 : undefined,
          stroke: '#ffffff',
          grid: { stroke: 'rgba(255,255,255,0.12)' },
          ticks: { stroke: 'rgba(255,255,255,0.3)' },
        },
        {
          label: yLabel || undefined,
          labelSize: yLabel ? 30 : undefined,
          stroke: '#ffffff',
          grid: { stroke: 'rgba(255,255,255,0.12)' },
          ticks: { stroke: 'rgba(255,255,255,0.3)' },
          values: (_u, ticks) => ticks.map(fmtTick),
          size: 60,
        },
      ],
      plugins: [
        wheelZoomPlugin(),
        tooltipPlugin(series, xLabel, extras || []),
        ...(syncGroup ? [syncPlugin(syncGroup)] : []),
      ],
    };

    const data: uPlot.AlignedData = [x, ...series.map((s) => s.values)];
    try {
      plotRef.current = new uPlot(opts, data, el);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[plugin] uPlot init failed:', err, { xLen: x.length, series: series.length });
      el.innerHTML = `<div style="padding:16px;color:#b91c1c;font:12px/1.5 monospace">Chart render error: ${String(
        (err as Error)?.message || err
      )}</div>`;
    }

    return () => { plotRef.current?.destroy(); plotRef.current = null; };
  }, [x, series, title, showPoints, xLabel, yLabel, syncGroup, extras]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      plotRef.current?.setSize({ width: el.clientWidth, height: el.clientHeight });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
