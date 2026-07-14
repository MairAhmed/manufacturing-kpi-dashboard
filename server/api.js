// SQL-backed API. Every metric is mined from data/fab.db with relational queries;
// forecasting + control-limit anomaly detection are layered on the SQL results.
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const db = new DatabaseSync(join(root, 'data', 'fab.db'), { readOnly: true });

const NOW = "'2026-07-14'"; // dataset horizon (SQL literal)
const prodFilter = (p) => (p && p !== 'All' ? `AND l.product = '${p.replace(/'/g, "''")}'` : '');

// ---- SQL blocks -----------------------------------------------------------

// Daily line KPIs, keyed by lot completion date.
function dailySeries(days, product) {
  return db.prepare(`
    SELECT date(l.end_ts) AS day,
           COUNT(*)                                        AS lots_out,
           SUM(l.wafers_out)                               AS throughput,
           AVG((julianday(l.end_ts) - julianday(l.start_ts))) AS cycle_days,
           1.0 * SUM(l.wafers_out) / SUM(l.wafers_in)      AS yield
    FROM lots l
    WHERE l.end_ts IS NOT NULL
      AND date(l.end_ts) >= date(${NOW}, '-' || ? || ' days')
      ${prodFilter(product)}
    GROUP BY day ORDER BY day
  `).all(days);
}

// Window aggregate for KPI tiles (offset lets us pull the prior period for deltas).
function windowAgg(days, offset, product) {
  return db.prepare(`
    SELECT COUNT(*) AS lots,
           1.0 * SUM(l.wafers_out) / ?                     AS throughput_per_day,
           AVG(julianday(l.end_ts) - julianday(l.start_ts)) AS cycle_days,
           1.0 * SUM(l.wafers_out) / SUM(l.wafers_in)      AS yield
    FROM lots l
    WHERE l.end_ts IS NOT NULL
      AND date(l.end_ts) >= date(${NOW}, '-' || ? || ' days')
      AND date(l.end_ts) <  date(${NOW}, '-' || ? || ' days')
      ${prodFilter(product)}
  `).get(days, days + offset, offset);
}

// each workstation runs 3 parallel chambers -> capacity = 72 tool-hours/day
const CHAMBER_HOURS = 72;

function utilizationAgg(days, offset) {
  return db.prepare(`
    SELECT 1.0 * SUM(ls.proc_hours) / (COUNT(DISTINCT w.ws_id) * ? * ${CHAMBER_HOURS}) AS util
    FROM lot_steps ls JOIN workstations w ON w.ws_id = ls.ws_id
    WHERE date(ls.start_ts) >= date(${NOW}, '-' || ? || ' days')
      AND date(ls.start_ts) <  date(${NOW}, '-' || ? || ' days')
  `).get(days, days + offset, offset);
}

// ---- analytics helpers ----------------------------------------------------

const movingAvg = (arr, w) =>
  arr.map((_, i) => {
    const s = arr.slice(Math.max(0, i - w + 1), i + 1);
    return s.reduce((a, b) => a + b, 0) / s.length;
  });

// least-squares linear trend + forecast with a widening ±2σ residual band
function forecast(values, horizon) {
  const n = values.length;
  const xm = (n - 1) / 2, ym = values.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  values.forEach((y, x) => { num += (x - xm) * (y - ym); den += (x - xm) ** 2; });
  const slope = den ? num / den : 0, icept = ym - slope * xm;
  const resid = values.map((y, x) => y - (icept + slope * x));
  const sigma = Math.sqrt(resid.reduce((a, r) => a + r * r, 0) / Math.max(1, n - 2));
  const pts = [];
  for (let h = 1; h <= horizon; h++) {
    const x = n - 1 + h;
    pts.push({ mean: icept + slope * x, band: 2 * sigma * Math.sqrt(1 + h / n) });
  }
  return { slope, sigma, points: pts };
}

// Shewhart-style control limits from the first 2/3 of the window (baseline),
// flag points outside ±3σ  -> "out-of-control" signals
function controlFlags(values) {
  const base = values.slice(0, Math.floor(values.length * 2 / 3));
  const mean = base.reduce((a, b) => a + b, 0) / base.length;
  const sd = Math.sqrt(base.reduce((a, b) => a + (b - mean) ** 2, 0) / base.length);
  return {
    mean, ucl: mean + 3 * sd, lcl: mean - 3 * sd,
    flags: values.map((v) => Math.abs(v - mean) > 3 * sd),
  };
}

// ---- endpoints ------------------------------------------------------------

