// Pages inside the shell.
//
//   shellPage(root, doc, { mode, page, explore, render })  runs an existing page inside the shell: the page draws into
//        the shell's main area, its old header goes, and the controls that header carried (a status, a print button,
//        a selector) move to the shell's top bar
//   renderSizing(root, doc)        Explore › Sizing chart: wing loading against power loading, one boundary per
//        requirement, the design point draggable
//   renderCrossCountry(root, doc)  a sailplane's Mission mode: the glide polar, the speed to fly and the MacCready table
import { h, s, fx, minus, toast } from './dom.js';
import { applyEdit, firstOf, clone, getPath } from '../model/vehicle.js';
import { saveVehicle } from '../model/store.js';
import { noteEdit, recordStatuses, describeEdit } from '../model/history.js';
import { CouplingGraph } from '../engine/graph.js';
import { analysisNodes } from '../analyses/classes.js';
import { G0 } from '../adapters/aircraft.js';
import { chart, nice } from './charts.js';
import { frame, statusPill, exploreTabs, subnav, liveSummary } from './shell.js';
import { numberField } from './tools.js';

// ---------- an existing page in the shell ----------
export function shellPage(root, doc, { mode = null, page = null, explore = null, render }) {
  const shell = frame(root, { doc, mode, page });
  render(shell.main);
  const ws = shell.main.firstElementChild;
  const tb = ws?.querySelector(':scope > header.topbar');
  const find = shell.top.querySelector('.sh-find');
  let pill = null;
  if (tb) {
    let after = false;
    for (const el of [...tb.children]) {
      if (el.classList.contains('grow')) { after = true; continue; }
      if (!after || el.tagName === 'A' || /theme/i.test(el.title || '')) continue;
      if (el.tagName === 'BUTTON' && /save \.json|^reset$/i.test(el.textContent.trim())) continue;
      if (el.classList.contains('pill') && !pill) { pill = el; continue; }
      if (el.tagName === 'BUTTON') { el.className = 'sh-act' + (/primary/.test(el.className) ? ' pri' : ''); }
      else el.classList.add('sh-field');
      shell.top.insertBefore(el, find);
    }
    tb.remove();
  }
  if (pill) { pill.classList.add('sh-pill'); shell.top.append(pill); }
  if (explore && ws) ws.prepend(subnav(exploreTabs(doc), explore));
  // keep the sidebar's requirements in step with what the page changes
  if (pill) {
    let t = 0;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (!pill.isConnected) return; const sm = liveSummary(doc); if (sm) { shell.setReqs(sm.rq); shell.setParts(sm.out); } }, 500); })
      .observe(pill, { childList: true, characterData: true, subtree: true });
  }
  return shell;
}

// ---------- shared ----------
function liveGraph(doc, shell, onDone) {
  const graph = new CouplingGraph(analysisNodes(doc));
  const status = shell.status;
  graph.on(ev => {
    status?.follow(graph);
    if (!ev.done || !graph.isCurrent()) return;
    const o = {}; for (const id of graph.order) o[id] = graph.outputs(id);
    if (o.requirements) recordStatuses(doc.id, o.requirements.list);
    shell.follow(graph);
    onDone(o);
  });
  let saveTimer = 0;
  const edit = (path, value) => {
    noteEdit(doc.id, describeEdit(doc, path, value));
    const changed = applyEdit(doc, path, value);
    doc.updated = new Date().toISOString();
    graph.invalidate(changed);
    clearTimeout(saveTimer); saveTimer = setTimeout(() => saveVehicle(doc), 250);
    graph.run(doc);
  };
  return { graph, edit, run: () => graph.run(doc) };
}
function shellWithStatus(root, doc, opts) {
  const status = statusPill();
  status.onopen = () => { location.hash = `#/v/${doc.id}`; };
  const shell = frame(root, { doc, status, ...opts });
  shell.status = status;
  return shell;
}

// ---------- Explore › Sizing chart ----------
// Each requirement that sizes the wing or the motor becomes a boundary on the chart of wing loading (mass over wing
// area) against power loading (installed shaft power over mass). The aerodynamics (CD0, Oswald e, aspect ratio,
// CL,max) come from the vehicle's own coupled run, so the chart moves when the airframe does. The propeller follows
// the performance model: its efficiency builds with speed as η·tanh(V / 9 m/s).
const VSTAR = 9;
const COLORS = { stall: '#3aa0d8', climb: '#e9b13c', top: '#ff8b72', cruise: '#a78bfa', endurance: '#4cc38a', span: '#8b93a1' };

