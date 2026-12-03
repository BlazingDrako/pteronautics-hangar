// The vehicle in 3D: a lofted mesh of the airframe (NACA sections, taper, sweep, twist, dihedral; a body of
// revolution; tail surfaces; propeller) drawn as a hidden-line wireframe on a canvas: section lines and stringers,
// the wing's lines coloured by local lift, faces filled with the stage colour in a painter's sort so the far side
// shows only as a ghost. No WebGL and no dependencies. World axes: x aft from the nose, y to starboard, z up.
//
// Each face carries `wire`: one entry per edge, 0 = not drawn, 1 = a wire line, 2 = an outline (LE, TE, tip).
//
//   buildMesh(doc, out, opts) → { faces, bounds, anchors }       pure; tested
//   mountView3d(holder, doc, out, layers, cam, opts) → { redraw }  canvas with orbit, zoom and view presets
import { h, fx } from './dom.js';
import { firstOf } from '../model/vehicle.js';
import { wingOf, surfaceOf, Wing } from '../adapters/aircraft.js';
import { nacaPanels } from '../../core/solvers/airfoilTheory.js';
import { bodyHalf, rampColor } from './planform.js';
import { rotorLayout } from '../analyses/rotors.js';

const DEG = Math.PI / 180;

export const PRESETS = {
  iso: { label: 'Iso', yaw: -132, pitch: 22, ortho: false },
  front: { label: 'Front', yaw: 180, pitch: 0, ortho: true },
  side: { label: 'Side', yaw: -90, pitch: 0, ortho: true },
  top: { label: 'Top', yaw: 0, pitch: 90, ortho: true },
};
export const defaultCamera = () => ({ ...PRESETS.iso, preset: 'iso', zoom: 1 });

// ---------------------------------------------------------------- mesh
// A section loft: stations [{ le: [x, y, z], c, twist (deg, nose up), code, axis }] where axis 'y' lofts a
// horizontal surface (thickness along z) and 'z' a vertical one (thickness along y). Returns quads.
function loft(stations, { n = 36, part, color = null, cap = true, stepI = 3, stepJ = 2 } = {}) {
  const faces = [];
  const profiles = new Map();
  const prof = code => { if (!profiles.has(code)) profiles.set(code, nacaPanels(code, n)); return profiles.get(code); };
  const ring = st => {
    const { X, Y } = prof(st.code), tw = (st.twist || 0) * DEG, ct = Math.cos(tw), sn = Math.sin(tw);
    return X.map((x, i) => {
      // rotate the section about its quarter chord, nose up for positive twist
      const u = (x - 0.25) * st.c, v = Y[i] * st.c, xr = 0.25 * st.c + u * ct + v * sn, vr = -u * sn + v * ct;
      return st.axis === 'z' ? [st.le[0] + xr, st.le[1] + vr, st.le[2]] : [st.le[0] + xr, st.le[1], st.le[2] + vr];
    });
  };
  const rings = stations.map(ring), last = rings.length - 1, m = Math.floor(n / 2);
  // section lines every stepJ stations (the root and tip always, as outlines); stringers every stepI profile
  // points, with the leading and trailing edges as outlines
  const secW = j => (j === 0 || j === last ? 2 : j % stepJ === 0 ? 1 : 0);
  const strW = i => (i === 0 || i === m || i === n ? 2 : i % stepI === 0 ? 1 : 0);
  for (let j = 0; j < last; j++) {
    const a = rings[j], b = rings[j + 1], col = color ? color(stations[j], stations[j + 1]) : null;
    for (let i = 0; i + 1 < a.length; i++) faces.push({ p: [a[i], a[i + 1], b[i + 1], b[i]], part, color: col, wire: [secW(j), strW(i + 1), secW(j + 1), strW(i)] });
  }
  if (cap) { const t = rings[last]; faces.push({ p: t.slice(0, -1), part, color: color ? color(stations[last], stations[last]) : null, wire: t.slice(0, -1).map(() => 0) }); }
  return faces;
}

