'use strict';

/* ============================================================
   ПРИЛОЖЕНИЕ: конструктор каркаса + шаблоны (одно-/двухскатная
   крыша) + расчёт нагрузок по СП 20.13330 + спецификация + смета
   ============================================================ */

const $ = (s) => document.querySelector(s);
const fmtMoney = (n) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(Math.round(n)) + ' ₽';

const LS_KEY = 'konn-state-v2';
const LS_LEADS = 'konn-leads-v1';

const state = {
  variantId: 'v1',
  gridStep: 500,
  colHeight: 3000,
  mode: 'select',
  nodes: {},   // "x,y" -> {x, y, col, colH}
  beams: [],   // {x1, y1, x2, y2}
  anchor: null,
  cursor: null,
  keyCursor: null,
  view: { x: 60, y: 60, scale: 0.1 },
  undoStack: [],
  viewMode: 'plan',   // plan | front | section
  loads: { snow: '2', wind: '2', roof: 'prof', alpha: 10, span: null, spacing: null, manualSpan: false, manualSpacing: false, soil: 150, drift: '0' },
};

function variant() {
  return VARIANTS.find((v) => v.id === state.variantId) || VARIANTS[0];
}
function connFor(v, ways) {
  const w = ways >= 4 ? 4 : Math.max(1, ways);
  return v.connectors.find((c) => c.ways === w) || null;
}

/* ---------- геометрия ---------- */
const snap = (v) => Math.round(v / state.gridStep) * state.gridStep;
const keyOf = (x, y) => x + ',' + y;
function screenToWorld(mx, my) {
  const s = state.view.scale;
  return { x: (mx - state.view.x) / s, y: (my - state.view.y) / s };
}
function w2sX(x) { return state.view.x + x * state.view.scale; }
function w2sY(y) { return state.view.y + y * state.view.scale; }

function degrees() {
  const deg = {};
  for (const b of state.beams) {
    for (const k of [keyOf(b.x1, b.y1), keyOf(b.x2, b.y2)]) deg[k] = (deg[k] || 0) + 1;
  }
  return deg;
}
function nodeArts() {
  const deg = degrees();
  const out = {};
  for (const k in state.nodes) {
    const n = state.nodes[k];
    const ways = (deg[k] || 0) + (n.col ? 1 : 0);
    const c = connFor(variant(), ways);
    if (c) out[k] = { art: c.art, ways };
  }
  return out;
}

/* ---------- undo / persist ---------- */
function snapshot() { return JSON.stringify({ nodes: state.nodes, beams: state.beams }); }
function pushUndo() {
  state.undoStack.push(snapshot());
  if (state.undoStack.length > 60) state.undoStack.shift();
}
function doUndo() {
  const last = state.undoStack.pop();
  if (!last) return;
  const d = JSON.parse(last);
  state.nodes = d.nodes;
  state.beams = d.beams;
  save();
  renderAll();
}
function save() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      variantId: state.variantId, gridStep: state.gridStep, colHeight: state.colHeight,
      nodes: state.nodes, beams: state.beams, view: state.view, loads: state.loads,
    }));
  } catch (e) { /* ignore */ }
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (d && d.nodes && d.beams) {
      state.variantId = d.variantId || 'v1';
      state.gridStep = d.gridStep || 500;
      state.colHeight = d.colHeight || 3000;
      state.nodes = d.nodes;
      state.beams = d.beams;
      if (d.view) state.view = d.view;
      state.loads = Object.assign(state.loads, d.loads || {});
      return true;
    }
  } catch (e) { /* ignore */ }
  return false;
}
function mutate(fn) {
  pushUndo();
  fn();
  cleanup();
  save();
  renderAll();
}
function cleanup() {
  const deg = degrees();
  for (const k in state.nodes) {
    const n = state.nodes[k];
    if (!n.col && !deg[k]) delete state.nodes[k];
  }
}

/* ---------- параметры каркаса (пролёт / шаг) ---------- */
function computeMetrics() {
  const vertical = state.beams.filter((b) => b.x1 === b.x2);
  const horizontal = state.beams.filter((b) => b.y1 === b.y2);
  const pos = (a) => [...new Set(a)].sort((p, q) => p - q);
  const diffs = (a) => a.slice(1).map((v, i) => v - a[i]).filter((d) => d > 0);
  const dx = diffs(pos(vertical.map((b) => b.x1)));
  const dy = diffs(pos(horizontal.map((b) => b.y1)));
  const ds = (dx.length >= dy.length ? dx : dy).slice().sort((a, b) => a - b);
  const spacing = ds.length ? ds[Math.floor(ds.length / 2)] : null;
  let span = 0;
  for (const b of state.beams) span = Math.max(span, Math.abs(b.x2 - b.x1) + Math.abs(b.y2 - b.y1));
  return { span: span || null, spacing };
}

/* ---------- расчёт нагрузок (СП 20.13330.2016) ---------- */
function profileProps(p) {
  const H = Math.max(p.w, p.h), B = Math.min(p.w, p.h), t = p.t;
  const A = B * H - (B - 2 * t) * (H - 2 * t);                       // мм²
  const I = (B * H ** 3 - (B - 2 * t) * (H - 2 * t) ** 3) / 12;      // мм⁴ (сильная ось)
  const Iweak = (H * B ** 3 - (H - 2 * t) * (B - 2 * t) ** 3) / 12; // мм⁴ (слабая ось)
  return { H, B, t, A, I, Iweak, W: I / (H / 2), i: Math.sqrt(Iweak / A) };
}

/* коэффициент продольного изгиба φ по СП 16.13330 (интерполяция таблицы для С245) */
const PHI_TABLE = [[0, 1], [10, 0.99], [20, 0.97], [30, 0.94], [40, 0.90], [50, 0.85], [60, 0.79], [70, 0.72], [80, 0.65], [90, 0.57], [100, 0.50], [110, 0.44], [120, 0.39]];
function phiFor(lambda) {
  if (lambda <= 0) return 1;
  if (lambda >= 120) return 0.39;
  for (let i = 0; i < PHI_TABLE.length - 1; i++) {
    const [l0, p0] = PHI_TABLE[i], [l1, p1] = PHI_TABLE[i + 1];
    if (lambda >= l0 && lambda <= l1) return p0 + (p1 - p0) * (lambda - l0) / (l1 - l0);
  }
  return 1;
}
function spanLimits(prof, qd, qn, sigmaAllow) {
  const pr = profileProps(prof);
  const Ls = Math.sqrt((8 * pr.W * sigmaAllow) / qd);              // по прочности, мм
  const Ld = Math.cbrt((384 * STEEL.E * pr.I) / (5 * qn * 250));   // по прогибу l/250, мм
  return { Ls, Ld, Lmax: Math.min(Ls, Ld) };
}

function computeLoads() {
  const L = state.loads;
  const m = computeMetrics();
  const span = L.manualSpan && L.span ? L.span : (m.span || 4000);
  const spacing = L.manualSpacing && L.spacing ? L.spacing : (m.spacing || 1000);

  const Sg = (SNOW_REGIONS[L.snow] || SNOW_REGIONS['2']).sg;          // кПа, нормативная снеговая
  const w0 = (WIND_REGIONS[L.wind] || WIND_REGIONS['2']).w0;          // кПа, нормативная ветровая
  const alpha = Math.max(0, Math.min(60, L.alpha || 0));
  const mu = alpha <= 30 ? 1 : (alpha >= 60 ? 0 : (60 - alpha) / 30); // коэф. уклона
  const drift = SNOW_DRIFTS[L.drift] || SNOW_DRIFTS['0'];
  const driftK = drift.k;                                            // снеговой мешок
  const g = (ROOF_MATS[L.roof] || ROOF_MATS.prof).g;                  // кПа, собственный вес кровли
  const snowN = Sg * mu * driftK;                                     // нормативная снеговая, кПа
  const snowD = 1.4 * snowN;                                          // расчётная снеговая, кПа

  const spacingM = spacing / 1000;
  const qd = (snowD + 1.3 * g) * spacingM;   // расчётная на балку, кН/м
  const qn = (snowN + g) * spacingM;        // нормативная на балку, кН/м

  // --- балка ---
  const pr = profileProps(variant().profiles.beam);
  const sigmaAllow = STEEL.Ry * STEEL.gammaC;       // 216 МПа
  const M = qd * span * span / 8;                   // Н·мм
  const sigma = M / pr.W;                           // МПа
  const strengthOK = sigma <= sigmaAllow;
  const margin = strengthOK ? sigmaAllow / sigma : 0;
  const lim = spanLimits(variant().profiles.beam, qd, qn, sigmaAllow);
  const f = (5 * qn * span ** 4) / (384 * STEEL.E * pr.I);  // мм
  const fLimit = span / 250;
  const deflectionOK = f <= fLimit;

  // --- колонны: сжатие и устойчивость ---
  const colNodes = Object.values(state.nodes).filter((n) => n.col);
  const colCount = colNodes.length;
  const maxColH = colCount ? Math.max(...colNodes.map((n) => n.colH || state.colHeight)) : state.colHeight;
  const colArea = boundingArea();
  const trib = colCount > 0 ? colArea / colCount : 0;                 // м² на колонну
  const colPr = profileProps(variant().profiles.post);
  const selfW = colPr.A / 1e6 * (maxColH / 1000) * 7850 * 9.81 / 1000; // кН, вес стойки
  const qAreaD = snowD + 1.3 * (g + 0.2);                            // кПа, на колонну
  const qAreaN = snowN + g + 0.2;                                    // кПа, нормативная
  const Ncol = qAreaD * trib + selfW;                                // кН
  const NcolService = qAreaN * trib + selfW;                         // кН
  const lambda = maxColH / colPr.i;                                  // µ = 1
  const phi = phiFor(lambda);
  const sigmaC = (Ncol * 1000) / (phi * colPr.A);                    // МПа
  const columnOK = sigmaC <= sigmaAllow;

  // --- фундамент ---
  const soil = Math.max(50, +L.soil || 150);                         // кПа
  const footingArea = NcolService / soil;                            // м²
  const footingSide = Math.max(0.4, Math.sqrt(footingArea));         // м

  // --- ветер: отрыв и анкеровка ---
  const cUp = 0.6;                                                   // коэф. отсоса
  const wUp = 1.4 * w0 * cUp;                                        // кПа расчётная
  const deadSelf = g + 0.2;                                          // кровля + каркас, кПа
  const uplift = Math.max(0, wUp - deadSelf);
  const anchorForce = uplift * trib;                                 // кН на колонну
  const anchors = uplift <= 0 ? 2 : Math.max(2, Math.ceil(anchorForce / 8));

  // --- болтовые узлы: реакция балок → усилие на болт ---
  const reaction = {};
  for (const b of state.beams) {
    const lenM = (Math.abs(b.x2 - b.x1) + Math.abs(b.y2 - b.y1)) / 1000;
    const Rend = qd * lenM / 2;                     // кН, шарнирная балка
    for (const k of [keyOf(b.x1, b.y1), keyOf(b.x2, b.y2)]) reaction[k] = (reaction[k] || 0) + Rend;
  }
  const Ab = Math.PI * BOLT.d ** 2 / 4;                                  // мм²
  const boltShearCap = BOLT.Rbs * Ab / 1000;                             // кН на болт, срез
  const tMin = Math.min(variant().profiles.post.t, variant().profiles.beam.t);
  const boltBearingCap = BOLT.Rbp * BOLT.d * tMin / 1000;                 // кН на болт, смятие
  const boltCap = Math.min(boltShearCap, boltBearingCap);                 // лимитирующий критерий
  const arts = nodeArts();
  const joints = [];
  for (const k in arts) {
    const c = variant().connectors.find((x) => x.art === arts[k].art);
    const bolts = c ? c.boltCount : 4;
    const force = reaction[k] || 0;
    const perBolt = force / bolts;
    joints.push({ key: k, art: arts[k].art, name: c ? c.name : '', bolts, force, perBolt,
      cap: boltCap, ratio: perBolt / boltCap, ok: perBolt <= boltCap });
  }
  joints.sort((a, b) => b.ratio - a.ratio);
  const jointOK = joints.every((j) => j.ok);
  const worstJoint = joints[0] || null;

  // --- горизонтальная ветровая нагрузка и вертикальные связи ---
  const spanM = span / 1000, colHM = maxColH / 1000;
  const frameArea = spanM * colHM * 0.15;                                // м², ориентировочная ветровая площадь каркаса
  const windForce = 1.4 * w0 * 0.8 * frameArea;                          // кН, горизонтальная сила
  const anchorShearPer = colCount ? windForce / (colCount * anchors) : windForce; // кН на анкер
  const anchorShearOK = anchorShearPer <= 8;                             // допуск 8 кН на хим анкер М12
  const bracingRequired = maxColH > 2500 && (w0 >= 0.38 || span > 6000);

  // --- допустимые пролёты по вариантам ---
  const spanTable = VARIANTS.map((v) => {
    const l = spanLimits(v.profiles.beam, qd, qn, sigmaAllow);
    return { name: v.name, profile: v.profiles.beam.name, Ls: l.Ls, Ld: l.Ld, Lmax: l.Lmax, ok: span <= l.Lmax };
  });

  return {
    Sg, w0, alpha, mu, driftK, driftName: drift.name, snowN, snowD,
    span, spacing, qd, qn, M, sigma, sigmaAllow,
    strengthOK, margin, LmaxStrength: lim.Ls, LmaxDefl: lim.Ld, f, fLimit, deflectionOK,
    colPr, colCount, maxColH, trib, Ncol, NcolService, lambda, phi, sigmaC, columnOK,
    soil, footingArea, footingSide, wUp, uplift, anchorForce, anchors,
    joints, jointOK, worstJoint, boltShearCap, boltBearingCap, boltCap, boltGrade: BOLT.grade,
    windForce, frameArea, anchorShearPer, anchorShearOK, bracingRequired,
    colArea, spanTable, I: pr.I, W: pr.W, p: variant().profiles.beam, metrics: m,
  };
}
function boundingArea() {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const pts = [];
  for (const k in state.nodes) pts.push(state.nodes[k]);
  for (const b of state.beams) pts.push({ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 });
  for (const q of pts) { minx = Math.min(minx, q.x); miny = Math.min(miny, q.y); maxx = Math.max(maxx, q.x); maxy = Math.max(maxy, q.y); }
  if (!pts.length) return 0;
  return ((maxx - minx) * (maxy - miny)) / 1e6; // м²
}