export function sizingModel(doc, o) {
  const g = o.geometry, ae = o.aero, m = o.mass, atm = o.atmosphere, prop = firstOf(doc, 'propulsor'), bat = firstOf(doc, 'battery');
  if (!g || !ae || !m || !atm || !prop) return null;
  const k = 1 / (Math.PI * g.AR * ae.e), CD0 = ae.CD0, eta = V => prop.propEff * Math.tanh(Math.max(V, 1e-3) / VSTAR);
  const rho0 = atm.sea.rho, rhoC = atm.cruise.rho;
  const DW = (V, w, rho) => { const q = 0.5 * rho * V * V; return q * CD0 / w + k * w / q; };           // drag over weight, w in N/m²
  const Vmp = (w, rho) => Math.sqrt(2 * w / rho * Math.sqrt(k / (3 * CD0)));
  const req = metric => doc.requirements.find(r => r.metric === metric);
  const C = [];
  const vs = req('performance.Vs');
  if (vs && vs.op === '<=') C.push({ id: 'stall', label: `Stall at ${fx(vs.target, 1)} m/s`, req: vs, vertical: 0.5 * rho0 * vs.target ** 2 * ae.CLmax / G0, note: `CL,max ${fx(ae.CLmax, 2)} at sea level` });
  const rc = req('performance.RoC');
  if (rc && rc.op === '>=') C.push({ id: 'climb', label: `Climb at ${fx(rc.target, 1)} m/s`, req: rc, pw: ws => { const w = ws * G0, V = Vmp(w, rho0); return G0 * (rc.target + V * DW(V, w, rho0)) / eta(V); }, note: 'at the speed of least power, sea level' });
  const vm = req('performance.Vmax');
  if (vm && vm.op === '>=') C.push({ id: 'top', label: `Top speed ${fx(vm.target, 0)} m/s`, req: vm, pw: ws => G0 * vm.target * DW(vm.target, ws * G0, rhoC) / eta(vm.target), note: 'level flight at the flight condition' });
  const Vc = doc.mission.cruiseSpeed;
  if (isFinite(Vc)) C.push({ id: 'cruise', label: `Cruise at ${fx(Vc, 1)} m/s`, pw: ws => G0 * Vc * DW(Vc, ws * G0, rhoC) / eta(Vc), note: 'level flight on full power, at the flight condition' });
  const en = req('performance.endurance');
  if (en && en.op === '>=' && bat) {
    // the endurance at the speed of least power grows as the wing loading falls: the largest wing loading that still
    // meets it, with today's battery and mass
    const E = bat.energy * bat.usable * 3600, M = m.total;
    const T = ws => { const w = ws * G0; let best = 0; for (let V = Vmp(w, rhoC) * 0.7; V < Vmp(w, rhoC) * 1.6; V += Vmp(w, rhoC) * 0.02) { const P = M * G0 * V * DW(V, w, rhoC) / (eta(V) * prop.motorEff); best = Math.max(best, E / P / 60); } return best; };
    let lo = 0.5, hi = 2000;
    if (T(lo) >= en.target) { for (let i = 0; i < 60; i++) { const mid = Math.sqrt(lo * hi); if (T(mid) >= en.target) lo = mid; else hi = mid; } C.push({ id: 'endurance', label: `Endurance ${fx(en.target, 0)} min`, req: en, vertical: lo, note: `with today's ${fx(bat.energy, 0)} Wh battery and ${fx(M, 1)} kg` }); }
  }
  const ws0 = m.total / g.S, pw0 = prop.power / m.total;
  const need = ws => Math.max(0, ...C.filter(c => c.pw).map(c => c.pw(ws)));
  const wsMax = Math.min(Infinity, ...C.filter(c => c.vertical).map(c => c.vertical));
  // the classic sizing point: the least power loading that meets every boundary
  let best = null;
  const top = isFinite(wsMax) ? wsMax : ws0 * 2.5;
  for (let i = 1; i <= 400; i++) { const ws = top * i / 400, p = need(ws); if (!best || p < best.pw - 1e-9) best = { ws, pw: p }; }
  return { C, ws0, pw0, need, wsMax, best, mass: m.total, S: g.S };
}