const routes = {
  summary(q) {
    const days = +q.days || 30, p = q.product;
    const cur = windowAgg(days, 0, p), prev = windowAgg(days, days, p);
    const util = utilizationAgg(days, 0), utilPrev = utilizationAgg(days, days);
    return {
      days,
      kpis: [
        { key: 'cycle', label: 'Avg Cycle Time', value: cur.cycle_days, prev: prev.cycle_days, unit: 'days', goodWhen: 'down' },
        { key: 'tput', label: 'Throughput', value: cur.throughput_per_day, prev: prev.throughput_per_day, unit: 'wafers/day', goodWhen: 'up' },
        { key: 'yield', label: 'Line Yield', value: cur.yield * 100, prev: prev.yield * 100, unit: '%', goodWhen: 'up' },
        { key: 'util', label: 'Workstation Utilization', value: util.util * 100, prev: utilPrev.util * 100, unit: '%', goodWhen: 'up' },
      ],
    };
  },

  trends(q) {
    const days = +q.days || 90, p = q.product;
    const rows = dailySeries(days, p);
    const out = { days: rows.map(r => r.day) };
    for (const [key, sel, scale] of [['throughput', 'throughput', 1], ['cycle', 'cycle_days', 1], ['yield', 'yield', 100]]) {
      const vals = rows.map(r => r[sel] * scale);
      const fc = forecast(vals, 14);
      const cc = controlFlags(vals);
      const lastDay = new Date(rows.at(-1).day + 'T00:00:00Z').getTime();
      out[key] = {
        values: vals,
        ma7: movingAvg(vals, 7),
        control: cc,
        forecast: {
          days: fc.points.map((_, i) => new Date(lastDay + (i + 1) * 86400000).toISOString().slice(0, 10)),
          mean: fc.points.map(pt => pt.mean),
          band: fc.points.map(pt => pt.band),
          slopePerDay: fc.slope,
        },
        anomalies: rows.map((r, i) => cc.flags[i] ? { day: r.day, value: vals[i] } : null).filter(Boolean),
      };
    }
    return out;
  },

  stepYield(q) {
    const days = +q.days || 30;
    return db.prepare(`
      SELECT ps.name AS step, ps.seq,
             1.0 * SUM(ls.wafers_out) / SUM(ls.wafers_in) * 100 AS yield_now,
             (SELECT 1.0 * SUM(p.wafers_out) / SUM(p.wafers_in) * 100
                FROM lot_steps p
               WHERE p.step_id = ps.step_id
                 AND date(p.end_ts) >= date(${NOW}, '-' || ?2 || ' days')
                 AND date(p.end_ts) <  date(${NOW}, '-' || ?1 || ' days')) AS yield_prev
      FROM lot_steps ls JOIN process_steps ps ON ps.step_id = ls.step_id
      WHERE date(ls.end_ts) >= date(${NOW}, '-' || ?1 || ' days')
      GROUP BY ps.step_id ORDER BY ps.seq
    `).all(days, days * 2);
  },

  utilization(q) {
    const days = +q.days || 21;
    const rows = db.prepare(`
      SELECT w.name AS ws, ps.seq, date(ls.start_ts) AS day,
             MIN(100.0, SUM(ls.proc_hours) / ${CHAMBER_HOURS} * 100) AS util
      FROM lot_steps ls
      JOIN workstations w ON w.ws_id = ls.ws_id
      JOIN process_steps ps ON ps.step_id = w.step_id
      WHERE date(ls.start_ts) >= date(${NOW}, '-' || ? || ' days')
      GROUP BY w.ws_id, day ORDER BY ps.seq, w.name, day
    `).all(days);
    const stations = [...new Set(rows.map(r => r.ws))];
    const dayList = [...new Set(rows.map(r => r.day))].sort();
    const grid = stations.map(() => dayList.map(() => 0));
    for (const r of rows) grid[stations.indexOf(r.ws)][dayList.indexOf(r.day)] = +r.util.toFixed(1);
    return { stations, days: dayList, grid };
  },

  compare(q) {
    const days = +q.days || 90;
    const rows = db.prepare(`
      SELECT l.product, strftime('%Y-%W', l.end_ts) AS wk, MIN(date(l.end_ts)) AS day,
             1.0 * SUM(l.wafers_out) / SUM(l.wafers_in) * 100 AS yield,
             AVG(julianday(l.end_ts) - julianday(l.start_ts))  AS cycle_days,
             SUM(l.wafers_out) AS wafers
      FROM lots l
      WHERE l.end_ts IS NOT NULL AND date(l.end_ts) >= date(${NOW}, '-' || ? || ' days')
      GROUP BY l.product, wk ORDER BY wk
    `).all(days);
    const products = [...new Set(rows.map(r => r.product))].sort();
    return {
      products,
      series: products.map(p => {
        const rs = rows.filter(r => r.product === p);
        return { product: p, days: rs.map(r => r.day), yield: rs.map(r => r.yield), cycle: rs.map(r => r.cycle_days), wafers: rs.map(r => r.wafers) };
      }),
    };
  },

  products() {
    return ['All', ...db.prepare('SELECT DISTINCT product FROM lots ORDER BY product').all().map(r => r.product)];
  },
};

export function apiMiddleware(req, res, next) {
  const url = new URL(req.url, 'http://x');
  const name = url.pathname.replace(/^\//, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
  const handler = routes[name];
  if (!handler) return next();
  try {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(handler(Object.fromEntries(url.searchParams))));
  } catch (e) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: String(e) }));
  }
}
