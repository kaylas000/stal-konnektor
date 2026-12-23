'use strict';

/* Конструктор объёмного каркаса: детали, коннекторы, чертежи узлов.
   Координаты в мм: X — длина, Y — ширина, Z — высота.
   Конёк идёт вдоль X по центру Y=W/2 на высоте H+gableH. */

const $ = (s) => document.querySelector(s);
const fmtMoney = (n) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(Math.round(n)) + ' ₽';
const fmtM = (mm) => (mm / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 });
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const LS_KEY = 'konn-frame3d-v1';
const RAD = Math.PI / 180;

const state = {
  L: 8000, W: 6000, H: 3000, gableH: 1500,
  longStudMode: 'spacing', longStudSpacing: 1200, longStuds: 5,
  longRowMode: 'count', longRows: 1, longRowSpacing: 1000,
  longBrace: 'none',
  endStudMode: 'count', endStuds: 2, endStudSpacing: 1200,
  endRowMode: 'count', endRows: 1, endRowSpacing: 1000,
  endBrace: 'center',
  rafterMode: 'spacing', rafterSpacing: 1200, rafters: 6,
  purlins: 1,
  explode: 0,
  filter: 'all',
  az: -38, el: 26, zoom: 1,
  showConnectors: true,
  selectedJoint: null,
  variantId: 'v1',
};

function variant() { return VARIANTS.find(v => v.id === state.variantId) || VARIANTS[0]; }
function save() { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {} }
function load() { try { const d = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); if (d && d.L) { Object.assign(state, d); return true; } } catch (e) {} return false; }

/* ---------- размещение деталей ---------- */
function positions(span, mode, count, spacing, minOff = 120) {
  const out = [];
  if (mode === 'spacing') {
    const step = clamp(+spacing || 600, 200, span - 100);
    for (let p = step; p < span - minOff; p += step) out.push(Math.round(p));
  } else {
    const n = clamp(Math.round(+count || 0), 0, 24);
    for (let i = 1; i <= n; i++) out.push(Math.round(span * i / (n + 1)));
  }
  return out.filter((v, i, a) => v > minOff && v < span - minOff && (i === 0 || Math.abs(v - a[i - 1]) > 40));
}

const GROUPS = {
  cols:     { name: 'Угловые колонны',           color: '#4D9BFF', explode: [0, 0, 0] },
  longS:    { name: 'Продольная стена A (юг)',   color: '#7CB7FF', explode: [0, -1, 0] },
  longN:    { name: 'Продольная стена B (север)', color: '#7CB7FF', explode: [0, 1, 0] },
  endW:     { name: 'Торцевая стена / фронтон A', color: '#38D6C4', explode: [-1, 0, 0] },
  endE:     { name: 'Торцевая стена / фронтон B', color: '#38D6C4', explode: [1, 0, 0] },
  ridge:    { name: 'Коньковая балка',           color: '#FFB44D', explode: [0, 0, 1.4] },
  rafters:  { name: 'Стропила (стены → конёк)',  color: '#FF8A5B', explode: [0, 0, 1] },
  purlins:  { name: 'Прогоны по скатам',         color: '#E27DFF', explode: [0, 0, 1.2] },
  braces:   { name: 'Раскосы и усиление',        color: '#FF5C7A', explode: [0, 0, 0.5] },
};

function buildParts() {
  const { L, W, H, gableH } = state;
  const P = [];
  const add = (x1, y1, z1, x2, y2, z2, grp, role) => {
    const len = Math.hypot(x2 - x1, y2 - y1, z2 - z1);
    if (len < 20) return;
    P.push({ x1, y1, z1, x2, y2, z2, grp, role, len });
  };
  const snap = (v) => Math.round(v / 5) * 5;

  const lStuds = positions(L, state.longStudMode, state.longStuds, state.longStudSpacing);
  const lRows  = positions(H, state.longRowMode, state.longRows, state.longRowSpacing);
  const eStuds = positions(W, state.endStudMode, state.endStuds, state.endStudSpacing);
  const eRows  = positions(H, state.endRowMode, state.endRows, state.endRowSpacing);
  const rXs    = positions(L, state.rafterMode, state.rafters, state.rafterSpacing, 40);

  // 4 угловые колонны
  for (const [x, y] of [[0, 0], [L, 0], [0, W], [L, W]]) add(x, y, 0, x, y, H, 'cols', 'угловая колонна');

  // 2 продольные стены
  for (const [y, grp, tag] of [[0, 'longS', 'A'], [W, 'longN', 'B']]) {
    add(0, y, 0, L, y, 0, grp, 'нижняя обвязка ' + tag);
    add(0, y, H, L, y, H, grp, 'верхняя обвязка ' + tag);
    for (const x of lStuds) add(x, y, 0, x, y, H, grp, 'стойка усиления ' + tag);
    for (const z of lRows) add(0, y, z, L, y, z, grp, 'перемычка ' + tag);
    const xs = [0, ...lStuds, L], zs = [0, ...lRows, H];
    const cells = state.longBrace === 'all' ? xs.slice(0, -1).map((_, i) => i) : [...new Set([0, xs.length - 2])];
    if (state.longBrace !== 'none') {
      for (const i of cells) for (let j = 0; j < zs.length - 1; j++) {
        const a = xs[i], b = xs[i + 1], c = zs[j], d = zs[j + 1];
        if (state.longBrace === 'slash') add(a, y, c, b, y, d, 'braces', 'раскос стены ' + tag);
        if (state.longBrace === 'backslash') add(a, y, d, b, y, c, 'braces', 'раскос стены ' + tag);
        if (state.longBrace === 'cross') {
          add(a, y, c, b, y, d, 'braces', 'раскос стены ' + tag);
          add(a, y, d, b, y, c, 'braces', 'раскос стены ' + tag);
        }
      }
    }
  }

  // 2 торцевые стены + фронтоны
  const apexZ = H + gableH;
  for (const [x, grp, tag] of [[0, 'endW', 'A'], [L, 'endE', 'B']]) {
    add(x, 0, 0, x, W, 0, grp, 'нижняя обвязка ' + tag);
    add(x, 0, H, x, W, H, grp, 'верхняя обвязка ' + tag);
    for (const y of eStuds) add(x, y, 0, x, y, H, grp, 'стойка усиления ' + tag);
    for (const z of eRows) add(x, 0, z, x, W, z, grp, 'перемычка ' + tag);
    // контур фронтона
    add(x, 0, H, x, W / 2, apexZ, grp, 'стропило фронтона ' + tag);
    add(x, W, H, x, W / 2, apexZ, grp, 'стропило фронтона ' + tag);
    if (state.endBrace === 'center' || state.endBrace === 'cross') {
      add(x, W / 2, H, x, W / 2, apexZ, grp, 'центральная стойка фронтона ' + tag);
    }
    if (state.endBrace === 'slash' || state.endBrace === 'cross') {
      add(x, 0, H, x, W / 2, H + gableH * 0.5, 'braces', 'раскос фронтона ' + tag);
      add(x, W, H, x, W / 2, H + gableH * 0.5, 'braces', 'раскос фронтона ' + tag);
    }
  }

  // конёк, стропила от обеих продольных стен на конёк, прогоны по скатам
  add(0, W / 2, apexZ, L, W / 2, apexZ, 'ridge', 'коньковая балка');
  for (const x of rXs) {
    add(x, 0, H, x, W / 2, apexZ, 'rafters', 'стропило с стены A');
    add(x, W, H, x, W / 2, apexZ, 'rafters', 'стропило с стены B');
  }
  const np = clamp(Math.round(+state.purlins || 0), 0, 3);
  for (let k = 1; k <= np; k++) {
    const t = k / (np + 1), yL = t * W / 2, yR = W - yL, z = H + t * gableH;
    add(0, yL, z, L, yL, z, 'purlins', 'прогон ската A');
    add(0, yR, z, L, yR, z, 'purlins', 'прогон ската B');
  }

  return splitParts(P.map(p => {
    p.x1 = snap(p.x1); p.y1 = snap(p.y1); p.z1 = snap(p.z1);
    p.x2 = snap(p.x2); p.y2 = snap(p.y2); p.z2 = snap(p.z2);
    return p;
  }));
}

