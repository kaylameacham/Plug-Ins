import { useEffect, useMemo, useRef } from 'react';
import maplibregl, { GeoJSONSource, LngLatBoundsLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  client,
  useConfig,
  useElementData,
  useElementColumns,
} from '@sigmacomputing/plugin';

// ---------------------------------------------------------------------------
// Editor panel
// ---------------------------------------------------------------------------
client.config.configureEditorPanel([
  { name: 'source', type: 'element' },
  {
    name: 'lat',
    type: 'column',
    source: 'source',
    allowMultiple: false,
    allowedTypes: ['number', 'integer'],
    label: 'Latitude',
  },
  {
    name: 'lng',
    type: 'column',
    source: 'source',
    allowMultiple: false,
    allowedTypes: ['number', 'integer'],
    label: 'Longitude',
  },
  {
    name: 'time',
    type: 'column',
    source: 'source',
    allowMultiple: false,
    label: 'Timestamp (orders each path)',
  },
  {
    name: 'bike',
    type: 'column',
    source: 'source',
    allowMultiple: false,
    label: 'Bike (Serial Number)',
  },
  {
    name: 'basemap',
    type: 'dropdown',
    values: ['Light', 'Dark'],
    label: 'Basemap',
  },
  {
    name: 'projection',
    type: 'dropdown',
    values: ['Auto', 'Map', 'Globe'],
    label: 'Projection',
  },
  { name: 'showPoints', type: 'toggle', label: 'Show Points' },
]);

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const STYLE_URL: Record<string, string> = {
  Light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  Dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
};

// Colorblind-friendly categorical palette (Tableau 10).
const PALETTE = [
  '#4E79A7', '#F28E2B', '#E15759', '#76B7B2', '#59A14F',
  '#EDC948', '#B07AA1', '#FF9DA7', '#9C755F', '#BAB0AC',
];

// Degrees of span above which a globe reads better than a flat map.
const GLOBE_SPAN_THRESHOLD = 30;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function parseTime(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return isNaN(t) ? null : t;
  }
  if (typeof value === 'number') {
    // Timestamps under ~10 billion are seconds; above are milliseconds.
    return value < 10000000000 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const t = new Date(value).getTime();
    return isNaN(t) ? null : t;
  }
  return null;
}

