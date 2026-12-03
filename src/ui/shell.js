// The Works shell: one sidebar, one top bar with the vehicle's modes, and a main area each page fills.
//
//   frame(root, { doc, mode, sub, status, actions, onPart, selected })  → { main, top, setReqs, setParts, select }
//
// Every vehicle page (Design, Mission, Explore, Fly, Report, Requirements, Compare) draws inside it, so moving
// between them never changes app. The hangar and the libraries use it without a vehicle.
import { h, icon, brandMark, themeButton, fx, fWh, toast } from './dom.js';
import { VEHICLE_CLASSES } from '../model/vehicle.js';
import { allVehicles, saveVehicle, downloadVehicle, pickVehicleFile, resetVehicle, isModified } from '../model/store.js';
import { seeds } from '../model/seeds.js';
import { snapshots } from '../model/compare.js';
import { CouplingGraph } from '../engine/graph.js';
import { analysisNodes, hasGraph } from '../analyses/classes.js';
import { tradeVariables } from '../analyses/trade.js';
import { flies } from '../analyses/pilot.js';
import { graphSummary } from './graphView.js';
import { sketch } from './sketches.js';

export const live = v => !!VEHICLE_CLASSES[v?.class]?.implemented;
const wingBorne = doc => doc.class === 'fixed-wing' || doc.class === 'rotorcraft';
export const hasSizing = doc => wingBorne(doc);

// The modes a vehicle offers, in order
export function modesFor(doc) {
  const id = doc.id, m = [{ id: 'design', label: 'Design', href: `#/v/${id}` }];
  if (wingBorne(doc)) m.push({ id: 'mission', label: 'Mission', href: `#/v/${id}/mission` });
  if (doc.class === 'sailplane') m.push({ id: 'mission', label: 'Cross-country', href: `#/v/${id}/mission` });
  if (doc.class === 'launch-vehicle') m.push({ id: 'mission', label: 'Orbit', href: `#/v/${id}/orbit` });
  m.push({ id: 'explore', label: 'Explore', href: `#/v/${id}/${hasSizing(doc) ? 'explore' : 'trade'}` });
  if (flies(doc)) m.push({ id: 'fly', label: 'Fly', href: `#/v/${id}/fly` });
  m.push({ id: 'report', label: 'Report', href: `#/v/${id}/report` });
  return m;
}

// Explore's own tabs
export function exploreTabs(doc) {
  const id = doc.id, t = [];
  if (hasSizing(doc)) t.push({ id: 'sizing', label: 'Sizing chart', href: `#/v/${id}/explore` });
  t.push({ id: 'trade', label: 'Sweep', href: `#/v/${id}/trade` }, { id: 'map', label: 'Map', href: `#/v/${id}/map` },
    { id: 'sens', label: 'Sensitivity', href: `#/v/${id}/sensitivity` }, { id: 'optimize', label: 'Optimise', href: `#/v/${id}/optimize` });
  return t;
}
export function subnav(tabs, active, ...right) {
  return h('nav', { class: 'sh-subnav', 'aria-label': 'Views' },
    h('div', { class: 'sh-seg' }, tabs.map(t => h('a', { class: t.id === active ? 'on' : '', href: t.href, 'aria-current': t.id === active ? 'page' : null }, t.label))),
    h('span', { class: 'grow' }), ...right);
}

// The requirement summary of a vehicle, from one coupled run (used where a page has no graph of its own)
export function liveSummary(doc) {
  try {
    if (!hasGraph(doc)) return null;
    const g = new CouplingGraph(analysisNodes(doc));
    g.runSync(doc);
    const o = {}; for (const id of g.order) o[id] = g.outputs(id);
    return { rq: o.requirements, out: o };
  } catch { return null; }
}