/* ---------- расчёт спецификации ---------- */
function computeSpec() {
  const v = variant();
  const arts = nodeArts();

  const connMap = {};
  for (const k in arts) {
    const art = arts[k].art;
    connMap[art] = (connMap[art] || 0) + 1;
  }
  let colCount = 0;
  for (const k in state.nodes) if (state.nodes[k].col) colCount++;
  const base = v.connectors.find((c) => c.type === 'опора');
  if (colCount > 0 && base) connMap[base.art] = (connMap[base.art] || 0) + colCount;

  const conns = v.connectors
    .filter((c) => connMap[c.art])
    .map((c) => ({ art: c.art, name: c.name, qty: connMap[c.art], price: c.price, boltCount: c.boltCount, sum: connMap[c.art] * c.price }));

  const tubeMap = {};
  const addTube = (prof, lenMm) => {
    const len = Math.ceil(lenMm / 500) * 500;
    const key = prof.name + '|' + len;
    if (!tubeMap[key]) tubeMap[key] = { name: prof.name, len, qty: 0, pricePerM: prof.pricePerM };
    tubeMap[key].qty += 1;
  };
  for (const b of state.beams) {
    const lenMm = Math.abs(b.x2 - b.x1) + Math.abs(b.y2 - b.y1);
    addTube(v.profiles.beam, lenMm);
  }
  for (const k in state.nodes) {
    const n = state.nodes[k];
    if (n.col) addTube(v.profiles.post, n.colH || state.colHeight);
  }
  const tubes = Object.values(tubeMap).map((t) => ({ ...t, sum: (t.len / 1000) * t.pricePerM * t.qty }));

  const bolts = conns.reduce((a, c) => a + c.qty * c.boltCount, 0);
  const sumTubes = tubes.reduce((a, t) => a + t.sum, 0);
  const sumConns = conns.reduce((a, c) => a + c.sum, 0);
  const sumBolts = bolts * BOLT.price;
  const total = sumTubes + sumConns + sumBolts;

  return { variant: v, tubes, conns, bolts, sumTubes, sumConns, sumBolts, total, colCount };
}

/* ---------- рендер canvas ---------- */
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

function renderSVG() {
  const svg = $('#canvas');
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  if (rect.width < 10) return;
  svg.setAttribute('viewBox', '0 0 ' + Math.round(rect.width) + ' ' + Math.round(rect.height));
  if (state.viewMode !== 'plan') { renderElevation(rect); return; }

  const s = state.view.scale;
  const parts = [];
  const wx0 = (0 - state.view.x) / s, wx1 = (rect.width - state.view.x) / s;
  const wy0 = (0 - state.view.y) / s, wy1 = (rect.height - state.view.y) / s;
  const step = state.gridStep;
  const gx0 = Math.floor(wx0 / step) * step, gy0 = Math.floor(wy0 / step) * step;
  parts.push('<g stroke="#e2e8f0" stroke-width="1">');
  for (let x = gx0; x <= wx1; x += step) parts.push('<line x1="' + w2sX(x).toFixed(1) + '" y1="0" x2="' + w2sX(x).toFixed(1) + '" y2="' + Math.round(rect.height) + '"/>');
  for (let y = gy0; y <= wy1; y += step) parts.push('<line x1="0" y1="' + w2sY(y).toFixed(1) + '" x2="' + Math.round(rect.width) + '" y2="' + w2sY(y).toFixed(1) + '"/>');
  parts.push('</g>');

  const bw = Math.max(6, variant().profiles.beam.w * s);
  parts.push('<g stroke="#475569" stroke-width="' + bw.toFixed(1) + '" stroke-linecap="butt">');
  for (const b of state.beams) {
    parts.push('<line data-beam="1" x1="' + w2sX(b.x1) + '" y1="' + w2sY(b.y1) + '" x2="' + w2sX(b.x2) + '" y2="' + w2sY(b.y2) + '"/>');
  }
  parts.push('</g>');

  const cs = Math.max(10, variant().profiles.post.w * s);
  for (const k in state.nodes) {
    const n = state.nodes[k];
    if (!n.col) continue;
    parts.push('<rect x="' + (w2sX(n.x) - cs / 2) + '" y="' + (w2sY(n.y) - cs / 2) + '" width="' + cs + '" height="' + cs + '" rx="2" fill="#b91c1c" stroke="#7f1d1d"/>');
  }

  parts.push('<g fill="#fff" stroke="#94a3b8" stroke-width="1.5">');
  for (const k in state.nodes) {
    const n = state.nodes[k];
    parts.push('<circle cx="' + w2sX(n.x) + '" cy="' + w2sY(n.y) + '" r="4.5"/>');
  }
  parts.push('</g>');

  if (state.anchor && state.cursor) {
    parts.push('<line x1="' + w2sX(state.anchor.x) + '" y1="' + w2sY(state.anchor.y) + '" x2="' + w2sX(state.cursor.x) + '" y2="' + w2sY(state.cursor.y) + '" stroke="#dc2626" stroke-width="3" stroke-dasharray="7 5"/>');
    parts.push('<circle cx="' + w2sX(state.anchor.x) + '" cy="' + w2sY(state.anchor.y) + '" r="6" fill="none" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 3"/>');
  }

  if (state.keyCursor) {
    const cx = w2sX(state.keyCursor.x), cy = w2sY(state.keyCursor.y);
    parts.push('<g data-key-cursor="1" pointer-events="none" stroke="#b91c1c" stroke-width="1.5"><line x1="' + (cx - 11) + '" y1="' + cy + '" x2="' + (cx + 11) + '" y2="' + cy + '"/><line x1="' + cx + '" y1="' + (cy - 11) + '" x2="' + cx + '" y2="' + (cy + 11) + '"/><circle cx="' + cx + '" cy="' + cy + '" r="4" fill="none"/></g>');
  }

  const arts = nodeArts();
  parts.push('<g font-family="Arial, sans-serif" font-size="11" font-weight="bold">');
  for (const k in arts) {
    const n = state.nodes[k];
    const t = arts[k].art;
    const wpx = t.length * 7.4 + 12;
    const bx = Math.min(w2sX(n.x) + 9, rect.width - wpx - 4), by = w2sY(n.y) - 25;
    parts.push('<rect x="' + bx + '" y="' + by + '" width="' + wpx + '" height="18" rx="4" fill="#fde047" stroke="#ca8a04"/>');
    parts.push('<text x="' + (bx + 6) + '" y="' + (by + 13.5) + '" fill="#111">' + esc(t) + '</text>');
  }
  parts.push('</g>');

  svg.innerHTML = parts.join('');
  svg.setAttribute('data-zoom', state.view.scale.toFixed(3));
}

