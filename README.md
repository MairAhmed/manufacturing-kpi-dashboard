# Manufacturing KPI Dashboard

SQL-backed operations reporting dashboard for a semiconductor production line —
**SQLite · SQL · React · Plotly**.

Tracks **cycle time, throughput, yield, and workstation utilization** over a
synthetic fab dataset following the standard 8-step process flow:

> Wafer Manufacturing → Oxidation → Photolithography → Etching →
> Deposition & Ion Implantation → Metal Wiring → Electrical Die Sorting → Packaging

## Features

- **SQL metric mining** — all KPIs are computed with relational queries
  (`GROUP BY` aggregations, correlated subqueries for period-over-period deltas,
  julianday cycle-time math) against `data/fab.db` ([server/api.js](server/api.js))
- **Trend forecasting** — 7-day moving average + least-squares linear forecast
  with a widening ±2σ confidence band, 14 days ahead
- **Anomaly detection** — Shewhart-style ±3σ control limits flag out-of-control
  process signals; a live signals panel lists the most recent violations
- **Interactive Plotly visualizations** — throughput trend + forecast, line-yield
  control chart, per-step yield dumbbell (current vs prior period), workstation ×
  day utilization heatmap, and a run-comparison view for scenario analysis across
  products (yield / cycle time / output)
- **Filters** — 30/60/90-day windows and per-product slicing, re-queried live from SQL

## Run it

```bash
npm install
npm run seed     # builds data/fab.db (~1,800 lots, ~14,000 lot-step records)
npm run dev      # http://localhost:5173
```

## Structure

| Path | Purpose |
|---|---|
| `server/seed.js` | Generates the SQLite dataset (lots, lot_steps, workstations, process_steps) with injected drift, excursions, and improvement trends |
| `server/api.js` | SQL query layer + forecasting/control-limit analytics, served as Vite middleware |
| `src/App.jsx` | React dashboard — KPI tiles, signals panel, five Plotly charts |