/* ---------- разбиение балок в точках контактов и пересечений ---------- */
function segmentIntersect(a, b, eps = 18) {
  const A = [a.x2 - a.x1, a.y2 - a.y1, a.z2 - a.z1];
  const B = [b.x2 - b.x1, b.y2 - b.y1, b.z2 - b.z1];
  const O = [a.x1 - b.x1, a.y1 - b.y1, a.z1 - b.z1];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const aa = dot(A, A), bb = dot(B, B), ab = dot(A, B), ao = dot(A, O), bo = dot(B, O);
  const den = aa * bb - ab * ab;
  // примыкание конца одной балки к середине другой (Т-стык), в т.ч. под углом
  const hits = [];
  for (const p of [[a.x1, a.y1, a.z1], [a.x2, a.y2, a.z2], [b.x1, b.y1, b.z1], [b.x2, b.y2, b.z2]]) {
    const ta = projT(p, a), tb = projT(p, b);
    if (ta > 0.01 && ta < 0.99 && distToSeg(p, a) < eps) hits.push({ m: a, t: ta, p: p.map(v => Math.round(v / 5) * 5) });
    if (tb > 0.01 && tb < 0.99 && distToSeg(p, b) < eps) hits.push({ m: b, t: tb, p: p.map(v => Math.round(v / 5) * 5) });
  }
  if (Math.abs(den) < 1e-6) return hits;
  const s = (ab * bo - bb * ao) / den;
  const t = (aa * bo - ab * ao) / den;
  if (s > 0.01 && s < 0.99 && t > 0.01 && t < 0.99) {
    const pa = [a.x1 + s * A[0], a.y1 + s * A[1], a.z1 + s * A[2]];
    const pb = [b.x1 + t * B[0], b.y1 + t * B[1], b.z1 + t * B[2]];
    if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]) <= eps) {
      const p = pa.map(v => Math.round(v / 5) * 5);
      hits.push({ m: a, t: s, p }, { m: b, t: t, p });
    }
  }
  return hits;
}
function projT(p, m) {
  const d = [m.x2 - m.x1, m.y2 - m.y1, m.z2 - m.z1];
  const v = [p[0] - m.x1, p[1] - m.y1, p[2] - m.z1];
  return (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1);
}
function distToSeg(p, m) {
  const t = clamp(projT(p, m), 0, 1);
  const q = [m.x1 + t * (m.x2 - m.x1), m.y1 + t * (m.y2 - m.y1), m.z1 + t * (m.z2 - m.z1)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
function cutAt(m, p) {
  const t = projT(p, m);
  if (t <= 0.015 || t >= 0.985 || distToSeg(p, m) > 18) return [m];
  return [
    { ...m, x2: p[0], y2: p[1], z2: p[2], len: Math.hypot(p[0] - m.x1, p[1] - m.y1, p[2] - m.z1) },
    { ...m, x1: p[0], y1: p[1], z1: p[2], len: Math.hypot(m.x2 - p[0], m.y2 - p[1], m.z2 - p[2]) },
  ];
}
function splitParts(list) {
  let ms = list;
  for (let pass = 0; pass < 3; pass++) {
    const cuts = new Map();
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      for (const h of segmentIntersect(ms[i], ms[j])) {
        const k = [Math.round(h.m.x1), Math.round(h.m.y1), Math.round(h.m.z1), Math.round(h.m.x2), Math.round(h.m.y2), Math.round(h.m.z2)].join('|');
        if (!cuts.has(k)) cuts.set(k, []);
        cuts.get(k).push(h.p);
      }
    }
    if (!cuts.size) break;
    ms = ms.flatMap(m => {
      const k = [Math.round(m.x1), Math.round(m.y1), Math.round(m.z1), Math.round(m.x2), Math.round(m.y2), Math.round(m.z2)].join('|');
      let pieces = [m];
      for (const p of (cuts.get(k) || [])) pieces = pieces.flatMap(q => cutAt(q, p));
      return pieces;
    });
  }
  const seen = new Set();
  return ms.filter(m => {
    if (m.len < 30) return false;
    const a = [m.x1, m.y1, m.z1, m.x2, m.y2, m.z2].join(',');
    const b = [m.x2, m.y2, m.z2, m.x1, m.y1, m.z1].join(',');
    if (seen.has(a) || seen.has(b)) return false;
    seen.add(a); return true;
  });
}

/* ---------- узлы и типы коннекторов ---------- */
const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vNorm = (a) => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vCross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const ang3 = (a, b) => Math.round(Math.acos(clamp(vDot(vNorm(a), vNorm(b)), -1, 1)) / RAD);

function analyzeJoints(parts) {
  const map = new Map();
  const key = (x, y, z) => [x, y, z].join('|');
  for (const m of parts) {
    for (const [x, y, z, x2, y2, z2] of [[m.x1, m.y1, m.z1, m.x2, m.y2, m.z2], [m.x2, m.y2, m.z2, m.x1, m.y1, m.z1]]) {
      const k = key(x, y, z);
      if (!map.has(k)) map.set(k, { key: k, x, y, z, rays: [] });
      map.get(k).rays.push({ dir: vNorm([x2 - x, y2 - y, z2 - z]), role: m.role, grp: m.grp });
    }
  }
  const joints = [];
  for (const j of map.values()) {
    const rays = [];
    for (const r of j.rays) {
      if (!rays.some(q => ang3(q.dir, r.dir) < 2 && q.role === r.role)) rays.push(r);
    }
    const angles = [];
    for (let i = 0; i < rays.length; i++) for (let k = i + 1; k < rays.length; k++) angles.push(ang3(rays[i].dir, rays[k].dir));
    const uniq = [...new Set(angles)].sort((a, b) => a - b);
    const non90 = uniq.filter(a => Math.abs(a - 90) > 3 && Math.abs(a - 180) > 3);
    const ways = rays.length;
    let name = 'Опорный / концевой';
    if (ways === 2) {
      const a = uniq[0];
      name = Math.abs(a - 90) <= 3 ? 'Угловой 90°' : (Math.abs(a - 180) <= 3 ? 'Стыковой прямой' : 'Угловой ' + a + '°');
    } else if (ways === 3) name = non90.length ? 'Тройник ' + uniq.join('/') + '°' : 'Тройник 90°';
    else if (ways === 4) name = non90.length ? 'Крестовина ' + uniq.join('/') + '°' : 'Крестовина 90°';
    else if (ways > 4) name = 'Многолучевой (' + ways + ' лучей)';
    joints.push({ ...j, rays, angles: uniq, non90, ways, name, needsConfirm: non90.length > 0 || ways > 4 });
  }
  joints.sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);
  return joints;
}