// One short value per part, for the sidebar
export function partValue(c, out = {}) {
  const g = out.geometry;
  switch (c.type) {
    case 'wing': return `${fx(g ? g.span : c.span, 2)} m`;
    case 'fuselage': return `${fx(c.length, 2)} m`;
    case 'battery': return fWh(c.energy);
    case 'rotor': return `${c.count} × ⌀${fx(2 * c.radius, 1)} m`;
    case 'propulsor': return c.power >= 1e4 ? `${fx(c.power / 1000, 0)} kW` : `${fx(c.power / 1000, 1)} kW`;
    case 'htail': case 'vtail': return `${fx(c.area, 2)} m²`;
    case 'stage': return `${fx((c.dry + c.propellant) / 1000, 1)} t`;
    case 'rocketEngine': return `${c.count} × ${fx((c.thrustVac || c.thrustSL) / 1000, 0)} kN`;
    default: return typeof c.mass === 'number' ? `${fx(c.mass, c.mass >= 100 ? 0 : 1)} kg` : '';
  }
}

// Remember a part to open (and a value to focus) when the Design mode next draws
const SEL_KEY = id => 'works-sel:' + id;
export function wantPart(docId, part, path = null) { try { sessionStorage.setItem(SEL_KEY(docId), JSON.stringify({ part, path })); } catch { } }
export function takeWanted(docId) {
  try { const v = JSON.parse(sessionStorage.getItem(SEL_KEY(docId)) || 'null'); sessionStorage.removeItem(SEL_KEY(docId)); return v; } catch { return null; }
}

// A status pill that follows a coupling graph
export function statusPill() {
  const el = h('a', { class: 'sh-status', href: '#', title: 'The coupled analyses' }, h('i'), h('span'));
  el.follow = graph => {
    const sm = graphSummary(graph), [dot, txt] = el.children;
    el.dataset.state = sm.cls || 'run';
    txt.textContent = sm.cls === 'good' ? 'Up to date ' : sm.text;
    if (sm.cls === 'good') txt.append(h('span', { class: 'num' }, sm.text.replace('current · ', '')));
    dot.className = sm.cls || 'run';
  };
  el.addEventListener('click', e => { e.preventDefault(); el.onopen?.(); });
  return el;
}

const reroute = () => dispatchEvent(new HashChangeEvent('hashchange'));

async function loadFile(doc) {
  try {
    const d = await pickVehicleFile();
    if (!live(d)) throw new Error(`${d.name} is a ${VEHICLE_CLASSES[d.class]?.label || d.class} vehicle, which this build does not analyse yet`);
    if (doc && d.id !== doc.id && !confirm(`The file holds "${d.name}". Open it as its own vehicle?`)) return;
    saveVehicle(d);
    if (!doc || d.id !== doc.id) { location.hash = '#/v/' + d.id; return; }
    reroute(); toast(`Loaded ${d.name}, rev ${d.revision}`);
  } catch (e) { if (e.message !== 'No file chosen') toast(e.message, true); }
}

