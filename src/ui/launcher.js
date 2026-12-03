// The launcher in Design mode, canvas first like the aircraft: the stack drawn large and to scale (click a part to
// edit it), Ascent and Δv budget as the other levels of the canvas, the part and the mission in the inspector, and the
// key numbers against their requirements along the bottom. Every edit reruns the launch-vehicle graph
// (stack → staging, ascent → orbit), with undo.
import { h, s, icon, fx, fsig, minus, toast } from './dom.js';
import { COMPONENT_TYPES, applyEdit, getPath, LAUNCH_DEFAULTS, clone } from '../model/vehicle.js';
import { saveVehicle } from '../model/store.js';
import { noteEdit, recordStatuses, describeEdit } from '../model/history.js';
import { CouplingGraph } from '../engine/graph.js';
import { analysisNodes } from '../analyses/classes.js';
import { readMetric } from '../analyses/requirements.js';
import { limiting } from '../analyses/drivers.js';
import { graphSvg } from './graphView.js';
import { chart } from './charts.js';
import { frame, statusPill } from './shell.js';

const LEVELS = [{ id: 'vehicle', label: 'Vehicle' }, { id: 'ascent', label: 'Ascent' }, { id: 'budget', label: 'Δv budget' }];
const MISSION = [
  { key: 'orbitAltitude', label: 'Target orbit (circular)', unit: 'km', min: 150, max: 2000, step: 10 },
  { key: 'inclination', label: 'Inclination', unit: '°', min: 0, max: 180, step: 0.1 },
  { key: 'latitude', label: 'Launch site latitude', unit: '°', min: -70, max: 70, step: 0.1 },
  { key: 'payload', label: 'Payload', unit: 'kg', min: 0, max: 1e5, step: 1 },
  { key: 'stage1Angle', label: 'Flight-path angle at stage 1 burnout', unit: '°', min: 5, max: 45, step: 0.5 },
];
const GAUGES = [['orbit.payloadCapacity', 'Payload to orbit', 'kg', 0], ['orbit.dvMargin', 'Δv margin', 'm/s', 0], ['stack.TW', 'Liftoff T/W', '', 2],
  ['ascent.qmaxKPa', 'Max-Q', 'kPa', 1], ['ascent.gmax', 'Peak acceleration', 'g', 2]];
const fmtIn = v => (typeof v === 'number' ? minus(String(+(+v).toPrecision(6))) : String(v));
const parseNum = t => +String(t).trim().replace(/−/g, '-').replace(',', '.');