export function buildMesh(doc, out = {}, { clMap = null } = {}) {
  const w = firstOf(doc, 'wing'), ht = firstOf(doc, 'htail'), vt = firstOf(doc, 'vtail'), f = firstOf(doc, 'fuselage'), pr = firstOf(doc, 'propulsor');
  if (!w) throw new Error('the vehicle has no wing');
  const W = wingOf(w), P = Wing.planform(W), faces = [];
  const L = f ? f.length : 0, d = f ? f.width : 0, hgt = d * 1.12;
  const r = x => (L > 0 ? bodyHalf(L, d, Math.max(0, Math.min(L, x))) : 0);

  // ---- wing: both halves, from the body side to the tip, coloured by local cl / cl,max when given ----
  const xc = w.x + P.cr * 0.4, rw = r(xc) * (hgt / d);
  const zRoot = w.position === 'high' ? 0.72 * rw : w.position === 'low' ? -0.72 * rw : 0;
  const tanG = Math.tan(W.dihedral * DEG), N = 22;
  const etaAt = i => 1 - Math.cos(i / N * Math.PI / 2);           // finer towards the tip
  const stripColor = clMap ? (s0, s1) => {
    const eta = (Math.abs(s0.eta) + Math.abs(s1.eta)) / 2;
    let best = clMap.strips[0]; for (const p of clMap.strips) if (Math.abs(p.eta - eta) < Math.abs(best.eta - eta)) best = p;
    return rampColor(best.cl / clMap.clmax);
  } : null;
  for (const sg of [1, -1]) {
    const st = [];
    for (let i = 0; i <= N; i++) {
      const eta = etaAt(i), y = eta * P.s, code = eta < 0.5 ? W.root : W.tip;
      st.push({ eta, le: [w.x + P.xle(eta), sg * y, zRoot + y * tanG], c: P.chord(eta), twist: W.twist * eta, code: String(code).padStart(4, '0'), axis: 'y' });
    }
    faces.push(...loft(st, { part: 'wing', color: stripColor }));
  }

  // ---- horizontal tail ----
  let tailX = 0;
  if (ht) {
    const t = surfaceOf(ht.area, ht.aspect), xr = ht.x - t.mac / 4, tl = Math.tan(ht.sweep * DEG) * t.b / 2, zt = 0;
    for (const sg of [1, -1]) {
      const st = [];
      for (let i = 0; i <= 8; i++) { const e = i / 8; st.push({ le: [xr + e * tl, sg * e * t.b / 2, zt], c: t.cr * (1 - (1 - t.ct / t.cr) * e), code: '0010', axis: 'y' }); }
      faces.push(...loft(st, { part: 'tail', n: 24, stepJ: 2, stepI: 4 }));
    }
    tailX = Math.max(tailX, xr + t.cr * 0.9);
  }
  // ---- fin: from the boom upward ----
  if (vt) {
    const t = surfaceOf(vt.area, vt.aspect, 0.5), x0 = vt.x - t.mac / 4, tl = Math.tan(vt.sweep * DEG) * t.b, st = [];
    for (let i = 0; i <= 8; i++) { const e = i / 8; st.push({ le: [x0 + e * tl, 0, e * t.b], c: t.cr * (1 - 0.5 * e), code: '0010', axis: 'z' }); }
    faces.push(...loft(st, { part: 'tail', n: 24, stepJ: 2, stepI: 4 }));
    tailX = Math.max(tailX, x0 + t.cr * 0.9);
  }

  // ---- fuselage: a body of revolution with a slightly taller-than-wide section, and the boom to the tail ----
  if (L > 0) {
    const xs = []; for (let i = 0; i <= 40; i++) xs.push(L * (1 - Math.cos(i / 40 * Math.PI)) / 2);
    const boomR = Math.max(r(L * 0.999), d * 0.06);
    if (tailX > L) xs.push(tailX);
    const rad = x => (x <= L ? r(x) : boomR * (1 - 0.2 * (x - L) / (tailX - L)));
    const M = 20, rings = xs.map(x => { const rr = rad(x); return Array.from({ length: M + 1 }, (_, k) => { const a = k / M * 2 * Math.PI; return [x, rr * Math.cos(a), rr * (hgt / d) * Math.sin(a)]; }); });
    // frames every third station, ten stringers round the body
    const last = rings.length - 1, frame = j => (j === last ? 2 : j > 0 && j % 3 === 0 ? 1 : 0), stringer = k => (k % 2 === 0 ? 1 : 0);
    for (let j = 0; j < last; j++) for (let k = 0; k < M; k++) faces.push({ p: [rings[j][k], rings[j][k + 1], rings[j + 1][k + 1], rings[j + 1][k]], part: 'body', wire: [frame(j), stringer(k + 1), frame(j + 1), stringer(k)] });
    faces.push({ p: rings[last].slice(0, -1), part: 'body', wire: rings[last].slice(0, -1).map(() => 0) });
  }

  // ---- propeller: spinner cone and two blades (a tractor at the nose, or a pusher behind the tail) ----
  let prop = null;
  if (pr) {
    const Lf = f ? f.length : 0, pusher = Lf > 0 && pr.x > Lf / 2;
    const R = pr.diameter / 2, xp = pusher ? Math.max(pr.x, Lf) + 0.03 : Math.min(pr.x, 0.02) - 0.03, sr = Math.max(0.025, d * 0.22), M = 14, tipX = pusher ? xp + sr * 1.6 : xp - sr * 1.6;
    for (let k = 0; k < M; k++) {
      const a0 = k / M * 2 * Math.PI, a1 = (k + 1) / M * 2 * Math.PI;
      faces.push({ p: [[tipX, 0, 0], [xp, sr * Math.cos(a0), sr * Math.sin(a0)], [xp, sr * Math.cos(a1), sr * Math.sin(a1)]], part: 'spinner', wire: [k % 2 ? 0 : 1, 2, 0] });
    }
    for (const sg of [1, -1]) {
      const bl = [];
      for (let i = 0; i <= 8; i++) { const u = i / 8, rr = sr + (R - sr) * u, cw = 0.09 * R * (1 - 0.55 * u) * Math.sin(Math.PI * (0.15 + 0.85 * u)) + 0.01; bl.push([xp + 0.004, 0, sg * rr, cw]); }
      const pts = [...bl.map(([x, , z, c]) => [x - c * 0.25, sg * c * 0.6, z]), ...bl.slice().reverse().map(([x, , z, c]) => [x + c * 0.15, -sg * c * 0.4, z])];
      faces.push({ p: pts, part: 'blade', wire: pts.map(() => 2) });
    }
    prop = { x: xp, R };
  }

  // ---- lift rotors (eVTOL): square booms under the wing, a mast and two blades per rotor; the discs are drawn later ----
  const rotors = [];
  for (const rr of rotorLayout(doc)) {
    const z = zRoot + rr.R * 0.12, mast = 0.06 * rr.R;
    // two blades, crossing at the hub
    for (const a of [0.35, 0.35 + Math.PI]) {
      const tip = [rr.x + rr.R * Math.cos(a), rr.y + rr.R * Math.sin(a), z], cw = 0.07 * rr.R, nx = -Math.sin(a) * cw, ny = Math.cos(a) * cw;
      faces.push({ p: [[rr.x + nx, rr.y + ny, z], [tip[0] + nx * 0.5, tip[1] + ny * 0.5, z], [tip[0] - nx * 0.5, tip[1] - ny * 0.5, z], [rr.x - nx, rr.y - ny, z]], part: 'blade', wire: [2, 2, 2, 2] });
    }
    faces.push({ p: [[rr.x - mast, rr.y, zRoot], [rr.x + mast, rr.y, zRoot], [rr.x + mast, rr.y, z], [rr.x - mast, rr.y, z]], part: 'body', wire: [1, 1, 1, 1] });
    rotors.push({ x: rr.x, y: rr.y, z, R: rr.R });
  }
  const boomsBy = new Map();
  for (const rr of rotorLayout(doc)) { const k = rr.side + ':' + rr.boom; if (!boomsBy.has(k)) boomsBy.set(k, []); boomsBy.get(k).push(rr); }
  for (const rs of boomsBy.values()) {
    const x0 = Math.min(...rs.map(r => r.x)) - 0.1 * rs[0].R, x1 = Math.max(...rs.map(r => r.x)) + 0.1 * rs[0].R, y = rs[0].y, bw = 0.04 * rs[0].R + 0.02, z0 = zRoot - bw;
    const c = [[-bw, -bw], [bw, -bw], [bw, bw], [-bw, bw]];
    for (let k = 0; k < 4; k++) { const [a, b] = [c[k], c[(k + 1) % 4]]; faces.push({ p: [[x0, y + a[0], z0 + a[1]], [x1, y + a[0], z0 + a[1]], [x1, y + b[0], z0 + b[1]], [x0, y + b[0], z0 + b[1]]], part: 'body', wire: [1, 0, 1, 0] }); }
  }

  // ---- bounds and anchors for markers ----
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const fc of faces) for (const q of fc.p) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
  const anchors = { zWing: zRoot, wingLE: eta => [w.x + P.xle(eta), eta * P.s, zRoot + eta * P.s * tanG], chord: eta => P.chord(eta), s: P.s, prop, rotors };
  return { faces, bounds: { lo, hi, c: lo.map((v, k) => (v + hi[k]) / 2), size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) }, anchors, W, P };
}