export function renderSizing(root, doc) {
  const shell = shellWithStatus(root, doc, { mode: 'explore', page: 'sizing' });
  const plot = h('div', { class: 'sz-plot' }), side = h('aside', { class: 'sz-side' });
  shell.main.append(h('div', { class: 'sz' }, subnav(exploreTabs(doc), 'sizing'), h('div', { class: 'sz-body' }, plot, side)));
  let model = null, drag = null, hover = null;
  const L = liveGraph(doc, shell, o => { model = sizingModel(doc, o); paint(); });

  function paint() {
    if (!model) { plot.replaceChildren(h('div', { class: 'placeholder' }, 'The sizing chart needs a wing, a motor and the aerodynamics. Open Design to see what is missing.')); return; }
    const W = Math.max(480, plot.clientWidth || 900), H = Math.max(360, Math.min(640, (plot.clientHeight || 560)));
    const pad = { l: 64, r: 24, t: 20, b: 52 };
    const M = model, pt = drag || { ws: M.ws0, pw: M.pw0 };
    const xHi = Math.max(M.ws0, isFinite(M.wsMax) ? M.wsMax : 0, M.best?.ws || 0) * 1.6, xLo = 0;
    const yHi = Math.max(M.pw0 * 1.8, (M.best?.pw || 0) * 1.6, 1);
    const X = v => pad.l + (v - xLo) / (xHi - xLo) * (W - pad.l - pad.r), Y = v => H - pad.b - v / yHi * (H - pad.t - pad.b);
    const iX = px => xLo + (px - pad.l) / (W - pad.l - pad.r) * (xHi - xLo), iY = py => (H - pad.b - py) / (H - pad.t - pad.b) * yHi;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sz-svg', role: 'img', 'aria-label': 'Sizing chart: wing loading against power loading' });
    const defs = s('defs'); defs.innerHTML = Object.entries(COLORS).map(([id, c]) => `<pattern id="szh-${id}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="7" fill="${c}" fill-opacity=".28"/></pattern>`).join('')
      + `<clipPath id="sz-clip"><rect x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${H - pad.t - pad.b}"/></clipPath>`;
    svg.append(defs);
    for (const v of nice(0, yHi, 6)) svg.append(s('line', { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v), class: 'grid-l' }), s('text', { x: pad.l - 8, y: Y(v) + 4, class: 'ax-t', 'text-anchor': 'end' }, String(v)));
    for (const v of nice(0, xHi, 8)) svg.append(s('line', { x1: X(v), x2: X(v), y1: pad.t, y2: H - pad.b, class: 'grid-l' }), s('text', { x: X(v), y: H - pad.b + 17, class: 'ax-t', 'text-anchor': 'middle' }, String(v)));
    svg.append(s('text', { x: (pad.l + W - pad.r) / 2, y: H - 10, class: 'ax-label', 'text-anchor': 'middle' }, 'Wing loading, mass over wing area (kg/m²)'),
      s('text', { x: 16, y: (pad.t + H - pad.b) / 2, class: 'ax-label', 'text-anchor': 'middle', transform: `rotate(-90 16 ${(pad.t + H - pad.b) / 2})` }, 'Power loading, shaft power over mass (W/kg)'));
    const g = s('g', { 'clip-path': 'url(#sz-clip)' }); svg.append(g);
    const labels = [];
    for (const c of M.C) {
      const col = COLORS[c.id];
      if (c.vertical) {
        const x = X(c.vertical);
        g.append(s('rect', { x, y: pad.t, width: Math.max(0, W - pad.r - x), height: H - pad.t - pad.b, fill: `url(#szh-${c.id})` }), s('line', { x1: x, x2: x, y1: pad.t, y2: H - pad.b, stroke: col, 'stroke-width': 2 }));
        labels.push({ x: x - 6, y: pad.t + 16 + labels.filter(l => l.v).length * 18, t: c.label, col, anchor: 'end', v: true });
      } else {
        const pts = []; for (let i = 1; i <= 160; i++) { const ws = xHi * i / 160; pts.push([X(ws), Y(c.pw(ws))]); }
        const line = 'M' + pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' L');
        g.append(s('path', { d: `${line} L${pts.at(-1)[0]},${H - pad.b} L${pts[0][0]},${H - pad.b} Z`, fill: `url(#szh-${c.id})` }), s('path', { d: line, fill: 'none', stroke: col, 'stroke-width': 2 }));
        // label where the curve is on the chart, toward the right
        const at = pts.slice().reverse().find(p => p[1] > pad.t + 14 && p[1] < H - pad.b - 8) || pts[Math.floor(pts.length / 2)];
        labels.push({ x: Math.min(at[0], W - pad.r - 6), y: at[1] - 8, t: c.label, col, anchor: 'end' });
      }
    }
    for (const l of labels) svg.append(s('text', { x: l.x, y: l.y, class: 'sz-lbl', 'text-anchor': l.anchor, style: `fill:${l.col}` }, l.t));
    // the least-power point
    if (M.best && M.best.pw > 0) {
      const bx = X(M.best.ws), by = Y(M.best.pw);
      svg.append(s('circle', { cx: bx, cy: by, r: 7, class: 'sz-best' }), s('text', { x: bx + 11, y: by + 16, class: 'sz-lbl dim' }, 'Least power that meets them all'));
    }
    // the design point
    const ok = M.C.every(c => (c.vertical ? pt.ws <= c.vertical : pt.pw >= c.pw(pt.ws)));
    const px = X(pt.ws), py = Y(pt.pw);
    const dp = s('g', { class: 'sz-pt ' + (ok ? 'ok' : 'bad'), tabindex: 0, role: 'slider', 'aria-label': `Design point: ${fx(pt.ws, 1)} kg/m², ${fx(pt.pw, 0)} W/kg. Drag to resize the wing and the motor.` },
      s('circle', { cx: px, cy: py, r: 22, class: 'hit' }), s('circle', { cx: px, cy: py, r: 13, class: 'halo' }), s('circle', { cx: px, cy: py, r: 6.5, class: 'dot' }));
    svg.append(dp, s('text', { x: px + 14, y: py - 12, class: 'sz-lbl strong' }, drag ? `${fx(pt.ws, 1)} kg/m², ${fx(pt.pw, 0)} W/kg` : doc.name));
    if (hover && !drag) svg.append(s('text', { x: W - pad.r - 4, y: H - pad.b - 8, class: 'ax-t', 'text-anchor': 'end' }, `${fx(iX(hover[0]), 1)} kg/m², ${fx(iY(hover[1]), 0)} W/kg`));
    svg._inv = { iX, iY };
    plot.replaceChildren(svg);
    paintSide(ok, pt);
  }
  function paintSide(ok, pt) {
    const M = model, prop = firstOf(doc, 'propulsor'), wing = firstOf(doc, 'wing');
    const row = (c, pass, detail) => h('div', { class: 'sz-row' }, h('i', { style: { background: COLORS[c.id] } }), h('div', { class: 'l' }, h('b', {}, c.label), h('span', {}, c.note)),
      h('span', { class: 'v num ' + (pass ? 'good' : 'bad') }, detail));
    side.replaceChildren(...[
      h('h2', {}, ok ? 'Inside every boundary' : 'Outside a boundary'),
      h('p', { class: 'sz-lead' }, ok ? `${doc.name} sits in the clear region. Drag the point to trade wing area against motor power.` : `${doc.name} sits in a hatched region. Drag the point into the clear region, or change the requirement.`),
      h('div', { class: 'sz-kv' },
        h('div', {}, h('span', {}, 'Wing loading'), h('b', { class: 'num' }, `${fx(pt.ws, 1)} kg/m²`)), h('div', {}, h('span', {}, 'Power loading'), h('b', { class: 'num' }, `${fx(pt.pw, 0)} W/kg`)),
        h('div', {}, h('span', {}, 'Wing area'), h('b', { class: 'num' }, `${fx(M.mass / pt.ws, 3)} m²`)), h('div', {}, h('span', {}, 'Shaft power'), h('b', { class: 'num' }, pt.pw * M.mass >= 1e4 ? `${fx(pt.pw * M.mass / 1000, 1)} kW` : `${fx(pt.pw * M.mass, 0)} W`))),
      h('div', { class: 'ins-h' }, 'Boundaries'),
      ...M.C.map(c => c.vertical ? row(c, pt.ws <= c.vertical, `≤ ${fx(c.vertical, 1)} kg/m²`) : row(c, pt.pw >= c.pw(pt.ws), `≥ ${fx(c.pw(pt.ws), 0)} W/kg`)),
      M.C.length ? null : h('p', { class: 'ins-note' }, 'No requirement on stall, climb, top speed or endurance, so only the cruise line is drawn.'),
      M.best ? h('div', { class: 'sz-best-card' }, h('b', {}, 'Least power that meets them all'), h('span', { class: 'num' }, `${fx(M.best.ws, 1)} kg/m², ${fx(M.best.pw, 0)} W/kg`),
        h('button', { class: 'btn small', type: 'button', onclick: () => moveTo(M.best.ws * 0.99, M.best.pw * 1.03) }, 'Move the design there, with 3% power in hand')) : null,
      h('p', { class: 'ins-note' }, `Dragging sets the wing's root chord (span ${fx(wing?.span, 2)} m and taper kept) and the motor's shaft power. Mass then follows the new wing and motor, so the point settles a little off where you let go.`)].filter(Boolean));
  }
  function moveTo(ws, pw) {
    const wing = firstOf(doc, 'wing'), prop = firstOf(doc, 'propulsor'), M = model;
    if (!wing || !prop || !(ws > 0) || !(pw > 0)) return;
    const S = M.mass / ws, rc = Math.round(2 * S / (wing.span * (1 + wing.taper)) / 0.005) * 0.005, P = Math.round(pw * M.mass / 10) * 10;
    L.edit(wing.id + '.rootChord', Math.max(0.03, rc));
    L.edit(prop.id + '.power', Math.max(10, P));
    toast(`Root chord ${fx(rc * 1000, 0)} mm, shaft power ${P >= 1e4 ? fx(P / 1000, 1) + ' kW' : P + ' W'}`);
  }
  plot.addEventListener('pointerdown', e => {
    if (!e.target.closest('.sz-pt')) return;
    e.preventDefault(); plot.setPointerCapture(e.pointerId);
    drag = { ws: model.ws0, pw: model.pw0 };
  });
  plot.addEventListener('pointermove', e => {
    const svg = plot.querySelector('svg'); if (!svg?._inv) return;
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal, x = (e.clientX - r.left) * vb.width / r.width, y = (e.clientY - r.top) * vb.height / r.height;
    if (drag) { drag = { ws: Math.max(0.1, svg._inv.iX(x)), pw: Math.max(1, svg._inv.iY(y)) }; paint(); }
    else { hover = [x, y]; }
  });
  plot.addEventListener('pointerup', () => { if (!drag) return; const d = drag; drag = null; moveTo(d.ws, d.pw); });
  plot.addEventListener('keydown', e => {
    if (!e.target.closest('.sz-pt') || !model) return;
    const f = e.shiftKey ? 0.1 : 0.03, d = { ArrowRight: [1 + f, 1], ArrowLeft: [1 - f, 1], ArrowUp: [1, 1 + f], ArrowDown: [1, 1 - f] }[e.key];
    if (!d) return; e.preventDefault(); moveTo(model.ws0 * d[0], model.pw0 * d[1]);
  });
  new ResizeObserver(() => { if (plot.isConnected && model) paint(); }).observe(plot);
  addEventListener('themechange', () => { if (plot.isConnected) paint(); });
  L.run();
}