export function renderLauncher(root, doc) {
  const graph = new CouplingGraph(analysisNodes(doc));
  const ui = { sel: doc.components.find(c => c.type === 'stage')?.id || doc.components[0]?.id, level: 'vehicle', drawer: false };
  const undo = [], redo = [];
  let saveTimer = 0, group = null, before = null, lastGood = null;

  const status = statusPill();
  status.onopen = () => { ui.drawer = !ui.drawer; paintDrawer(); };
  const undoBtn = h('button', { class: 'sh-act', type: 'button', title: 'Undo (⌘Z)', 'aria-label': 'Undo', onclick: () => step(undo, redo) }, icon('undo'));
  const redoBtn = h('button', { class: 'sh-act', type: 'button', title: 'Redo (⇧⌘Z)', 'aria-label': 'Redo', onclick: () => step(redo, undo) }, icon('redo'));
  const shell = frame(root, { doc, mode: 'design', status, actions: [undoBtn, redoBtn], selected: ui.sel, onPart: id => { ui.sel = id; ui.level = 'vehicle'; paintChrome(); paintCanvas(); paintInspector(); } });
  const view = h('div', { class: 'ds-view' });
  const zoom = h('nav', { class: 'ds-chip ds-zoom', 'aria-label': 'Zoom level' });
  const limitEl = h('div', { class: 'lv-limit', 'aria-live': 'polite' });
  const canvas = h('div', { class: 'ds-canvas lv' }, view, zoom, limitEl);
  const insp = h('aside', { class: 'ds-insp', 'aria-label': 'Inspector' });
  const gauges = h('section', { class: 'ds-gauges', 'aria-label': 'Key numbers against their requirements' });
  const drawer = h('aside', { class: 'ds-drawer', 'aria-label': 'Analyses', hidden: true });
  shell.main.classList.add('sh-design');
  shell.main.append(h('div', { class: 'ds' }, canvas, insp, gauges, drawer));

  const out = () => { const o = {}; for (const id of graph.order) o[id] = graph.outputs(id); return o; };
  const values = o => Object.fromEntries(GAUGES.map(([m]) => [m, readMetric(o, m)]));

  // ---------- editing, history ----------
  function edit(path, value) {
    const t = performance.now();
    if (!group || group.path !== path || t - group.t > 1500) { undo.push(clone(doc)); if (undo.length > 80) undo.shift(); redo.length = 0; group = { path }; before = lastGood; }
    group.t = t;
    noteEdit(doc.id, describeEdit(doc, path, value));
    const changed = applyEdit(doc, path, value); doc.updated = new Date().toISOString();
    graph.invalidate(changed); run(); save(); paintUndo();
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(clone(doc));
    const snap = from.pop(); before = lastGood;
    for (const k of Object.keys(doc)) delete doc[k];
    Object.assign(doc, snap); doc.updated = new Date().toISOString(); group = null;
    graph.invalidateAll(); run(); save(); paintUndo(); paintInspector();
  }
  function paintUndo() { undoBtn.disabled = !undo.length; redoBtn.disabled = !redo.length; }
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveVehicle(doc), 250); }
  function run() { view.classList.add('busy'); graph.run(doc); }
  addEventListener('keydown', e => {
    if (!canvas.isConnected || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    e.preventDefault(); if (e.shiftKey) step(redo, undo); else step(undo, redo);
  });
  graph.on(ev => {
    status.follow(graph);
    if (ui.drawer) paintDrawer();
    view.classList.toggle('busy', !graph.isCurrent());
    if (!graph.isCurrent()) return;
    const o = out(); lastGood = values(o);
    if (o.requirements) recordStatuses(doc.id, o.requirements.list);
    shell.follow(graph);
    paintCanvas(); paintGauges(); paintLimit(); paintDerived();
  });
  addEventListener('themechange', () => { if (canvas.isConnected) paintCanvas(); });

  // ---------- inspector ----------
  function numRow(label, unit, value, { min, max, step }, onSet, path) {
    const inp = h('input', { class: 'ins-in num', type: 'text', inputmode: 'decimal', value: fmtIn(value), 'aria-label': label + (unit ? ` (${unit})` : ''), spellcheck: 'false' });
    const commit = v => { if (!isFinite(v) || v < min || v > max) { inp.classList.add('invalid'); toast(`${label} takes ${fsig(min, 4)} to ${fsig(max, 4)}${unit ? ' ' + unit : ''}`, true); return; } inp.classList.remove('invalid'); inp.value = fmtIn(v); onSet(v); };
    inp.addEventListener('change', () => commit(inp.value.trim() === '' ? NaN : parseNum(inp.value)));
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') inp.blur();
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v0 = parseNum(inp.value); if (isFinite(v0)) commit(+Math.min(max, Math.max(min, v0 + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))).toPrecision(10)); }
    });
    return h('div', { class: 'ins-row', 'data-path': path }, h('label', { class: 'ins-l static' }, label), h('span', { class: 'ins-v' }, inp, unit ? h('span', { class: 'ins-u' }, unit) : null));
  }
  function paintInspector() {
    shell.select(ui.sel);
    const c = doc.components.find(x => x.id === ui.sel), secs = [];
    if (c) {
      const T = COMPONENT_TYPES[c.type];
      secs.push(h('div', { class: 'ins-title' }, h('h2', {}, c.name), h('p', { class: 'ins-sub' }, T.label)),
        h('div', { class: 'ins-sec' }, ...T.params.map(p => {
          const path = `${c.id}.${p.key}`;
          if (p.kind === 'number') return numRow(p.label, p.unit, c[p.key], p, v => edit(path, v), path);
          if (p.kind === 'choice') return h('div', { class: 'ins-row', 'data-path': path }, h('label', { class: 'ins-l static' }, p.label),
            h('span', { class: 'ins-v' }, h('select', { class: 'ins-sel', 'aria-label': p.label, onchange: e => edit(path, e.target.value) }, p.options.map(o => h('option', { value: o, selected: o === c[p.key] }, o)))));
          const inp = h('input', { class: 'ins-in txt', type: 'text', value: c[p.key] ?? '', 'aria-label': p.label, spellcheck: 'false' });
          inp.addEventListener('change', () => edit(path, inp.value.trim())); inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
          return h('div', { class: 'ins-row wide', 'data-path': path }, h('label', { class: 'ins-l static' }, p.label), h('span', { class: 'ins-v' }, inp));
        }), c.type === 'rocketEngine' ? h('p', { class: 'ins-note' }, 'An engine belongs to the stage whose length holds its position x. A vacuum thrust of 0 means sea-level thrust ÷ 0.88.') : null),
        h('div', { class: 'ins-sec ins-derived' }));
    }
    const mission = h('details', { class: 'ins-sec ins-fold', open: true }, h('summary', {}, 'Mission'),
      ...MISSION.map(m => numRow(m.label, m.unit, doc.mission[m.key] ?? LAUNCH_DEFAULTS[m.key], m, v => edit('mission.' + m.key, v), 'mission.' + m.key)));
    insp.replaceChildren(...secs, mission);
    paintDerived();
  }
  function paintDerived() {
    const box = insp.querySelector('.ins-derived'), c = doc.components.find(x => x.id === ui.sel);
    if (!box || !c) return;
    const o = out(), rows = [], sg = o.staging?.stages || [];
    if (c.type === 'stage') {
      const r = sg.find(x => x.name === c.name) || sg[doc.components.filter(x => x.type === 'stage').sort((a, b) => b.x - a.x).indexOf(c)];
      rows.push(['Mass fraction', fx(c.propellant / (c.propellant + c.dry), 3)], ['Fineness, length ÷ diameter', fx(c.length / c.diameter, 1)]);
      if (r) rows.push(['Mass at ignition', `${fx(r.m0, 0)} kg`], ['Mass ratio', fx(r.MR, 2)], ['Ideal Δv', `${fx(r.dv, 0)} m/s`], ['T/W at ignition', fx(r.TW0, 2)]);
    }
    if (c.type === 'rocketEngine') rows.push(['Total thrust, vacuum', `${fx(c.count * (c.thrustVac || c.thrustSL / 0.88) / 1000, 1)} kN`], ['Thrust-to-weight of the engines', fx(c.count * (c.thrustVac || c.thrustSL / 0.88) / (c.count * c.mass * 9.80665), 0)]);
    box.hidden = !rows.length;
    box.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'ins-row calc' }, h('span', { class: 'ins-l static' }, k), h('span', { class: 'ins-v' }, h('span', { class: 'num' }, v)))));
  }

  // ---------- gauges and the limiting requirement ----------
  function paintGauges() {
    const o = out(), list = o.requirements?.list || [];
    gauges.replaceChildren(...GAUGES.map(([metric, label, unit, d]) => {
      const v = readMetric(o, metric), reqs = list.filter(r => r.metric === metric && isFinite(r.target));
      const worst = reqs.find(r => r.status === 'fail') || reqs.find(r => r.status === 'marginal') || reqs[0], st = worst ? worst.status : 'none';
      const pts = [v, ...reqs.map(r => r.target), ...(metric === 'orbit.dvMargin' ? [0] : [])].filter(isFinite);
      let lo = Math.min(...pts), hi = Math.max(...pts);
      const pad = Math.max(0.25 * (hi - lo), 0.14 * Math.max(Math.abs(hi), Math.abs(lo)), 1e-6);
      lo -= pad; hi += pad; if (lo < 0 && Math.min(...pts) >= 0) lo = Math.max(lo, 0);
      const at = x => ((x - lo) / (hi - lo) * 100).toFixed(2) + '%';
      const bad = metric === 'orbit.dvMargin' ? [{ op: '>=', target: 0 }] : reqs;
      const tape = h('div', { class: 'tape' }, h('span', { class: 'base' }),
        ...bad.map(r => r.op === '>=' ? h('span', { class: 'bad', style: { left: '0', width: at(r.target) } }) : h('span', { class: 'bad', style: { left: at(r.target), right: '0' } })),
        ...bad.map(r => h('span', { class: 'req', style: { left: at(r.target) } })),
        isFinite(v) ? h('span', { class: 'val ' + (metric === 'orbit.dvMargin' ? (v < 0 ? 'fail' : 'met') : st), style: { left: at(v) } }) : null);
      const b = before?.[metric], dv = isFinite(b) && isFinite(v) ? v - b : null, tiny = dv == null || Math.abs(dv) < 10 ** -(d + 1) * 5;
      const title = reqs.length ? reqs.map(r => `${r.id} ${r.title}: ${r.op === '>=' ? '≥' : '≤'} ${fsig(r.target, 4)} ${r.unit || ''}`).join('\n') : metric === 'orbit.dvMargin' ? 'The stack must have at least the Δv the orbit needs' : 'No requirement on this number';
      return h('div', { class: 'g', title },
        h('div', { class: 'k' }, label), h('div', { class: 'v' }, h('b', { class: 'num ' + st }, isFinite(v) ? minus(v.toFixed(d)) : '—'), h('u', {}, unit),
          dv == null ? null : h('em', { class: 'num flat' }, tiny ? '±0' : (dv > 0 ? '+' : minus('-')) + Math.abs(dv).toFixed(d))),
        tape);
    }));
  }
  function paintLimit() {
    const rq = out().requirements, lim = rq ? limiting(rq.list) : null;
    limitEl.hidden = !lim;
    if (!lim) return;
    const r = lim.req, by = r.value - r.target;
    const txt = lim.kind === 'met' ? `All ${rq.total} requirements met. Least margin: ${r.title.toLowerCase()}, ${fsig(Math.abs(r.margin) * 100, 2)}%.`
      : `${r.title} ${lim.kind === 'fail' ? 'fails' : 'is marginal'}: ${fsig(r.value, 4)} against ${r.op === '>=' ? '≥' : '≤'} ${fsig(r.target, 4)} ${r.unit || ''}`.trim();
    limitEl.className = 'lv-limit ' + lim.kind;
    limitEl.replaceChildren(h('i', { class: 'flag ' + lim.kind }), h('span', {}, txt), lim.kind !== 'met' && isFinite(by) ? h('b', { class: 'num' }, `${by > 0 ? '+' : minus('-')}${fsig(Math.abs(by), 3)}`) : null);
    limitEl.title = `${r.id}: ${r.title}`;
  }

  // ---------- canvas ----------
  function paintChrome() {
    zoom.replaceChildren(...LEVELS.map(l => h('button', { type: 'button', class: ui.level === l.id ? 'on' : '', 'aria-current': ui.level === l.id ? 'true' : null,
      onclick: () => { ui.level = l.id; paintChrome(); paintCanvas(); } }, l.label)));
  }
  let lastSize = '';
  function paintCanvas() {
    const o = out();
    canvas.classList.toggle('pane-on', ui.level !== 'vehicle');
    lastSize = view.clientWidth + 'x' + view.clientHeight;
    if (!o.stack) { view.replaceChildren(h('div', { class: 'level-pane' }, h('div', { class: 'placeholder' }, failText() || 'Computing…'))); return; }
    if (ui.level === 'vehicle') { view.replaceChildren(stackView(o)); return; }
    const pane = (...kids) => h('div', { class: 'level-pane' }, ...kids);
    if (!o.ascent) { view.replaceChildren(pane(h('div', { class: 'placeholder' }, failText() || 'Computing…'))); return; }
    if (ui.level === 'ascent') view.replaceChildren(pane(...ascentPane(o)));
    else view.replaceChildren(pane(h('h3', {}, 'Δv budget'), budgetBars(o), stageTable(o)));
  }
  new ResizeObserver(() => { if (canvas.isConnected && ui.level === 'vehicle' && view.clientWidth + 'x' + view.clientHeight !== lastSize) requestAnimationFrame(paintCanvas); }).observe(view);
  const failText = () => { const f = graph.order.find(id => graph.state.get(id).state === 'failed'); return f ? `${graph.nodes.get(f).label}: ${graph.state.get(f).error}` : null; };

  // the stack, to scale, nose left; each part selectable
  function stackView(o) {
    const W = view.clientWidth || 900, H = view.clientHeight || 600, comps = doc.components;
    const st = comps.filter(c => c.type === 'stage').sort((a, b) => a.x - b.x), fair = comps.find(c => c.type === 'fairing');
    const nose = fair ? fair.x - 1.2 : Math.min(...comps.map(c => c.x)), D0 = st[st.length - 1]?.diameter || 1, plume = 3.2 * D0, tail = Math.max(...st.map(c => c.x + c.length)) + 1.1 + plume;
    const D = Math.max(...comps.filter(c => c.diameter).map(c => c.diameter), 1);
    const padL = 150, padR = 40, top = 70, bottom = 170;
    const k = Math.min((W - padL - padR) / (tail - nose), (H - top - bottom) / (D * 3.2));
    const X = x => padL + (x - nose) * k + ((W - padL - padR) - (tail - nose) * k) / 2, cy = top + (H - top - bottom) / 2;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'lv-svg', role: 'img', 'aria-label': `${doc.name}, side view to scale. Click a part to edit it.` });
    const defs = s('defs', {});
    defs.append(s('linearGradient', { id: 'lv-plume', x1: 0, x2: 1, y1: 0, y2: 0 }, s('stop', { offset: 0, 'stop-color': 'var(--hl)', 'stop-opacity': 0.55 }), s('stop', { offset: 0.35, 'stop-color': '#f2a541', 'stop-opacity': 0.28 }), s('stop', { offset: 1, 'stop-color': '#f2a541', 'stop-opacity': 0 })),
      s('linearGradient', { id: 'lv-body', x1: 0, x2: 0, y1: 0, y2: 1 }, s('stop', { offset: 0, 'stop-color': 'var(--text)', 'stop-opacity': 0.1 }), s('stop', { offset: 0.45, 'stop-color': 'var(--text)', 'stop-opacity': 0.03 }), s('stop', { offset: 1, 'stop-color': 'var(--text)', 'stop-opacity': 0.08 })));
    svg.append(defs, s('line', { x1: 24, x2: W - 24, y1: cy, y2: cy, class: 'lv-axis' }));
    const part = (c, ...els) => {
      const g = s('g', { class: 'lv-part' + (ui.sel === c.id ? ' on' : ''), 'data-part': c.id, tabindex: 0, role: 'button', 'aria-label': `${c.name}: edit` }, ...els);
      g.addEventListener('click', () => { ui.sel = c.id; paintInspector(); paintCanvas(); });
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ui.sel = c.id; paintInspector(); paintCanvas(); } });
      svg.append(g);
    };
    // engines and their plumes first, under the stages
    for (const e of comps.filter(c => c.type === 'rocketEngine')) {
      const host = st.find(c => e.x >= c.x && e.x <= c.x + c.length); if (!host) continue;
      const xe = X(host.x + host.length), r = host.diameter / 2 * k, last = host === st[st.length - 1], bell = Math.min(1.1, 0.5 + 0.35 * host.diameter) * k;
      const els = [];
      const P = plume * k;
      if (last) els.push(s('path', { class: 'lv-plume', d: `M${xe + bell},${cy - r * 0.62} C${xe + bell + 0.28 * P},${cy - r * 0.9} ${xe + bell + 0.66 * P},${cy - r * 0.35} ${xe + bell + P},${cy} C${xe + bell + 0.66 * P},${cy + r * 0.35} ${xe + bell + 0.28 * P},${cy + r * 0.9} ${xe + bell},${cy + r * 0.62} Z`, fill: 'url(#lv-plume)' }));
      const n = Math.min(e.count, 3), rr = r * (n > 1 ? 0.34 : 0.62);
      for (let i = 0; i < n; i++) {
        const yc = cy + (n > 1 ? (i - (n - 1) / 2) * r * 0.62 : 0);
        els.push(s('path', { class: 'lv-bell', d: `M${xe},${yc - rr * 0.45} C${xe + bell * 0.4},${yc - rr * 0.5} ${xe + bell * 0.7},${yc - rr} ${xe + bell},${yc - rr} L${xe + bell},${yc + rr} C${xe + bell * 0.7},${yc + rr} ${xe + bell * 0.4},${yc + rr * 0.5} ${xe},${yc + rr * 0.45} Z` }));
      }
      if (last) els.push(s('text', { x: xe + bell + 4, y: cy - r - 12, class: 'lv-t sm' }, `${e.count} × ${fx((e.thrustVac || e.thrustSL / 0.88) / 1000, 0)} kN`));
      part(e, ...els);
    }
    if (fair && st[0]) {
      const r = fair.diameter / 2 * k, x0 = X(nose), x1 = X(st[0].x);
      part(fair, s('path', { class: 'lv-body', d: `M${x0},${cy} C${x0 + 0.25 * (x1 - x0)},${cy - r * 0.95} ${x0 + 0.5 * (x1 - x0)},${cy - r} ${x0 + 0.62 * (x1 - x0)},${cy - r} L${x1},${cy - r} L${x1},${cy + r} L${x0 + 0.62 * (x1 - x0)},${cy + r} C${x0 + 0.5 * (x1 - x0)},${cy + r} ${x0 + 0.25 * (x1 - x0)},${cy + r * 0.95} ${x0},${cy} Z` }),
        s('rect', { class: 'lv-pay', x: x0 + 0.42 * (x1 - x0), y: cy - r * 0.5, width: 0.48 * (x1 - x0), height: r, rx: 3 }),
        s('text', { x: x0 + 0.66 * (x1 - x0), y: cy + 4, class: 'lv-t sm', 'text-anchor': 'middle' }, `${fx(doc.mission.payload, 0)} kg`),
        s('text', { x: x0 - 12, y: cy + 4, class: 'lv-t', 'text-anchor': 'end' }, fair.name));
    }
    const sg = o.staging?.stages || [], Dmax = Math.max(...st.map(c => c.diameter));
    st.forEach((c, i) => {
      const r = c.diameter / 2 * k, f = c.propellant / (c.propellant + c.dry), x0 = X(c.x), L = c.length * k;
      // propellant: fuel forward, oxidiser aft (about 1 : 2.3 by volume for LOX/RP-1), across most of the length
      const tx = x0 + 0.06 * L, tl = 0.86 * L * Math.min(1, f + 0.02), cut = tx + tl * 0.36;
      const row = sg.find(x => x.name === c.name);
      part(c, s('rect', { class: 'lv-body', x: x0, y: cy - r, width: L, height: 2 * r, rx: Math.min(4, r * 0.2) }),
        s('rect', { class: 'lv-fuel', x: tx, y: cy - r * 0.78, width: cut - tx, height: 1.56 * r, rx: 2 }),
        s('rect', { class: 'lv-ox', x: cut + 2, y: cy - r * 0.78, width: tx + tl - cut - 2, height: 1.56 * r, rx: 2 }),
        s('rect', { class: 'lv-hit', x: x0, y: cy - r, width: L, height: 2 * r }),
        s('text', { x: x0 + L / 2, y: cy - r - 12, class: 'lv-t', 'text-anchor': 'middle' }, c.name),
        // the figures under each stage; a stage too short for them drops them a row, with a leader
        ...(() => {
          const ly = cy + Dmax / 2 * k + 20 + (L < 190 && st.length > 1 && i % 2 === 0 ? 40 : 0), xm = x0 + L / 2;
          return [ly > cy + r + 26 ? s('line', { class: 'lv-lead', x1: xm, x2: xm, y1: cy + r + 4, y2: ly - 13 }) : null,
            s('text', { x: xm, y: ly, class: 'lv-t num', 'text-anchor': 'middle' }, `${fx((c.dry + c.propellant) / 1000, 2)} t, ⌀ ${fx(c.diameter, 2)} m`),
            row ? s('text', { x: xm, y: ly + 16, class: 'lv-t sm num', 'text-anchor': 'middle' }, `Δv ${fx(row.dv, 0)} m/s, mass ratio ${fx(row.MR, 2)}`) : null];
        })());
      if (i > 0) svg.append(s('line', { class: 'lv-sep', x1: x0, x2: x0, y1: cy - r - 4, y2: cy + r + 4 }));
    });
    // a length ruler under it all
    const rx0 = X(nose), rx1 = X(st[st.length - 1].x + st[st.length - 1].length), ry = cy + D / 2 * k + 108;
    svg.append(s('path', { class: 'lv-ruler', d: `M${rx0},${ry - 5} V${ry + 5} M${rx0},${ry} H${rx1} M${rx1},${ry - 5} V${ry + 5}` }),
      s('text', { x: (rx0 + rx1) / 2, y: ry + 18, class: 'lv-t num', 'text-anchor': 'middle' }, `${fx((st[st.length - 1].x + st[st.length - 1].length) - nose, 1)} m overall, ${fx(o.stack.liftoff / 1000, 2)} t at liftoff`));
    // legend
    svg.append(s('g', { class: 'lv-legend' },
      s('rect', { x: W - 214, y: H - 34, width: 12, height: 8, rx: 2, class: 'lv-fuel' }), s('text', { x: W - 196, y: H - 26, class: 'lv-t xs' }, 'fuel'),
      s('rect', { x: W - 158, y: H - 34, width: 12, height: 8, rx: 2, class: 'lv-ox' }), s('text', { x: W - 140, y: H - 26, class: 'lv-t xs' }, 'oxidiser'),
      s('text', { x: W - 24, y: H - 26, class: 'lv-t xs', 'text-anchor': 'end' }, 'to scale')));
    return svg;
  }
  function ascentPane(o) {
    const a = o.ascent, tr = a.track, ev = a.events.filter(e => !/ignition/.test(e.name)), kv = (k, v) => h('div', {}, h('span', {}, k), h('b', {}, v));
    const path = chart({ w: 900, h: 300, x: [0, Math.max(...tr.map(p => p.x)) / 1000 * 1.04], y: [0, Math.max(...tr.map(p => p.h), (o.orbit?.altitude ?? 0) * 1000) / 1000 * 1.12], xLabel: 'Downrange (km)', yLabel: 'Altitude (km)', label: 'Ascent trajectory',
      series: [{ pts: tr.map(p => [p.x / 1000, p.h / 1000]), cls: 's-accent' }], hlines: o.orbit ? [{ y: o.orbit.altitude, label: `target orbit ${fx(o.orbit.altitude, 0)} km`, cls: 's-target', color: 'var(--text-2)' }] : [],
      points: ev.map(e => ({ x: e.x / 1000, y: e.h / 1000, color: 'var(--hl)' })) });
    const vq = chart({ w: 900, h: 220, x: [0, Math.max(...tr.map(p => p.t))], y: [0, Math.max(...tr.map(p => p.v)) * 1.08], xLabel: 'Time (s)', yLabel: 'Speed (m/s)', label: 'Speed and dynamic pressure',
      series: [{ pts: tr.map(p => [p.t, p.v]), cls: 's-accent' }, { pts: tr.map(p => [p.t, p.q / a.qmax * Math.max(...tr.map(x => x.v)) * 0.6]), cls: 's-hl' }],
      legend: [{ label: 'Speed', cls: 's-accent' }, { label: `Dynamic pressure (scaled; Max-Q ${fx(a.qmax / 1000, 1)} kPa)`, cls: 's-hl' }],
      marks: a.events.filter(e => /burnout/i.test(e.name)).map((e, k) => ({ x: e.t, label: e.name.replace(' · separation', ''), cls: 's-muted', row: k })) });
    return [h('h3', {}, 'Ascent, a gravity turn'),
      h('div', { class: 'note' }, `Vertical to 50 m/s, a ${fx(a.kickAngle, 2)}° pitch kick (solved so stage 1 burns out at ${fx(doc.mission.stage1Angle ?? 22, 1)}°), then a gravity turn with thrust along the velocity. Points mark the events.`),
      h('div', { class: 'plot-card' }, h('h4', {}, 'Trajectory'), path), h('div', { class: 'plot-card' }, h('h4', {}, 'Speed and dynamic pressure'), vq),
      h('div', { class: 'kv' }, ...a.events.map(e => kv(e.name, `T+${fx(e.t, 0)} s, ${fx(e.h / 1000, 1)} km, ${fx(e.v, 0)} m/s`)), kv('Max-Q', `${fx(a.qmax / 1000, 1)} kPa at ${fx(a.hq / 1000, 1)} km`), kv('Peak acceleration', `${fx(a.gmax, 2)} g`))];
  }
  function stageTable(o) {
    const sg = o.staging; if (!sg) return h('div');
    return h('div', { class: 'mx-wrap' }, h('table', { class: 'rq' }, h('thead', {}, h('tr', {}, ['Stage', 'Mass at ignition', 'Propellant', 'Dry + engines', 'Mass ratio', 'Isp used', 'Thrust', 'T/W at ignition', 'Ideal Δv'].map(t => h('th', {}, t)))),
      h('tbody', {}, sg.stages.map(r => h('tr', {}, h('td', { style: { color: 'var(--text)' } }, r.name), h('td', { class: 'num-c' }, `${fx(r.m0, 0)} kg`), h('td', { class: 'num-c' }, `${fx(r.prop, 0)} kg`), h('td', { class: 'num-c' }, `${fx(r.dry, 0)} kg`),
        h('td', { class: 'num-c' }, fx(r.MR, 2)), h('td', { class: 'num-c' }, `${fx(r.ispEff, 0)} s`), h('td', { class: 'num-c' }, `${fx((r.booster ? r.FSL : r.Fvac) / 1000, 0)} kN${r.booster ? ' SL' : ' vac'}`), h('td', { class: 'num-c' }, fx(r.TW0, 2)), h('td', { class: 'num-c' }, `${fx(r.dv, 0)} m/s`))))));
  }
  function budgetBars(o) {
    const or = o.orbit, a = o.ascent, sg = o.staging; if (!or || !sg) return h('div');
    const items = [['Orbital speed at the target', or.vCirc, 'var(--accent)'], ['Gravity loss', a.gravityLoss, 'var(--warn)'], ['Drag loss', a.dragLoss, 'var(--hl)'], [or.rotation >= 0 ? 'Earth rotation (helps)' : 'Earth rotation (retrograde: costs)', -or.rotation, 'var(--text-3)']];
    const max = Math.max(or.dvRequired, or.dvIdeal) * 1.05, w = v => (Math.abs(v) / max * 100).toFixed(2) + '%';
    const bar = (label, parts, total) => h('div', { class: 'lv-bar-row' }, h('span', { class: 'lv-bar-l' }, label), h('div', { class: 'lv-bar' }, parts.map(([n, v, c]) => h('i', { style: { width: w(Math.max(0, v)), background: c }, title: `${n}: ${fx(v, 0)} m/s` }))), h('b', { class: 'mono' }, `${fx(total, 0)} m/s`));
    return h('div', { class: 'plot-card' }, h('h4', {}, 'Δv the stack has against Δv the orbit needs'),
      bar('Required', items.filter(i => i[1] > 0), or.dvRequired), bar('Available (ideal)', sg.stages.map((r, k) => [r.name, r.dv, k ? 'var(--lam)' : 'var(--turb)']), or.dvIdeal),
      h('div', { class: 'ms-legend' }, ...items.map(([n, v, c]) => h('span', {}, h('span', { class: 'ms-dot', style: { background: c } }), `${n} ${minus(fx(v, 0))} m/s`)), ...sg.stages.map((r, k) => h('span', {}, h('span', { class: 'ms-dot', style: { background: k ? 'var(--lam)' : 'var(--turb)' } }), `${r.name} ${fx(r.dv, 0)} m/s`))),
      h('p', { class: 'note', style: { marginTop: '8px' } }, `Margin ${minus(fx(or.dvMargin, 0))} m/s → payload capacity ${fx(or.payloadCapacity, 0)} kg to ${fx(or.altitude, 0)} km at ${fx(or.inclination, 1)}° (losses held at this flight's values).`));
  }


  // ---------- analyses drawer ----------
  function paintDrawer() {
    drawer.hidden = !ui.drawer;
    if (!ui.drawer) return;
    drawer.replaceChildren(h('div', { class: 'ins-title' }, h('h2', {}, 'Analyses'), h('p', { class: 'ins-sub' }, 'Stack → staging, ascent → orbit. Every edit reruns what depends on it.')),
      h('div', { class: 'ins-sec dr-graph' }, graphSvg(graph)),
      h('div', { class: 'ins-sec' }, h('button', { type: 'button', class: 'ins-x', onclick: () => { ui.drawer = false; paintDrawer(); } }, 'Close')));
  }

  paintUndo(); paintChrome(); paintInspector(); paintCanvas();
  run();
  window.__works = { doc, graph, edit };
}
