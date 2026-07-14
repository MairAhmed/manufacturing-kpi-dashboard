import { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';
import { cfg } from './theme.js';

export default function Plot({ data, layout, style }) {
  const ref = useRef(null);
  useEffect(() => {
    Plotly.react(ref.current, data, layout, cfg);
  }, [data, layout]);
  useEffect(() => () => Plotly.purge(ref.current), []);
  return <div ref={ref} style={{ width: '100%', height: '100%', ...style }} />;
}
