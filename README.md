# Plug-Ins

Custom [Sigma Computing](https://www.sigmacomputing.com/) plugins built with the
`@sigmacomputing/plugin` SDK. Each folder is a standalone Vite + React + TypeScript
app deployed as a static site on Netlify and registered in Sigma via its URL.

## Plugins

| Plugin | What it does | Live |
|--------|--------------|------|
| [`sigma-full-dataset-line-chart`](./sigma-full-dataset-line-chart) | Grafana-style line chart over the **full** dataset (beats the 25k plugin cap via `usePaginatedElementData`), with zoom, hover tooltips, extra tooltip fields, and cross-chart cursor sync. | https://sigma-full-dataset-line-chart.netlify.app |
| [`bike-path-plugin`](./bike-path-plugin) | MapLibre map/globe of bike GPS trails (lat/long/timestamp/serial). | https://bike-path-plugin.netlify.app |

## Working on a plugin

```bash
cd <plugin-folder>
npm install
npm run dev        # http://localhost:5173 — register this URL as a plugin in Sigma
npm run build      # production build → dist/
```

Each plugin hosts independently on Netlify (`npm run build && netlify deploy --prod`).
See the plugin's own README (where present) for configuration details.