// ---------------------------------------------------------------- rendering
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// colour strings → [r, g, b] (via a canvas, which normalises any CSS colour)
const rgbCache = new Map();
function rgbOf(ctx, css) {
  if (rgbCache.has(css)) return rgbCache.get(css);
  ctx.fillStyle = '#000'; ctx.fillStyle = css; const v = ctx.fillStyle;
  let out = [128, 128, 128];
  if (v[0] === '#') out = [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16));
  else { const m = v.match(/[\d.]+/g); if (m) out = m.slice(0, 3).map(Number); }
  rgbCache.set(css, out); return out;
}
const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Camera: orbit about the model centre. The eye sits in the direction (yaw about z from +x, pitch above the
// horizon): yaw 180 looks at the nose, −90 at the port side, pitch 90 straight down with the nose up the screen.
// Returns a projector world → [sx, sy, depth toward the eye].
function camera(cam, bounds, W, H) {
  const yaw = cam.yaw * DEG, pitch = cam.pitch * DEG;
  // camera looks from direction d (unit vector from the target towards the eye)
  const d = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
  const up0 = Math.abs(pitch) > 89.5 * DEG ? [-Math.cos(yaw), -Math.sin(yaw), 0] : [0, 0, 1];
  const right = norm(cross(up0, d)), up = cross(d, right);
  const c = bounds.c, R = bounds.size / 2, dist = R * 3.2;
  // fit the projected box of the model (its 8 corners) to the viewport, centred
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const q = [i & 1 ? bounds.hi[0] : bounds.lo[0], i & 2 ? bounds.hi[1] : bounds.lo[1], i & 4 ? bounds.hi[2] : bounds.lo[2]], v = sub(q, c);
    const k = cam.ortho ? 1 : dist / (dist - dot(v, d)), xr = dot(v, right) * k, yr = dot(v, up) * k;
    x0 = Math.min(x0, xr); x1 = Math.max(x1, xr); y0 = Math.min(y0, yr); y1 = Math.max(y1, yr);
  }
  const scale = Math.min(W * 0.9 / Math.max(1e-6, x1 - x0), H * 0.82 / Math.max(1e-6, y1 - y0)) * cam.zoom;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const proj = q => {
    const v = sub(q, c), zr = dot(v, d), k = cam.ortho ? 1 : dist / (dist - zr);
    const xr = dot(v, right) * k - cx, yr = dot(v, up) * k - cy;
    return [W / 2 + (cam.panX || 0) + xr * scale, H / 2 + (cam.panY || 0) - yr * scale, zr];
  };
  return { proj, eye: d, right, up, scale };
}