/* ---------- фасад / разрез ---------- */
function renderElevation(rect) {
  const svg = $('#canvas');
  const isSection = state.viewMode === 'section';
  const cols = Object.values(state.nodes).filter((n) => n.col);
  const H = (n) => (n.colH || state.colHeight);
  const parts = [];

  if (!cols.length) {
    parts.push('<text x="' + rect.width / 2 + '" y="' + rect.height / 2 + '" text-anchor="middle" fill="#64748b" font-size="14" font-family="Arial">Постройте каркас в режиме «План», чтобы увидеть ' + (isSection ? 'разрез' : 'фасад') + '</text>');
    svg.innerHTML = parts.join('');
    return;
  }

  // горизонтальная ось: разрез — по ширине (Y), фасад — по длине (X)
  const hOf = (n) => (isSection ? n.y : n.x);
  const groups = {};
  for (const n of cols) {
    const k = hOf(n);
    (groups[k] = groups[k] || []).push(H(n));
  }
  const positions = Object.keys(groups).map(Number).sort((a, b) => a - b);
  const roofH = positions.map((p) => (isSection ? Math.max(...groups[p]) : Math.min(...groups[p])));
  const maxH = Math.max(...cols.map(H));
  const minRoof = Math.min(...roofH);

  // сетка по высоте и горизонтали (0,5 м)
  const step = 500;
  const wx0 = (0 - state.view.x) / state.view.scale, wx1 = (rect.width - state.view.x) / state.view.scale;
  const wy0 = (0 - state.view.y) / state.view.scale, wy1 = (rect.height - state.view.y) / state.view.scale;
  parts.push('<g stroke="#eef2f7" stroke-width="1">');
  for (let hx = Math.floor(wx0 / step) * step; hx <= wx1; hx += step) parts.push('<line x1="' + w2sX(hx) + '" y1="0" x2="' + w2sX(hx) + '" y2="' + rect.height + '"/>');
  for (let hy = Math.floor(wy0 / step) * step; hy <= wy1; hy += step) parts.push('<line x1="0" y1="' + w2sY(hy) + '" x2="' + rect.width + '" y2="' + w2sY(hy) + '"/>');
  parts.push('</g>');

  // земля
  const groundY = w2sY(0);
  parts.push('<line x1="0" y1="' + groundY + '" x2="' + rect.width + '" y2="' + groundY + '" stroke="#0f172a" stroke-width="3"/>');

  // колонны
  for (const n of cols) {
    const x = w2sX(hOf(n));
    const hpx = H(n) * state.view.scale;
    parts.push('<line x1="' + x + '" y1="' + groundY + '" x2="' + x + '" y2="' + (groundY - hpx) + '" stroke="#b91c1c" stroke-width="7" stroke-linecap="butt"/>');
    parts.push('<rect x="' + (x - 5) + '" y="' + (groundY - 6) + '" width="10" height="6" fill="#7f1d1d"/>');
  }

  // линия кровли
  const roofPts = positions.map((p, i) => [w2sX(p), groundY - roofH[i] * state.view.scale]);
  if (roofPts.length > 1) {
    parts.push('<polyline points="' + roofPts.map((q) => q[0] + ',' + q[1]).join(' ') + '" fill="none" stroke="#334155" stroke-width="8" stroke-linejoin="round"/>');
  }
  // конёк / линия ската
  if (!isSection && maxH > minRoof + 100) {
    parts.push('<line x1="' + roofPts[0][0] + '" y1="' + (groundY - maxH * state.view.scale) + '" x2="' + roofPts[roofPts.length - 1][0] + '" y2="' + (groundY - maxH * state.view.scale) + '" stroke="#94a3b8" stroke-width="2" stroke-dasharray="8 5"/>');
  }

  // размеры и подписи
  const x0 = w2sX(positions[0]), x1 = w2sX(positions[positions.length - 1]);
  const dimY = groundY + 34;
  parts.push('<g font-family="Arial" font-size="12" fill="#475569">');
  parts.push('<line x1="' + x0 + '" y1="' + dimY + '" x2="' + x1 + '" y2="' + dimY + '" stroke="#94a3b8" marker-start="url(#arr)" marker-end="url(#arr)"/>');
  const dimLen = positions[positions.length - 1] - positions[0];
  parts.push('<text x="' + ((x0 + x1) / 2 - 20) + '" y="' + (dimY + 16) + '">' + (dimLen / 1000).toLocaleString('ru-RU') + ' м</text>');
  // высоты
  const hx = x1 + 18;
  parts.push('<line x1="' + hx + '" y1="' + groundY + '" x2="' + hx + '" y2="' + (groundY - maxH * state.view.scale) + '" stroke="#94a3b8"/>');
  parts.push('<text x="' + (hx + 4) + '" y="' + (groundY - maxH * state.view.scale - 6) + '">h = ' + (maxH / 1000).toLocaleString('ru-RU') + ' м</text>');
  parts.push('<text x="' + (hx + 4) + '" y="' + (groundY - 4) + '">0,00</text>');
  // уклон
  parts.push('<text x="' + (x0 + 6) + '" y="' + (groundY - maxH * state.view.scale - 12) + '">α = ' + (state.loads.alpha || 0) + '°</text>');
  parts.push('</g>');
  parts.push('<defs><marker id="arr" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8" fill="none" stroke="#94a3b8" stroke-width="1.2"/></marker></defs>');

  // подпись вида
  parts.push('<text x="14" y="24" font-family="Arial" font-size="13" font-weight="bold" fill="#334155">' + (isSection ? 'РАЗРЕЗ (поперёк ската)' : 'ФАСАД') + '</text>');
  parts.push('<text x="14" y="42" font-family="Arial" font-size="12" fill="#64748b">' + (isSection ? 'Вид с торца: видно уклон и высоты стоек' : 'Вид сбоку: видно высоты стоек и линию кровли') + '</text>');

  svg.innerHTML = parts.join('');
}

/* ---------- рендер спецификации ---------- */
let lastSpec = null;

function announceBuilder(msg) {
  const el = $('#builderStatus');
  if (el) el.textContent = msg;
}

function renderSpec() {
  lastSpec = computeSpec();
  const sp = lastSpec;
  const rows = [];
  if (sp.tubes.length) {
    rows.push('<h3>Трубы</h3><table class="spec-table"><tr><th>Наименование</th><th>Кол-во</th><th>Сумма</th></tr>');
    for (const t of sp.tubes) {
      rows.push('<tr><td>' + esc(t.name) + '<div class="muted">' + (t.len / 1000).toLocaleString('ru-RU') + ' м × ' + t.qty + ' шт</div></td><td>' + t.qty + ' шт</td><td>' + fmtMoney(t.sum) + '</td></tr>');
    }
    rows.push('</table>');
  }
  if (sp.conns.length) {
    rows.push('<h3>Коннекторы</h3><table class="spec-table"><tr><th>Артикул</th><th>Наименование</th><th>Кол-во</th><th>Сумма</th></tr>');
    for (const c of sp.conns) {
      rows.push('<tr><td><b>' + esc(c.art) + '</b></td><td>' + esc(c.name) + '</td><td>' + c.qty + ' шт</td><td>' + fmtMoney(c.sum) + '</td></tr>');
    }
    rows.push('</table>');
  }
  if (sp.bolts) {
    rows.push('<h3>Крепёж</h3><table class="spec-table"><tr><th>Наименование</th><th>Кол-во</th><th>Сумма</th></tr>');
    rows.push('<tr><td>' + esc(BOLT.name) + '</td><td>' + sp.bolts + ' шт</td><td>' + fmtMoney(sp.sumBolts) + '</td></tr></table>');
  }
  if (!sp.tubes.length && !sp.conns.length) {
    rows.push('<p class="muted">Пусто. Выберите шаблон конструкции или поставьте колонны и нарисуйте балки.</p>');
  }
  rows.push('<div class="spec-total"><span>Итого <span class="demo">демо</span>:</span><b>' + fmtMoney(sp.total) + '</b></div>');
  $('#specBody').innerHTML = rows.join('');
  announceBuilder('Смета обновлена: ' + (sp.tubes.length + sp.conns.length) + ' позиций, итого ' + fmtMoney(sp.total) + '.');
}

