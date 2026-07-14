// Dark-surface tokens + validated categorical slots (dataviz reference palette)
export const T = {
  page: '#0d0d0d',
  surface: '#1a1a19',
  ink: '#ffffff',
  ink2: '#c3c2b7',
  muted: '#898781',
  grid: '#2c2c2a',
  axis: '#383835',
  border: 'rgba(255,255,255,0.10)',
  series: ['#3987e5', '#199e70', '#c98500', '#008300', '#9085e9'], // fixed order, never cycled
  good: '#0ca30c',
  critical: '#d03b3b',
  warning: '#fab219',
};

// one-hue blue ramp for the utilization heatmap (low recedes toward the dark surface)
export const heatScale = [
  [0.0, '#141d2b'], [0.18, '#0d366b'], [0.36, '#184f95'], [0.54, '#256abf'],
  [0.72, '#3987e5'], [0.88, '#6da7ec'], [1.0, '#b7d3f6'],
];

export const baseLayout = {
  paper_bgcolor: 'rgba(0,0,0,0)',
  plot_bgcolor: 'rgba(0,0,0,0)',
  font: { family: 'system-ui, "Segoe UI", sans-serif', color: T.ink2, size: 12 },
  margin: { l: 52, r: 14, t: 10, b: 36 },
  xaxis: { gridcolor: T.grid, linecolor: T.axis, zeroline: false, tickcolor: 'rgba(0,0,0,0)', automargin: true },
  yaxis: { gridcolor: T.grid, linecolor: T.axis, zeroline: false, tickcolor: 'rgba(0,0,0,0)', automargin: true },
  hoverlabel: { bgcolor: '#242422', bordercolor: T.axis, font: { color: T.ink, size: 12, family: 'system-ui, "Segoe UI", sans-serif' } },
  legend: { orientation: 'h', x: 0, y: 1.16, font: { color: T.ink2, size: 11 } },
  hovermode: 'x unified',
};

export const cfg = { displayModeBar: false, responsive: true };
