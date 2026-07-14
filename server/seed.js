// Seeds data/fab.db with a synthetic semiconductor production dataset.
// Process flow: Wafer Manufacturing -> Oxidation -> Photolithography -> Etching
//   -> Deposition & Ion Implantation -> Metal Wiring -> Electrical Die Sorting -> Packaging
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
mkdirSync(join(root, 'data'), { recursive: true });
const db = new DatabaseSync(join(root, 'data', 'fab.db'));

// deterministic RNG so the dataset is reproducible
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20260714);
const gauss = () => {
  const u = Math.max(rand(), 1e-9), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

db.exec(`
  DROP TABLE IF EXISTS lot_steps;
  DROP TABLE IF EXISTS lots;
  DROP TABLE IF EXISTS workstations;
  DROP TABLE IF EXISTS process_steps;

  CREATE TABLE process_steps (
    step_id   INTEGER PRIMARY KEY,
    name      TEXT NOT NULL,
    seq       INTEGER NOT NULL
  );
  CREATE TABLE workstations (
    ws_id     INTEGER PRIMARY KEY,
    name      TEXT NOT NULL,
    step_id   INTEGER NOT NULL REFERENCES process_steps(step_id)
  );
  CREATE TABLE lots (
    lot_id    TEXT PRIMARY KEY,
    product   TEXT NOT NULL,
    wafers_in INTEGER NOT NULL,
    start_ts  TEXT NOT NULL,
    end_ts    TEXT,                -- NULL while still in line
    wafers_out INTEGER
  );
  CREATE TABLE lot_steps (
    lot_id    TEXT NOT NULL REFERENCES lots(lot_id),
    step_id   INTEGER NOT NULL REFERENCES process_steps(step_id),
    ws_id     INTEGER NOT NULL REFERENCES workstations(ws_id),
    start_ts  TEXT NOT NULL,
    end_ts    TEXT NOT NULL,
    proc_hours REAL NOT NULL,      -- tool-busy hours (drives utilization)
    wafers_in  INTEGER NOT NULL,
    wafers_out INTEGER NOT NULL,
    PRIMARY KEY (lot_id, step_id)
  );
  CREATE INDEX idx_ls_ws ON lot_steps(ws_id, start_ts);
  CREATE INDEX idx_lots_end ON lots(end_ts);
`);

// step definitions: [name, code, tools, procHours, queueHours, baseYield]
const STEPS = [
  ['Wafer Manufacturing',          'WFM', 2, 10, 6,  0.995],
  ['Oxidation',                    'OXD', 2,  8, 8,  0.992],
  ['Photolithography',             'PHL', 3, 14, 12, 0.965],
  ['Etching',                      'ETC', 3, 12, 10, 0.970],
  ['Deposition & Ion Implantation','DEP', 3, 13, 12, 0.968],
  ['Metal Wiring',                 'MTL', 2, 12, 10, 0.975],
  ['Electrical Die Sorting',       'EDS', 2, 16, 8,  0.940],
  ['Packaging',                    'PKG', 2, 10, 6,  0.985],
];

const insStep = db.prepare('INSERT INTO process_steps VALUES (?,?,?)');
const insWs = db.prepare('INSERT INTO workstations VALUES (?,?,?)');
let wsId = 1;
const wsByStep = [];
STEPS.forEach(([name, code, tools], i) => {
  insStep.run(i + 1, name, i + 1);
  wsByStep[i] = [];
  for (let t = 1; t <= tools; t++) {
    insWs.run(wsId, `${code}-0${t}`, i + 1);
    wsByStep[i].push(wsId++);
  }
});

const PRODUCTS = ['A14 Logic', 'M9 Memory', 'S7 Sensor'];
const DAYS = 150;                        // history depth
const now = new Date('2026-07-14T00:00:00Z').getTime();
const dayMs = 86400000, hrMs = 3600000;
const iso = (t) => new Date(t).toISOString();
const dayOf = (t) => Math.floor((now - t) / dayMs); // days ago at lot start

const insLot = db.prepare('INSERT INTO lots VALUES (?,?,?,?,?,?)');
const insLS = db.prepare('INSERT INTO lot_steps VALUES (?,?,?,?,?,?,?,?)');

// planned process disruptions (days-ago at the time the lot HITS the step)
// - ETC-02 chamber drift: yield slide over the last 35 days  (out-of-control drift)
// - PHL excursion: bad reticle, days 52-50 ago               (yield spike-down)
// - DEP-01 down, days 24-22 ago                              (throughput/util dip)
// - steady photolitho improvement across the whole window     (CI trend)
db.exec('BEGIN');
let lotNum = 1000;
for (let d = DAYS; d >= 0; d--) {
  const lotsToday = 10 + Math.floor(rand() * 5); // 10-14 lot starts/day
  for (let l = 0; l < lotsToday; l++) {
    const product = PRODUCTS[Math.floor(rand() * PRODUCTS.length)];
    const lotId = `LOT-${lotNum++}`;
    const startT = now - d * dayMs + rand() * dayMs;
    let t = startT;
    let wafers = 25;
    const stepRows = [];
    let scrapped = false;

    for (let s = 0; s < STEPS.length && !scrapped; s++) {
      const [, , , procH, queueH, baseY] = STEPS[s];
      const ws = wsByStep[s][Math.floor(rand() * wsByStep[s].length)];
      const ago = (now - t) / dayMs;

      let queue = queueH * (0.6 + rand() * 0.9);
      let proc = procH * (0.85 + rand() * 0.3);
      let y = baseY;

      // continuous-improvement trend on photolithography
      if (s === 2) y += 0.02 * ((DAYS - ago) / DAYS);
      // ETC-02 drift over final 35 days
      if (s === 3 && ws === wsByStep[3][1] && ago < 35) y -= 0.05 * ((35 - ago) / 35);
      // PHL reticle excursion
      if (s === 2 && ago <= 52 && ago >= 50) y -= 0.10;
      // DEP-01 tool down -> long queues at deposition
      if (s === 4 && ago <= 24 && ago >= 22) queue += 30 + rand() * 12;

      y = Math.min(0.999, y + gauss() * 0.008);
      const start = t + queue * hrMs;
      const end = start + proc * hrMs;
      let out = Math.round(wafers * y);
      out = Math.max(0, Math.min(wafers, out));
      stepRows.push([lotId, s + 1, ws, iso(start), iso(end), +proc.toFixed(2), wafers, out]);
      wafers = out;
      t = end;
      if (wafers === 0) scrapped = true;
    }

    const done = t <= now && stepRows.length === STEPS.length;
    insLot.run(lotId, product, 25, iso(startT), done ? iso(t) : null, done ? wafers : null);
    for (const r of stepRows) {
      if (new Date(r[4]).getTime() <= now) insLS.run(...r);
    }
  }
}
db.exec('COMMIT');

const n = db.prepare('SELECT COUNT(*) c FROM lots').get().c;
const m = db.prepare('SELECT COUNT(*) c FROM lot_steps').get().c;
console.log(`Seeded ${n} lots, ${m} lot-step records -> data/fab.db`);