// ---------- the frame ----------
const SHORT = { 'fixed-wing': 'Fixed-wing', rotorcraft: 'eVTOL', sailplane: 'Sailplane', 'launch-vehicle': 'Launcher' };
export function frame(root, { doc = null, mode = null, status = null, actions = [], onPart = null, onPath = null, selected = null, page = null } = {}) {
  setPaletteContext({ doc, onPart, onPath });
  const side = h('aside', { class: 'sh-side', 'aria-label': doc ? `${doc.name}` : 'Hangar' });
  const main = h('main', { class: 'sh-main' + (page ? ' sh-' + page : '') });
  const top = h('header', { class: 'sh-top' });
  const app = h('div', { class: 'sh' }, side, top, main);
  root.replaceChildren(app);
  document.body.classList.toggle('sh-on', true);

  let sel = selected, outs = {}, rq = null;
  const parts = h('div', { class: 'sh-list' }), reqs = h('div', { class: 'sh-list' }), partsHead = h('span', { class: 'num' });
  const reqHead = h('span', { class: 'num' });

  // ----- top bar -----
  const find = h('button', { class: 'sh-find', type: 'button', onclick: () => openPalette(doc, { onPart, onPath }) },
    icon('search'), h('span', {}, doc ? 'Find a part, value or action' : 'Find a vehicle or action'), h('kbd', {}, navigator.platform?.startsWith('Mac') ? '⌘K' : 'Ctrl K'));
  const modes = doc ? modesFor(doc) : [];
  top.append(
    doc ? h('nav', { class: 'sh-modes', 'aria-label': 'Modes' }, modes.map(m => h('a', { class: 'sh-mode' + (m.id === mode ? ' on' : ''), href: m.href, 'aria-current': m.id === mode ? 'page' : null }, m.label)))
      : h('div', { class: 'sh-title' }, page === 'library' ? 'Libraries' : 'Hangar'),
    h('span', { class: 'grow' }), ...actions.filter(Boolean), find, ...(status ? [status] : []));

  // ----- sidebar -----
  const brandRow = h('a', { class: 'sh-brand', href: '#/', title: 'The hangar' }, brandMark(), h('span', {}, 'Pteronautics', h('i', {}, 'Works')));
  if (doc) {
    const fleet = allVehicles().filter(live).filter(v => v.id !== doc.id);
    const craft = h('details', { class: 'sh-craft' },
      h('summary', {}, h('div', { class: 'sh-sketch' }, sketch(doc)),
        h('div', { class: 'sh-craft-nm' }, h('b', {}, doc.name), h('em', {}, `rev ${doc.revision}`), h('span', { class: 'chev', 'aria-hidden': 'true' }, '⌄')),
        h('div', { class: 'sh-craft-role' }, doc.role || VEHICLE_CLASSES[doc.class]?.label)),
      h('div', { class: 'sh-menu' }, h('div', { class: 'sh-menu-h' }, 'Switch vehicle'),
        fleet.map(v => h('a', { href: '#/v/' + v.id }, h('span', {}, v.name), h('small', {}, v.role || ''))),
        h('a', { href: '#/' }, h('span', {}, 'All vehicles'), h('small', {}, 'the hangar'))));
    side.append(brandRow, craft,
      h('div', { class: 'sh-scroll' },
        h('div', { class: 'sh-head' }, doc.class === 'launch-vehicle' ? 'Stack, top down' : 'Parts', partsHead), parts,
        h('a', { class: 'sh-head sh-head-link', href: `#/v/${doc.id}/requirements` }, 'Requirements', reqHead), reqs,
        h('div', { class: 'sh-head' }, 'More'),
        h('div', { class: 'sh-list' },
          h('a', { class: 'sh-row' + (page === 'compare' ? ' on' : ''), href: `#/v/${doc.id}/compare` }, h('span', { class: 'l' }, 'Snapshots and compare'), h('span', { class: 'v' }, String(snapshots(doc.id).length))),
          h('a', { class: 'sh-row' + (page === 'requirements' ? ' on' : ''), href: `#/v/${doc.id}/requirements` }, h('span', { class: 'l' }, 'Requirement history')),
          h('a', { class: 'sh-row', href: `#/library/airfoils?v=${doc.id}` }, h('span', { class: 'l' }, 'Part libraries')))),
      footer(doc));
  } else {
    const fleet = allVehicles().filter(live);
    side.append(brandRow, h('div', { class: 'sh-scroll' },
      h('div', { class: 'sh-head' }, 'Vehicles', h('span', { class: 'num' }, String(fleet.length))),
      h('div', { class: 'sh-list' }, fleet.map(v => h('a', { class: 'sh-row', href: '#/v/' + v.id }, h('span', { class: 'l' }, v.name), h('span', { class: 'v' }, SHORT[v.class] || '')))),
      h('div', { class: 'sh-head' }, 'Libraries'),
      h('div', { class: 'sh-list' }, [['airfoils', 'Airfoils'], ['motors', 'Motors'], ['cells', 'Battery cells'], ['materials', 'Wing construction']].map(([id, l]) =>
        h('a', { class: 'sh-row' + (page === 'library' && location.hash.includes(id) ? ' on' : ''), href: `#/library/${id}` }, h('span', { class: 'l' }, l))))),
    footer(null));
  }

  function paintParts() {
    if (!doc) return;
    const comps = doc.class === 'launch-vehicle' ? doc.components.slice().sort((a, b) => (a.x ?? 0) - (b.x ?? 0)) : doc.components;
    const pick = id => e => {
      if (onPart) { e.preventDefault(); onPart(id); select(id); }
      else wantPart(doc.id, id);
    };
    parts.replaceChildren(...comps.map(c => h('a', { class: 'sh-row' + (sel === c.id ? ' on' : '') + (c.type === 'rocketEngine' ? ' sub' : ''), href: '#/v/' + doc.id, onclick: pick(c.id) },
      h('span', { class: 'l' }, c.name), h('span', { class: 'v' }, partValue(c, outs)))));
    const m = outs.mass?.total ?? outs.stack?.liftoff;
    partsHead.textContent = m ? (m >= 1000 ? `${fx(m / 1000, 1)} t` : `${fx(m, 2)} kg`) : '';
  }
  function paintReqs() {
    if (!doc) return;
    if (!rq) { reqs.replaceChildren(h('div', { class: 'sh-row dim' }, h('span', { class: 'l' }, 'Not computed'))); reqHead.textContent = ''; return; }
    reqHead.textContent = `${rq.met} of ${rq.total} met`;
    const open = rq.list.filter(r => r.status !== 'met').sort((a, b) => (a.margin ?? 0) - (b.margin ?? 0)).slice(0, 4);
    const fmt = (v, r) => (typeof v === 'number' && isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(0) : +v.toPrecision(3)) : '—');
    reqs.replaceChildren(...open.map(r => h('a', { class: 'sh-row', href: `#/v/${doc.id}/requirements`, title: `${r.id} ${r.title}` },
      h('span', { class: 'flag ' + r.status }), h('span', { class: 'l' }, r.title.replace(/,.*$/, '').replace(/ at .*$/, '')),
      h('span', { class: 'v ' + r.status }, `${fmt(r.value, r)} / ${fmt(r.target, r)}`))),
    h('a', { class: 'sh-row', href: `#/v/${doc.id}/requirements` }, h('span', { class: 'flag met' }), h('span', { class: 'l dim' }, open.length ? `${rq.met} more met` : `All ${rq.total} met`)));
  }
  function select(id) { sel = id; paintParts(); }

  if (doc) {
    // a first summary so the sidebar is never empty; pages with a graph keep it current
    queueMicrotask(() => { if (rq || !side.isConnected) return; const s = liveSummary(doc); if (s && !rq) { rq = s.rq; outs = s.out; paintParts(); paintReqs(); } });
    paintParts(); paintReqs();
  }
  return {
    main, top, side,
    setReqs(r) { rq = r || rq; paintReqs(); },
    setParts(o) { outs = o || outs; paintParts(); },
    follow(graph) { const o = {}; for (const id of graph.order) o[id] = graph.outputs(id); outs = o; rq = o.requirements || rq; paintParts(); paintReqs(); },
    select,
  };
}