type Bike = { id: string; color: string; coords: [number, number][] };

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
function App() {
  const config = useConfig();
  const data = useElementData(config.source || '');
  const columns = useElementColumns(config.source || '');

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleRef = useRef<string>('');
  const fittedKeyRef = useRef<string>('');

  const basemap = (config.basemap as string) || 'Light';
  const projectionMode = (config.projection as string) || 'Auto';
  const showPoints = Boolean(config.showPoints);

  // Group rows into one ordered path per bike ------------------------------
  const bikes = useMemo<Bike[]>(() => {
    const { source, lat, lng, bike, time } = config;
    if (!source || !lat || !lng || !bike) return [];

    const lats = data[lat as string];
    const lngs = data[lng as string];
    const ids = data[bike as string];
    const times = time ? data[time as string] : undefined;
    if (!lats || !lngs || !ids) return [];

    const rowCount = Math.min(lats.length, lngs.length, ids.length);
    const grouped = new Map<string, { t: number; lng: number; lat: number; i: number }[]>();

    for (let i = 0; i < rowCount; i++) {
      const la = Number(lats[i]);
      const lo = Number(lngs[i]);
      if (!isFinite(la) || !isFinite(lo)) continue;

      const id = ids[i] == null ? '(unknown)' : String(ids[i]);
      const t = times ? parseTime(times[i]) : null;
      if (!grouped.has(id)) grouped.set(id, []);
      grouped.get(id)!.push({ t: t ?? i, lng: lo, lat: la, i });
    }

    const sortedIds = Array.from(grouped.keys()).sort();
    return sortedIds.map((id, idx) => {
      const pts = grouped.get(id)!;
      // Order by timestamp (falls back to original row order when absent).
      pts.sort((a, b) => a.t - b.t || a.i - b.i);
      return {
        id,
        color: PALETTE[idx % PALETTE.length],
        coords: pts.map((p) => [p.lng, p.lat] as [number, number]),
      };
    });
  }, [data, config.source, config.lat, config.lng, config.bike, config.time]);

  // GeoJSON for the line + point layers ------------------------------------
  const geojson = useMemo(() => {
    const lineFeatures = bikes
      .filter((b) => b.coords.length >= 2)
      .map((b) => ({
        type: 'Feature' as const,
        properties: { bike: b.id, color: b.color },
        geometry: { type: 'LineString' as const, coordinates: b.coords },
      }));

    const pointFeatures = bikes.flatMap((b) =>
      b.coords.map((c, i) => ({
        type: 'Feature' as const,
        properties: {
          bike: b.id,
          color: b.color,
          kind: i === 0 ? 'start' : i === b.coords.length - 1 ? 'end' : 'mid',
        },
        geometry: { type: 'Point' as const, coordinates: c },
      }))
    );

    return {
      lines: { type: 'FeatureCollection' as const, features: lineFeatures },
      points: { type: 'FeatureCollection' as const, features: pointFeatures },
    };
  }, [bikes]);

  // Bounding box + auto projection -----------------------------------------
  const { bounds, boundsKey, spanBig } = useMemo(() => {
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    for (const b of bikes) {
      for (const [lo, la] of b.coords) {
        if (lo < minLng) minLng = lo;
        if (lo > maxLng) maxLng = lo;
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
      }
    }
    if (!isFinite(minLng)) {
      return { bounds: null as LngLatBoundsLike | null, boundsKey: '', spanBig: false };
    }
    const big =
      maxLng - minLng > GLOBE_SPAN_THRESHOLD ||
      maxLat - minLat > GLOBE_SPAN_THRESHOLD;
    return {
      bounds: [[minLng, minLat], [maxLng, maxLat]] as LngLatBoundsLike,
      boundsKey: `${minLng},${minLat},${maxLng},${maxLat}`,
      spanBig: big,
    };
  }, [bikes]);

  const projectionType =
    projectionMode === 'Globe'
      ? 'globe'
      : projectionMode === 'Map'
      ? 'mercator'
      : spanBig
      ? 'globe'
      : 'mercator';

  // Create the map once -----------------------------------------------------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    styleRef.current = STYLE_URL[basemap] || STYLE_URL.Light;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleRef.current,
      center: [0, 20],
      zoom: 1,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draw / update data, react to basemap + projection changes ---------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const wantStyle = STYLE_URL[basemap] || STYLE_URL.Light;
    if (styleRef.current !== wantStyle) {
      styleRef.current = wantStyle;
      map.setStyle(wantStyle); // wipes sources/layers → re-added on next idle
    }

    const apply = () => {
      const current = mapRef.current;
      if (!current) return;

      // Line source + layer
      const lineSrc = current.getSource('bike-lines') as GeoJSONSource | undefined;
      if (lineSrc) {
        lineSrc.setData(geojson.lines);
      } else {
        current.addSource('bike-lines', { type: 'geojson', data: geojson.lines });
        current.addLayer({
          id: 'bike-lines',
          type: 'line',
          source: 'bike-lines',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.5, 12, 4],
            'line-opacity': 0.9,
          },
        });
      }

      // Point source + layer
      const ptSrc = current.getSource('bike-points') as GeoJSONSource | undefined;
      if (ptSrc) {
        ptSrc.setData(geojson.points);
      } else {
        current.addSource('bike-points', { type: 'geojson', data: geojson.points });
        current.addLayer({
          id: 'bike-points',
          type: 'circle',
          source: 'bike-points',
          paint: {
            'circle-radius': [
              'match', ['get', 'kind'],
              'start', 5, 'end', 5,
              3,
            ],
            'circle-color': ['get', 'color'],
            'circle-stroke-width': ['match', ['get', 'kind'], 'mid', 0, 2],
            'circle-stroke-color': '#ffffff',
          },
        });
      }
      current.setLayoutProperty(
        'bike-points',
        'visibility',
        showPoints ? 'visible' : 'none'
      );

      // Projection
      current.setProjection({ type: projectionType });

      // Fit bounds only when the data extent actually changes.
      if (bounds && fittedKeyRef.current !== boundsKey) {
        fittedKeyRef.current = boundsKey;
        current.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: 600 });
      }
    };

    if (map.isStyleLoaded()) apply();
    else map.once('idle', apply);
  }, [geojson, basemap, projectionType, showPoints, bounds, boundsKey]);

  // Empty / loading states --------------------------------------------------
  const missing: string[] = [];
  if (!config.source) missing.push('a data source');
  else {
    if (!config.lat) missing.push('a Latitude column');
    if (!config.lng) missing.push('a Longitude column');
    if (!config.bike) missing.push('a Bike (Serial Number) column');
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

      {missing.length > 0 && (
        <Overlay>
          <strong>Bike Path Map</strong>
          <div style={{ marginTop: 6, color: '#555' }}>
            Select {missing.join(', ')} in the editor panel.
          </div>
        </Overlay>
      )}

      {missing.length === 0 && bikes.length === 0 && (
        <Overlay>No valid coordinates found in the selected columns.</Overlay>
      )}

      {bikes.length > 0 && (
        <Legend bikes={bikes} columns={columns} bikeCol={config.bike as string} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small presentational bits
// ---------------------------------------------------------------------------
function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        position: 'absolute',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        background: 'rgba(255,255,255,0.95)',
        padding: '16px 20px',
        borderRadius: 8,
        boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
        font: '14px/1.4 system-ui, sans-serif',
        textAlign: 'center',
        maxWidth: 320,
      }}
    >
      {children}
    </div>
  );
}

function Legend({
  bikes,
  columns,
  bikeCol,
}: {
  bikes: Bike[];
  columns: Record<string, { name?: string }>;
  bikeCol: string;
}) {
  const label = columns?.[bikeCol]?.name || 'Bike';
  const shown = bikes.slice(0, 12);
  return (
    <div
      style={{
        position: 'absolute',
        top: 10,
        left: 10,
        background: 'rgba(255,255,255,0.94)',
        padding: '10px 12px',
        borderRadius: 8,
        boxShadow: '0 1px 6px rgba(0,0,0,0.2)',
        font: '12px/1.4 system-ui, sans-serif',
        maxHeight: 'calc(100% - 20px)',
        overflowY: 'auto',
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 6 }}>{label}</div>
      {shown.map((b) => (
        <div key={b.id} style={{ display: 'flex', alignItems: 'center', marginBottom: 3 }}>
          <span
            style={{
              display: 'inline-block',
              width: 12,
              height: 12,
              borderRadius: 3,
              background: b.color,
              marginRight: 6,
              flex: '0 0 auto',
            }}
          />
          <span style={{ whiteSpace: 'nowrap' }}>{b.id}</span>
        </div>
      ))}
      {bikes.length > shown.length && (
        <div style={{ color: '#777', marginTop: 4 }}>
          + {bikes.length - shown.length} more
        </div>
      )}
    </div>
  );
}

export default App;