function summarize(parts, joints) {
  const byGroup = {};
  for (const p of parts) {
    const g = byGroup[p.grp] || (byGroup[p.grp] = { grp: p.grp, name: GROUPS[p.grp].name, qty: 0, len: 0 });
    g.qty++; g.len += p.len;
  }
  const byConn = {};
  for (const j of joints) {
    const c = byConn[j.name] || (byConn[j.name] = { name: j.name, qty: 0, needsConfirm: j.needsConfirm, sample: j.key });
    c.qty++;
  }
  const totalLen = parts.reduce((a, p) => a + p.len, 0);
  const profile = variant().profiles.beam;
  return {
    groups: Object.values(byGroup),
    conns: Object.values(byConn).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
    parts: parts.length, joints: joints.length, totalLen,
    demoTubes: Math.round(totalLen / 1000 * profile.pricePerM),
  };
}

/* ---------- 3D-проекция ---------- */
let lastParts = [], lastJoints = [], lastSum = null;

function offsetPart(p) {
  const e = state.explode * 900;
  const g = GROUPS[p.grp].explode;
  return [p.x1 + g[0] * e, p.y1 + g[1] * e, p.z1 + g[2] * e, p.x2 + g[0] * e, p.y2 + g[1] * e, p.z2 + g[2] * e];
}
function project(x, y, z, view) {
  const az = state.az * RAD, el = state.el * RAD;
  const xr = x * Math.cos(az) - y * Math.sin(az);
  const yr = x * Math.sin(az) + y * Math.cos(az);
  const sx = view.cx + xr * view.scale;
  const sy = view.cy - (z * Math.cos(el) - yr * Math.sin(el)) * view.scale;
  const depth = yr * Math.cos(el) + z * Math.sin(el);
  return [sx, sy, depth];
}
function viewParams(w, h) {
  const { L, W, H, gableH } = state;
  const span = Math.hypot(L, W) + H + gableH + state.explode * 1800;
  const scale = Math.min((w - 60) / span, (h - 70) / (H + gableH + span * 0.35)) * state.zoom;
  return { scale, cx: w / 2, cy: h * 0.72 };
}
function visible(p) {
  if (state.filter === 'all') return true;
  if (state.filter === 'walls') return ['cols', 'longS', 'longN', 'endW', 'endE'].includes(p.grp);
  if (state.filter === 'roof') return ['ridge', 'rafters', 'purlins', 'endW', 'endE'].includes(p.grp);
  if (state.filter === 'braces') return p.role.includes('раскос') || p.grp === 'braces';
  return true;
}

function basisOf(j) {
  const u = j.rays[0].dir;
  let cr = null;
  for (const r of j.rays) { const c = vCross(u, r.dir); if (Math.hypot(...c) > 0.05) { cr = c; break; } }
  const n = cr ? vNorm(cr) : vNorm(vCross(u, [0, 0, 1]));
  const v = vNorm(vCross(n, u));
  return { u, v, n };
}