function footer(doc) {
  const isSeed = doc && seeds().some(v => v.id === doc.id);
  const file = h('details', { class: 'sh-file' },
    h('summary', {}, icon('doc'), 'File'),
    h('div', { class: 'sh-menu up' },
      doc ? h('button', { type: 'button', onclick: () => downloadVehicle(doc) }, icon('download'), 'Save as .json') : null,
      h('button', { type: 'button', onclick: () => loadFile(doc) }, icon('upload'), doc ? 'Open a .json file' : 'Import a vehicle'),
      isSeed ? h('button', { type: 'button', disabled: !isModified(doc.id), onclick: () => { if (confirm(`Discard your edits to ${doc.name} and go back to the seeded design?`)) { resetVehicle(doc.id); reroute(); toast('Back to the seeded design'); } } }, icon('reset'), 'Reset to the seed') : null));
  return h('div', { class: 'sh-foot' }, file, themeButton('sh-foot-btn'));
}

// ---------- ⌘K palette ----------
let paletteCtx = null;
addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && document.body.classList.contains('sh-on')) {
    e.preventDefault();
    if (document.querySelector('.pal')) closePalette(); else openPalette(paletteCtx?.doc ?? null, paletteCtx || {});
  }
});
function closePalette() { document.querySelector('.pal')?.remove(); }
export function setPaletteContext(ctx) { paletteCtx = ctx; }

