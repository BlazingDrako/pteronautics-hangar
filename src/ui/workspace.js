// Design mode: the vehicle on a canvas, its parts in the sidebar, the selected part in the inspector, the key numbers
// on tape gauges against their requirements, and the design driver: the requirement that limits the design and the
// strongest ways to fix it, each found by coupled runs. Every edit can be undone; the previous design stays on the
// canvas as a dashed outline, and the inspector says what the last edit changed.
import { h, s, icon, fx, fsig, minus, toast, fW, fWh } from './dom.js';
import { COMPONENT_TYPES, applyEdit, firstOf, getPath, LINKS, clone } from '../model/vehicle.js';
import { saveVehicle } from '../model/store.js';
import { noteEdit, recordStatuses, describeEdit } from '../model/history.js';
import { CouplingGraph } from '../engine/graph.js';
import { AERO_LEVELS, SECTION_LEVELS, STRUCTURE_LEVELS } from '../analyses/fixedWing.js';
import { analysisNodes } from '../analyses/classes.js';
import { HOVER_LEVELS } from '../analyses/rotors.js';
import { readMetric } from '../analyses/requirements.js';
import { metricInfo } from '../analyses/trade.js';
import { limiting, findLevers } from '../analyses/drivers.js';
import { vehicleView } from './planform.js';
import { mountView3d, defaultCamera } from './view3d.js';
import { createAirfoilLab } from './airfoilLab.js';
import { graphSvg } from './graphView.js';
import { chart } from './charts.js';
import { frame, statusPill, takeWanted } from './shell.js';

const LEVELS = [
  { id: 'mission', label: 'Mission' }, { id: 'vehicle', label: 'Vehicle' }, { id: 'wing', label: 'Wing' },
  { id: 'section', label: 'Section' }, { id: 'bl', label: 'Boundary layer' },
];
const FLIGHT = [
  { key: 'cruiseSpeed', label: 'Cruise speed', unit: 'm/s', min: 10, max: 45, step: 0.5 },
  { key: 'altitude', label: 'Altitude, ISA', unit: 'm', min: 0, max: 6000, step: 10 },
  { key: 'dT', label: 'ISA deviation', unit: 'K', min: -40, max: 40, step: 1 },
];
const SOARING = [
  { key: 'cruiseSpeed', label: 'Trim speed', unit: 'm/s', min: 10, max: 80, step: 0.5 },
  { key: 'climbRate', label: 'Average thermal climb', unit: 'm/s', min: 0.2, max: 6, step: 0.1 },
  { key: 'ballast', label: 'Water ballast', unit: 'kg', min: 0, max: 300, step: 1 },
  { key: 'altitude', label: 'Altitude, ISA', unit: 'm', min: 0, max: 8000, step: 10 },
  { key: 'dT', label: 'ISA deviation', unit: 'K', min: -40, max: 40, step: 1 },
];
// the key numbers under the canvas: [metric, label, unit, digits]
const GAUGES = {
  'fixed-wing': [['performance.range', 'Range', 'km', 0], ['performance.endurance', 'Endurance', 'min', 0], ['performance.Vs', 'Stall speed', 'm/s', 1], ['stability.SM', 'Static margin', '% MAC', 1], ['mass.total', 'Takeoff mass', 'kg', 2]],
  rotorcraft: [['hover.kW', 'Hover power', 'kW', 0], ['mission.margin', 'Mission margin', '%', 1], ['performance.LDmax', 'Best lift-to-drag', '', 1], ['performance.Vs', 'Stall speed', 'm/s', 1], ['stability.SM', 'Static margin', '% MAC', 1]],
  sailplane: [['glide.LDmax', 'Best glide ratio', '', 1], ['glide.minSink', 'Minimum sink', 'm/s', 2], ['glide.xcSpeed', 'Cross-country speed', 'km/h', 0], ['stability.SM', 'Static margin', '% MAC', 1], ['mass.total', 'Takeoff mass', 'kg', 1]],
};
const fmtV = (v, unit = '') => (typeof v === 'number' && isFinite(v) ? minus(Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? (+v.toFixed(1)).toString() : (+v.toPrecision(3)).toString()) : '—') + (unit ? ' ' + unit : '');
const parseNum = t => +String(t).trim().replace(/−/g, '-').replace(',', '.');
const shortTitle = t => t.replace(/,.*$/, '').replace(/ at (the )?best.*$/i, '').replace(/ \(.*\)$/, '');
const lowerFirst = t => t.charAt(0).toLowerCase() + t.slice(1);

