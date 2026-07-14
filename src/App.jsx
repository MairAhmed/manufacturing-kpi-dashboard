import { useEffect, useMemo, useState } from 'react';
import Plot from './Plot.jsx';
import { T, baseLayout, heatScale } from './theme.js';

const get = (path, params = {}) =>
  fetch(`/api/${path}?${new URLSearchParams(params)}`).then((r) => r.json());

const fmt = (v, d = 1) => (v == null ? '—' : (+v).toFixed(d).replace(/\.0$/, d <= 1 ? '' : '.0'));
const lay = (over) => ({
  ...baseLayout,
  ...over,
  xaxis: { ...baseLayout.xaxis, ...(over.xaxis || {}) },
  yaxis: { ...baseLayout.yaxis, ...(over.yaxis || {}) },
});

function Sparkline({ values, color = T.series[0] }) {
  if (!values?.length) return null;
  const w = 110, h = 34;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 4 - ((v - min) / span) * (h - 8)}`);
  const [lx, ly] = pts.at(-1).split(',');
  return (
    <svg className="spark" width={w} height={h}>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" opacity="0.85" />
      <circle cx={lx} cy={ly} r="2.6" fill={color} />
    </svg>
  );
}

function KpiTile({ k, spark }) {
  const delta = k.prev ? ((k.value - k.prev) / k.prev) * 100 : null;
  const improving = delta != null && (k.goodWhen === 'up' ? delta >= 0 : delta <= 0);
  return (
    <div className="tile">
      <div className="tlabel">{k.label}</div>
      <div className="tval">
        {fmt(k.value, k.unit === 'days' ? 1 : 1)}
        <span className="unit">{k.unit}</span>
      </div>
      {delta != null && (
        <div className={`delta ${improving ? 'up' : 'down'}`}>
          {delta >= 0 ? '▲' : '▼'} {fmt(Math.abs(delta), 1)}%
          <span className="vs">vs prior period</span>
        </div>
      )}
      <Sparkline values={spark} />
    </div>
  );
}

// trend + 7-day MA + 14-day linear forecast with ±2σ band + out-of-control marks
function TrendChart({ days, series, name, unit, color }) {
  const data = useMemo(() => {
    if (!series) return [];
    const f = series.forecast;
    const fDays = [days.at(-1), ...f.days];
    const fMean = [series.ma7.at(-1), ...f.mean];
    const fUp = fMean.map((m, i) => m + (i === 0 ? 0 : f.band[i - 1]));
    const fLo = fMean.map((m, i) => m - (i === 0 ? 0 : f.band[i - 1]));
    return [
      { x: days, y: series.values, name: `Daily ${name}`, mode: 'lines', line: { color, width: 1 }, opacity: 0.38, hovertemplate: `%{y:.1f} ${unit}<extra>daily</extra>` },
      { x: days, y: series.ma7, name: '7-day trend', mode: 'lines', line: { color, width: 2.4 }, hovertemplate: `%{y:.1f} ${unit}<extra>7-day avg</extra>` },
      { x: fDays, y: fUp, mode: 'lines', line: { width: 0 }, hoverinfo: 'skip', showlegend: false },
      { x: fDays, y: fLo, mode: 'lines', line: { width: 0 }, fill: 'tonexty', fillcolor: 'rgba(57,135,229,0.14)', hoverinfo: 'skip', showlegend: false },
      { x: fDays, y: fMean, name: '14-day forecast', mode: 'lines', line: { color: '#86b6ef', width: 2, dash: 'dash' }, hovertemplate: `%{y:.1f} ${unit}<extra>forecast</extra>` },
      {
        x: series.anomalies.map((a) => a.day), y: series.anomalies.map((a) => a.value),
        name: 'Out-of-control (±3σ)', mode: 'markers',
        marker: { color: T.critical, size: 9, symbol: 'diamond', line: { color: T.surface, width: 2 } },
        hovertemplate: `%{y:.1f} ${unit}<extra>⚠ signal</extra>`,
      },
    ];
  }, [days, series]);
  return <Plot data={data} layout={lay({ yaxis: { title: { text: unit, font: { size: 11 } } } })} />;
}

// Shewhart control chart with CL / UCL / LCL
function ControlChart({ days, series }) {
  const data = useMemo(() => {
    if (!series) return [];
    const c = series.control;
    const line = (v, nm, dash) => ({
      x: [days[0], days.at(-1)], y: [v, v], name: nm, mode: 'lines',
      line: { color: T.muted, width: 1, dash }, hoverinfo: 'skip', showlegend: nm !== 'LCL',
    });
    return [
      { x: days, y: series.values, name: 'Line yield', mode: 'lines', line: { color: T.series[1], width: 2 }, hovertemplate: '%{y:.1f}%<extra>yield</extra>' },
      line(c.mean, 'CL', 'dot'), line(c.ucl, 'UCL / LCL', 'dash'), line(c.lcl, 'LCL', 'dash'),
      {
        x: series.anomalies.map((a) => a.day), y: series.anomalies.map((a) => a.value),
        name: 'Violation', mode: 'markers',
        marker: { color: T.critical, size: 9, symbol: 'diamond', line: { color: T.surface, width: 2 } },
        hovertemplate: '%{y:.1f}%<extra>⚠ out of control</extra>',
      },
    ];
  }, [days, series]);
  return <Plot data={data} layout={lay({ yaxis: { title: { text: 'yield %', font: { size: 11 } }, ticksuffix: '%' } })} />;
}

function StepYield({ rows }) {
  const data = useMemo(() => {
    if (!rows) return [];
    const steps = rows.map((r) => r.step);
    return [
      ...rows.map((r) => ({
        x: [r.yield_prev, r.yield_now], y: [r.step, r.step], mode: 'lines',
        line: { color: T.axis, width: 2 }, hoverinfo: 'skip', showlegend: false,
      })),
      { x: rows.map((r) => r.yield_prev), y: steps, name: 'Prior period', mode: 'markers', marker: { color: T.muted, size: 8 }, hovertemplate: '%{y}: %{x:.1f}%<extra>prior</extra>' },
      {
        x: rows.map((r) => r.yield_now), y: steps, name: 'Current period', mode: 'markers+text',
        marker: { color: T.series[0], size: 10, line: { color: T.surface, width: 2 } },
        text: rows.map((r) => fmt(r.yield_now, 1) + '%'), textposition: 'middle right',
        textfont: { color: T.ink2, size: 11 }, hovertemplate: '%{y}: %{x:.1f}%<extra>current</extra>',
      },
    ];
  }, [rows]);
  return (
    <Plot
      data={data}
      layout={lay({
        hovermode: 'closest', margin: { ...baseLayout.margin, l: 170, r: 60 },
        xaxis: { ticksuffix: '%', range: [88, 101] },
        yaxis: { autorange: 'reversed', gridcolor: 'rgba(0,0,0,0)' },
      })}
    />
  );
}

function UtilHeatmap({ util }) {
  const data = useMemo(() => {
    if (!util) return [];
    return [{
      type: 'heatmap', z: util.grid, x: util.days, y: util.stations,
      colorscale: heatScale, zmin: 0, zmax: 100, xgap: 2, ygap: 2,
      colorbar: { thickness: 10, ticksuffix: '%', outlinewidth: 0, tickfont: { color: T.ink2, size: 11 }, len: 0.9 },
      hovertemplate: '%{y} · %{x}<br>%{z:.0f}% utilized<extra></extra>',
    }];
  }, [util]);
  return (
    <Plot data={data} layout={lay({ hovermode: 'closest', margin: { ...baseLayout.margin, l: 70 }, yaxis: { autorange: 'reversed', gridcolor: 'rgba(0,0,0,0)' }, xaxis: { gridcolor: 'rgba(0,0,0,0)' } })} />
  );
}

const CMP_METRICS = { yield: ['Line yield', '%'], cycle: ['Cycle time', 'days'], wafers: ['Wafers out', 'wafers/wk'] };

function CompareChart({ cmp, metric }) {
  const data = useMemo(() => {
    if (!cmp) return [];
    return cmp.series.map((s, i) => ({
      x: s.days, y: s[metric === 'wafers' ? 'wafers' : metric], name: s.product,
      mode: 'lines+markers', line: { color: T.series[i], width: 2 }, marker: { size: 6 },
      hovertemplate: `%{y:.1f}<extra>${s.product}</extra>`,
    }));
  }, [cmp, metric]);
  return <Plot data={data} layout={lay({ yaxis: { title: { text: CMP_METRICS[metric][1], font: { size: 11 } } } })} />;
}

function Signals({ trends }) {
  const sigs = useMemo(() => {
    if (!trends) return [];
    const label = { throughput: ['Throughput', ' wafers'], cycle: ['Cycle time', ' days'], yield: ['Line yield', '%'] };
    return ['yield', 'throughput', 'cycle']
      .flatMap((m) => trends[m].anomalies.map((a) => ({ ...a, metric: label[m][0], unit: label[m][1] })))
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, 4);
  }, [trends]);
  if (!trends) return null;
  return (
    <div className="signals">
      {sigs.length === 0 && (
        <div className="sig none"><span className="icon">✓</span>No out-of-control signals in the selected window — process within ±3σ limits.</div>
      )}
      {sigs.map((s, i) => (
        <div className="sig" key={i}>
          <span className="icon">⚠</span>
          <span><b>{s.metric}</b> breached ±3σ control limits at <b>{fmt(s.value, 1)}{s.unit}</b></span>
          <span className="when">{s.day}</span>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [days, setDays] = useState(90);
  const [product, setProduct] = useState('All');
  const [products, setProducts] = useState(['All']);
  const [summary, setSummary] = useState(null);
  const [trends, setTrends] = useState(null);
  const [stepYield, setStepYield] = useState(null);
  const [util, setUtil] = useState(null);
  const [cmp, setCmp] = useState(null);
  const [cmpMetric, setCmpMetric] = useState('yield');

  useEffect(() => { get('products').then(setProducts); }, []);
  useEffect(() => {
    get('summary', { days: Math.min(days, 60), product }).then(setSummary);
    get('trends', { days, product }).then(setTrends);
  }, [days, product]);
  useEffect(() => {
    get('step-yield', { days: Math.min(days, 60) }).then(setStepYield);
    get('utilization', { days: 21 }).then(setUtil);
    get('compare', { days }).then(setCmp);
  }, [days]);

  const sparkFor = { cycle: trends?.cycle.ma7, tput: trends?.throughput.ma7, yield: trends?.yield.ma7 };

  return (
    <div className="wrap">
      <header className="topbar">
        <div className="logo">FAB</div>
        <div>
          <h1>Fab Operations — Manufacturing KPI Dashboard</h1>
          <div className="sub">SQLite · SQL aggregation · React · Plotly — semiconductor line reporting</div>
        </div>
        <div className="spacer" />
        <div className="live"><span className="dot" />fab.db · {days}-day window</div>
      </header>

      <div className="filters">
        <span className="flabel">Range</span>
        <div className="seg">
          {[30, 60, 90].map((d) => (
            <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>{d}d</button>
          ))}
        </div>
        <span className="flabel">Product</span>
        <select value={product} onChange={(e) => setProduct(e.target.value)}>
          {products.map((p) => <option key={p}>{p}</option>)}
        </select>
      </div>

      <div className="tiles">
        {summary?.kpis.map((k) => (
          <KpiTile key={k.key} k={k} spark={sparkFor[k.key]} />
        ))}
      </div>

      <Signals trends={trends} />

      <div className="grid">
        <div className="card c12" style={{ height: 340 }}>
          <h2>Daily Throughput — trend &amp; 14-day forecast</h2>
          <div className="csub">Wafers completing Packaging per day · 7-day moving average · least-squares forecast with ±2σ band · ±3σ anomalies flagged</div>
          <div className="plot">
            {trends && <TrendChart days={trends.days} series={trends.throughput} name="throughput" unit="wafers" color={T.series[0]} />}
          </div>
        </div>

        <div className="card c6" style={{ height: 330 }}>
          <h2>Line Yield — control chart</h2>
          <div className="csub">Daily lot yield vs Shewhart ±3σ limits (baseline: first ⅔ of window)</div>
          <div className="plot">{trends && <ControlChart days={trends.days} series={trends.yield} />}</div>
        </div>

        <div className="card c6" style={{ height: 330 }}>
          <h2>Yield by Process Step</h2>
          <div className="csub">Wafer survival per step, current vs prior period — full process flow</div>
          <div className="plot">{stepYield && <StepYield rows={stepYield} />}</div>
        </div>

        <div className="card c12" style={{ height: 480 }}>
          <h2>Workstation Utilization — last 21 days</h2>
          <div className="csub">Tool-busy hours ÷ available chamber-hours (3 chambers/tool) per workstation per day — SQL aggregation over lot-step history</div>
          <div className="plot">{util && <UtilHeatmap util={util} />}</div>
        </div>

        <div className="card c12" style={{ height: 340 }}>
          <h2>Run Comparison — weekly by product</h2>
          <div className="csub" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            Scenario comparison across production runs
            <span className="seg" style={{ marginLeft: 8 }}>
              {Object.entries(CMP_METRICS).map(([k, [label]]) => (
                <button key={k} className={cmpMetric === k ? 'on' : ''} onClick={() => setCmpMetric(k)}>{label}</button>
              ))}
            </span>
          </div>
          <div className="plot">{cmp && <CompareChart cmp={cmp} metric={cmpMetric} />}</div>
        </div>
      </div>

      <div className="foot">
        Synthetic semiconductor process dataset · {products.length - 1} products · 8-step flow: Wafer Mfg → Oxidation → Photolithography → Etching → Deposition &amp; Ion Implant → Metal Wiring → EDS → Packaging
      </div>
    </div>
  );
}