function commands(doc, { onPart, onPath } = {}) {
  const go = href => () => { location.hash = href; };
  const out = [];
  if (doc) {
    for (const m of modesFor(doc)) out.push({ t: m.label, s: 'Mode', run: go(m.href.slice(1)) });
    if (hasSizing(doc)) out.push({ t: 'Sizing chart', s: 'Explore', run: go(`/v/${doc.id}/explore`) });
    out.push({ t: 'Sweep one value', s: 'Explore', run: go(`/v/${doc.id}/trade`) }, { t: 'Map two values', s: 'Explore', run: go(`/v/${doc.id}/map`) },
      { t: 'Sensitivity', s: 'Explore', run: go(`/v/${doc.id}/sensitivity`) }, { t: 'Optimise', s: 'Explore', run: go(`/v/${doc.id}/optimize`) },
      { t: 'Requirements', s: 'Page', run: go(`/v/${doc.id}/requirements`) }, { t: 'Snapshots and compare', s: 'Page', run: go(`/v/${doc.id}/compare`) });
    for (const c of doc.components) out.push({ t: c.name, s: 'Part', run: () => { if (onPart) onPart(c.id); else { wantPart(doc.id, c.id); location.hash = '#/v/' + doc.id; } } });
    try {
      for (const v of tradeVariables(doc)) out.push({ t: `${v.group}: ${v.label}`, s: `${+(+v.value).toPrecision(4)} ${v.unit}`.trim(), run: () => {
        const part = v.path.split('.')[0];
        if (onPath) onPath(v.path); else { wantPart(doc.id, part === 'mission' ? null : part, v.path); location.hash = '#/v/' + doc.id; }
      } });
    } catch { }
    out.push({ t: 'Save as .json', s: 'File', run: () => downloadVehicle(doc) });
  }
  for (const v of allVehicles().filter(live)) if (!doc || v.id !== doc.id) out.push({ t: v.name, s: 'Open vehicle', run: go('/v/' + v.id) });
  out.push({ t: 'Hangar', s: 'Page', run: go('/') }, { t: 'Airfoil library', s: 'Library', run: go('/library/airfoils' + (doc ? '?v=' + doc.id : '')) },
    { t: 'Motor library', s: 'Library', run: go('/library/motors' + (doc ? '?v=' + doc.id : '')) }, { t: 'Battery cell library', s: 'Library', run: go('/library/cells' + (doc ? '?v=' + doc.id : '')) },
    { t: 'Switch theme', s: 'View', run: () => document.querySelector('.sh-foot-btn')?.click() });
  return out;
}

export function openPalette(doc, ctx = {}) {
  closePalette();
  const all = commands(doc, ctx);
  const input = h('input', { type: 'text', placeholder: doc ? 'Find a part, a value or an action' : 'Find a vehicle or an action', 'aria-label': 'Search' });
  const list = h('div', { class: 'pal-list', role: 'listbox' });
  let hits = [], at = 0;
  const score = (c, q) => {
    if (!q) return 1;
    const t = (c.t + ' ' + c.s).toLowerCase();
    let sc = 0;
    for (const w of q.split(/\s+/)) { const i = t.indexOf(w); if (i < 0) return 0; sc += i === 0 ? 3 : t[i - 1] === ' ' ? 2 : 1; }
    return sc;
  };
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    hits = all.map(c => [c, score(c, q)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 40).map(x => x[0]);
    at = Math.min(at, Math.max(0, hits.length - 1));
    list.replaceChildren(...hits.map((c, i) => h('button', { type: 'button', class: 'pal-item' + (i === at ? ' on' : ''), role: 'option', onclick: () => { closePalette(); c.run(); }, onmousemove: () => { if (at !== i) { at = i; paint(); } } },
      h('span', {}, c.t), h('small', {}, c.s))));
    if (!hits.length) list.replaceChildren(h('div', { class: 'pal-empty' }, 'Nothing matches. Try a part name, such as "wing", or an action, such as "trade".'));
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { at = 0; paint(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { at = Math.min(hits.length - 1, at + 1); paint(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { at = Math.max(0, at - 1); paint(); e.preventDefault(); }
    else if (e.key === 'Enter' && hits[at]) { closePalette(); hits[at].run(); }
    else if (e.key === 'Escape') closePalette();
  });
  const box = h('div', { class: 'pal', onclick: e => { if (e.target === box) closePalette(); } }, h('div', { class: 'pal-box', role: 'dialog', 'aria-label': 'Find' }, h('div', { class: 'pal-in' }, icon('search'), input), list));
  document.body.append(box);
  paint(); input.focus();
}