export function renderWorkspace(root, doc) {
  const graph = new CouplingGraph(analysisNodes(doc));
  const glider = doc.class === 'sailplane', evtol = doc.class === 'rotorcraft';
  const wanted = takeWanted(doc.id);
  const ui = {
    sel: wanted?.part && doc.components.some(c => c.id === wanted.part) ? wanted.part : (firstOf(doc, 'wing')?.id ?? doc.components[0]?.id),
    level: 'vehicle', view: 'top', cam: defaultCamera(), layers: { clmap: true, load: true, mac: true, cg: true, items: false },
    drawer: false, driverOpen: true, preview: null,
  };
  let saveTimer = 0, lastGood = null, view3d = null, lastFit = null, drag = null, lock = null;
  const undo = [], redo = [];
  let group = null, last = null;                 // the edit in progress, the last one finished (with its before)
  let driver = { state: 'idle' }, driverTimer = 0, driverToken = { aborted: true };

  // ---------- frame ----------
  const status = statusPill();
  status.onopen = () => { ui.drawer = !ui.drawer; paintDrawer(); };
  const undoBtn = h('button', { class: 'sh-act', type: 'button', title: 'Undo (⌘Z)', 'aria-label': 'Undo', onclick: () => step(undo, redo) }, icon('undo'));
  const redoBtn = h('button', { class: 'sh-act', type: 'button', title: 'Redo (⇧⌘Z)', 'aria-label': 'Redo', onclick: () => step(redo, undo) }, icon('redo'));
  const shell = frame(root, {
    doc, mode: 'design', status, actions: [undoBtn, redoBtn], selected: ui.sel,
    onPart: id => { ui.sel = id; paintInspector(); },
    onPath: focusPath,
  });
  const view = h('div', { class: 'ds-view' });
  const zoom = h('nav', { class: 'ds-chip ds-zoom', 'aria-label': 'Zoom level' });
  const views = h('nav', { class: 'ds-chip ds-views', 'aria-label': 'View' });
  const driverEl = h('section', { class: 'ds-driver', 'aria-label': 'What limits the design', 'aria-live': 'polite' });
  const canvas = h('div', { class: 'ds-canvas' }, view, zoom, views, driverEl);
  const insp = h('aside', { class: 'ds-insp', 'aria-label': 'Inspector' });
  const gauges = h('section', { class: 'ds-gauges', 'aria-label': 'Key numbers against their requirements' });
  const drawer = h('aside', { class: 'ds-drawer', 'aria-label': 'Analyses', hidden: true });
  shell.main.classList.add('sh-design');
  shell.main.append(h('div', { class: 'ds' }, canvas, insp, gauges, drawer));

  // ---------- editing, history ----------
  function outputs() { const o = {}; for (const id of graph.order) o[id] = graph.outputs(id); return o; }
  const deltaMetrics = () => [...new Set([...(GAUGES[doc.class] || GAUGES['fixed-wing']).map(g => g[0]), glider ? 'glide.Vs' : 'performance.LDmax', 'performance.RoC'])];
  function snapshot(o = outputs()) {
    const m = {}; for (const k of deltaMetrics()) m[k] = readMetric(o, k);
    const st = {}; for (const r of o.requirements?.list || []) st[r.id] = r.status;
    return { m, st };
  }
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveVehicle(doc), 250); }
  function pathLabel(path) {
    const [cid, key] = path.split('.');
    if (cid === 'mission') return (glider ? SOARING : FLIGHT).find(f => f.key === key)?.label || key;
    const c = doc.components.find(x => x.id === cid), p = c && COMPONENT_TYPES[c.type]?.params.find(q => q.key === key);
    return c ? `${c.name}: ${p ? lowerFirst(p.label) : key}` : path;
  }
  function edit(path, value) {
    const t = performance.now();
    if (!group || group.path !== path || t - group.t > 1500) {
      undo.push(clone(doc)); if (undo.length > 80) undo.shift(); redo.length = 0;
      group = { path, from: getPath(doc, path), before: lastGood, ghost: clone(doc) };
    }
    group.t = t;
    noteEdit(doc.id, describeEdit(doc, path, value));
    const changed = applyEdit(doc, path, value);
    doc.updated = new Date().toISOString();
    graph.invalidate(changed);
    if (changed.length > 1) syncFields(changed, path);
    last = { ...group, to: getPath(doc, path), label: pathLabel(path) };
    ui.preview = null;
    cancelDriver();
    run(); save(); paintUndo();
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(clone(doc));
    const snap = from.pop(), ghost = clone(doc), before = lastGood;
    for (const k of Object.keys(doc)) delete doc[k];
    Object.assign(doc, snap);
    doc.updated = new Date().toISOString();
    group = null; last = { label: from === undo ? 'Undo' : 'Redo', before, ghost };
    ui.preview = null; cancelDriver();
    graph.invalidateAll(); run(); save(); paintUndo(); paintInspector();
  }
  function paintUndo() { undoBtn.disabled = !undo.length; redoBtn.disabled = !redo.length; }
  addEventListener('keydown', e => {
    if (!canvas.isConnected || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    e.preventDefault(); if (e.shiftKey) step(redo, undo); else step(undo, redo);
  });
  function syncFields(changed, path) {
    for (const p of changed) if (p !== path) insp.querySelector(`[data-path="${p}"]`)?._set?.(getPath(doc, p));
  }
  async function run() { view.classList.add('busy'); await graph.run(doc); }
  graph.on(ev => {
    status.follow(graph);
    if (ui.drawer) paintDrawer();
    if (!ev.done) return;
    view.classList.toggle('busy', !graph.isCurrent());
    if (!graph.isCurrent()) return;
    const o = outputs();
    lastGood = snapshot(o);
    if (o.requirements) recordStatuses(doc.id, o.requirements.list);
    shell.follow(graph);
    lab.update(o);
    paintCanvas(); paintGauges(); paintDerived(); paintChanges(); paintTrim(); paintMass();
    scheduleDriver();
  });
  addEventListener('themechange', () => { if (canvas.isConnected) paintCanvas(); });
  const lab = createAirfoilLab({ doc, edit });

  // ---------- the design driver ----------
  function cancelDriver() { driverToken.aborted = true; clearTimeout(driverTimer); }
  function scheduleDriver() { cancelDriver(); driverTimer = setTimeout(computeDriver, 450); }
  async function computeDriver() {
    const rq = graph.outputs('requirements'), lim = limiting(rq?.list);
    if (!lim) { driver = { state: 'none' }; paintDriver(); return; }
    const key = JSON.stringify([lim.req.id, lim.kind, doc.components, doc.mission, doc.requirements]);
    if (driver.key === key && driver.state === 'done') { driver.lim = lim; paintDriver(); return; }
    const token = driverToken = { aborted: false };
    driver = { state: 'busy', lim, key, progress: 0 }; paintDriver();
    const fidelity = {}; for (const id of graph.order) { const f = graph.nodes.get(id).fidelity; if (f) fidelity[id] = f.value; }
    try {
      const res = await findLevers({ doc: clone(doc), nodes: analysisNodes(doc), fidelity, reqId: lim.req.id, kind: lim.kind, signal: token,
        onProgress: p => { if (!token.aborted) { driver.progress = p; paintDriverProgress(); } } });
      if (token.aborted) return;
      driver = { state: 'done', lim, key, res };
    } catch (e) { if (token.aborted) return; driver = { state: 'error', lim, key, error: e.message }; }
    paintDriver();
    if (ui.level === 'vehicle' && ui.view === 'top') paintCanvas();
  }
  function paintDriverProgress() { const b = driverEl.querySelector('.ds-progress i'); if (b) b.style.width = (driver.progress * 100).toFixed(0) + '%'; }
  function driverHead(lim) {
    const r = lim.req, gap = Math.abs(r.value - r.target), u = r.unit ? ' ' + r.unit : '';
    const name = shortTitle(r.title);
    if (lim.kind === 'fail') {
      const word = r.op === '>=' ? 'short' : 'over';
      return { h: [name, ' is ', h('b', { class: 'bad' }, isFinite(r.value) ? `${fmtV(+gap.toPrecision(gap >= 1 ? 2 : 1))}${u} ${word}` : 'not computed')], p: `${r.id} asks for ${r.op === '>=' ? 'at least' : 'at most'} ${fmtV(r.target)}${u}. ${doc.name} reaches ${fmtV(r.value)}${u}.` + (lim.count > 1 ? ` ${lim.count - 1} more requirement${lim.count > 2 ? 's fail' : ' fails'} too.` : '') };
    }
    if (lim.kind === 'marginal') return { h: [name, ' is ', h('b', { class: 'warn' }, 'only just met')], p: `${r.id} asks for ${r.op === '>=' ? 'at least' : 'at most'} ${fmtV(r.target)}${u}; ${doc.name} has ${fmtV(r.value)}${u}, a margin of ${fmtV(r.margin * 100)}%.` };
    return { h: [h('b', { class: 'good' }, `All ${graph.outputs('requirements').total} requirements met`)], p: `The least margin is ${r.id}, ${lowerFirst(shortTitle(r.title))}: ${fmtV(r.value)}${u} against ${fmtV(r.target)}${u}.` };
  }
  function paintDriver() {
    const d = driver;
    if (!d.lim || ui.level !== 'vehicle') { driverEl.hidden = true; return; }
    driverEl.hidden = false;
    const lim = d.lim, r = lim.req, head = driverHead(lim);
    driverEl.className = 'ds-driver ' + lim.kind + (ui.driverOpen ? '' : ' closed');
    if (!ui.driverOpen) {
      driverEl.replaceChildren(h('button', { type: 'button', class: 'ds-driver-pill', onclick: () => { ui.driverOpen = true; paintDriver(); paintCanvas(); } },
        h('span', { class: 'flag ' + (lim.kind === 'met' ? 'met' : lim.kind === 'fail' ? 'fail' : 'marginal') }), h('span', {}, ...head.h), h('span', { class: 'chev' }, '›')));
      return;
    }
    // the gap bar: the value against the target, on a scale from zero
    const hi = Math.max(r.target, r.value) * 1.0 || 1, frac = v => Math.max(0, Math.min(1, v / hi));
    const bar = isFinite(r.value) && r.target > 0 && r.value >= 0 ? h('div', { class: 'ds-gap' },
      h('div', { class: 'ds-gapbar' }, h('i', { class: lim.kind, style: { width: (frac(r.value) * 100) + '%' } }), h('s', { style: { left: `calc(${frac(r.target) * 100}% - 1px)` } })),
      h('div', { class: 'ds-scale num' }, h('span', {}, '0'), h('span', {}, `${fmtV(r.target)} ${r.unit || ''}`.trim()))) : null;
    const body = [];
    if (d.state === 'busy') body.push(h('div', { class: 'ds-cap' }, 'Trying each design value both ways…'), h('div', { class: 'ds-progress' }, h('i', { style: { width: (d.progress * 100).toFixed(0) + '%' } })));
    else if (d.state === 'error') body.push(h('div', { class: 'ds-cap' }, 'Could not search for fixes: ' + d.error));
    else if (d.state === 'done' && d.res) {
      const L = d.res.levers;
      if (!L.length) body.push(h('div', { class: 'ds-cap' }, 'No single design value moves it the right way. Change the requirement, or the mission.'));
      else {
        body.push(h('div', { class: 'ds-cap' }, lim.kind === 'met' ? 'Ways to add margin' : 'Ways to close it', h('span', { class: 'num' }, `${d.res.runs} coupled runs`)));
        const need = Math.max(d.res.need, 1e-9);
        L.forEach((l, i) => {
          const effect = l.broke.length ? h('span', { class: 'ds-side warn' }, `${l.broke.map(id => shortTitle(doc.requirements.find(q => q.id === id)?.title || id).toLowerCase()).join(', ')} then fails`)
            : l.fixed.length ? h('span', { class: 'ds-side good' }, `also fixes ${l.fixed.join(', ')}`)
            : isFinite(l.dMass) && Math.abs(l.dMass) >= 0.05 ? h('span', { class: 'ds-side' }, `${l.dMass > 0 ? '+' : minus('-')}${fmtV(Math.abs(l.dMass))} kg`)
            : h('span', { class: 'ds-side' }, l.closes ? 'closes it' : 'part of the way');
          const on = ui.preview?.path === l.path;
          body.push(h('div', { class: 'ds-fix' + (i === 0 || on ? ' on' : '') },
            h('span', { class: 'what', title: `${l.group}: ${l.label}` }, h('b', {}, l.label), h('small', {}, h('span', {}, l.group), h('span', { class: 'num' }, `${fmtV(l.from)} → ${fmtV(l.to)} ${l.unit}`.trim()))),
            h('span', { class: 'gain num' }, `${r.op === '>=' ? '+' : minus('-')}${fmtV(l.gain)} ${r.unit || ''}`.trim()),
            h('span', { class: 'fill' }, h('i', { style: { width: Math.min(100, l.gain / need * 100) + '%' } })), effect,
            i === 0 || on ? h('span', { class: 'acts' },
              h('button', { class: 'btn small primary', type: 'button', onclick: () => edit(l.path, l.to) }, 'Apply'),
              h('button', { class: 'btn small', type: 'button', 'aria-pressed': on ? 'true' : 'false', onclick: () => { ui.preview = on ? null : l; paintDriver(); paintCanvas(); } }, on ? 'Hide on the drawing' : 'Show on the drawing')) : null));
        });
      }
    }
    driverEl.replaceChildren(
      h('button', { class: 'ds-x', type: 'button', title: 'Fold away', 'aria-label': 'Fold the card away', onclick: () => { ui.driverOpen = false; ui.preview = null; paintDriver(); paintCanvas(); } }, '–'),
      h('h3', {}, ...head.h), h('p', {}, head.p), ...(bar ? [bar] : []), ...body);
  }

  // ---------- inspector ----------
  function numRow(label, unit, value, { min, max, step }, onSet, path) {
    const inp = h('input', { class: 'ins-in num', type: 'text', inputmode: 'decimal', value: fmtIn(value), 'aria-label': label + (unit ? ` (${unit})` : ''), spellcheck: 'false' });
    const commit = () => {
      const v = parseNum(inp.value);
      if (inp.value.trim() === '' || !isFinite(v) || v < min || v > max) { inp.classList.add('invalid'); toast(`${label} takes ${fmtV(min)} to ${fmtV(max)}${unit ? ' ' + unit : ''}`, true); return; }
      inp.classList.remove('invalid'); inp.value = fmtIn(v); onSet(v);
    };
    inp.addEventListener('change', commit);
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { inp.blur(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault(); const v0 = parseNum(inp.value); if (!isFinite(v0)) return;
        const v = snapTo(Math.min(max, Math.max(min, v0 + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))), step);
        inp.value = fmtIn(v); onSet(v);
      }
    });
    const lab = h('label', { class: 'ins-l', title: 'Drag sideways to change' }, label);
    // drag the label sideways to scrub the value
    lab.addEventListener('pointerdown', e => {
      const v0 = parseNum(inp.value); if (!isFinite(v0)) return;
      e.preventDefault(); lab.setPointerCapture(e.pointerId);
      const x0 = e.clientX, rate = Math.max(step, Math.abs(v0) * 0.004);
      let frame = 0, moved = false;
      const move = ev => {
        moved = moved || Math.abs(ev.clientX - x0) > 2;
        const v = snapTo(Math.min(max, Math.max(min, v0 + (ev.clientX - x0) * rate * (ev.shiftKey ? 0.2 : 1))), step);
        inp.value = fmtIn(v);
        cancelAnimationFrame(frame); frame = requestAnimationFrame(() => onSet(v));
      };
      const up = () => { lab.removeEventListener('pointermove', move); lab.removeEventListener('pointerup', up); row.classList.remove('scrub'); if (!moved) inp.focus(); };
      lab.addEventListener('pointermove', move); lab.addEventListener('pointerup', up);
      row.classList.add('scrub');
    });
    const row = h('div', { class: 'ins-row', 'data-path': path }, lab, h('span', { class: 'ins-v' }, inp, unit ? h('span', { class: 'ins-u' }, unit) : null));
    row._set = v => { inp.value = fmtIn(v); inp.classList.remove('invalid'); };
    return row;
  }
  const fmtIn = v => (typeof v === 'number' ? minus(String(+(+v).toPrecision(6))) : String(v));
  const snapTo = (v, st) => (st > 0 ? +(Math.round(v / st) * st).toPrecision(10) : v);

  function paintInspector() {
    shell.select(ui.sel);
    const comp = doc.components.find(c => c.id === ui.sel);
    const sections = [];
    if (comp) {
      const T = COMPONENT_TYPES[comp.type];
      const rows = T.params.map(p => {
        const path = `${comp.id}.${p.key}`, v = comp[p.key];
        if (p.kind === 'number') return numRow(p.label, p.unit, v, p, val => edit(path, val), path);
        if (p.kind === 'choice') {
          const sel = h('select', { class: 'ins-sel', 'aria-label': p.label, onchange: e => { edit(path, e.target.value); paintInspector(); } }, p.options.map(o => h('option', { value: o, selected: o === v }, o)));
          return h('div', { class: 'ins-row', 'data-path': path }, h('label', { class: 'ins-l static' }, p.label), h('span', { class: 'ins-v' }, sel));
        }
        const airfoil = /Airfoil$/.test(p.key);
        const inp = h('input', { class: 'ins-in' + (airfoil ? ' num' : ' txt'), type: 'text', value: v, 'aria-label': p.label, maxlength: airfoil ? 4 : 80, inputmode: airfoil ? 'numeric' : 'text', spellcheck: 'false' });
        inp.addEventListener('change', () => {
          const val = inp.value.trim();
          if (airfoil && !/^\d{4}$/.test(val)) { inp.classList.add('invalid'); toast('Use a NACA 4-digit code, such as 4415', true); return; }
          inp.classList.remove('invalid'); edit(path, val);
        });
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
        return h('div', { class: 'ins-row' + (airfoil ? '' : ' wide'), 'data-path': path }, h('label', { class: 'ins-l static' }, airfoil ? 'NACA ' + lowerFirst(p.label) : p.label), h('span', { class: 'ins-v' }, airfoil ? h('span', { class: 'ins-pre' }, 'NACA') : null, inp));
      });
      const lib = { wing: ['airfoils', 'Airfoils and construction'], battery: ['cells', 'Battery cells'], propulsor: ['motors', 'Motor classes'] }[comp.type];
      sections.push(h('div', { class: 'ins-title' }, h('h2', {}, comp.name), h('p', { class: 'ins-sub' })),
        h('div', { class: 'ins-sec' }, ...rows,
          lib ? h('a', { class: 'ins-row ins-link', href: `#/library/${lib[0]}?v=${doc.id}` }, h('span', { class: 'ins-l static' }, 'Library'), h('span', { class: 'ins-v' }, lib[1], ' ›')) : null),
        h('div', { class: 'ins-sec ins-derived' }));
    }
    sections.push(h('div', { class: 'ins-sec ins-changes' }));
    const cond = h('details', { class: 'ins-sec ins-fold', open: true },
      h('summary', {}, glider ? 'Soaring condition' : 'Flight condition'),
      ...(glider ? SOARING : FLIGHT).map(f => numRow(f.label, f.unit, doc.mission[f.key] ?? 0, f, v => edit('mission.' + f.key, v), 'mission.' + f.key)),
      h('p', { class: 'ins-note', id: 'ds-trim' }));
    const mass = h('details', { class: 'ins-sec ins-fold ins-mass' }, h('summary', {}, 'Mass and balance'), h('div', { class: 'ins-massbox' }));
    insp.replaceChildren(...sections, cond, mass);
    paintDerived(); paintChanges(); paintTrim(); paintMass();
  }
  function focusPath(path) {
    const part = path.split('.')[0];
    if (part !== 'mission' && doc.components.some(c => c.id === part)) { ui.sel = part; paintInspector(); }
    const row = insp.querySelector(`[data-path="${path}"]`);
    if (!row) return;
    row.closest('details')?.setAttribute('open', '');
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1400);
    row.querySelector('input,select')?.focus();
  }
  function paintDerived() {
    const box = insp.querySelector('.ins-derived'), sub = insp.querySelector('.ins-sub');
    const comp = doc.components.find(c => c.id === ui.sel);
    if (!box || !comp) return;
    const out = outputs(), g = out.geometry, m = out.mass, rows = [];
    const subText = [COMPONENT_TYPES[comp.type]?.label];
    if (comp.type === 'wing' && g) {
      subText.push(`NACA ${comp.rootAirfoil}`, `aspect ratio ${fx(g.AR, 1)}`);
      rows.push(['Area', `${fx(g.S, 3)} m²`], ['Tip chord', `${fx(g.ct * 1000, 0)} mm`], ['Mean aerodynamic chord', `${fx(g.mac * 1000, 0)} mm`]);
      const wm = m?.items.find(i => i.derived)?.mass; if (isFinite(wm)) { rows.push(['Mass', `${fx(wm, 2)} kg`]); subText.push(`${fx(wm, 2)} kg`); }
    }
    if (comp.type === 'htail' && g?.ht && out.stability) rows.push(['Tail volume', fx(out.stability.VH, 3)], ['Span', `${fx(g.ht.b, 2)} m`]);
    if (comp.type === 'vtail' && out.stability) rows.push(['Fin volume', fx(out.stability.VV, 4)]);
    if (comp.type === 'battery') rows.push(['Usable energy', fWh(comp.energy * comp.usable)]);
    if (comp.type === 'propulsor' && m) rows.push(['Power loading', `${fx(comp.power / m.total, 0)} W/kg`]);
    if (typeof comp.mass === 'number' && comp.type !== 'wing') subText.push(`${fx(comp.mass, 2)} kg`);
    const L = LINKS[comp.type];
    if (L) rows.push(['Mass', comp.sizing === 'fixed' ? `fixed: the ${L.a} sets the ${L.k === 'specificEnergy' ? 'specific energy' : 'specific power'}` : `follows the ${L.a}, at ${fx(comp[L.k], 0)} ${L.k === 'specificEnergy' ? 'Wh/kg' : 'W/kg'}`]);
    if (sub) sub.textContent = subText.filter(Boolean).join(', ');
    box.hidden = !rows.length;
    box.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'ins-row calc' }, h('span', { class: 'ins-l static' }, k), h('span', { class: 'ins-v' }, h('span', { class: 'num' }, v)))));
  }
  function paintChanges() {
    const box = insp.querySelector('.ins-changes'); if (!box) return;
    if (!last || !last.before || !lastGood || !graph.isCurrent()) { box.hidden = true; return; }
    box.hidden = false;
    const now = lastGood, rows = [];
    for (const k of deltaMetrics()) {
      const a = last.before.m[k], b = now.m[k], info = metricInfo(doc, k), d = b - a;
      if (!isFinite(a) || !isFinite(b)) continue;
      const tiny = Math.abs(d) < Math.max(Math.abs(b) * 1e-4, 10 ** -(info.d + 1));
      const cls = tiny ? 'flat' : info.better === 0 ? 'flat' : (d > 0) === (info.better > 0) ? 'up' : 'down';
      rows.push(h('div', { class: 'ins-delta' }, h('span', { class: 'l' }, info.label.replace(/ \(best\)$/, '').replace(', 1 g', '')), h('span', { class: 'now num' }, fmtV(b, info.unit)),
        h('span', { class: 'by num ' + cls }, tiny ? '±0' : (d > 0 ? '+' : minus('-')) + fmtV(Math.abs(d)))));
    }
    const notes = [];
    for (const [id, st] of Object.entries(now.st)) {
      const was = last.before.st[id]; if (!was || was === st) continue;
      const r = doc.requirements.find(q => q.id === id), name = shortTitle(r?.title || id);
      if (st === 'fail') notes.push(h('div', { class: 'ins-note bad' }, h('b', {}, `${name} now fails ${id}.`)));
      else if (was === 'fail') notes.push(h('div', { class: 'ins-note good' }, h('b', {}, `${name} now meets ${id}.`)));
    }
    const what = last.label === 'Undo' || last.label === 'Redo' ? last.label : `${last.label}, ${fmtV(last.from)} → ${fmtV(last.to)}`;
    box.replaceChildren(h('div', { class: 'ins-h' }, 'Your last edit', h('span', { title: what }, what)), ...rows, ...notes);
  }
  function paintTrim() {
    const n = insp.querySelector('#ds-trim'); if (!n) return;
    const st = graph.outputs('stability'), p = graph.outputs('performance');
    n.textContent = st ? `Trimmed at α ${minus(fx(st.trim.alpha, 1))}°, elevator ${minus(fx(st.trim.de, 1))}°` + (!glider && p ? `; the battery gives ${fW(p.cruise.P)} in cruise.` : '.') : '';
  }
  function paintMass() {
    const box = insp.querySelector('.ins-massbox'); if (!box) return;
    const m = graph.outputs('mass');
    if (!m) { box.replaceChildren(h('p', { class: 'ins-note' }, 'Not computed.')); return; }
    box.replaceChildren(...m.items.slice().sort((a, b) => b.mass - a.mass).map(i => h('div', { class: 'ins-row calc' }, h('span', { class: 'ins-l static' }, i.name), h('span', { class: 'ins-v' }, h('span', { class: 'num' }, `${fx(i.mass, 2)} kg`), h('span', { class: 'ins-u' }, `at ${fx(i.x, 2)} m`)))),
      h('div', { class: 'ins-row calc total' }, h('span', { class: 'ins-l static' }, 'Total'), h('span', { class: 'ins-v' }, h('span', { class: 'num' }, `${fx(m.total, 2)} kg`))),
      h('div', { class: 'ins-row calc' }, h('span', { class: 'ins-l static' }, 'Centre of gravity'), h('span', { class: 'ins-v' }, h('span', { class: 'num' }, `${fx(m.xcg, 3)} m, ${fx(m.h * 100, 1)}% MAC`))));
  }

  // ---------- gauges ----------
  function paintGauges() {
    const o = outputs(), list = o.requirements?.list || [];
    const before = last?.before?.m;
    gauges.replaceChildren(...(GAUGES[doc.class] || GAUGES['fixed-wing']).map(([metric, label, unit, d]) => {
      const v = readMetric(o, metric), reqs = list.filter(r => r.metric === metric && isFinite(r.target));
      const worst = reqs.find(r => r.status === 'fail') || reqs.find(r => r.status === 'marginal') || reqs[0];
      const st = worst ? worst.status : 'none';
      const pts = [v, ...reqs.map(r => r.target)].filter(isFinite);
      let lo = Math.min(...pts), hi = Math.max(...pts);
      const pad = Math.max(0.25 * (hi - lo), 0.14 * Math.max(Math.abs(hi), Math.abs(lo)), 1e-6);
      lo -= pad; hi += pad; if (lo < 0 && Math.min(...pts) >= 0) lo = Math.max(lo, 0);
      const at = x => ((x - lo) / (hi - lo) * 100).toFixed(2) + '%';
      const tape = h('div', { class: 'tape' }, h('span', { class: 'base' }),
        ...reqs.map(r => r.op === '>=' ? h('span', { class: 'bad', style: { left: '0', width: at(r.target) } }) : h('span', { class: 'bad', style: { left: at(r.target), right: '0' } })),
        ...reqs.map(r => h('span', { class: 'req', style: { left: at(r.target) } })),
        isFinite(v) ? h('span', { class: 'val ' + st, style: { left: at(v) } }) : null);
      const dv = before && isFinite(before[metric]) && isFinite(v) ? v - before[metric] : null, info = metricInfo(doc, metric);
      const tiny = dv == null || Math.abs(dv) < 10 ** -(d + 1) * 5;
      const dcls = tiny ? 'flat' : info.better === 0 ? 'flat' : (dv > 0) === (info.better > 0) ? 'up' : 'down';
      const title = reqs.length ? reqs.map(r => `${r.id} ${r.title}: ${r.op === '>=' ? '≥' : '≤'} ${fsig(r.target, 4)} ${r.unit || ''}`).join('\n') : 'No requirement on this number';
      return h('div', { class: 'g', title },
        h('div', { class: 'k' }, label), h('div', { class: 'v' }, h('b', { class: 'num ' + st }, isFinite(v) ? minus(v.toFixed(d)) : '—'), h('u', {}, unit),
          dv == null ? null : h('em', { class: 'num ' + dcls }, tiny ? '±0' : (dv > 0 ? '+' : minus('-')) + Math.abs(dv).toFixed(d))),
        tape);
    }));
  }

  // ---------- canvas ----------
  function paintChrome() {
    zoom.replaceChildren(...LEVELS.map(l => h('button', { type: 'button', class: ui.level === l.id ? 'on' : '', 'aria-current': ui.level === l.id ? 'true' : null,
      onclick: () => { ui.level = l.id; paintChrome(); paintCanvas(); paintDriver(); } }, glider && l.id === 'mission' ? 'Cross-country' : l.label)));
    views.hidden = ui.level !== 'vehicle';
    views.replaceChildren(...[['top', 'Above'], ['3d', '3D']].map(([id, t]) => h('button', { type: 'button', class: ui.view === id ? 'on' : '', 'aria-pressed': ui.view === id ? 'true' : 'false',
      onclick: () => { ui.view = id; paintChrome(); paintCanvas(); } }, t)));
  }
  function ghostDoc() {
    if (ui.preview) { const g = clone(doc); try { applyEdit(g, ui.preview.path, ui.preview.to); return g; } catch { return null; } }
    return last?.ghost || null;
  }
  let lastSize = '';
  function paintCanvas() {
    const out = outputs();
    canvas.classList.toggle('v3d-on', ui.level === 'vehicle' && ui.view === '3d');
    canvas.classList.toggle('pane-on', ui.level !== 'vehicle');
    if (ui.level !== 'vehicle') {
      view3d = null; lastFit = null;
      view.replaceChildren(ui.level === 'mission' ? (glider ? glidePane(out) : missionPane(out)) : ui.level === 'wing' ? wingPane(out) : lab.pane(ui.level, out));
      return;
    }
    const W = view.clientWidth || 900, H = view.clientHeight || 640;
    lastSize = W + 'x' + H;
    const showDriver = !driverEl.hidden && driver.lim;
    const wide = W >= 820, side = showDriver && ui.driverOpen && wide ? Math.min(372, driverEl.offsetWidth + 30) : 0;
    const bottom = showDriver && (!ui.driverOpen || !wide) ? Math.min(H * 0.4, driverEl.offsetHeight + 8) : 0;
    try {
      if (ui.view === '3d') {
        if (view3d) { view3d.update?.(doc, out); }
        view.replaceChildren(); view.classList.add('v3d-wrap');
        view3d = mountView3d(view, doc, out, ui.layers, ui.cam, { reserveRight: 0 });
        lastFit = null;
      } else {
        view3d = null; view.classList.remove('v3d-wrap');
        const v = vehicleView(doc, out, ui.layers, { w: W, h: H }, { reserveLeft: side, reserveTop: W < 1000 ? 80 : 38, reserveBottom: bottom, ghost: ghostDoc(), flow: true, handles: !glider || true, lock });
        lastFit = v.fit;
        view.replaceChildren(v.svg);
      }
    } catch (e) { view.replaceChildren(h('div', { class: 'level-pane' }, h('div', { class: 'placeholder' }, 'Cannot draw this geometry: ' + e.message))); }
  }
  // a narrow canvas folds the driver card to its one-line pill (until it is opened), a wide one unfolds it
  let wasWide = null;
  new ResizeObserver(() => {
    if (!canvas.isConnected) return;
    const wide = canvas.clientWidth >= 820;
    if (wide !== wasWide) { if (wasWide !== null || !wide) { ui.driverOpen = wide; paintDriver(); } wasWide = wide; }
  }).observe(canvas);
  new ResizeObserver(() => {
    if (!canvas.isConnected || ui.level !== 'vehicle') return;
    if ((view.clientWidth + 'x' + view.clientHeight) === lastSize) return;
    if (view3d) { lastSize = view.clientWidth + 'x' + view.clientHeight; view3d.redraw(); return; }
    requestAnimationFrame(paintCanvas);
  }).observe(view);

  // drag the wing tips (span) and the wing root (its position along the fuselage)
  view.addEventListener('pointerdown', e => {
    const hd = e.target.closest?.('[data-handle]'); const w = firstOf(doc, 'wing');
    if (!hd || !lastFit || !w) return;
    e.preventDefault(); view.setPointerCapture(e.pointerId);
    const kind = hd.dataset.handle, P = COMPONENT_TYPES.wing.params.find(p => p.key === (kind === 'span' ? 'span' : 'x'));
    drag = { kind, side: +hd.dataset.side || 1, x0: e.clientX, y0: e.clientY, v0: kind === 'span' ? w.span : w.x, p: P, frame: 0 };
    lock = { ...lastFit }; view.classList.add('dragging');
  });
  view.addEventListener('pointermove', e => {
    if (!drag) return;
    const k = lock.k, P = drag.p;
    let v = drag.kind === 'span' ? drag.v0 + 2 * drag.side * (e.clientX - drag.x0) / k : drag.v0 + (e.clientY - drag.y0) / k;
    v = snapTo(Math.min(P.max, Math.max(P.min, v)), drag.kind === 'span' ? 0.01 : 0.005);
    cancelAnimationFrame(drag.frame);
    drag.frame = requestAnimationFrame(() => { const path = `${firstOf(doc, 'wing').id}.${drag ? (drag.kind === 'span' ? 'span' : 'x') : 'span'}`; if (getPath(doc, path) !== v) { edit(path, v); insp.querySelector(`[data-path="${path}"]`)?._set?.(v); } });
  });
  const endDrag = () => { if (!drag) return; drag = null; lock = null; view.classList.remove('dragging'); paintCanvas(); };
  view.addEventListener('pointerup', endDrag); view.addEventListener('pointercancel', endDrag);
  view.addEventListener('keydown', e => {
    const hd = e.target.closest?.('[data-handle]'), w = firstOf(doc, 'wing'); if (!hd || !w) return;
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!d) return;
    e.preventDefault();
    if (hd.dataset.handle === 'span') edit(w.id + '.span', snapTo(w.span + d * (+hd.dataset.side || 1) * 0.05, 0.01));
    else edit(w.id + '.x', snapTo(w.x + d * 0.01, 0.005));
  });

  // ---------- analyses drawer: the coupling graph and each analysis's fidelity ----------
  function paintDrawer() {
    drawer.hidden = !ui.drawer;
    if (!ui.drawer) return;
    const opt = (node, levels) => h('div', { class: 'sh-seg' }, levels.map(l => h('button', { type: 'button', class: graph.nodes.get(node).fidelity.value === l.id ? 'on' : '', title: l.note,
      onclick: () => { graph.setFidelity(node, l.id); paintDrawer(); run(); } }, l.label)));
    const rows = [['Aerodynamics', 'aero', AERO_LEVELS], ['Sections', 'sections', SECTION_LEVELS], ['Structure', 'mass', STRUCTURE_LEVELS]];
    if (graph.nodes.get('hover')) rows.push(['Hover', 'hover', HOVER_LEVELS]);
    const notes = rows.filter(([, id]) => graph.nodes.get(id)?.fidelity).map(([t, id, L]) => `${t}: ${L.find(l => l.id === graph.nodes.get(id).fidelity.value)?.note}.`);
    drawer.replaceChildren(
      h('div', { class: 'dr-head' }, h('h3', {}, 'Analyses'), h('button', { class: 'ds-x', type: 'button', 'aria-label': 'Close', onclick: () => { ui.drawer = false; paintDrawer(); } }, '×')),
      h('p', { class: 'ins-note' }, 'Each box is one analysis. An edit reruns only the boxes it reaches, in order.'),
      h('div', { class: 'dr-graph' }, graphSvg(graph)),
      h('div', { class: 'ins-h' }, 'Fidelity'),
      ...rows.filter(([, id]) => graph.nodes.get(id)?.fidelity).map(([t, id, L]) => h('div', { class: 'dr-fid' }, h('span', {}, t), opt(id, L))),
      h('p', { class: 'ins-note' }, notes.join(' ')));
  }

  // ---------- the other zoom levels ----------
  function powerCurve(p, w, hgt) {
    const xs = p.curve.map(c => c.V), top = Math.max(...p.curve.map(c => c.Pav).filter(isFinite), p.Pend * 1.5) * 1.12;
    return chart({
      w, h: hgt, x: [Math.min(...xs), Math.max(...xs)], y: [0, top], xLabel: 'True airspeed (m/s)', yLabel: 'Power (W)', label: 'Power required against airspeed',
      series: [{ pts: p.curve.map(c => [c.V, c.Pel]), cls: 's-accent' }, { pts: p.curve.map(c => [c.V, c.Preq]), cls: 's-muted' }, { pts: p.curve.map(c => [c.V, c.Pav]), cls: 's-good' }],
      legend: [{ label: 'Battery power', cls: 's-accent' }, { label: 'Aerodynamic power required', cls: 's-muted' }, { label: 'Shaft power available', cls: 's-good' }],
      marks: [{ x: p.Vs, label: `Stall ${fx(p.Vs, 1)} m/s`, cls: 's-warn', color: 'var(--text-3)' }, { x: p.Vend, label: `Best endurance ${fx(p.Vend, 1)}`, cls: 's-warn', row: 1, color: 'var(--text-2)' }, { x: p.Vrange, label: `Best range ${fx(p.Vrange, 1)}`, cls: 's-warn', row: 2, color: 'var(--text-2)' }, { x: p.cruise.V, label: `Cruise ${fx(p.cruise.V, 1)}`, cls: 's-hl', row: 3, color: 'var(--hl)' }],
      points: [{ x: p.cruise.V, y: p.cruise.P, color: 'var(--hl)' }],
    });
  }
  function polarChart(gl, w, hgt) {
    const xs = gl.curve.map(c => c.V), xmax = Math.max(...xs), Wc = gl.Wc, x = gl.xc;
    const ymin = -Math.min(Math.max(...gl.curve.map(c => c.sink)), gl.minSink * 6);
    return chart({ w, h: hgt, x: [0, xmax], y: [ymin, Wc * 1.15], xLabel: 'Airspeed (m/s)', yLabel: 'Vertical speed (m/s)', label: 'Glide polar and speed to fly',
      series: [{ pts: gl.curve.map(c => [c.V, -c.sink]), cls: 's-accent' }, { pts: [[0, Wc], [x.V, -x.sink], [Math.min(xmax, x.V * 1.25), -x.sink - (x.sink + Wc) / x.V * x.V * 0.25]], cls: 's-hl' }, { pts: [[0, 0], [xmax, 0]], cls: 's-muted' }],
      legend: [{ label: 'Sink', cls: 's-accent' }, { label: `MacCready ${fx(Wc, 1)} m/s`, cls: 's-hl' }],
      marks: [{ x: gl.Vs, label: `Stall ${fx(gl.Vs, 1)}`, cls: 's-warn' }, { x: gl.Vms, label: `Min sink ${fx(gl.Vms, 1)}`, cls: 's-warn', row: 1 }, { x: gl.Vmd, label: `Best glide ${fx(gl.Vmd, 1)}`, cls: 's-warn', row: 2 }, { x: x.V, label: `Speed to fly ${fx(x.V, 1)}`, cls: 's-hl', row: 3, color: 'var(--hl)' }],
      points: [{ x: x.V, y: -x.sink, color: 'var(--hl)' }, { x: 0, y: Wc, color: 'var(--hl)' }] });
  }
  const kv = (k, v) => h('div', {}, h('span', {}, k), h('b', {}, v));
  const plotCard = (title, el) => h('div', { class: 'plot-card' }, h('h4', {}, title), el);
  const notComputed = what => h('div', { class: 'level-pane' }, h('div', { class: 'placeholder' }, `${what} is not computed. Open the analyses from the status in the top bar to see why.`));
  function glidePane(out) {
    const gl = out.glide, ae = out.aero;
    if (!gl) return notComputed('The glide polar');
    return h('div', { class: 'level-pane' },
      h('h3', {}, 'Glide polar and speed to fly'),
      h('p', { class: 'note' }, `At ${fx(out.mass?.total, 0)} kg. The speed to fly is where the line from the thermal climb (${fx(gl.Wc, 1)} m/s) touches the polar.`),
      plotCard('Glide polar', polarChart(gl, 900, 340)),
      h('div', { class: 'kv' },
        kv('Best glide ratio', `${fx(gl.LDmax, 1)} at ${fx(gl.Vmd * 3.6, 0)} km/h`), kv('Minimum sink', `${fx(gl.minSink, 2)} m/s at ${fx(gl.Vms * 3.6, 0)} km/h`), kv('Stall, 1 g', `${fx(gl.Vs * 3.6, 0)} km/h`), kv('Wing loading', `${fx(gl.wingLoading, 1)} kg/m²`),
        kv('Cross-country speed', `${fx(gl.xcSpeed, 1)} km/h`), kv('Speed to fly', `${fx(gl.xc.V * 3.6, 0)} km/h`), kv('Zero-lift drag CD0', fx(ae?.CD0, 4)), kv('Oswald e', fx(ae?.e, 3))),
      h('a', { class: 'btn small', href: `#/v/${doc.id}/mission` }, 'Open the cross-country tables ›'));
  }
  function missionPane(out) {
    const p = out.performance, atm = out.atmosphere, m = out.mission;
    if (!p) return notComputed('Performance');
    return h('div', { class: 'level-pane' },
      h('h3', {}, evtol ? 'Wing-borne flight' : 'Power and endurance'),
      h('p', { class: 'note' }, 'At the flight condition. Best endurance is the speed of least battery power, best range the speed of most distance per joule, both above 1.2 × stall.'),
      plotCard('Power against airspeed', powerCurve(p, 900, 340)),
      h('div', { class: 'kv' },
        kv('Endurance, best', `${fx(p.endurance, 0)} min at ${fx(p.Vend, 1)} m/s`), kv('Range, best', `${fx(p.range, 0)} km at ${fx(p.Vrange, 1)} m/s`),
        kv('Cruise endurance', `${fx(p.cruise.endurance, 0)} min`), kv('Cruise range', `${fx(p.cruise.range, 0)} km`),
        kv('Cruise lift-to-drag', fx(p.cruise.LD, 1)), kv('Best lift-to-drag', fx(p.LDmax, 1)), kv('Best climb', `${fx(p.RoC, 2)} m/s at ${fx(p.Vy, 1)} m/s`), kv('Top speed', `${fx(p.Vmax, 1)} m/s`),
        kv('Usable energy', fWh(p.E)), atm ? kv('Air density', `${fx(atm.cruise.rho, 4)} kg/m³`) : null,
        m ? kv('Mission energy left', isFinite(m.margin) ? `${fx(m.margin, 1)}% after the reserve` : 'cannot be flown') : null),
      h('a', { class: 'btn small', href: `#/v/${doc.id}/mission` }, 'Plan the mission ›'));
  }
  function wingPane(out) {
    const g = out.geometry, ae = out.aero, st = out.stability;
    if (!g || !ae || !st) return notComputed('The wing');
    const strips = ae.spanLoad(st.CLtrim), stripsMax = ae.spanLoad(ae.CLmax);
    const sec = out.sections || g, clmax = Math.min(sec.root.clmax, sec.tip.clmax);
    const cl = chart({ w: 900, h: 250, x: [0, 1], y: [0, Math.max(clmax, ...stripsMax.map(p => p.cl)) * 1.1], xLabel: 'Span station η = 2y/b', yLabel: 'Local cℓ', label: 'Local lift coefficient along the span',
      series: [{ pts: strips.map(p => [p.eta, p.cl]), cls: 's-accent' }, { pts: stripsMax.map(p => [p.eta, p.cl]), cls: 's-hl' }, { pts: [[0, clmax], [1, clmax]], cls: 's-warn' }],
      legend: [{ label: `Cruise trim, CL ${fx(st.CLtrim, 2)}`, cls: 's-accent' }, { label: `At CL,max ${fx(ae.CLmax, 2)}`, cls: 's-hl' }, { label: `Section cℓ,max ${fx(clmax, 2)}`, cls: 's-warn' }],
      marks: ae.stall?.firstStall ? [{ x: ae.stall.firstStall.eta, label: `Stall starts at η ${fx(ae.stall.firstStall.eta, 2)}`, cls: 's-hl', color: 'var(--hl)' }] : [] });
    return h('div', { class: 'level-pane' },
      h('h3', {}, `The wing, by ${ae.method.toLowerCase()}${ae.stall ? ' with nonlinear stall strips' : ''}`),
      h('p', { class: 'note' }, 'Where the orange line first reaches the amber one is where a linear model expects the stall to start.'),
      plotCard('Local lift coefficient along the span', cl),
      h('div', { class: 'kv' },
        kv('Area', `${fx(g.S, 3)} m²`), kv('Span', `${fx(g.span, 2)} m`), kv('Aspect ratio', fx(g.AR, 2)), kv('Mean aerodynamic chord', `${fx(g.mac, 3)} m`),
        kv('Lift slope CLα', `${fx(ae.CLa, 3)} /rad`), kv('Zero-lift angle', `${minus(fx(ae.alphaL0, 2))}°`), kv('Span efficiency', fx(ae.eInv, 3)), kv('Oswald e', fx(ae.e, 3)),
        kv('Aerodynamic centre', `${fx(ae.xac * 100, 1)}% MAC`), kv('Cm,ac', minus(fx(ae.Cm0, 3))), kv('CL,max', `${fx(ae.CLmax, 3)} (${ae.clSource})`), kv('Reynolds number', `${fx(ae.Re / 1e6, 2)} million`)),
      h('h3', {}, `Zero-lift drag CD0 ${fx(ae.CD0, 4)}, part by part`), h('div', { class: 'kv' }, ae.drag.map(d => kv(d.name, `${fx(d.CD * 1e4, 1)} counts`))),
      structurePane(out));
  }
  function structurePane(out) {
    const st = out.mass?.structure, w = firstOf(doc, 'wing');
    if (!st || st.level !== 'beam') return h('p', { class: 'note' }, `Wing mass is its areal mass times its area (${fx(w?.arealMass, 2)} kg/m²). Choose the beam structure in the analyses to size the spar for bending and shear.`);
    const b = st.beam, pts = b.stations;
    const mom = chart({ w: 900, h: 230, x: [0, 1], y: [0, b.rootMoment / 1000 * 1.08], xLabel: 'Span station η = 2y/b', yLabel: 'Bending moment (kN·m)', label: 'Bending moment along the span at the ultimate load',
      series: [{ pts: pts.map(p => [p.eta, p.M / 1000]), cls: 's-accent' }, { pts: pts.map(p => [p.eta, p.A * 1e6 / (b.rootCap * 1e6) * b.rootMoment / 1000]), cls: 's-hl' }],
      legend: [{ label: 'Bending moment', cls: 's-accent' }, { label: 'Spar cap area, scaled to the root', cls: 's-hl' }] });
    return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
      h('h3', {}, `Wing structure: ${fx(st.mass, st.mass > 50 ? 1 : 2)} kg`),
      h('p', { class: 'note' }, `Elliptic lift at ${fx(b.nUlt, 2)} g ultimate (1.5 × the limit load factor ${fx(w.loadFactor, 1)} g), on an I-beam spar in ${b.material}.`),
      plotCard('Bending moment and spar caps along the span', mom),
      h('div', { class: 'kv' },
        kv('Root bending moment', `${fx(b.rootMoment / 1000, 2)} kN·m`), kv('Root shear', `${fx(b.rootShear / 1000, 2)} kN`), kv('Spar depth at the root', `${fx(b.rootDepth * 1000, 0)} mm`), kv('Cap area at the root', `${fx(b.rootCap * 1e6, 0)} mm²`),
        kv('Spar caps', `${fx(b.caps, 2)} kg`), kv('Shear web', `${fx(b.web, 2)} kg`), kv('Skin, ribs and controls', `${fx(b.skin, 2)} kg`), kv('Equivalent areal mass', `${fx(st.mass / out.geometry.S, 2)} kg/m²`)));
  }

  // ---------- start ----------
  paintUndo(); paintChrome(); paintInspector(); paintDrawer(); paintDriver();
  status.follow(graph);
  run();
  if (wanted?.path) requestAnimationFrame(() => focusPath(wanted.path));
  window.__works = { doc, graph, edit, undo: () => step(undo, redo) };     // handy for the console and the browser checks
}