/* ---------- рендер нагрузок ---------- */
function optionList(obj, sel) {
  return Object.entries(obj).map(([k, v]) => '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>Район ' + v.name + '</option>').join('');
}
function matList(sel) {
  return Object.entries(ROOF_MATS).map(([k, v]) => '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(v.name) + '</option>').join('');
}
function verdict(ok, textOk, textBad) {
  return ok
    ? '<span class="verdict ok">✓ ' + textOk + '</span>'
    : '<span class="verdict bad">✗ ' + textBad + '</span>';
}

function renderLoads() {
  const host = $('#loadsBody');
  if (!host) return;
  if (!state.beams.length) {
    host.innerHTML = '<p class="muted">Сначала постройте каркас — выберите шаблон конструкции или нарисуйте его вручную. Расчёт появится автоматически.</p>';
    return;
  }
  const r = computeLoads();
  const L = state.loads;
  const alphaShown = r.alpha.toLocaleString('ru-RU');
  const h = [];

  const allOk = r.strengthOK && r.deflectionOK && r.columnOK && r.jointOK && r.anchorShearOK;
  const chip = (ok, label, val) => '<div class="sum-chip ' + (ok === null ? '' : ok ? 'ok' : 'bad') + '"><span>' + label + '</span><b>' + val + '</b></div>';
  h.push('<div class="sum-row">');
  h.push(chip(r.strengthOK, 'Прочность', r.strengthOK ? '✓' : '✗'));
  h.push(chip(r.deflectionOK, 'Прогиб', r.deflectionOK ? '✓' : '✗'));
  h.push(chip(r.columnOK, 'Колонна', r.columnOK ? '✓' : '✗'));
  h.push(chip(r.jointOK, 'Болты', r.jointOK ? '✓' : '✗'));
  h.push(chip(null, 'Связи', r.bracingRequired ? 'нужны' : 'по схеме'));
  h.push(chip(null, 'Пролёт ≤', (Math.min(r.LmaxStrength, r.LmaxDefl) / 1000).toFixed(1).replace('.', ',') + ' м'));
  h.push(chip(null, 'Анкеры', r.anchors + ' × М12'));
  h.push('</div>');
  h.push('<p class="muted" style="margin:0 0 12px">' + (allOk ? 'Итог: конструкция проходит по прочности, прогибу, устойчивости, болтам и анкерам при выбранных нагрузках.' : 'Итог: есть замечания — смотрите подсветку и рекомендации ниже.') + '</p>');

  h.push('<h3>Исходные данные</h3>');
  h.push('<div class="ld-grid">');
  h.push('<label>Снеговой район (СП 20.13330)<select data-load="snow">' + optionList(SNOW_REGIONS, L.snow) + '</select></label>');
  h.push('<label>Ветровой район<select data-load="wind">' + optionList(WIND_REGIONS, L.wind) + '</select></label>');
  h.push('<label>Кровельное покрытие<select data-load="roof">' + matList(L.roof) + '</select></label>');
  h.push('<label>Снеговой мешок<select data-load="drift">' + Object.entries(SNOW_DRIFTS).map(([k, v]) => '<option value="' + k + '"' + (k === L.drift ? ' selected' : '') + '>' + esc(v.name) + ' (×' + v.k.toFixed(1).replace('.', ',') + ')</option>').join('') + '</select></label>');
  h.push('<label>Уклон ската, °<input data-load="alpha" type="number" min="0" max="60" step="1" value="' + alphaShown + '"></label>');
  h.push('<label>Пролёт балки, м<input data-load="span" type="number" min="0.5" max="12" step="0.1" value="' + (r.span / 1000).toLocaleString('ru-RU') + '"></label>');
  h.push('<label>Шаг балок, м<input data-load="spacing" type="number" min="0.3" max="6" step="0.1" value="' + (r.spacing / 1000).toLocaleString('ru-RU') + '"></label>');
  h.push('<label>Грунт: несущая способность R, кПа<input data-load="soil" type="number" min="50" max="500" step="10" value="' + r.soil + '"></label>');
  h.push('</div>');
  h.push('<p class="muted">Пролёт и шаг определяются по вашему чертежу автоматически; при изменении значений вручную — принимаются введённые.</p>');

  h.push('<h3>Снеговая нагрузка</h3><table class="spec-table">');
  h.push('<tr><td>Нормативный вес снегового покрова S<sub>g</sub></td><td><b>' + r.Sg.toLocaleString('ru-RU') + ' кПа</b> (' + Math.round(r.Sg * 102) + ' кг/м²)</td></tr>');
  h.push('<tr><td>Коэффициент уклона μ (α = ' + alphaShown + '°)</td><td><b>' + r.mu.toFixed(2).replace('.', ',') + '</b></td></tr>');
  h.push('<tr><td>Снеговой мешок (примыкание / перепад)</td><td><b>' + esc(r.driftName) + ' ×' + r.driftK.toFixed(1).replace('.', ',') + '</b></td></tr>');
  h.push('<tr><td>Расчётная снеговая с мешком (×1,4)</td><td><b>' + r.snowD.toFixed(2).replace('.', ',') + ' кПа</b></td></tr>');
  h.push('</table>');

  h.push('<h3>Проверка балки «' + esc(r.p.name) + '»</h3><table class="spec-table">');
  h.push('<tr><td>Расчётная нагрузка на балку</td><td><b>' + r.qd.toFixed(2).replace('.', ',') + ' кН/м</b></td></tr>');
  h.push('<tr><td>Изгибающий момент M (пролёт ' + (r.span / 1000).toLocaleString('ru-RU') + ' м)</td><td><b>' + (r.M / 1e6).toFixed(2).replace('.', ',') + ' кН·м</b></td></tr>');
  h.push('<tr><td>Напряжение σ / допустимое R<sub>y</sub>γ<sub>c</sub> = ' + r.sigmaAllow.toFixed(0) + ' МПа</td><td><b>' + r.sigma.toFixed(0) + ' МПа</b> ' + verdict(r.strengthOK, 'запас ×' + r.margin.toFixed(2).replace('.', ','), 'ПРЕВЫШЕНИЕ') + '</td></tr>');
  h.push('<tr><td>Прогиб f (нормативная ' + r.qn.toFixed(2).replace('.', ',') + ' кН/м)</td><td><b>' + r.f.toFixed(0) + ' мм</b> из ' + r.fLimit.toFixed(0) + ' мм ' + verdict(r.deflectionOK, 'в норме (l/250)', 'ПРЕВЫШЕНИЕ (l/250)') + '</td></tr>');
  h.push('<tr><td>Максимальный допустимый пролёт</td><td><b>' + (Math.min(r.LmaxStrength, r.LmaxDefl) / 1000).toFixed(1).replace('.', ',') + ' м</b> (по прочности ' + (r.LmaxStrength / 1000).toFixed(1).replace('.', ',') + ' м, по прогибу ' + (r.LmaxDefl / 1000).toFixed(1).replace('.', ',') + ' м)</td></tr>');
  h.push('</table>');

  // советы по результатам
  const tips = [];
  if (!r.strengthOK || !r.deflectionOK) {
    tips.push('Уменьшите шаг балок или пролёт. При текущей нагрузке допустимый пролёт ≤ <b>' + (Math.min(r.LmaxStrength, r.LmaxDefl) / 1000).toFixed(1).replace('.', ',') + ' м</b>.');
    tips.push('Либо сдвойте балки в узлах, перейдите на «Вариант 1 — Силовой 100×100» или уменьшите снеговой район (если он выбран неверно).');
  } else {
    tips.push('Прочность и жёсткость обеспечены с запасом ×' + r.margin.toFixed(2).replace('.', ',') + ' по прочности.');
  }
  if (r.worstJoint && !r.jointOK) {
    tips.push('Узел <b>' + esc(r.worstJoint.art) + '</b>: ' + r.worstJoint.perBolt.toFixed(2).replace('.', ',') +
      ' кН/болт при допуске ' + r.boltCap.toFixed(1).replace('.', ',') + ' кН. Нужно усилить узел или увеличить число болтов — согласуйте с производителем.');
  }
  if (r.bracingRequired) {
    tips.push('При высоте ' + (r.maxColH / 1000).toFixed(1).replace('.', ',') + ' м и ветровом районе ' +
      esc((WIND_REGIONS[L.wind] || {}).name || '') + ' предусмотрите <b>диагональные связи</b> в вертикальных плоскостях по периметру: без них каркас работает как шарнирный механизм.');
  }
  h.push('<div class="tips">' + tips.map((t) => '<p>' + t + '</p>').join('') + '</div>');

  // колонна
  h.push('<h3>Колонна «' + esc(variant().profiles.post.name) + '» — сжатие и устойчивость</h3><table class="spec-table">');
  h.push('<tr><td>Нагрузка на колонну N (площадь захвата ' + r.trib.toFixed(1).replace('.', ',') + ' м²)</td><td><b>' + r.Ncol.toFixed(1).replace('.', ',') + ' кН</b> (' + Math.round(r.Ncol * 102) + ' кгс)</td></tr>');
  h.push('<tr><td>Высота, гибкость λ = H / i</td><td>' + (r.maxColH / 1000).toLocaleString('ru-RU') + ' м, λ = ' + r.lambda.toFixed(0) + '</td></tr>');
  h.push('<tr><td>Коэффициент устойчивости φ</td><td><b>' + r.phi.toFixed(2).replace('.', ',') + '</b> (СП 16.13330, табл. Д.1)</td></tr>');
  h.push('<tr><td>Напряжение σ = N/(φ·A) / допустимое ' + r.sigmaAllow.toFixed(0) + ' МПа</td><td><b>' + r.sigmaC.toFixed(0) + ' МПа</b> ' + verdict(r.columnOK, 'запас ×' + (r.sigmaAllow / r.sigmaC).toFixed(2).replace('.', ','), 'ПРЕВЫШЕНИЕ') + '</td></tr>');
  h.push('</table>');

  // болтовые узлы
  h.push('<h3>Проверка болтовых узлов (М12; расчётная предпосылка — кл. ' + esc(r.boltGrade) + ')</h3><table class="spec-table">');
  h.push('<tr><td>Допуск на болт: срез ' + r.boltShearCap.toFixed(1).replace('.', ',') + ' кН, смятие стенки t = ' +
    Math.min(variant().profiles.post.t, variant().profiles.beam.t) + ' мм — ' + r.boltBearingCap.toFixed(1).replace('.', ',') + ' кН</td><td><b>принято ' + r.boltCap.toFixed(1).replace('.', ',') + ' кН</b></td></tr>');
  h.push('<tr><td>Наиболее нагруженный узел ' + esc(r.worstJoint ? r.worstJoint.art : '—') + '</td><td>' +
    (r.worstJoint ? esc(r.worstJoint.key) + ' · ' + r.worstJoint.bolts + ' болт. · ' + r.worstJoint.perBolt.toFixed(2).replace('.', ',') +
      ' кН/болт · запас ×' + (1 / r.worstJoint.ratio).toFixed(1).replace('.', ',') : 'узлов нет') + '</td></tr>');
  h.push('<tr><td>Все узлы каркаса</td><td>' + verdict(r.jointOK, 'проходят (' + r.joints.length + ' шт)', 'требуется усиление') + '</td></tr>');
  h.push('</table>');
  if (r.joints.length > 1) {
    h.push('<details class="joint-details"><summary>Показать ' + Math.min(5, r.joints.length) + ' самых нагруженных узлов</summary><table class="spec-table"><tr><th>Узел</th><th>Болтов</th><th>Усилие, кН</th><th>На болт, кН</th><th>Допуск</th></tr>');
    for (const j of r.joints.slice(0, 5)) {
      h.push('<tr><td>' + esc(j.art) + ' ' + esc(j.key) + '</td><td>' + j.bolts + '</td><td>' + j.force.toFixed(1).replace('.', ',') + '</td><td>' + j.perBolt.toFixed(2).replace('.', ',') + '</td><td>' + verdict(j.ok, 'норма', 'превышение') + '</td></tr>');
    }
    h.push('</table></details>');
  }

  // фундамент
  h.push('<h3>Фундамент (рекомендация)</h3><table class="spec-table">');
  h.push('<tr><td>Несущая способность грунта R</td><td><b>' + r.soil + ' кПа</b> (подставьте по геологии; песок плотный ~200, суглинок ~150, глина ~100)</td></tr>');
  h.push('<tr><td>Нагрузка на основание (эксплуатационная)</td><td><b>' + r.NcolService.toFixed(1).replace('.', ',') + ' кН</b></td></tr>');
  h.push('<tr><td>Минимальная подошва (квадратная)</td><td><b>' + r.footingSide.toFixed(2).replace('.', ',') + ' × ' + r.footingSide.toFixed(2).replace('.', ',') + ' м</b> (A = ' + r.footingArea.toFixed(2).replace('.', ',') + ' м²)</td></tr>');
  h.push('</table>');

  // таблица допустимых пролётов
  h.push('<h3>Максимальный пролёт при ваших нагрузках</h3><table class="spec-table"><tr><th>Вариант / балка</th><th>По прочности</th><th>По прогибу</th><th>Итог</th></tr>');
  for (const row of r.spanTable) {
    h.push('<tr><td>' + esc(row.profile) + '</td><td>' + (row.Ls / 1000).toFixed(1).replace('.', ',') + ' м</td><td>' + (row.Ld / 1000).toFixed(1).replace('.', ',') + ' м</td><td>' + (row.Lmax / 1000).toFixed(1).replace('.', ',') + ' м ' + verdict(row.ok, 'подходит', 'предел') + '</td></tr>');
  }
  h.push('</table>');

  h.push('<h3>Ветер и анкеровка</h3><table class="spec-table">');
  h.push('<tr><td>Расчётная ветровая (отрыв, w<sub>0</sub> = ' + r.w0.toLocaleString('ru-RU') + ' кПа)</td><td><b>' + r.wUp.toFixed(2).replace('.', ',') + ' кПа</b></td></tr>');
  h.push('<tr><td>Отрыв с учётом собственного веса ' + (r.colCount || '—') + ' колонн</td><td><b>' + (r.uplift > 0 ? r.anchorForce.toFixed(2).replace('.', ',') + ' кН на колонну' : 'отрыва нет') + '</b></td></tr>');
  h.push('<tr><td>Анкеры на колонну (химанкер М12 в бетон по проекту)</td><td><b>не менее ' + r.anchors + ' шт</b></td></tr>');
  h.push('<tr><td>Горизонтальная ветровая сила на каркас (площадь ' + r.frameArea.toFixed(1).replace('.', ',') + ' м²)</td><td><b>' + r.windForce.toFixed(2).replace('.', ',') + ' кН</b></td></tr>');
  h.push('<tr><td>Срез на один анкер от ветра</td><td><b>' + r.anchorShearPer.toFixed(2).replace('.', ',') + ' кН</b> ' + verdict(r.anchorShearOK, '≤ 8 кН', 'более 8 кН') + '</td></tr>');
  h.push('<tr><td>Вертикальные диагональные связи</td><td>' + (r.bracingRequired
    ? '<b class="bad">Обязательны</b> — высота > 2,5 м и ветровой район ≥ III или пролёт > 6 м'
    : 'по схеме достаточно, но при высоте > 2,5 м добавьте раскосы') + '</td></tr>');
  h.push('</table>');

  h.push('<p class="muted">Расчёт справочный, по СП 20.13330.2016 «Нагрузки и воздействия» и СП 16.13330.2017 «Стальные конструкции». Для ответственных сооружений окончательный проект выполняет инженер-конструктор.</p>');
  host.innerHTML = h.join('');
}

/* ---------- рендер рекомендаций ---------- */
function renderAdvice() {
  const host = $('#adviceBody');
  if (!host) return;
  const v = variant();
  const has = state.beams.length > 0;
  const r = has ? computeLoads() : null;
  const colCount = Object.values(state.nodes).filter((n) => n.col).length;
  const h = [];

  h.push('<p class="muted">Ниже — расчётные предпосылки демонстрационного проекта. Класс болтов, моменты затяжки, анкеровку и покрытие подтверждает производитель или инженер.</p>');
  h.push('<h3>Материалы</h3><ul class="adv-list">');
  h.push('<li><b>Трубы:</b> ' + esc(v.profiles.post.name) + ' — стойки, ' + esc(v.profiles.beam.name) + ' — балки, прогоны и стропила.</li>');
  h.push('<li><b>Сталь:</b> ' + esc(STEEL.name) + ', Ry = ' + STEEL.Ry + ' МПа. Ответственные узлы и районы V–VIII — сталь С255/С285.</li>');
  h.push('<li><b>Защита:</b> горячее цинкование или очистка St3 + грунт-эмаль «3 в 1» в 2 слоя; периодичность обновления — по условиям эксплуатации и инструкции покрытия.</li>');
  h.push('<li><b>Коннекторы:</b> сварные узлы из листа, окраска той же системой. Болты — по спецификации; класс прочности и покрытие подтверждает производитель.</li>');
  h.push('</ul>');

  h.push('<h3>Фундамент и крепление</h3><ul class="adv-list">');
  h.push('<li>Бетон и тип фундамента — по проекту. Ленточный или столбчатый фундамент ниже глубины промерзания региона, под каждую стойку — площадка.</li>');
  if (r) {
    h.push('<li><b>Анкеровка:</b> на каждую колонну — не менее <b>' + r.anchors + ' анкера М12</b> (химанкер или распорный; глубина — по инструкции производителя анкера). Крепление стойки через опорный фланец <b>' + esc(v.connectors.find((c) => c.type === 'опора').art) + '</b>.</li>');
    h.push('<li><b>Подошва фундамента:</b> не менее <b>' + r.footingSide.toFixed(2).replace('.', ',') + ' × ' + r.footingSide.toFixed(2).replace('.', ',') + ' м</b> при несущей способности грунта R = ' + r.soil + ' кПа (нагрузка на колонну ' + r.NcolService.toFixed(1).replace('.', ',') + ' кН). Грунт уточните по геологии участка.</li>');
  } else {
    h.push('<li>Анкеры — по расчёту после построения каркаса; количество и тип уточняет инженер.</li>');
  }
  h.push('<li>Гидроизоляция между бетоном и опорным фланцем (битумная мастика или подкладка).</li>');
  h.push('</ul>');

  h.push('<h3>Порядок монтажа</h3><ol class="adv-list">');
  h.push('<li>Разметка по чертежу из конструктора, устройство фундамента и анкерных закладных. Набор прочности бетона — по проекту и условиям.</li>');
  h.push('<li>Маркировка деталей по спецификации (каждый коннектор соответствует узлу на чертеже).</li>');
  h.push('<li>Установка колонн по уровню, крепление опорных фланцев анкерами. Выверка диагоналей.</li>');
  h.push('<li>Монтаж балок и прогонов в коннекторы, наживление болтов.</li>');
  h.push('<li>Укладка кровельного покрытия, устройство конька и торцевых планок.</li>');
  h.push('<li>Окончательная затяжка всех болтов — по инструкции производителя крепежа. Контрольная протяжка — после набора прочности и первых нагрузок.</li>');
  h.push('</ol>');

  h.push('<h3>Узлы и связи</h3><ul class="adv-list">');
  h.push('<li><b>Болты:</b> М12 (расчётная предпосылка — класс 8.8), срез ' +
    (r ? r.boltCap.toFixed(1).replace('.', ',') : '37,6') + ' кН на болт (лимит — смятие стенки); момент затяжки — по инструкции производителя, шайбы обязательны.</li>');
  if (r) {
    h.push('<li><b>Проверка узлов:</b> ' + (r.jointOK
      ? 'все ' + r.joints.length + ' коннекторов проходят по усилию на болт; наиболее нагружен ' + esc(r.worstJoint ? r.worstJoint.art : '—') + '.'
      : '<b>есть перегруженные узлы</b> — увеличивайте число болтов или сечение коннектора по согласованию с производителем.') + '</li>');
    h.push('<li><b>Диагональные связи:</b> ' + (r.bracingRequired
      ? 'обязательны по периметру в двух плоскостях: высота ' + (r.maxColH / 1000).toFixed(1).replace('.', ',') + ' м, ветровой район ' + esc((WIND_REGIONS[state.loads.wind] || {}).name || '') + ', горизонтальная сила ' + r.windForce.toFixed(1).replace('.', ',') + ' кН.'
      : 'при высоте до 2,5 м и лёгком каркасе можно обойтись жёсткостью узлов; при бо́льшей высоте добавьте раскосы.') + '</li>');
    if (r.driftK > 1) h.push('<li><b>Снеговой мешок:</b> учтён коэффициент ×' + r.driftK.toFixed(1).replace('.', ',') + ' (' + esc(r.driftName) + '). Очищайте зону примыкания при осадках.</li>');
  }
  h.push('</ul>');

  h.push('<h3>Эксплуатация</h3><ul class="adv-list">');
  h.push('<li>Не допускайте снеговых мешков у перепадов высот и парапетов; при аномальных осадках очищайте кровлю.</li>');
  h.push('<li>Не складируйте материалы на кровле и перекрытии сверх проектной нагрузки.</li>');
  h.push('<li>Раз в год: протяжка болтовых соединений, осмотр ЛКП и сварных узлов коннекторов.</li>');
  h.push('</ul>');

  h.push('<div class="disclaimer">Расчёты и рекомендации носят справочный характер (СП 20.13330.2016, СП 16.13330.2017, СП 63.13330). Для жилых и общественных зданий, а также конструкций пролётом более 6 м требуется проект от инженера-конструктора.</div>');
  host.innerHTML = h.join('');
  announceBuilder('Расчёт нагрузок и рекомендации обновлены.');
}

/* ---------- шаблоны конструкций ---------- */
const TEMPLATES = {
  shed:  { name: 'Односкатный навес', desc: 'Стойки двух рядов, стропила с уклоном. Навесы, террасы, автоукрытия.', alpha: 10, L: 6, W: 4, h: 2.5 },
  gable: { name: 'Двухскатный каркас', desc: 'Внутренний ряд стоек выше, конёк, два ската. Теплицы, склады, павильоны.', alpha: 25, L: 6, W: 6, h: 2.5 },
  flat:  { name: 'Плоский каркас', desc: 'Все стойки одной высоты, без уклона. Стеллажи, перекрытия, беседки.', alpha: 0, L: 4, W: 4, h: 3 },
};

function templateXS(L, sr) {
  const nr = Math.max(1, Math.round(L / sr));
  const rs = Math.round(L / nr / 500) * 500;
  const xs = [];
  for (let i = 0; i <= nr; i++) xs.push(i * rs);
  const colEvery = Math.max(1, Math.round(3000 / rs));
  return { xs, rs, colIdx: xs.map((_, i) => i % colEvery === 0 || i === nr) };
}

function applyTemplate(type) {
  const t = TEMPLATES[type];
  const L = Math.round((+$('#tplL').value || t.L) * 1000);
  const W = Math.round((+$('#tplW').value || t.W) * 1000 / 500) * 500;
  const h1 = Math.round((+$('#tplH').value || t.h) * 1000);
  const alpha = Math.max(0, Math.min(45, +$('#tplA').value || t.alpha));
  const sr = Math.max(0.5, +$('#tplSr').value || 1) * 1000;
  const tanA = Math.tan((alpha * Math.PI) / 180);
  const isGable = type === 'gable';
  const hMid = h1 + Math.round(tanA * (isGable ? W / 2 : W));

  const { xs, colIdx } = templateXS(L, sr);
  const rows = isGable ? [0, W / 2, W] : [0, W];

  pushUndo();
  state.nodes = {};
  state.beams = [];
  for (const y of rows) {
    for (let i = 0; i < xs.length - 1; i++) {
      state.beams.push({ x1: xs[i], y1: y, x2: xs[i + 1], y2: y });
    }
  }
  for (const x of xs) {
    if (isGable) {
      state.beams.push({ x1: x, y1: 0, x2: x, y2: W / 2 });
      state.beams.push({ x1: x, y1: W / 2, x2: x, y2: W });
    } else {
      state.beams.push({ x1: x, y1: 0, x2: x, y2: W });
    }
  }
  for (const b of state.beams) {
    for (const [x, y] of [[b.x1, b.y1], [b.x2, b.y2]]) {
      const k = keyOf(x, y);
      if (!state.nodes[k]) state.nodes[k] = { x, y, col: false, colH: h1 };
    }
  }
  for (let i = 0; i < xs.length; i++) {
    if (!colIdx[i]) continue;
    for (const y of rows) {
      const n = state.nodes[keyOf(xs[i], y)];
      if (!n) continue;
      let colH = h1;
      if (isGable && y === W / 2) colH = hMid;        // внутренний ряд = конёк
      if (!isGable && type === 'shed' && y === W) colH = hMid; // задний ряд выше (уклон)
      n.col = true;
      n.colH = colH;
    }
  }

  state.colHeight = h1;
  state.loads.alpha = alpha;
  state.loads.manualSpan = false;
  state.loads.manualSpacing = false;
  state.anchor = null;
  save();
  setViewMode('section');
  switchTab('loads');
  $('#modalTpl').classList.add('hidden');
  toast('Конструкция создана');
}

function renderTemplatePreview() {
  const svg = $('#tplPreview');
  const type = $('#tplType').value;
  const W = Math.round((+$('#tplW').value || TEMPLATES[type].W) * 1000);
  const h1 = Math.round((+$('#tplH').value || TEMPLATES[type].h) * 1000);
  const alpha = Math.max(0, Math.min(45, +$('#tplA').value || TEMPLATES[type].alpha));
  const tanA = Math.tan((alpha * Math.PI) / 180);
  const isGable = type === 'gable';
  const hMid = h1 + Math.round(tanA * (isGable ? W / 2 : W));
  const Hmax = Math.max(h1, hMid);

  const vw = 340, vh = 210, pad = 26;
  const s = Math.min((vw - 2 * pad) / W, (vh - 2 * pad) / Hmax);
  const ox = (vw - W * s) / 2, oy = vh - pad;
  const X = (x) => ox + x * s;
  const Y = (y) => oy - y * s;
  const parts = [];

  // земля
  parts.push('<line x1="' + (X(0) - 14) + '" y1="' + oy + '" x2="' + (X(W) + 14) + '" y2="' + oy + '" stroke="#0f172a" stroke-width="3"/>');
  // стойки
  const colsX = isGable ? [0, W / 2, W] : [0, W];
  const hs = isGable ? [h1, hMid, h1] : [h1, hMid];
  for (let i = 0; i < colsX.length; i++) {
    parts.push('<line x1="' + X(colsX[i]) + '" y1="' + oy + '" x2="' + X(colsX[i]) + '" y2="' + Y(hs[i]) + '" stroke="#b91c1c" stroke-width="6"/>');
  }
  // кровля
  if (isGable) {
    parts.push('<path d="M ' + X(0) + ' ' + Y(h1) + ' L ' + X(W / 2) + ' ' + Y(hMid) + ' L ' + X(W) + ' ' + Y(h1) + '" fill="none" stroke="#475569" stroke-width="5"/>');
  } else {
    parts.push('<line x1="' + X(0) + '" y1="' + Y(h1) + '" x2="' + X(W) + '" y2="' + Y(hMid) + '" stroke="#475569" stroke-width="5"/>');
  }
  // размеры
  parts.push('<g font-size="11" fill="#475569" font-family="Arial">');
  parts.push('<text x="' + X(0) + '" y="' + (Y(h1) - 8) + '">h1 = ' + (h1 / 1000).toLocaleString('ru-RU') + ' м</text>');
  parts.push('<text x="' + (X(W) - 46) + '" y="' + (Y(hs[hs.length - 1]) - 8) + '">' + (isGable ? 'конёк' : 'h2') + ' = ' + (hMid / 1000).toLocaleString('ru-RU') + ' м</text>');
  parts.push('<text x="' + X(W / 2) - 20 + '" y="' + (oy + 16) + '">W = ' + (W / 1000).toLocaleString('ru-RU') + ' м</text>');
  parts.push('<text x="' + X(W / 2) - 20 + '" y="' + (oy + 30) + '">α = ' + alpha + '°</text>');
  parts.push('</g>');

  svg.setAttribute('viewBox', '0 0 ' + vw + ' ' + vh);
  svg.innerHTML = parts.join('');
}

/* ---------- каталог ---------- */
function icon(type) {
  const st = 'fill="none" stroke="#7f1d1d" stroke-width="11" stroke-linecap="square"';
  const dot = (x, y) => '<circle cx="' + x + '" cy="' + y + '" r="4.5" fill="#fff" stroke="#111" stroke-width="1.5"/>';
  let inner = '';
  if (type === 'уголок') inner = '<path d="M18 58 L18 24 Q18 18 24 18 L58 18" ' + st + '/>' + dot(18, 48) + dot(48, 18);
  else if (type === 'тройник') inner = '<path d="M12 40 L62 40 M37 40 L37 12" ' + st + '/>' + dot(20, 40) + dot(54, 40) + dot(37, 20);
  else if (type === 'крестовина') inner = '<path d="M37 10 L37 64 M10 37 L64 37" ' + st + '/>' + dot(37, 20) + dot(37, 54) + dot(20, 37) + dot(54, 37);
  else if (type === 'фланец') inner = '<path d="M12 37 L52 37" ' + st + '/><rect x="52" y="14" width="10" height="46" fill="#7f1d1d"/>' + dot(24, 37) + dot(57, 24) + dot(57, 50);
  else if (type === 'опора') inner = '<path d="M37 12 L37 46" ' + st + '/><rect x="12" y="46" width="50" height="11" fill="#7f1d1d"/>' + dot(20, 51) + dot(54, 51) + dot(37, 22);
  return '<svg viewBox="0 0 74 74" class="conn-icon">' + inner + '</svg>';
}

function renderCatalog() {
  const host = $('#catalogBody');
  const blocks = [];
  for (const v of VARIANTS) {
    const cards = [];
    const seen = new Set();
    for (const pk of ['post', 'beam']) {
      const p = v.profiles[pk];
      if (seen.has(p.name)) continue;
      seen.add(p.name);
      cards.push('<div class="card"><div class="card-type">Труба</div><h4>' + esc(p.name) + '</h4><p class="muted">сталь ' + esc(STEEL.name) + '</p><div class="price">' + fmtMoney(p.pricePerM) + ' / м</div></div>');
    }
    for (const c of v.connectors) {
      cards.push('<div class="card"><div class="card-type">' + icon(c.type) + '</div><h4>' + esc(c.art) + ' — ' + esc(c.name) + '</h4><p class="muted">крепёж: ' + c.boltCount + ' болтов М12</p><div class="price">' + fmtMoney(c.price) + ' / шт</div></div>');
    }
    blocks.push('<div class="cat-variant"><h3>' + esc(v.name) + '</h3><p class="muted">' + esc(v.desc) + '</p><div class="cards">' + cards.join('') + '</div></div>');
  }
  blocks.push('<p class="muted note">Цены демонстрационные. Толщину стенки трубы и итоговые цены уточняйте у менеджера.</p>');
  host.innerHTML = blocks.join('');
}

/* ---------- экспорт ---------- */
function specText() {
  const sp = computeSpec();
  const L = [];
  L.push('СПЕЦИФИКАЦИЯ — ' + sp.variant.name);
  L.push('Дата: ' + new Date().toLocaleDateString('ru-RU'));
  L.push('Исполнитель: ' + CONTACT.company + ' · ' + CONTACT.phone + ' · ' + CONTACT.email);
  L.push('Адрес: ' + CONTACT.address + ' · ' + CONTACT.hours);
  L.push('Цены демонстрационные, итоговая стоимость — по запросу.');
  if (sp.tubes.length) {
    L.push('');
    L.push('ТРУБЫ:');
    for (const t of sp.tubes) L.push('  ' + t.name + ' — ' + (t.len / 1000).toLocaleString('ru-RU') + ' м × ' + t.qty + ' шт = ' + fmtMoney(t.sum));
  }
  if (sp.conns.length) {
    L.push('');
    L.push('КОННЕКТОРЫ:');
    for (const c of sp.conns) L.push('  ' + c.art + ' (' + c.name + ') — ' + c.qty + ' шт × ' + fmtMoney(c.price) + ' = ' + fmtMoney(c.sum));
  }
  if (sp.bolts) L.push('  ' + BOLT.name + ' — ' + sp.bolts + ' шт = ' + fmtMoney(sp.sumBolts));
  L.push('');
  L.push('ИТОГО: ' + fmtMoney(sp.total));
  if (state.beams.length) {
    const r = computeLoads();
    L.push('');
    L.push('ПРОВЕРКА (СПРАВОЧНО):');
    L.push('  Снег: район ' + (SNOW_REGIONS[state.loads.snow] || {}).name + ', мешок ' + r.driftName + ' ×' + r.driftK.toFixed(1).replace('.', ',') + ', расчётная ' + r.snowD.toFixed(2).replace('.', ',') + ' кПа');
    L.push('  Балка: σ ' + r.sigma.toFixed(0) + '/' + r.sigmaAllow.toFixed(0) + ' МПа — ' + (r.strengthOK ? 'норма' : 'ПРЕВЫШЕНИЕ') + '; прогиб ' + r.f.toFixed(0) + '/' + r.fLimit.toFixed(0) + ' мм — ' + (r.deflectionOK ? 'норма' : 'ПРЕВЫШЕНИЕ'));
    L.push('  Колонна: N ' + r.Ncol.toFixed(1) + ' кН, φ ' + r.phi.toFixed(2) + ', σ ' + r.sigmaC.toFixed(0) + '/' + r.sigmaAllow.toFixed(0) + ' МПа — ' + (r.columnOK ? 'норма' : 'ПРЕВЫШЕНИЕ'));
    L.push('  Болты M12 (расчётная предпосылка, кл.' + r.boltGrade + '): допуск ' + r.boltCap.toFixed(1) + ' кН, макс. ' + (r.worstJoint ? r.worstJoint.perBolt.toFixed(2) + ' кН (' + r.worstJoint.art + ')' : '—') + ' — ' + (r.jointOK ? 'норма' : 'ПРЕВЫШЕНИЕ'));
    L.push('  Анкеры: ' + r.anchors + ' шт/колонну, срез от ветра ' + r.anchorShearPer.toFixed(2) + ' кН — ' + (r.anchorShearOK ? 'норма' : 'ПРЕВЫШЕНИЕ'));
    L.push('  Вертикальные диагональные связи: ' + (r.bracingRequired ? 'ОБЯЗАТЕЛЬНЫ' : 'по схеме'));
  }
  return L.join('\n');
}
function download(name, content, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + content], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function exportCSV() {
  const sp = computeSpec();
  const rows = [['Раздел', 'Артикул', 'Наименование', 'Ед.', 'Кол-во', 'Цена', 'Сумма']];
  for (const t of sp.tubes) rows.push(['Трубы', '', t.name, 'м (' + (t.len / 1000) + ' м/шт)', t.qty, t.pricePerM, Math.round(t.sum)]);
  for (const c of sp.conns) rows.push(['Коннекторы', c.art, c.name, 'шт', c.qty, c.price, Math.round(c.sum)]);
  if (sp.bolts) rows.push(['Крепёж', '', BOLT.name, 'шт', sp.bolts, BOLT.price, sp.sumBolts]);
  rows.push(['', '', 'Цены демонстрационные, итоговая стоимость — по запросу', '', '', '', '']);
  rows.push(['', '', '', '', '', 'ИТОГО', Math.round(sp.total)]);
  const csv = rows.map((r) => r.map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(';')).join('\r\n');
  download('specifikaciya.csv', csv, 'text/csv');
}
function printSpec() {
  const sp = computeSpec();
  const r = state.beams.length ? computeLoads() : null;
  const h = [];
  h.push('<h1>Спецификация — ' + esc(sp.variant.name) + '</h1>');
  h.push('<p>Дата: ' + new Date().toLocaleDateString('ru-RU') + '</p>');
  h.push('<p>Исполнитель: ' + esc(CONTACT.company) + ' · ' + esc(CONTACT.address) + '<br>' +
    'Телефон: ' + esc(CONTACT.phone) + ' · ' + esc(CONTACT.email) + ' · ' + esc(CONTACT.hours) + '</p>');
  h.push('<p class="muted">Цены демонстрационные, итоговая стоимость — по запросу.</p>');
  h.push('<p>Заказчик: ______________________________________  Телефон: ______________________</p>');
  const table = (title, rows) => {
    if (!rows.length) return '';
    let t = '<h3>' + title + '</h3><table><tr><th>Наименование</th><th>Кол-во</th><th>Цена</th><th>Сумма</th></tr>';
    for (const row of rows) t += '<tr><td>' + row[0] + '</td><td>' + row[1] + '</td><td>' + row[2] + '</td><td>' + row[3] + '</td></tr>';
    return t + '</table>';
  };
  h.push(table('Трубы', sp.tubes.map((t) => [esc(t.name), t.qty + ' шт × ' + (t.len / 1000) + ' м', fmtMoney(t.pricePerM) + '/м', fmtMoney(t.sum)])));
  h.push(table('Коннекторы', sp.conns.map((c) => [esc(c.art + ' — ' + c.name), c.qty + ' шт', fmtMoney(c.price), fmtMoney(c.sum)])));
  if (sp.bolts) h.push(table('Крепёж', [[esc(BOLT.name), sp.bolts + ' шт', fmtMoney(BOLT.price), fmtMoney(sp.sumBolts)]]));
  h.push('<p class="print-total"><b>ИТОГО: ' + fmtMoney(sp.total) + '</b></p>');

  if (r) {
    h.push('<h2>Расчёт нагрузок (справочно)</h2>');
    h.push('<p>Снеговой район ' + (SNOW_REGIONS[state.loads.snow] || {}).name + ' (Sg = ' + r.Sg + ' кПа), ветровой район ' + (WIND_REGIONS[state.loads.wind] || {}).name + ' (w0 = ' + r.w0 + ' кПа), уклон ' + r.alpha + '°, кровля — ' + esc((ROOF_MATS[state.loads.roof] || {}).name || '') + '.</p>');
    h.push('<p>Пролёт ' + (r.span / 1000) + ' м, шаг ' + (r.spacing / 1000) + ' м. Балка «' + esc(r.p.name) + '»: σ = ' + r.sigma.toFixed(0) + ' / ' + r.sigmaAllow.toFixed(0) + ' МПа — ' + (r.strengthOK ? 'ПРОХОДИТ (запас ×' + r.margin.toFixed(2) + ')' : 'НЕ ПРОХОДИТ') + '; прогиб ' + r.f.toFixed(0) + ' / ' + r.fLimit.toFixed(0) + ' мм — ' + (r.deflectionOK ? 'ПРОХОДИТ' : 'НЕ ПРОХОДИТ') + '. Допустимый пролёт ≤ ' + (Math.min(r.LmaxStrength, r.LmaxDefl) / 1000).toFixed(1) + ' м.</p>');
    h.push('<p>Анкеровка: не менее ' + r.anchors + ' анкера М12 на колонну (' + sp.colCount + ' колонн).</p>');
    h.push('<p>Колонна «' + esc(r.colPr && variant().profiles.post.name) + '»: N = ' + r.Ncol.toFixed(1) + ' кН, λ = ' + r.lambda.toFixed(0) + ', φ = ' + r.phi.toFixed(2) + ', σ = ' + r.sigmaC.toFixed(0) + ' / ' + r.sigmaAllow.toFixed(0) + ' МПа — ' + (r.columnOK ? 'ПРОХОДИТ' : 'НЕ ПРОХОДИТ') + '.</p>');
    h.push('<p>Снеговой мешок: ' + esc(r.driftName) + ' ×' + r.driftK.toFixed(1).replace('.', ',') +
      ' (расчётная снеговая ' + r.snowD.toFixed(2).replace('.', ',') + ' кПа).</p>');
    h.push('<p>Болтовые узлы (М12; расчётная предпосылка — кл. ' + esc(r.boltGrade) + '): допуск на болт ' + r.boltCap.toFixed(1).replace('.', ',') +
      ' кН; наиболее нагружен ' + esc(r.worstJoint ? r.worstJoint.art : '—') + ' — ' +
      (r.worstJoint ? r.worstJoint.perBolt.toFixed(2).replace('.', ',') + ' кН/болт' : '—') +
      ' — ' + (r.jointOK ? 'ПРОХОДИТ' : 'НЕ ПРОХОДИТ') + '.</p>');
    h.push('<p>Ветровые связи: горизонтальная сила на каркас ' + r.windForce.toFixed(2).replace('.', ',') +
      ' кН, срез на анкер ' + r.anchorShearPer.toFixed(2).replace('.', ',') + ' кН — ' +
      (r.anchorShearOK ? 'ПРОХОДИТ' : 'НЕ ПРОХОДИТ') + '. Вертикальные диагональные связи: ' +
      (r.bracingRequired ? 'ОБЯЗАТЕЛЬНЫ' : 'по схеме, при высоте > 2,5 м — добавить раскосы') + '.</p>');
    h.push('<p>Фундамент: подошва не менее ' + r.footingSide.toFixed(2) + ' × ' + r.footingSide.toFixed(2) + ' м при грунте R = ' + r.soil + ' кПа (N = ' + r.NcolService.toFixed(1) + ' кН); глубина заложения — ниже глубины промерзания, бетон — по проекту.</p>');
    h.push('<p class="muted">Расчёт по СП 20.13330.2016 и СП 16.13330.2017, справочный. Окончательные проектные решения — за инженером-конструктором.</p>');
  }
  $('#printArea').innerHTML = '<div class="print-doc">' + h.join('') + '</div>';
  window.print();
}

/* ---------- события canvas ---------- */
function nearestNode(w, px) {
  let best = null, bd = px / state.view.scale;
  for (const k in state.nodes) {
    const n = state.nodes[k];
    const d = Math.hypot(n.x - w.x, n.y - w.y);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}
function nearestBeam(w, screenPx) {
  const s = state.view.scale;
  let best = null, bd = screenPx / s;
  for (const b of state.beams) {
    const dx = b.x2 - b.x1, dy = b.y2 - b.y1;
    const t = dx || dy ? Math.max(0, Math.min(1, ((w.x - b.x1) * dx + (w.y - b.y1) * dy) / (dx * dx + dy * dy))) : 0;
    const d = Math.hypot(w.x - (b.x1 + t * dx), w.y - (b.y1 + t * dy));
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}
function splitBeamsAt(p) {
  state.beams = state.beams.flatMap((b) => {
    const onX = b.y1 === b.y2 && b.y1 === p.y && p.x > Math.min(b.x1, b.x2) && p.x < Math.max(b.x1, b.x2);
    const onY = b.x1 === b.x2 && b.x1 === p.x && p.y > Math.min(b.y1, b.y2) && p.y < Math.max(b.y1, b.y2);
    if (!onX && !onY) return [b];
    const n1 = { x1: b.x1, y1: b.y1, x2: p.x, y2: p.y };
    const n2 = { x1: p.x, y1: p.y, x2: b.x2, y2: b.y2 };
    const ok1 = n1.x1 !== n1.x2 || n1.y1 !== n1.y2;
    const ok2 = n2.x1 !== n2.x2 || n2.y1 !== n2.y2;
    return ok1 && ok2 ? [n1, n2] : [b];
  });
}

function handleClick(w) {
  const p = { x: snap(w.x), y: snap(w.y) };
  if (state.mode === 'post') {
    mutate(() => {
      const k = keyOf(p.x, p.y);
      const n = state.nodes[k] || (state.nodes[k] = { x: p.x, y: p.y, col: false, colH: state.colHeight });
      if (!n.col) splitBeamsAt(p);
      n.col = !n.col;
    });
  } else if (state.mode === 'beam') {
    if (!state.anchor) {
      state.anchor = p;
    } else if (p.x !== state.anchor.x || p.y !== state.anchor.y) {
      const a = state.anchor;
      mutate(() => {
        splitBeamsAt(a);
        splitBeamsAt(p);
        state.beams.push({ x1: a.x, y1: a.y, x2: p.x, y2: p.y });
        for (const q of [a, p]) {
          const k = keyOf(q.x, q.y);
          if (!state.nodes[k]) state.nodes[k] = { x: q.x, y: q.y, col: false, colH: state.colHeight };
        }
      });
      state.anchor = null;
    } else {
      state.anchor = null;
    }
    renderAll();
  } else if (state.mode === 'erase') {
    const b = nearestBeam(w, 10);
    if (b) {
      mutate(() => { state.beams.splice(state.beams.indexOf(b), 1); });
      return;
    }
    const n = nearestNode(w, 12);
    if (n && n.col) mutate(() => { n.col = false; });
  }
}

/* ---------- вид ---------- */
function fitView() {
  const svg = $('#canvas');
  const rect = svg.getBoundingClientRect();
  if (rect.width < 10) return;

  if (state.viewMode !== 'plan') {
    const cols = Object.values(state.nodes).filter((n) => n.col);
    const isSection = state.viewMode === 'section';
    if (!cols.length) {
      state.view = { scale: 0.1, x: 60, y: rect.height - 80 };
      return;
    }
    const hpos = cols.map((n) => (isSection ? n.y : n.x));
    const minp = Math.min(...hpos), maxp = Math.max(...hpos);
    const maxH = Math.max(...cols.map((n) => n.colH || state.colHeight));
    const w = Math.max(maxp - minp, 3000), hh = Math.max(maxH, 2000);
    const s = Math.max(0.02, Math.min(0.5, Math.min(rect.width * 0.78 / w, rect.height * 0.66 / hh)));
    state.view = { scale: s, x: (rect.width - w * s) / 2 - minp * s, y: rect.height - 72 };
    return;
  }

  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const pts = [];
  for (const k in state.nodes) pts.push(state.nodes[k]);
  for (const b of state.beams) pts.push({ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 });
  if (pts.length) {
    for (const p of pts) { minx = Math.min(minx, p.x); miny = Math.min(miny, p.y); maxx = Math.max(maxx, p.x); maxy = Math.max(maxy, p.y); }
  } else {
    minx = -1000; miny = -1000; maxx = 7000; maxy = 5000;
  }
  const w = Math.max(maxx - minx, 4000), hh = Math.max(maxy - miny, 3000);
  const s = Math.max(0.02, Math.min(0.5, Math.min(rect.width * 0.82 / w, rect.height * 0.82 / hh)));
  state.view = { scale: s, x: (rect.width - w * s) / 2 - minx * s, y: (rect.height - hh * s) / 2 - miny * s };
}

/* ---------- пример ---------- */
function loadExample() {
  state.nodes = {};
  state.beams = [
    { x1: 0, y1: 0, x2: 2000, y2: 0 },
    { x1: 2000, y1: 0, x2: 4000, y2: 0 },
    { x1: 0, y1: 4000, x2: 2000, y2: 4000 },
    { x1: 2000, y1: 4000, x2: 4000, y2: 4000 },
    { x1: 0, y1: 0, x2: 0, y2: 2000 },
    { x1: 0, y1: 2000, x2: 0, y2: 4000 },
    { x1: 4000, y1: 0, x2: 4000, y2: 2000 },
    { x1: 4000, y1: 2000, x2: 4000, y2: 4000 },
    { x1: 2000, y1: 0, x2: 2000, y2: 2000 },
    { x1: 2000, y1: 2000, x2: 2000, y2: 4000 },
    { x1: 0, y1: 2000, x2: 2000, y2: 2000 },
    { x1: 2000, y1: 2000, x2: 4000, y2: 2000 },
  ];
  for (const b of state.beams) {
    for (const [x, y] of [[b.x1, b.y1], [b.x2, b.y2]]) {
      const k = keyOf(x, y);
      if (!state.nodes[k]) state.nodes[k] = { x, y, col: false, colH: state.colHeight };
    }
  }
  for (const [x, y] of [[0, 0], [4000, 0], [0, 4000], [4000, 4000], [2000, 2000]]) {
    state.nodes[keyOf(x, y)].col = true;
  }
}

/* ---------- toast / табы ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2500);
}
function switchTab(name) {
  document.querySelectorAll('.stab').forEach((b) => {
    const active = b.dataset.tab === name;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
    b.setAttribute('tabindex', active ? '0' : '-1');
  });
  document.querySelectorAll('.stab-page').forEach((p) => {
    const active = p.id === 'tab-' + name;
    p.classList.toggle('active', active);
    p.hidden = !active;
  });
}

/* ---------- полный рендер ---------- */
function renderAll() {
  renderSVG();
  renderSpec();
  renderLoads();
  renderAdvice();
  updateHint();
}

function updateHint() {
  const h = $('#hint');
  if (!h) return;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  if (state.viewMode !== 'plan') {
    h.textContent = 'Вид «' + (state.viewMode === 'section' ? 'Разрез' : 'Фасад') + '» — только просмотр. Переключитесь на «План», чтобы редактировать. ' + (coarse ? 'Двумя пальцами — масштаб, одним — сдвиг.' : 'Колесо — зум, перетаскивание — сдвиг.');
    return;
  }
  const hints = {
    select: (coarse ? 'Перетаскивайте холст пальцем, двумя пальцами — масштаб. ' : 'Перетаскивайте холст мышью, колесо — зум. ') + 'Инструменты или «Шаблоны» — для создания конструкции. С клавиатуры: стрелки — курсор, Enter — действие.',
    post: 'Клик по сетке или Enter в позиции курсора — поставить/убрать колонну в узле.',
    beam: 'Клик — начало балки, второй клик — конец; Enter в позиции курсора делает то же. Балка рисуется по сетке.',
    erase: 'Клик или Enter в позиции курсора по балке/колонне — удалить элемент.',
  };
  h.textContent = hints[state.mode];
}

function setViewMode(mode) {
  state.viewMode = mode;
  document.querySelectorAll('[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === mode);
    b.setAttribute('aria-pressed', b.dataset.view === mode ? 'true' : 'false');
  });
  if (mode !== 'plan') {
    state.mode = 'select';
    state.anchor = null;
    document.querySelectorAll('[data-mode]').forEach((x) => {
      x.classList.toggle('active', x.dataset.mode === 'select');
      x.setAttribute('aria-pressed', x.dataset.mode === 'select' ? 'true' : 'false');
    });
  }
  updateHint();
  fitView();
  renderAll();
}

/* ---------- отправка заявок ---------- */
function leadConfig() {
  return LEAD_CONFIG_DEFAULT;
}

async function sendLead(payload) {
  const cfg = leadConfig();
  if (cfg.endpoint) {
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Сервер ответил HTTP ' + res.status);
    return 'server';
  }
  if (cfg.email) {
    const subject = 'Заявка с сайта — ' + payload.name;
    const body = 'Имя: ' + payload.name + '\nТелефон: ' + payload.phone +
      '\nКомментарий: ' + (payload.comment || '—') + '\n\n' + payload.spec;
    window.location.href = 'mailto:' + cfg.email + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
    return 'email';
  }
  return 'none';
}

/* ---------- init ---------- */
function init() {
  document.querySelectorAll('[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-page]').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + btn.dataset.page));
      if (btn.dataset.page === 'builder') { fitView(); renderAll(); }
      window.scrollTo(0, 0);
    });
  });

  const vs = $('#variantSel');
  vs.innerHTML = VARIANTS.map((v) => '<option value="' + v.id + '">' + esc(v.name) + '</option>').join('');
  vs.value = state.variantId;
  vs.addEventListener('change', () => { state.variantId = vs.value; save(); renderAll(); });

  $('#gridStep').addEventListener('change', (e) => { state.gridStep = +e.target.value; state.anchor = null; save(); renderAll(); });
  $('#colHeight').addEventListener('change', (e) => {
    state.colHeight = Math.max(500, (+e.target.value || 3) * 1000);
    e.target.value = state.colHeight / 1000;
    save(); renderAll();
  });

  document.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      if (state.viewMode !== 'plan') setViewMode('plan');
      state.mode = b.dataset.mode;
      state.anchor = null;
      document.querySelectorAll('[data-mode]').forEach((x) => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      });
      updateHint();
    });
  });

  document.querySelectorAll('[data-view]').forEach((b) => {
    b.addEventListener('click', () => setViewMode(b.dataset.view));
  });

  $('#btnTemplates').addEventListener('click', () => { renderTemplatePreview(); $('#modalTpl').classList.remove('hidden'); });
  $('#modalTplClose').addEventListener('click', () => $('#modalTpl').classList.add('hidden'));
  $('#modalTpl').addEventListener('click', (e) => { if (e.target === $('#modalTpl')) $('#modalTpl').classList.add('hidden'); });
  $('#tplForm').addEventListener('input', renderTemplatePreview);
  $('#tplForm').addEventListener('submit', (e) => { e.preventDefault(); applyTemplate($('#tplType').value); });
  $('#tplType').addEventListener('change', () => {
    const t = TEMPLATES[$('#tplType').value];
    $('#tplL').value = t.L; $('#tplW').value = t.W; $('#tplH').value = t.h; $('#tplA').value = t.alpha;
    $('#tplDesc').textContent = t.desc;
    renderTemplatePreview();
  });
  $('#tplDesc').textContent = TEMPLATES.shed.desc;

  $('#btnExample').addEventListener('click', () => { pushUndo(); loadExample(); cleanup(); save(); fitView(); renderAll(); });
  $('#btnClear').addEventListener('click', () => { mutate(() => { state.nodes = {}; state.beams = []; }); });
  $('#btnUndo').addEventListener('click', doUndo);
  $('#btnZoomIn').addEventListener('click', () => { const r = $('#canvas').getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.25); });
  $('#btnZoomOut').addEventListener('click', () => { const r = $('#canvas').getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 0.8); });
  $('#btnFit').addEventListener('click', () => { fitView(); renderAll(); });

  // вкладки боковой панели
  const tabButtons = Array.from(document.querySelectorAll('.stab'));
  const moveTab = (from, direction) => {
    const next = tabButtons[(tabButtons.indexOf(from) + direction + tabButtons.length) % tabButtons.length];
    next.focus();
    switchTab(next.dataset.tab);
  };
  tabButtons.forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); moveTab(b, 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); moveTab(b, -1); }
      else if (e.key === 'Home') { e.preventDefault(); tabButtons[0].focus(); switchTab(tabButtons[0].dataset.tab); }
      else if (e.key === 'End') { e.preventDefault(); const last = tabButtons[tabButtons.length - 1]; last.focus(); switchTab(last.dataset.tab); }
    });
  });

  // canvas
  const svg = $('#canvas');
  let drag = null;
  const ensureKeyCursor = () => {
    if (!state.keyCursor) {
      const r = svg.getBoundingClientRect();
      const w = screenToWorld(r.width / 2, r.height / 2);
      state.keyCursor = { x: snap(w.x), y: snap(w.y) };
    }
    return state.keyCursor;
  };
  svg.addEventListener('keydown', (e) => {
    if (state.viewMode !== 'plan') return;
    let handled = false;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const c = ensureKeyCursor();
      if (e.key === 'ArrowLeft') c.x -= state.gridStep;
      if (e.key === 'ArrowRight') c.x += state.gridStep;
      if (e.key === 'ArrowUp') c.y -= state.gridStep;
      if (e.key === 'ArrowDown') c.y += state.gridStep;
      handled = true;
    } else if (e.key === 'Enter' || e.key === ' ') {
      const c = ensureKeyCursor();
      handleClick({ x: c.x, y: c.y });
      handled = true;
    }
    if (handled) {
      e.preventDefault();
      svg.setAttribute('data-keyboard', 'active');
      renderSVG();
    }
  });
  const pointers = new Map();
  let pinch = null;
  let pinched = false;
  svg.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers */ }
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (pointers.size === 1) {
      pinched = false;
      pinch = null;
      drag = { mx: e.offsetX, my: e.offsetY, vx: state.view.x, vy: state.view.y, moved: false };
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      pinch = {
        dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        scale: state.view.scale,
        world: screenToWorld(mx, my),
      };
      drag = null;
      pinched = true;
    }
  });
  svg.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = Array.from(pointers.values());
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const nextScale = Math.max(0.02, Math.min(0.5, pinch.scale * (dist / pinch.dist)));
      state.view.scale = nextScale;
      state.view.x = mx - pinch.world.x * nextScale;
      state.view.y = my - pinch.world.y * nextScale;
      save();
      renderSVG();
      return;
    }
    const w = screenToWorld(e.offsetX, e.offsetY);
    if (state.mode === 'beam') state.cursor = { x: snap(w.x), y: snap(w.y) };
    if (drag) {
      const dx = e.offsetX - drag.mx, dy = e.offsetY - drag.my;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) {
        state.view.x = drag.vx + dx;
        state.view.y = drag.vy + dy;
      }
    }
    renderSVG();
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) {
        pinch = null;
        if (pointers.size === 1) {
          const p = Array.from(pointers.values())[0];
          drag = { mx: p.x, my: p.y, vx: state.view.x, vy: state.view.y, moved: true };
        } else {
          drag = null;
        }
      }
      return;
    }
    const wasDrag = drag && drag.moved;
    drag = null;
    if (!wasDrag && !pinched && state.viewMode === 'plan') handleClick(screenToWorld(e.offsetX, e.offsetY));
  };
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    pinch = null;
    drag = null;
  });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.offsetX, e.offsetY, e.deltaY < 0 ? 1.15 : 0.87);
  }, { passive: false });

  function zoomAt(mx, my, f) {
    const w = screenToWorld(mx, my);
    const s = Math.max(0.02, Math.min(0.5, state.view.scale * f));
    state.view.x = mx - w.x * s;
    state.view.y = my - w.y * s;
    state.view.scale = s;
    save();
    renderSVG();
  }

  // экспорт
  $('#btnPrint').addEventListener('click', printSpec);
  $('#btnCSV').addEventListener('click', exportCSV);
  $('#btnCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(specText()); toast('Спецификация скопирована в буфер обмена'); }
    catch (e) { toast('Не удалось скопировать — используйте кнопку «Печать / PDF»'); }
  });

  // модалка заявки
  $('#btnLead').addEventListener('click', () => {
    let extra = '';
    if (state.beams.length) {
      const r = computeLoads();
      extra = '\n\n— НАГРУЗКИ (справочно) —\nСнеговой район ' + (SNOW_REGIONS[state.loads.snow] || {}).name + ', ветровой ' + (WIND_REGIONS[state.loads.wind] || {}).name + ', уклон ' + r.alpha + '°. Балка «' + r.p.name + '»: прочность ' + (r.strengthOK ? 'запас ×' + r.margin.toFixed(2) : 'НЕ ПРОХОДИТ') + ', прогиб ' + (r.deflectionOK ? 'в норме' : 'НЕ ПРОХОДИТ') + '. Колонна: σ = ' + r.sigmaC.toFixed(0) + ' МПа (' + (r.columnOK ? 'проходит' : 'НЕ ПРОХОДИТ') + '). Анкеры: ' + r.anchors + ' шт/колонну, подошва фундамента ≥ ' + r.footingSide.toFixed(2) + '×' + r.footingSide.toFixed(2) + ' м.';
    }
    $('#leadSpec').value = specText() + extra;
    $('#modal').classList.remove('hidden');
    $('#leadName').focus();
  });
  $('#modalClose').addEventListener('click', () => $('#modal').classList.add('hidden'));
  $('#modal').addEventListener('click', (e) => { if (e.target === $('#modal')) $('#modal').classList.add('hidden'); });
  $('#leadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const payload = {
      ts: Date.now(),
      name: $('#leadName').value,
      phone: $('#leadPhone').value,
      comment: $('#leadComment').value,
      spec: $('#leadSpec').value,
      variant: variant().name,
      page: location.href,
      consent: $('#leadConsent').checked ? new Date().toISOString() : null,
    };
    try {
      const leads = JSON.parse(localStorage.getItem(LS_LEADS) || '[]');
      leads.push(payload);
      localStorage.setItem(LS_LEADS, JSON.stringify(leads));
    } catch (err) { /* ignore */ }

    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Отправляем…';
    let via = 'none', errText = '';
    try { via = await sendLead(payload); }
    catch (err) { errText = err.message || 'ошибка сети'; }
    btn.disabled = false;
    btn.textContent = old;

    if (via === 'server' || via === 'email') {
      $('#modal').classList.add('hidden');
      e.target.reset();
      toast(via === 'email' ? 'Открыт почтовый клиент — отправьте письмо с заявкой' : 'Заявка отправлена. Мы свяжемся с вами!');
    } else if (via === 'none') {
      $('#modal').classList.add('hidden');
      e.target.reset();
      toast('Заявка сохранена в браузере. Передайте её по телефону или e-mail.');
    } else {
      toast('Не удалось отправить: ' + errText + '. Заявка сохранена в браузере.');
    }
  });


  // делегирование изменений в панели нагрузок
  $('#loadsBody').addEventListener('change', (e) => {
    const el = e.target.closest('[data-load]');
    if (!el) return;
    const key = el.dataset.load;
    if (key === 'snow' || key === 'wind' || key === 'roof' || key === 'drift') state.loads[key] = el.value;
    else if (key === 'alpha') state.loads.alpha = Math.max(0, Math.min(60, +el.value || 0));
    else if (key === 'span') { state.loads.span = Math.max(500, (+el.value || 4) * 1000); state.loads.manualSpan = true; }
    else if (key === 'spacing') { state.loads.spacing = Math.max(300, (+el.value || 1) * 1000); state.loads.manualSpacing = true; }
    else if (key === 'soil') state.loads.soil = Math.max(50, +el.value || 150);
    save();
    renderLoads();
    renderAdvice();
  });

  // клавиатура
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      state.anchor = null;
      $('#modal').classList.add('hidden');
      $('#modalTpl').classList.add('hidden');
      renderSVG();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
  });

  window.addEventListener('resize', renderSVG);

  // старт
  const had = load();
  const qv = new URLSearchParams(location.search).get('variant');
  if (qv && VARIANTS.some((v) => v.id === qv)) { state.variantId = qv; save(); }
  $('#variantSel').value = state.variantId;
  $('#gridStep').value = String(state.gridStep);
  $('#colHeight').value = String(state.colHeight / 1000);
  if (!had) loadExample();
  renderCatalog();
  document.querySelector('[data-mode="select"]').classList.add('active');
  requestAnimationFrame(() => { fitView(); renderAll(); });
}

document.addEventListener('DOMContentLoaded', init);