/* пластина коннектора в 3D: ступица + лепестки по лучам + отверстия под болты */
function connector3D(j, o, view, sel) {
  const { u, v, n } = basisOf(j);
  const pp = (a, b) => project(o[0] + u[0] * a + v[0] * b, o[1] + u[1] * a + v[1] * b, o[2] + u[2] * a + v[2] * b, view);
  const poly = (pts) => pts.map(q => pp(q[0], q[1])[0].toFixed(1) + ',' + pp(q[0], q[1])[1].toFixed(1)).join(' ');
  const fill = sel ? 'rgba(255,224,102,.85)' : 'rgba(226,61,45,.78)';
  const stroke = sel ? '#A16207' : '#E23D2D';
  const parts = [];
  // ступица
  const hub = [];
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) * Math.PI / 4;
    hub.push([Math.cos(a) * 95, Math.sin(a) * 95]);
  }
  parts.push('<polygon class="conn-plate" points="' + poly(hub) + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.5"/>');
  // лепестки под каждый луч + отверстия
  for (const r of j.rays) {
    let d = [r.dir[0] - vDot(r.dir, n) * n[0], r.dir[1] - vDot(r.dir, n) * n[1], r.dir[2] - vDot(r.dir, n) * n[2]];
    if (Math.hypot(...d) < 0.05) d = r.dir;
    d = vNorm(d);
    const ax = vDot(d, u), ay = vDot(d, v);
    const len = Math.hypot(ax, ay) || 1;
    const dx = ax / len, dy = ay / len, tx = -dy, ty = dx;
    const r0 = 65, r1 = 225, hw = 38;
    const quad = [
      [dx * r0 + tx * hw, dy * r0 + ty * hw],
      [dx * r1 + tx * hw, dy * r1 + ty * hw],
      [dx * r1 - tx * hw, dy * r1 - ty * hw],
      [dx * r0 - tx * hw, dy * r0 - ty * hw],
    ];
    parts.push('<polygon class="conn-plate" points="' + poly(quad) + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.5"/>');
    for (const rr of [120, 185]) {
      const hole = [];
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4;
        hole.push([dx * rr + Math.cos(a) * 13, dy * rr + Math.sin(a) * 13]);
      }
      parts.push('<polygon points="' + poly(hole) + '" fill="#0A131E" stroke="' + stroke + '" stroke-width="1"/>');
    }
  }
  return parts.join('');
}

function render3D() {
  const svg = $('#canvas');
  if (!svg) return;
  const r = svg.getBoundingClientRect();
  if (r.width < 20 || r.height < 20) return;
  const view = viewParams(r.width, r.height);
  const parts = lastParts.filter(visible).map(p => ({ ...p, off: offsetPart(p) }));
  const drawn = parts.map(p => {
    const a = project(p.off[0], p.off[1], p.off[2], view);
    const b = project(p.off[3], p.off[4], p.off[5], view);
    return { p, a, b, depth: (a[2] + b[2]) / 2 };
  }).sort((x, y) => x.depth - y.depth);

  const out = [];
  out.push('<rect width="100%" height="100%" fill="transparent"/>');
  // основание / план
  const base = [[0, 0, 0], [state.L, 0, 0], [state.L, state.W, 0], [0, state.W, 0]].map(q => project(q[0], q[1], q[2], view));
  out.push('<polygon points="' + base.map(q => q[0] + ',' + q[1]).join(' ') + '" fill="rgba(77,155,255,.06)" stroke="var(--ws-line,#9fb3c8)" stroke-dasharray="4 4" stroke-width="1"/>');
  for (const d of drawn) {
    const col = GROUPS[d.p.grp].color;
    const sw = clamp(view.scale * 105, 4, 11);
    out.push('<line x1="' + d.a[0].toFixed(1) + '" y1="' + d.a[1].toFixed(1) + '" x2="' + d.b[0].toFixed(1) + '" y2="' + d.b[1].toFixed(1) + '" stroke="#0A131E" stroke-opacity=".55" stroke-width="' + (sw + 2).toFixed(1) + '" stroke-linecap="round"/>');
    out.push('<line class="part" data-grp="' + d.p.grp + '" x1="' + d.a[0].toFixed(1) + '" y1="' + d.a[1].toFixed(1) + '" x2="' + d.b[0].toFixed(1) + '" y2="' + d.b[1].toFixed(1) + '" stroke="' + col + '" stroke-width="' + sw.toFixed(1) + '" stroke-linecap="round"/>');
  }
  // коннекторы: реальные пластины с лепестками и отверстиями прямо на узлах каркаса
  if (state.showConnectors && state.filter !== 'walls' && state.filter !== 'roof' && state.filter !== 'braces') {
    const js = lastJoints.map(j => {
      const g = GROUPS[j.rays[0].grp].explode;
      const e = state.explode * 900;
      const o = [j.x + g[0] * e, j.y + g[1] * e, j.z + g[2] * e];
      return { j, o, pt: project(o[0], o[1], o[2], view) };
    }).sort((a, b) => a.pt[2] - b.pt[2]);
    for (const { j, o, pt } of js) {
      const sel = state.selectedJoint === j.key;
      out.push(connector3D(j, o, view, sel));
      out.push('<circle class="joint" data-joint="' + esc(j.key) + '" cx="' + pt[0].toFixed(1) + '" cy="' + pt[1].toFixed(1) + '" r="' + (sel ? 9 : 5) + '" fill="' + (sel ? '#FFE066' : 'rgba(226,61,45,.9)') + '" stroke="' + (sel ? '#A16207' : '#7F1D1D') + '" stroke-width="' + (sel ? 2.5 : 1.2) + '"><title>' + esc(j.name + ' · ' + j.ways + ' лучей · ' + j.angles.join('/') + '°') + '</title></circle>');
    }
  }
  // подписи габаритов
  const p0 = project(0, 0, 0, view), pL = project(state.L, 0, 0, view), pW = project(0, state.W, 0, view), pZ = project(0, 0, state.H, view);
  out.push('<g font-size="11" fill="var(--ws-muted,#7c8da0)">');
  out.push('<text x="' + ((p0[0] + pL[0]) / 2 - 18).toFixed(1) + '" y="' + (Math.max(p0[1], pL[1]) + 18).toFixed(1) + '">Длина ' + fmtM(state.L) + ' м</text>');
  out.push('<text x="' + ((p0[0] + pW[0]) / 2 - 28).toFixed(1) + '" y="' + (Math.max(p0[1], pW[1]) + 32).toFixed(1) + '">Ширина ' + fmtM(state.W) + ' м</text>');
  out.push('<text x="' + (pZ[0] - 6).toFixed(1) + '" y="' + ((p0[1] + pZ[1]) / 2).toFixed(1) + '">H ' + fmtM(state.H) + ' м</text>');
  out.push('<text x="' + (project(state.L / 2, state.W / 2, state.H + state.gableH, view)[0] + 8).toFixed(1) + '" y="' + (project(state.L / 2, state.W / 2, state.H + state.gableH, view)[1] - 8).toFixed(1) + '">Конёк +' + fmtM(state.gableH) + ' м</text>');
  out.push('</g>');
  svg.innerHTML = out.join('');
}