// ---------- a sailplane's cross-country mode ----------
export function renderCrossCountry(root, doc) {
  const shell = shellWithStatus(root, doc, { mode: 'mission', page: 'xc' });
  const left = h('aside', { class: 'xc-side' }), out = h('div', { class: 'xc-out' });
  shell.main.append(h('div', { class: 'xc' }, left, out));
  let res = null;
  const L = liveGraph(doc, shell, o => { res = o; paint(); });
  const F = [
    ['climbRate', 'Average thermal climb', 'm/s', { min: 0.2, max: 6, step: 0.1 }],
    ['ballast', 'Water ballast', 'kg', { min: 0, max: 300, step: 1 }],
    ['altitude', 'Altitude, ISA', 'm', { min: 0, max: 8000, step: 10 }],
  ];
  left.append(h('h2', {}, 'The day'), h('p', { class: 'ins-note' }, 'How strong the thermals are and what the glider carries. The speed to fly and the cross-country speed follow.'),
    ...F.map(([k, l, u, o]) => numberField(l, u, doc.mission[k] ?? 0, o, v => L.edit('mission.' + k, v))));

  function paint() {
    const gl = res?.glide;
    if (!gl) { out.replaceChildren(h('div', { class: 'placeholder' }, 'The glide polar is not computed. Open Design and the analyses from the status to see why.')); return; }
    const w = Math.max(520, out.clientWidth - 2), xs = gl.curve.map(c => c.V), xmax = Math.max(...xs) * 3.6, x = gl.xc, Wc = gl.Wc;
    const ymin = -Math.min(Math.max(...gl.curve.map(c => c.sink)), gl.minSink * 6);
    const polar = chart({ w, h: 360, x: [0, xmax], y: [ymin, Wc * 1.2], xLabel: 'Airspeed (km/h)', yLabel: 'Vertical speed (m/s)', label: 'Glide polar and speed to fly',
      series: [{ pts: gl.curve.map(c => [c.V * 3.6, -c.sink]), cls: 's-accent' }, { pts: [[0, Wc], [x.V * 3.6, -x.sink], [Math.min(xmax, x.V * 3.6 * 1.25), -x.sink - (x.sink + Wc) * 0.25]], cls: 's-hl' }, { pts: [[0, 0], [xmax, 0]], cls: 's-muted' }],
      legend: [{ label: 'Sink rate', cls: 's-accent' }, { label: `MacCready ${fx(Wc, 1)} m/s`, cls: 's-hl' }],
      marks: [{ x: gl.Vs * 3.6, label: `Stall ${fx(gl.Vs * 3.6, 0)}`, cls: 's-warn' }, { x: gl.Vms * 3.6, label: `Least sink ${fx(gl.Vms * 3.6, 0)}`, cls: 's-warn', row: 1 }, { x: gl.Vmd * 3.6, label: `Best glide ${fx(gl.Vmd * 3.6, 0)}`, cls: 's-warn', row: 2 }, { x: x.V * 3.6, label: `Speed to fly ${fx(x.V * 3.6, 0)}`, cls: 's-hl', row: 3, color: 'var(--hl)' }],
      points: [{ x: x.V * 3.6, y: -x.sink, color: 'var(--hl)' }, { x: 0, y: Wc, color: 'var(--hl)' }] });
    const big = (k, v, u) => h('div', { class: 'xc-big' }, h('span', {}, k), h('b', { class: 'num' }, v), h('u', {}, u));
    out.replaceChildren(
      h('div', { class: 'xc-bigs' }, big('Cross-country speed', fx(gl.xcSpeed, 1), 'km/h'), big('Speed to fly', fx(x.V * 3.6, 0), 'km/h'), big('Best glide ratio', fx(gl.LDmax, 1), ''), big('Least sink', fx(gl.minSink, 2), 'm/s'), big('Wing loading', fx(gl.wingLoading, 1), 'kg/m²')),
      h('div', { class: 'plot-card' }, h('h4', {}, 'Glide polar'), polar),
      h('div', { class: 'plot-card' }, h('h4', {}, 'MacCready table'),
        h('div', { class: 'mx-wrap' }, h('table', { class: 'xc-t' },
          h('thead', {}, h('tr', {}, ['Thermal climb', 'Speed to fly', 'Sink between thermals', 'Glide ratio', 'Cross-country speed'].map(t => h('th', {}, t)))),
          h('tbody', {}, gl.mc.map(m => h('tr', { class: Math.abs(m.Wc - Wc) < 1e-6 ? 'on' : '' },
            h('td', { class: 'num' }, `${fx(m.Wc, 1)} m/s`), h('td', { class: 'num' }, `${fx(m.V * 3.6, 0)} km/h`), h('td', { class: 'num' }, `${fx(m.sink, 2)} m/s`),
            h('td', { class: 'num' }, fx(m.V / m.sink, 1)), h('td', { class: 'num' }, `${fx(m.Vxc * 3.6, 1)} km/h`))))))));
  }
  new ResizeObserver(() => { if (out.isConnected && res) paint(); }).observe(out);
  addEventListener('themechange', () => { if (out.isConnected && res) paint(); });
  L.run();
}