// opts.chrome: false leaves out the preset buttons and the hint (the host draws its own, with setPreset);
// opts.autoRotate turns the model slowly until the first drag (not with prefers-reduced-motion, and only while the
// canvas is on screen); opts.onPreset(id) hears preset changes.
//
// The scene is drawn in two layers: the airframe, the ground and the span load go to a cached bitmap, redrawn only
// when the camera or the size changes; the air goes on top every frame:
//   layers.vortex  the wing as horseshoe vortices (vortex-lattice style): each bound vortex on the quarter chord,
//                  its two legs trailing to the trailing edge and back into the wake, coloured by circulation
//                  (c·cℓ from the span loading), with the sense of rotation running along them; and the wake
//                  rolling up into the two tip vortices
//   layers.flow    streamlines over and under the wing, bent up ahead of it and down behind it by the downwash
//                  (ε ≈ 2CL/πAe), the propeller's slipstream and the lift rotors' wash
// The air is still under prefers-reduced-motion.
export function mountView3d(holder, doc, out, layers, cam, { onCamera, onPreset, reserveRight = 0, chrome = true, autoRotate = false } = {}) {
  const g = out.geometry, ae = out.aero, st = out.stability, m = out.mass, sec = out.sections;
  const clmax = sec ? Math.min(sec.root.clmax, sec.tip.clmax) : g ? Math.min(g.root.clmax, g.tip.clmax) : 1.4;
  const strips = ae && st ? ae.spanLoad(st.CLtrim) : null;
  const mesh = buildMesh(doc, out, { clMap: layers.clmap && strips ? { strips, clmax } : null });
  const air = airModel(doc, out, mesh, strips);
  const canvas = h('canvas', { class: 'v3d', role: 'img', 'aria-label': `${doc.name} in 3D. Drag to orbit, scroll to zoom, double-click to reset.` });
  const presets = h('div', { class: 'v3d-presets', role: 'group', 'aria-label': 'View' },
    ...Object.entries(PRESETS).map(([id, p]) => h('button', { class: 'tg sm' + (cam.preset === id ? ' on' : ''), type: 'button', 'data-preset': id, 'aria-pressed': cam.preset === id ? 'true' : 'false', onclick: () => setPreset(id) }, p.label)));
  const hint = h('div', { class: 'v3d-hint' }, 'Drag to orbit · shift-drag to pan · scroll to zoom · double-click to reset');
  holder.replaceChildren(canvas, ...(chrome ? [presets, hint] : []));
  const ctx = canvas.getContext('2d');
  const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let raf = 0, anim = null, drag = null, cache = null, cacheKey = '';

  function setPreset(id) {
    const p = PRESETS[id], from = { yaw: cam.yaw, pitch: cam.pitch };
    let dy = ((p.yaw - from.yaw) % 360 + 540) % 360 - 180;     // the short way round
    const t0 = performance.now();
    cam.preset = id; cam.ortho = p.ortho; cam.panX = 0; cam.panY = 0;
    anim = () => {
      const u = Math.min(1, (performance.now() - t0) / 380), e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
      cam.yaw = from.yaw + dy * e; cam.pitch = from.pitch + (p.pitch - from.pitch) * e;
      if (u >= 1) { cam.yaw = p.yaw; anim = null; }
    };
    paintPresets(); onCamera && onCamera(cam); schedule();
  }
  function paintPresets() {
    for (const b of presets.children) { const on = b.dataset.preset === cam.preset; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    onPreset && onPreset(cam.preset);
  }
  function schedule() { cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }
  let spinning = autoRotate && !still, onScreen = true, last = 0;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; if (onScreen) schedule(); }).observe(canvas);
  const flowing = () => !still && (layers.vortex || layers.flow) && air;
  function frame(t) {
    if (anim) anim();
    if (spinning && onScreen && !drag) { cam.yaw += Math.min(50, t - (last || t)) * 0.006; last = t; }
    draw(t);
    if (canvas.isConnected && onScreen && (anim || spinning || flowing())) schedule(); else last = 0;
  }

  function draw(time = performance.now()) {
    if (!canvas.isConnected) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), Wc = holder.clientWidth || 900, Hc = holder.clientHeight || 640;
    if (canvas.width !== Math.round(Wc * dpr) || canvas.height !== Math.round(Hc * dpr)) { canvas.width = Math.round(Wc * dpr); canvas.height = Math.round(Hc * dpr); }
    canvas.style.width = Wc + 'px'; canvas.style.height = Hc + 'px';
    const Wv = Wc - reserveRight, C = camera(cam, air ? unionBounds(mesh.bounds, air.bounds) : mesh.bounds, Wv, Hc - 40);
    const P = q => { const p = C.proj(q); return [p[0], p[1] + 10, p[2]]; };
    const dark = document.documentElement.dataset.resolvedTheme === 'dark';
    const key = [cam.yaw, cam.pitch, cam.zoom, cam.panX, cam.panY, cam.ortho, Wc, Hc, dpr, dark, layers.load, layers.cg].join('|');
    if (key !== cacheKey || !cache) {
      if (!cache) cache = document.createElement('canvas');
      cache.width = canvas.width; cache.height = canvas.height;
      const c2 = cache.getContext('2d');
      c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.clearRect(0, 0, Wc, Hc);
      drawScene(c2, C, P, Wc, Hc, Wv, dark);
      cacheKey = key;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(cache, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (air) drawAir(ctx, P, air, layers, still ? 0 : time / 1000, dark);
    drawMarks(ctx, C, P, Wc, Hc, Wv, dark);
  }

  function drawScene(ctx, C, P, Wc, Hc, Wv, dark) {
    const col = { line: rgbOf(ctx, cssVar('--pf-line') || '#2a3240') };
    // light from upper front-left of the viewer, plus a sky/ground ambient
    const Ld = norm([C.eye[0] * 0.6 - C.right[0] * 0.5 + 0.0, C.eye[1] * 0.6 - C.right[1] * 0.5, C.eye[2] * 0.6 + 0.8]);

    // ground grid under the model (not in the level views, where it would be edge-on)
    const stage = rgbOf(ctx, cssVar('--stage') || (dark ? '#0b0d11' : '#f7f9fc')), lineRGB = col.line, acc = rgbOf(ctx, cssVar('--accent') || '#1677b3');
    if (Math.abs(cam.pitch) > 4) {
      const B = mesh.bounds, zg = B.lo[2] - 0.35 * (B.hi[2] - B.lo[2]) - 0.04 * B.size, step = 0.25 * Math.max(1, Math.round(B.size / 8));
      const ext = 0.62 * B.size, cx = Math.round(B.c[0] / step) * step, cy = 0;
      ctx.lineWidth = 1;
      for (let i = -Math.ceil(ext / step); i <= Math.ceil(ext / step); i++) for (const along of [0, 1]) {
        const segs = 16;
        for (let k = 0; k < segs; k++) {
          const u0 = -ext + 2 * ext * k / segs, u1 = -ext + 2 * ext * (k + 1) / segs, o = i * step;
          const p0 = along ? [cx + u0, cy + o, zg] : [cx + o, cy + u0, zg], p1 = along ? [cx + u1, cy + o, zg] : [cx + o, cy + u1, zg];
          const rr = Math.hypot((p0[0] + p1[0]) / 2 - cx, (p0[1] + p1[1]) / 2 - cy) / ext, al = Math.max(0, 1 - rr) ** 1.6 * (dark ? 0.22 : 0.16);
          if (al < 0.01) continue;
          const s0 = P(p0), s1 = P(p1);
          ctx.strokeStyle = `rgba(${lineRGB[0]},${lineRGB[1]},${lineRGB[2]},${al})`; ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
        }
      }
      // the shadow: the wing and body planform squashed onto the ground
      ctx.fillStyle = dark ? 'rgba(0,0,0,.28)' : 'rgba(16,24,40,.07)';
      for (const fc of mesh.faces) {
        if (fc.part !== 'wing' && fc.part !== 'body' && fc.part !== 'tail') continue;
        ctx.beginPath(); fc.p.forEach((q, i) => { const s = P([q[0], q[1], zg]); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); }); ctx.closePath(); ctx.fill();
      }
    }

    // faces far to near: fill with the stage colour (nearly opaque, so hidden lines show only as a ghost), then
    // stroke the face's wire edges, fading with depth
    const list = mesh.faces.map(fc => {
      const sp = fc.p.map(P);
      let z = 0; for (const s of sp) z += s[2];
      return { fc, sp, z: z / sp.length };
    }).sort((a, b) => a.z - b.z);
    const zs = list.map(e => e.z), zLo = zs[0], zHi = zs[zs.length - 1] || 1;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const { fc, sp, z } of list) {
      const n0 = norm(cross(sub(fc.p[1], fc.p[0]), sub(fc.p[2], fc.p[0])));
      const nn = dot(n0, C.eye) < 0 ? [-n0[0], -n0[1], -n0[2]] : n0;
      const lam = Math.max(0, dot(nn, Ld)), tint = fc.color ? rgbOf(ctx, fc.color) : acc;
      // shading so the surfaces read as surfaces: lit faces lift toward the tint, the rest stay near the stage
      const t = (dark ? 0.07 : 0.05) + (dark ? 0.13 : 0.1) * lam + (fc.color ? (dark ? 0.08 : 0.06) : 0);
      const fill = stage.map((v, k) => Math.round(v + (tint[k] - v) * t));
      ctx.beginPath(); sp.forEach((s, i) => (i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]))); ctx.closePath();
      ctx.fillStyle = `rgba(${fill[0]},${fill[1]},${fill[2]},0.92)`; ctx.fill();
      ctx.strokeStyle = `rgba(${fill[0]},${fill[1]},${fill[2]},0.92)`; ctx.lineWidth = 0.5; ctx.stroke();   // seals seams
      if (!fc.wire) continue;
      const depth = (z - zLo) / Math.max(1e-9, zHi - zLo);              // 0 far … 1 near
      const lc = fc.color ? rgbOf(ctx, fc.color) : fc.part === 'spinner' ? rgbOf(ctx, cssVar('--hl') || '#d9483b') : lineRGB;
      for (let e = 0; e < sp.length; e++) {
        const wv = fc.wire[e]; if (!wv) continue;
        const a = sp[e], b = sp[(e + 1) % sp.length];
        const al = (wv === 2 ? (dark ? 0.8 : 0.85) : (dark ? 0.4 : 0.5)) * (0.45 + 0.55 * depth) * (fc.color ? (dark ? 1.25 : 1.45) : 1);
        ctx.strokeStyle = `rgba(${lc[0]},${lc[1]},${lc[2]},${Math.min(1, al)})`; ctx.lineWidth = wv === 2 ? 1.5 : (fc.color ? 1.05 : 0.85);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
    }
    // propeller disc
    if (mesh.anchors.prop) {
      const { x, R } = mesh.anchors.prop; ctx.beginPath();
      for (let i = 0; i <= 48; i++) { const a = i / 48 * 2 * Math.PI, s = P([x - 0.01, R * Math.cos(a), R * Math.sin(a)]); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); }
      ctx.fillStyle = dark ? 'rgba(255,122,107,.07)' : 'rgba(217,72,59,.06)'; ctx.fill();
      ctx.strokeStyle = dark ? 'rgba(255,122,107,.35)' : 'rgba(217,72,59,.35)'; ctx.lineWidth = 1; ctx.stroke();
    }
    // lift rotor discs, horizontal
    for (const r of mesh.anchors.rotors || []) {
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) { const a = i / 48 * 2 * Math.PI, s = P([r.x + r.R * Math.cos(a), r.y + r.R * Math.sin(a), r.z]); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); }
      ctx.fillStyle = dark ? 'rgba(58,160,216,.08)' : 'rgba(22,119,179,.07)'; ctx.fill();
      ctx.setLineDash([4, 3]); ctx.strokeStyle = dark ? 'rgba(58,160,216,.6)' : 'rgba(22,119,179,.55)'; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    }

    const accent = cssVar('--accent') || '#1677b3';
    // span load ribbon: c·cl/c̄ standing above the quarter-chord line
    const spanPx = (() => { const a = P(mesh.anchors.wingLE(1)), b = P([mesh.anchors.wingLE(1)[0], -mesh.anchors.wingLE(1)[1], mesh.anchors.wingLE(1)[2]]); return Math.hypot(a[0] - b[0], a[1] - b[1]); })();
    if (layers.load && strips && g && spanPx > 0.35 * Wv * 0.5) {
      const peak = Math.max(...strips.map(p => p.ccl)), hMax = 0.32 * mesh.anchors.s;
      const pts = [];
      for (const sg of [-1, 1]) for (const p of (sg < 0 ? strips.slice().reverse() : strips)) {
        const le = mesh.anchors.wingLE(p.eta), base = [le[0] + 0.25 * mesh.anchors.chord(p.eta), sg * le[1], le[2] + 0.02];
        pts.push([base, [base[0], base[1], base[2] + p.ccl / peak * hMax]]);
      }
      ctx.strokeStyle = accent; ctx.globalAlpha = 0.18; ctx.lineWidth = 0.8;
      pts.forEach(([a, b], i) => { if (i % 2) return; const sa = P(a), sb = P(b); ctx.beginPath(); ctx.moveTo(sa[0], sa[1]); ctx.lineTo(sb[0], sb[1]); ctx.stroke(); });
      ctx.globalAlpha = 0.06; ctx.fillStyle = accent; ctx.beginPath();
      pts.forEach(([, b], i) => { const s = P(b); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); });
      for (let i = pts.length - 1; i >= 0; i--) { const s = P(pts[i][0]); ctx.lineTo(s[0], s[1]); }
      ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); pts.forEach(([, b], i) => { const s = P(b); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); });
      ctx.strokeStyle = accent; ctx.lineWidth = 1.6; ctx.stroke();
      spanTip = P(pts[pts.length - 1][1]);
    } else spanTip = null;
  }
  let spanTip = null;

  // markers and labels, over the air
  function drawMarks(ctx, C, P, Wc, Hc, Wv, dark) {
    const accent = cssVar('--accent') || '#1677b3', hl = cssVar('--hl') || '#d9483b', text = cssVar('--text') || '#111', text2 = cssVar('--text-2') || '#555';
    const font = '500 11.5px "Space Grotesk", system-ui, sans-serif';
    if (spanTip && layers.load) label(spanTip[0] + 8, spanTip[1] - 6, `span load · CL ${fx(st.CLtrim, 2)}`, accent);
    // CG and neutral point, on the body centreline at the wing height
    if (layers.cg && m) {
      const z = mesh.anchors.zWing + 0.02, a = P([m.xcg, 0, z]);
      if (st) {
        const b = P([st.xnp, 0, z]);
        ctx.strokeStyle = hl; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.fillStyle = hl; ctx.beginPath(); ctx.moveTo(b[0], b[1] - 8); ctx.lineTo(b[0] + 7, b[1] + 5); ctx.lineTo(b[0] - 7, b[1] + 5); ctx.closePath(); ctx.fill();
        label(b[0] + 12, b[1] + 18, `NP · margin ${fx(st.SM, 1)}%`, hl);
      }
      const r = 8;
      ctx.fillStyle = dark ? '#0b0d11' : '#ffffff'; ctx.beginPath(); ctx.arc(a[0], a[1], r + 2.5, 0, 2 * Math.PI); ctx.fill();
      ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(a[0], a[1], r, 0, 2 * Math.PI); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.arc(a[0], a[1], r, 0, Math.PI / 2); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.arc(a[0], a[1], r, Math.PI, 1.5 * Math.PI); ctx.closePath(); ctx.fill();
      label(a[0] + 14, a[1] - 12, `CG · ${fx(m.h * 100, 1)}% MAC`, text);
    }
    // axis triad, bottom-right (the driver card has the bottom-left)
    const o = [Wv - 46, Hc - (cam.ortho ? 84 : 46)];
    for (const [v, name] of [[[1, 0, 0], 'x aft'], [[0, 1, 0], 'y'], [[0, 0, 1], 'z up']]) {
      const sx = dot(v, C.right), sy = -dot(v, C.up), l = Math.hypot(sx, sy);
      if (l < 0.08) continue;
      ctx.strokeStyle = text2; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(o[0] + sx * 22, o[1] + sy * 22); ctx.stroke();
      ctx.fillStyle = text2; ctx.font = '400 10.5px "Space Grotesk", system-ui'; ctx.fillText(name, o[0] + sx * 28 - 6, o[1] + sy * 28 + 3);
    }
    // scale bar for the orthographic views
    if (cam.ortho) {
      const len = nice125(mesh.bounds.size / 6), px = len * C.scale, x1 = Wv - 18, y = Hc - 22;
      ctx.strokeStyle = text2; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x1 - px, y); ctx.lineTo(x1, y); ctx.moveTo(x1 - px, y - 4); ctx.lineTo(x1 - px, y + 4); ctx.moveTo(x1, y - 4); ctx.lineTo(x1, y + 4); ctx.stroke();
      ctx.fillStyle = text2; ctx.font = '400 11.5px "Space Grotesk", system-ui'; ctx.textAlign = 'center'; ctx.fillText(`${len} m`, x1 - px / 2, y - 8); ctx.textAlign = 'left';
    }
    function label(x, y, t, color) {
      ctx.font = font; const tw = ctx.measureText(t).width + 16;
      x = Math.min(x, Wv - tw - 6);
      ctx.fillStyle = dark ? 'rgba(17,21,28,.92)' : 'rgba(255,255,255,.94)'; ctx.strokeStyle = color; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y - 11, tw, 22, 6) : ctx.rect(x, y - 11, tw, 22); ctx.fill(); ctx.stroke();
      ctx.fillStyle = color; ctx.fillText(t, x + 8, y + 4);
    }
  }

  // ---- interaction ----
  canvas.addEventListener('pointerdown', e => { spinning = false; drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 1 || e.button === 2 }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('grabbing'); });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) { cam.panX = (cam.panX || 0) + dx; cam.panY = (cam.panY || 0) + dy; }
    else { cam.yaw -= dx * 0.4; cam.pitch = Math.max(-89.9, Math.min(89.9, cam.pitch + dy * 0.35)); if (cam.preset) { cam.preset = null; cam.ortho = false; paintPresets(); } }
    anim = null; schedule();
  });
  const end = () => { if (drag) { drag = null; canvas.classList.remove('grabbing'); onCamera && onCamera(cam); } };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => { e.preventDefault(); cam.zoom = Math.max(0.4, Math.min(6, cam.zoom * Math.exp(-e.deltaY * 0.0015))); schedule(); onCamera && onCamera(cam); }, { passive: false });
  canvas.addEventListener('dblclick', () => { cam.zoom = 1; setPreset('iso'); });
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', e => {
    const k = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key]; if (!k) return;
    e.preventDefault(); cam.yaw -= k[0]; cam.pitch = Math.max(-89.9, Math.min(89.9, cam.pitch - k[1])); cam.preset = null; cam.ortho = false; paintPresets(); schedule();
  });
  draw();
  schedule();
  return { redraw: () => { cacheKey = ''; schedule(); }, mesh, air, setPreset, stop: () => { spinning = false; } };
}