/* ---------- чертёж конструкции коннектора ---------- */
function connectorDrawing(j) {
  const svg = $('#connectorView');
  if (svg) svg.innerHTML = connectorSvgContent(j);
}
function connectorSvgContent(j) {
  const W = 600, H = 300;
  const { u, v } = basisOf(j);
  const proj2 = (d) => [vDot(d, u), vDot(d, v)];

  const rays = j.rays.map(r => {
    const [a, b] = proj2(r.dir);
    return { ...r, deg: Math.round(Math.atan2(b, a) / RAD), len2: Math.hypot(a, b) || 1 };
  }).sort((a, b) => a.deg - b.deg);

  const out = [];
  out.push('<rect width="' + W + '" height="' + H + '" fill="transparent"/>');
  // заголовок слева
  out.push('<text x="14" y="22" font-size="12" font-weight="700" fill="var(--ws-text,#e8f0fa)">Узел в сборе (3D, фрагмент)</text>');
  // собранный фрагмент узла
  for (const r of j.rays) {
    const p1 = project(j.x, j.y, j.z, { scale: 0.052, cx: 96, cy: 172 });
    const p2 = project(j.x + r.dir[0] * 520, j.y + r.dir[1] * 520, j.z + r.dir[2] * 520, { scale: 0.052, cx: 96, cy: 172 });
    out.push('<line x1="' + p1[0] + '" y1="' + p1[1] + '" x2="' + p2[0] + '" y2="' + p2[1] + '" stroke="#4D9BFF" stroke-width="8" stroke-linecap="round"/>');
  }
  out.push('<circle cx="96" cy="172" r="14" fill="rgba(226,61,45,.28)" stroke="#E23D2D" stroke-width="2"/>');

  out.push('<line x1="320" y1="14" x2="320" y2="286" stroke="var(--ws-line,#9fb3c8)" stroke-dasharray="3 4"/>');
  out.push('<text x="338" y="22" font-size="12" font-weight="700" fill="var(--ws-text,#e8f0fa)">Развёртка пластины коннектора</text>');
  const Pcx = 456, Pcy = 158;
  // лучи-лепестки с отверстиями под болты
  for (const r of rays) {
    const a = r.deg * RAD, ca = Math.cos(a), sa = Math.sin(a);
    const nx = -sa, ny = ca;
    const halfW = 13, r0 = 18, r1 = 88;
    const poly = [
      [Pcx + ca * r0 + nx * halfW, Pcy + sa * r0 + ny * halfW],
      [Pcx + ca * r1 + nx * halfW, Pcy + sa * r1 + ny * halfW],
      [Pcx + ca * r1 - nx * halfW, Pcy + sa * r1 - ny * halfW],
      [Pcx + ca * r0 - nx * halfW, Pcy + sa * r0 - ny * halfW],
    ];
    out.push('<polygon points="' + poly.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ') + '" fill="rgba(226,61,45,.22)" stroke="#E23D2D" stroke-width="1.6"/>');
    for (const rr of [44, 70]) {
      out.push('<circle cx="' + (Pcx + ca * rr).toFixed(1) + '" cy="' + (Pcy + sa * rr).toFixed(1) + '" r="4" fill="var(--ws-ground,#0A131E)" stroke="#E23D2D" stroke-width="1.5"/>');
    }
    const lx = Pcx + ca * 104, ly = Pcy + sa * 104;
    out.push('<text x="' + lx.toFixed(1) + '" y="' + (ly + 4).toFixed(1) + '" font-size="10" fill="var(--ws-muted,#9fb3c8)" text-anchor="middle">' + esc(r.role.slice(0, 16)) + '</text>');
  }
  out.push('<circle cx="' + Pcx + '" cy="' + Pcy + '" r="22" fill="rgba(226,61,45,.35)" stroke="#E23D2D" stroke-width="2"/>');
  // подписи углов между соседними лучами
  for (let i = 0; i < rays.length; i++) {
    const a = rays[i].deg, b = rays[(i + 1) % rays.length].deg;
    let d = (b - a + 360) % 360; if (d === 0) d = 360;
    const ang = Math.round(j.angles.reduce((best, x) => Math.abs(x - (d > 180 ? 360 - d : d)) < Math.abs(best - (d > 180 ? 360 - d : d)) ? x : best, j.angles[0] || 0));
    const mid = (a + d / 2) * RAD;
    out.push('<text x="' + (Pcx + Math.cos(mid) * 62).toFixed(1) + '" y="' + (Pcy + Math.sin(mid) * 62 + 3).toFixed(1) + '" font-size="10" font-weight="700" fill="' + (j.needsConfirm ? '#FF7A59' : '#4D9BFF') + '" text-anchor="middle">' + ang + '°</text>');
  }
  out.push('<text x="338" y="288" font-size="10" fill="var(--ws-muted,#9fb3c8)">Толщина стали, марка, Ø отверстий, болты, допуски — [NEED_CONFIRM]</text>');
  out.push('<text x="14" y="288" font-size="10" fill="var(--ws-muted,#9fb3c8)">Координаты узла: ' + esc(j.key) + ' мм</text>');
  return out.join('');
}

/* галерея всех типов коннекторов текущего каркаса — без клика */
function renderGallery() {
  const host = $('#connectorGallery');
  if (!host) return;
  const cards = lastSum.conns.map(c => {
    const j = lastJoints.find(x => x.key === c.sample) || lastJoints[0];
    return '<article class="conn-card">'
      + '<div class="conn-card-head"><b>' + esc(c.name) + '</b><span class="pill">' + c.qty + ' шт</span>'
      + (c.needsConfirm ? '<span class="pill">' + (j && j.non90.length ? j.non90.join('/') + '° · [NEED_CONFIRM]' : '[NEED_CONFIRM]') + '</span>' : '<span class="pill">типовой 90°</span>') + '</div>'
      + '<svg class="conn-card-svg" viewBox="0 0 600 300" role="img" aria-label="Конструкция коннектора: ' + esc(c.name) + '">' + connectorSvgContent(j) + '</svg>'
      + '<div class="conn-card-foot"><button class="btn btn-sm" data-conn="' + esc(c.sample) + '">Показать на модели</button>'
      + '<span class="muted">' + (j ? j.ways + ' луч(а/ей), углы ' + j.angles.map(a => a + '°').join(', ') : '') + '</span></div>'
      + '</article>';
  });
  host.innerHTML = cards.join('');
  host.querySelectorAll('[data-conn]').forEach(b => b.addEventListener('click', () => {
    state.selectedJoint = b.getAttribute('data-conn');
    render();
    const cv = $('#connectorBox');
    if (cv) cv.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));
}

/* ---------- панели ---------- */
function renderPanels() {
  const sum = lastSum;
  if (!sum) return;
  const h = [];
  h.push('<h3>Детали каркаса (разбор)</h3>');
  h.push('<table class="spec-table"><tr><th>Группа деталей</th><th>Шт</th><th>Метраж</th></tr>');
  for (const g of sum.groups) h.push('<tr><td><span class="dot" style="background:' + GROUPS[g.grp].color + '"></span>' + esc(g.name) + '</td><td>' + g.qty + '</td><td>' + fmtM(g.len) + ' м</td></tr>');
  h.push('</table>');
  h.push('<div class="spec-total"><span>Всего деталей <span class="demo">' + sum.parts + ' шт</span> · труб <span class="demo">демо</span>:</span><b>' + fmtMoney(sum.demoTubes) + '</b></div>');
  h.push('<p class="muted" style="margin-top:10px">Цены труб демонстрационные. Длины и сечения уточняются по проекту.</p>');
  $('#specBody').innerHTML = h.join('');

  const c = [];
  c.push('<h3>Коннекторы по узлам</h3>');
  c.push('<p class="muted">' + sum.joints + ' узлов, ' + sum.conns.length + ' типов. Кликните тип или узел на модели — появится чертёж конструкции коннектора.</p>');
  c.push('<table class="spec-table"><tr><th>Конструкция</th><th>Узлов</th><th>Статус</th></tr>');
  for (const t of sum.conns) {
    c.push('<tr class="' + (lastJoints.find(j => j.key === t.sample && state.selectedJoint === j.key) ? 'sel-row-hl' : '') + '" data-sample="' + esc(t.sample) + '" style="cursor:pointer"><td><b>' + esc(t.name) + '</b></td><td>' + t.qty + '</td><td>' + (t.needsConfirm ? '<span class="muted">[NEED_CONFIRM]</span>' : '<span class="verdict ok">типовой 90°</span>') + '</td></tr>');
  }
  c.push('</table>');
  c.push('<h3>Узлы каркаса</h3><table class="spec-table"><tr><th>Координата, мм</th><th>Лучи</th><th>Углы</th></tr>');
  for (const j of lastJoints) {
    c.push('<tr class="' + (state.selectedJoint === j.key ? 'sel-row-hl' : '') + '" data-jump="' + esc(j.key) + '" style="cursor:pointer"><td>' + esc(j.key) + '</td><td>' + j.ways + '</td><td>' + j.angles.map(a => a + '°').join(', ') + '</td></tr>');
  }
  c.push('</table>');
  $('#loadsBody').innerHTML = c.join('');
  $('#loadsBody').querySelectorAll('[data-sample],[data-jump]').forEach(el => {
    el.addEventListener('click', () => {
      state.selectedJoint = el.getAttribute('data-sample') || el.getAttribute('data-jump');
      render();
    });
  });

  const a = [];
  a.push('<h3>Как разобран и собран каркас</h3><ol class="adv-list">');
  a.push('<li><b>Основа</b>: 4 угловые колонны и обвязка по периметру — 4 стены с прямыми углами 90°.</li>');
  a.push('<li><b>Усиление стен</b>: внутренние стойки и перемычки — меняйте количество или шаг; раскосы дают нестандартные углы.</li>');
  a.push('<li><b>Фронтоны</b>: две торцевые стены с треугольником и вариантами усиления.</li>');
  a.push('<li><b>Кровля</b>: коньковая балка по центру, стропила от обеих продольных стен на конёк, прогоны по скатам.</li>');
  a.push('<li><b>Сборка на коннекторах</b>: каждая точка пересечения/примыкания — узел. Нажмите маркер на 3D-модели, чтобы увидеть узел в сборе и развёртку пластины коннектора с углами и отверстиями.</li>');
  a.push('<li><b>Разборка на части</b>: ползунок «Разобрать» раздвигает группы деталей, выключатель «Показать коннекторы» и фильтр по группам помогают проверить каждый стык.</li>');
  a.push('</ol>');
  a.push('<div class="disclaimer">Чертёж пластины — схематический прототип для разработки коннекторов. Толщина стали, марка, размеры лепестков, диаметр и шаг отверстий, крепёж и несущая способность — [NEED_CONFIRM].</div>');
  $('#adviceBody').innerHTML = a.join('');

  const j = lastJoints.find(x => x.key === state.selectedJoint);
  const host = $('#selPanel');
  if (j) {
    host.className = 'sel-panel active';
    host.innerHTML = '<div class="sel-row"><b>Узел ' + esc(j.key) + '</b><span class="pill">' + esc(j.name) + '</span><span class="pill">' + j.ways + ' лучей</span>' + (j.needsConfirm ? '<span class="pill">[NEED_CONFIRM]</span>' : '<span class="pill">типовой 90°</span>') + '</div>'
      + '<div class="sel-beams">' + j.rays.map((r, i) => '<div class="sel-beam"><b>Луч ' + (i + 1) + '</b><span class="pill">' + esc(r.role) + '</span><span class="pill">' + esc(GROUPS[r.grp].name) + '</span></div>').join('') + '</div>';
    connectorDrawing(j);
    $('#connectorBox').hidden = false;
  } else {
    host.className = 'sel-panel';
    host.innerHTML = '';
    $('#connectorBox').hidden = true;
  }
}

function render() {
  lastParts = buildParts();
  lastJoints = analyzeJoints(lastParts);
  lastSum = summarize(lastParts, lastJoints);
  if (state.selectedJoint && !lastJoints.some(j => j.key === state.selectedJoint)) state.selectedJoint = null;
  syncControls();
  render3D();
  renderPanels();
  renderGallery();
  save();
}

function syncControls() {
  const set = (id, val) => { const el = $(id); if (el && el.value !== String(val)) el.value = String(val); };
  set('#fL', state.L / 1000); set('#fW', state.W / 1000);
  set('#fH', state.H / 1000); set('#fGableH', state.gableH / 1000);
  set('#longStudMode', state.longStudMode); set('#longStuds', state.longStuds); set('#longStudSpacing', state.longStudSpacing);
  set('#longRowMode', state.longRowMode); set('#longRows', state.longRows); set('#longRowSpacing', state.longRowSpacing);
  set('#longBrace', state.longBrace);
  set('#endStudMode', state.endStudMode); set('#endStuds', state.endStuds); set('#endStudSpacing', state.endStudSpacing);
  set('#endRowMode', state.endRowMode); set('#endRows', state.endRows); set('#endRowSpacing', state.endRowSpacing);
  set('#endBrace', state.endBrace);
  set('#rafterMode', state.rafterMode); set('#rafters', state.rafters); set('#rafterSpacing', state.rafterSpacing);
  set('#purlins', state.purlins);
  set('#explode', Math.round(state.explode * 100));
  set('#viewFilter', state.filter);
  const cb = $('#showConnectors'); if (cb) cb.checked = state.showConnectors;
  const hide = (id, show) => { const el = $(id); if (el) el.hidden = !show; };
  hide('#longStudsRow', state.longStudMode === 'count');
  hide('#longStudSpacingRow', state.longStudMode === 'spacing');
  hide('#longRowsRow', state.longRowMode === 'count');
  hide('#longRowSpacingRow', state.longRowMode === 'spacing');
  hide('#endStudsRow', state.endStudMode === 'count');
  hide('#endStudSpacingRow', state.endStudMode === 'spacing');
  hide('#endRowsRow', state.endRowMode === 'count');
  hide('#endRowSpacingRow', state.endRowMode === 'spacing');
  hide('#raftersRow', state.rafterMode === 'count');
  hide('#rafterSpacingRow', state.rafterMode === 'spacing');
  $('#explodeVal').textContent = Math.round(state.explode * 100) + '%';
}

function toast(msg) {
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.__t); toast.__t = setTimeout(() => t.classList.add('hidden'), 2500);
}
function switchTab(name) {
  document.querySelectorAll('.stab').forEach(b => {
    const a = b.dataset.tab === name;
    b.classList.toggle('active', a); b.setAttribute('aria-selected', a ? 'true' : 'false'); b.setAttribute('tabindex', a ? '0' : '-1');
  });
  document.querySelectorAll('.stab-page').forEach(p => {
    const a = p.id === 'tab-' + name; p.classList.toggle('active', a); p.hidden = !a;
  });
}
function specText() {
  const s = lastSum;
  const L = ['КАРКАС СТРОЕНИЯ — РАЗБОР НА ДЕТАЛИ И КОННЕКТОРЫ · СТАЛЬКОННЕКТОР',
    'Дата: ' + new Date().toLocaleDateString('ru-RU'),
    'Габариты: ' + fmtM(state.L) + ' × ' + fmtM(state.W) + ' × ' + fmtM(state.H) + ' м, фронтон +' + fmtM(state.gableH) + ' м',
    'Деталей: ' + s.parts + ', узлов: ' + s.joints + ', общий метраж: ' + fmtM(s.totalLen) + ' м', '', 'ДЕТАЛИ:'];
  for (const g of s.groups) L.push('  ' + g.name + ': ' + g.qty + ' шт, ' + fmtM(g.len) + ' м');
  L.push('', 'ТИПЫ КОННЕКТОРОВ:');
  for (const c of s.conns) L.push('  ' + c.name + ' — ' + c.qty + ' шт' + (c.needsConfirm ? ' [NEED_CONFIRM]' : ''));
  L.push('', 'УЗЛЫ (координата | лучи | углы):');
  for (const j of lastJoints) L.push('  ' + j.key + ' | ' + j.ways + ' | ' + j.angles.map(a => a + '°').join(', '));
  L.push('', 'Толщина стали, артикулы, отверстия, крепёж и цены коннекторов — [NEED_CONFIRM]. Цены труб демонстрационные.');
  return L.join('\n');
}
function download(name, content, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + content], { type: mime }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function exportCSV() {
  const rows = [['Раздел', 'Наименование', 'Кол-во', 'Метраж/углы', 'Примечание']];
  for (const g of lastSum.groups) rows.push(['Деталь', g.name, g.qty, fmtM(g.len) + ' м', '']);
  for (const c of lastSum.conns) rows.push(['Коннектор', c.name, c.qty, '', c.needsConfirm ? '[NEED_CONFIRM]' : 'типовой 90°']);
  for (const j of lastJoints) rows.push(['Узел ' + j.key, j.name, j.ways, j.angles.join('/') + '°', j.needsConfirm ? '[NEED_CONFIRM]' : '']);
  download('karkas-detalii-konnektory.csv', rows.map(r => r.map(x => '"' + String(x).replace(/"/g, '""') + '"').join(';')).join('\r\n'), 'text/csv');
}

function init() {
  load();
  const bind = (id, key, parse) => {
    const el = $(id); if (!el) return;
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      state[key] = parse ? parse(el.value) : el.value;
      state.selectedJoint = null;
      render();
    });
  };
  const mm = (v, d, a, b) => clamp(Math.round((+v || d) * 1000), a, b);
  const num = (v, d, a, b) => clamp(Math.round(+v || d), a, b);
  bind('#fL', 'L', v => mm(v, 8, 2000, 24000));
  bind('#fW', 'W', v => mm(v, 6, 2000, 16000));
  bind('#fH', 'H', v => mm(v, 3, 1500, 8000));
  bind('#fGableH', 'gableH', v => mm(v, 1.5, 400, 6000));
  bind('#longStudMode', 'longStudMode'); bind('#longStuds', 'longStuds', v => num(v, 5, 0, 24)); bind('#longStudSpacing', 'longStudSpacing', v => num(v, 1200, 300, 4000));
  bind('#longRowMode', 'longRowMode'); bind('#longRows', 'longRows', v => num(v, 1, 0, 8)); bind('#longRowSpacing', 'longRowSpacing', v => num(v, 1000, 300, 4000));
  bind('#longBrace', 'longBrace');
  bind('#endStudMode', 'endStudMode'); bind('#endStuds', 'endStuds', v => num(v, 2, 0, 16)); bind('#endStudSpacing', 'endStudSpacing', v => num(v, 1200, 300, 4000));
  bind('#endRowMode', 'endRowMode'); bind('#endRows', 'endRows', v => num(v, 1, 0, 8)); bind('#endRowSpacing', 'endRowSpacing', v => num(v, 1000, 300, 4000));
  bind('#endBrace', 'endBrace');
  bind('#rafterMode', 'rafterMode'); bind('#rafters', 'rafters', v => num(v, 6, 0, 20)); bind('#rafterSpacing', 'rafterSpacing', v => num(v, 1200, 300, 4000));
  bind('#purlins', 'purlins', v => num(v, 1, 0, 3));
  bind('#viewFilter', 'filter');
  $('#explode').addEventListener('input', e => { state.explode = (+e.target.value || 0) / 100; $('#explodeVal').textContent = e.target.value + '%'; render3D(); });
  $('#showConnectors').addEventListener('change', e => { state.showConnectors = e.target.checked; render3D(); });

  // вращение модели перетаскиванием
  const svg = $('#canvas');
  let drag = null;
  svg.addEventListener('pointerdown', e => { if (e.target.closest('[data-joint]')) return; drag = { x: e.clientX, y: e.clientY, az: state.az, el: state.el }; svg.setPointerCapture(e.pointerId); });
  svg.addEventListener('pointermove', e => {
    if (!drag) return;
    state.az = drag.az + (e.clientX - drag.x) * 0.45;
    state.el = clamp(drag.el + (e.clientY - drag.y) * 0.25, 5, 78);
    render3D();
  });
  svg.addEventListener('pointerup', () => { drag = null; save(); });
  svg.addEventListener('click', e => {
    const j = e.target.closest('[data-joint]');
    if (j) { state.selectedJoint = j.getAttribute('data-joint'); render(); }
  });

  const tabs = Array.from(document.querySelectorAll('.stab'));
  tabs.forEach(b => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
    b.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); const n = tabs[(tabs.indexOf(b) + 1) % tabs.length]; n.focus(); switchTab(n.dataset.tab); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); const n = tabs[(tabs.indexOf(b) - 1 + tabs.length) % tabs.length]; n.focus(); switchTab(n.dataset.tab); }
    });
  });
  const btn = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  btn('#btnPrint', () => window.print());
  btn('#btnCSV', exportCSV);
  btn('#btnCopy', async () => { try { await navigator.clipboard.writeText(specText()); toast('Разбор скопирован'); } catch (e) { toast('Не удалось скопировать'); } });
  btn('#btnLead', () => { const el = $('#leadSpec'); if (el) el.value = specText(); $('#modal').classList.remove('hidden'); });
  btn('#modalClose', () => $('#modal').classList.add('hidden'));
  btn('#btnStartEmpty', () => {
    Object.assign(state, {
      L: 8000, W: 6000, H: 3000, gableH: 1500,
      longStudMode: 'count', longStuds: 0, longStudSpacing: 1200,
      longRowMode: 'count', longRows: 0, longRowSpacing: 1000, longBrace: 'none',
      endStudMode: 'count', endStuds: 0, endStudSpacing: 1200,
      endRowMode: 'count', endRows: 0, endRowSpacing: 1000, endBrace: 'none',
      rafterMode: 'count', rafters: 0, rafterSpacing: 1200, purlins: 0,
      explode: 0, filter: 'all', selectedJoint: null, showConnectors: true
    });
    render();
    const cv = $('#builder'); if (cv) cv.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('Каркас с нуля: задайте размеры и добавляйте детали');
  });
  btn('#btnReset', () => {
    Object.assign(state, { L: 8000, W: 6000, H: 3000, gableH: 1500, longStudMode: 'spacing', longStudSpacing: 1200, longStuds: 5, longRowMode: 'count', longRows: 1, longRowSpacing: 1000, longBrace: 'none', endStudMode: 'count', endStuds: 2, endStudSpacing: 1200, endRowMode: 'count', endRows: 1, endRowSpacing: 1000, endBrace: 'center', rafterMode: 'spacing', rafterSpacing: 1200, rafters: 6, purlins: 1, explode: 0, filter: 'all', az: -38, el: 26, zoom: 1, showConnectors: true, selectedJoint: null });
    render();
  });
  btn('#rotL', () => { state.az -= 25; render3D(); });
  btn('#rotR', () => { state.az += 25; render3D(); });
  btn('#viewIso', () => { state.az = -38; state.el = 26; render3D(); });
  btn('#viewFront', () => { state.az = 0; state.el = 6; render3D(); });
  btn('#viewTop', () => { state.az = 0; state.el = 76; render3D(); });
  const lf = $('#leadForm');
  if (lf) lf.addEventListener('submit', e => {
    e.preventDefault();
    try { const arr = JSON.parse(localStorage.getItem('konn-leads-v1') || '[]'); arr.push({ ts: Date.now(), name: $('#leadName').value, phone: $('#leadPhone').value, comment: $('#leadComment').value, spec: $('#leadSpec').value }); localStorage.setItem('konn-leads-v1', JSON.stringify(arr)); } catch (err) {}
    $('#modal').classList.add('hidden'); toast('Заявка сохранена в браузере');
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#modal').classList.add('hidden'); } });
  window.addEventListener('resize', render3D);
  requestAnimationFrame(render);
}
document.addEventListener('DOMContentLoaded', init);