const nice125 = x => { const e = 10 ** Math.floor(Math.log10(x)), f = x / e; return +((f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e).toPrecision(2); };
function unionBounds(a, b) {
  const lo = a.lo.map((v, k) => Math.min(v, b.lo[k])), hi = a.hi.map((v, k) => Math.max(v, b.hi[k]));
  // the wake stretches far aft; let it count for only part of its length so the airframe stays large
  return { lo, hi, c: lo.map((v, k) => (v + hi[k]) / 2), size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

// ---------------------------------------------------------------- the air
// Geometry of the vortex system and the streamlines, in world coordinates. Pure (no canvas); tested.
//   horseshoes: [{ pts: [wake, TE, QC, QC, TE, wake] (from the lower-y edge to the higher), gamma: Γ/Γmax, side }]
//   tips: [{ x0, y, z, r, len, sense }]   the rolled-up tip vortices
//   lines: [[[x, y, z], …]]               streamlines
export function airModel(doc, out, mesh, strips = null, { nPanels = 6 } = {}) {
  const ae = out.aero, st = out.stability, g = out.geometry;
  if (!ae || !st || !g || !strips || !strips.length) return null;
  const A = mesh.anchors, s = A.s, span = 2 * s, peak = Math.max(...strips.map(p => p.ccl)) || 1;
  const at = eta => { let best = strips[0]; for (const p of strips) if (Math.abs(p.eta - eta) < Math.abs(best.eta - eta)) best = p; return best.ccl / peak; };
  const CL = st.CLtrim, eps = 2 * CL / (Math.PI * g.AR * (ae.e || 0.8));      // downwash angle far behind, rad
  const xTEmax = Math.max(A.wingLE(1)[0] + A.chord(1), A.wingLE(0)[0] + A.chord(0));
  const wakeLen = Math.max(0.6 * span, (mesh.bounds.hi[0] - xTEmax) + 0.3 * span);
  const xEnd = xTEmax + wakeLen;
  // a wake leg leaves the trailing edge and drifts down with the downwash, reaching ε·distance far behind
  const wakePt = (q, x) => [x, q[1], q[2] - 0.5 * eps * (x - q[0])];
  const point = (eta, sg, f) => { const le = A.wingLE(eta); return [le[0] + f * A.chord(eta), sg * le[1], le[2]]; };
  const horseshoes = [];
  for (const sg of [1, -1]) for (let i = 0; i < nPanels; i++) {
    // panels finer toward the tip, where the load falls fastest
    const e0 = Math.sin(i / nPanels * Math.PI / 2), e1 = Math.sin((i + 1) / nPanels * Math.PI / 2);
    const lo = sg > 0 ? e0 : e1, hi = sg > 0 ? e1 : e0;           // go from the lower y to the higher y
    const qa = point(lo, sg, 0.25), qb = point(hi, sg, 0.25), ta = point(lo, sg, 1), tb = point(hi, sg, 1);
    horseshoes.push({ pts: [wakePt(ta, xEnd), ta, qa, qb, tb, wakePt(tb, xEnd)], gamma: at((e0 + e1) / 2), side: sg });
  }
  const tipTE = sg => point(1, sg, 1);
  const tips = [1, -1].map(sg => { const q = tipTE(sg); return { x0: q[0], y: q[1] - sg * 0.03 * span, z: q[2], r: 0.035 * span, len: wakeLen, sense: sg, drop: 0.5 * eps }; });
  // streamlines in two sheets, above and below the wing, bent up ahead of it and down behind it inside the span
  // (and up outboard of the tips)
  // the angles are drawn three times as steep as they are, or a few degrees would not show
  const EX = 3, lines = [], x0 = mesh.bounds.lo[0] - 0.25 * span, zW = A.zWing, xq = A.wingLE(0)[0] + 0.25 * A.chord(0);
  for (const dz of [0.11 * span, -0.09 * span]) for (let j = -6; j <= 6; j++) {
    const y = j / 6 * 1.25 * s, inside = Math.abs(y) < s, pts = [];
    for (let k = 0; k <= 48; k++) {
      const x = x0 + (xEnd - x0) * k / 48, u = (x - xq) / (0.25 * span);
      // upwash ahead, downwash behind, smoothly through the wing; reversed (upwash) outboard of the tips
      const bend = (inside ? -1 : 0.45 * Math.exp(-(((Math.abs(y) - s) / (0.25 * s)) ** 2))) * eps * 0.25 * span * (Math.tanh(u) + 1) * (inside ? 1 : 1)
        + (inside ? 0.25 * eps * 0.25 * span * Math.exp(-u * u) * (u < 0 ? 1 : 0) : 0);
      const lift = dz > 0 ? 0.25 : 0.18, nearWing = Math.exp(-u * u * 4) * (inside ? Math.cos(Math.PI / 2 * Math.abs(y) / s) : 0);
      pts.push([x, y, zW + dz + EX * bend + (dz > 0 ? 1 : -1) * lift * Math.abs(dz) * nearWing]);
    }
    lines.push(pts);
  }
  // the propeller's slipstream and the lift rotors' wash
  const slip = A.prop ? { x: A.prop.x, R: A.prop.R, len: wakeLen * 0.8, pusher: A.prop.x > (mesh.bounds.lo[0] + mesh.bounds.hi[0]) / 2 } : null;
  const wash = (A.rotors || []).map(r => ({ ...r, depth: 1.6 * r.R }));
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const hs of horseshoes) for (const q of hs.pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
  // count only the first part of the wake in the framing, so the airframe stays large
  hi[0] = Math.min(hi[0], xTEmax + 0.7 * wakeLen);
  return { horseshoes, tips, lines, slip, wash, eps, bounds: { lo, hi } };
}

function drawAir(ctx, P, air, layers, time, dark) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const flowRGB = dark ? [127, 184, 220] : [60, 120, 170];
  // a polyline with travelling dashes: alpha(f) along it (f 0 … 1), dashes moving at speed px/s along its direction
  const run = (pts, { width = 1, color, alpha = () => 1, dash = [3, 9], speed = 26, pieces = 1 }) => {
    const sp = pts.map(P);
    let cum = 0;
    ctx.setLineDash(dash);
    const L = sp.length - 1;
    for (let i = 0; i < L; i++) {
      const a = sp[i], b = sp[i + 1], seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let k = 0; k < pieces; k++) {
        const f0 = k / pieces, f1 = (k + 1) / pieces, pa = [a[0] + (b[0] - a[0]) * f0, a[1] + (b[1] - a[1]) * f0], pb = [a[0] + (b[0] - a[0]) * f1, a[1] + (b[1] - a[1]) * f1];
        const al = alpha((i + (f0 + f1) / 2) / L);
        if (al > 0.01) {
          ctx.lineDashOffset = -(time * speed) + cum + seg * f0;
          ctx.strokeStyle = `rgba(${color[0]},${color[1]},${color[2]},${al})`; ctx.lineWidth = width;
          ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
        }
      }
      cum += seg;
    }
    ctx.setLineDash([]); ctx.lineDashOffset = 0;
  };
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  const densify = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => lerp3(a, b, i / n));

  if (layers.flow) {
    for (const ln of air.lines) run(ln, { color: flowRGB, width: 1.2, dash: [9, 11], speed: 46, alpha: f => (dark ? 0.55 : 0.5) * Math.sin(Math.PI * Math.min(1, Math.max(0, f))) ** 0.6 });
    if (air.slip) {
      const { x, R, len, pusher } = air.slip;
      for (const ph of [0, Math.PI]) {
        const pts = []; for (let k = 0; k <= 90; k++) { const d = len * k / 90, r = R * (0.92 - 0.12 * Math.min(1, d / (0.4 * len))), a = ph + d / (0.45 * R) * 2.2; pts.push([x + (pusher ? 1 : 1) * d, r * Math.cos(a), r * Math.sin(a)]); }
        run(pts, { color: dark ? [255, 139, 114] : [217, 72, 59], width: 1, dash: [2, 6], speed: 60, alpha: f => 0.4 * (1 - f) });
      }
    }
    for (const r of air.wash) for (let k = 0; k < 6; k++) {
      const a = k / 6 * 2 * Math.PI, rr = 0.85 * r.R, top = [r.x + rr * Math.cos(a), r.y + rr * Math.sin(a), r.z], bot = [r.x + 0.75 * rr * Math.cos(a), r.y + 0.75 * rr * Math.sin(a), r.z - r.depth];
      run(densify(top, bot, 10), { color: flowRGB, width: 1, dash: [3, 8], speed: 34, alpha: f => 0.5 * (1 - f) });
    }
  }
  if (layers.vortex) {
    // the horseshoes, weakest first so the strong ones sit on top
    for (const hs of air.horseshoes.slice().sort((a, b) => a.gamma - b.gamma)) {
      const c = rgbOf(ctx, rampColor(0.25 + 0.75 * hs.gamma)), [w0, t0, q0, q1, t1, w1] = hs.pts;
      // the vortex line: in from the wake on the lower-y leg, across the bound vortex, out on the higher-y leg
      const legIn = [...densify(w0, t0, 12), q0], legOut = [t1, ...densify(t1, w1, 12).slice(1)];
      // a soft solid underlay so each horseshoe reads as one shape, then the moving dashes on top
      const glow = (pts, a0, a1) => run(pts, { color: c, width: 3.2, dash: [], speed: 0, alpha: f => (dark ? 0.16 : 0.13) * (a0 + (a1 - a0) * f) });
      glow(legIn, 0.1, 1); glow([q0, q1], 1, 1); glow([q1, ...legOut], 1, 0.1);
      run(legIn, { color: c, width: 1.3, dash: [6, 7], speed: 22, pieces: 1, alpha: f => (dark ? 0.8 : 0.85) * (0.2 + 0.8 * f ** 1.2) });
      run([q0, q1], { color: c, width: 2.4, dash: [7, 5], speed: 22, alpha: () => 0.95 });
      run([q1, ...legOut], { color: c, width: 1.3, dash: [6, 7], speed: 22, alpha: f => (dark ? 0.8 : 0.85) * (0.2 + 0.8 * (1 - f) ** 1.2) });
      // the sense of rotation on the bound vortex: an arrowhead at its middle, pointing along the line
      const m0 = P(lerp3(q0, q1, 0.46)), m1 = P(lerp3(q0, q1, 0.56)), dx = m1[0] - m0[0], dy = m1[1] - m0[1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
      if (l > 4) {
        ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.beginPath(); ctx.moveTo(m1[0] + ux * 4, m1[1] + uy * 4);
        ctx.lineTo(m1[0] - ux * 4 - uy * 3.5, m1[1] - uy * 4 + ux * 3.5); ctx.lineTo(m1[0] - ux * 4 + uy * 3.5, m1[1] - uy * 4 - ux * 3.5); ctx.closePath(); ctx.fill();
      }
    }
    // the wake rolls up into a vortex behind each tip: a helix of growing radius, turning with the tip's sense
    for (const tv of air.tips) {
      for (const ph of [0, 2.1, 4.2]) {
        const n = 140, pts = [];
        for (let k = 0; k <= n; k++) {
          const d = tv.len * k / n, r = tv.r * Math.min(1, 0.25 + d / (0.18 * tv.len)), a = ph + tv.sense * (d / (tv.r * 2.2) - time * 3.2);
          pts.push([tv.x0 + d, tv.y + r * Math.cos(a), tv.z - tv.drop * d + r * Math.sin(a)]);
        }
        run(pts, { color: dark ? [168, 214, 240] : [40, 110, 160], width: 1, dash: [], speed: 0, pieces: 1, alpha: f => (dark ? 0.55 : 0.6) * (1 - f) ** 1.2 });
      }
    }
  }
}
