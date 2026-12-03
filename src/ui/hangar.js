// The hangar: every vehicle this build analyses, each on its own drafting table, with the numbers that describe it
// and the requirement that limits it. Concept classes (no analyses yet) stay out until they have them.
import { h, icon, ago, fx, toast } from './dom.js';
import { VEHICLE_CLASSES, clone } from '../model/vehicle.js';
import { allVehicles, saveVehicle, pickVehicleFile, uniqueId, loadVehicle } from '../model/store.js';
import { kestrel } from '../model/seeds.js';
import { limiting } from '../analyses/drivers.js';
import { readMetric } from '../analyses/requirements.js';
import { sketch } from './sketches.js';
import { frame, liveSummary, live } from './shell.js';

// which vehicles open a workspace in this build
export const opensWorkspace = v => (VEHICLE_CLASSES[v.class]?.implemented) || v.preview;

const CLASS = { 'fixed-wing': 'Fixed-wing', rotorcraft: 'eVTOL', sailplane: 'Sailplane', 'launch-vehicle': 'Launch vehicle' };
// three figures per class: [metric, label, unit, digits]
const FIGS = {
  'fixed-wing': [['geometry.span', 'Span', 'm', 2], ['mass.total', 'Mass', 'kg', 1], ['performance.endurance', 'Endurance', 'min', 0]],
  rotorcraft: [['geometry.span', 'Span', 'm', 1], ['mass.total', 'Mass', 'kg', 0], ['hover.kW', 'Hover power', 'kW', 0]],
  sailplane: [['geometry.span', 'Span', 'm', 1], ['glide.LDmax', 'Best glide', '', 1], ['mass.total', 'Mass', 'kg', 0]],
  'launch-vehicle': [['stack.liftoff', 'Liftoff', 't', 1, 1e-3], ['orbit.payloadCapacity', 'To orbit', 'kg', 0], ['stack.TW', 'Liftoff T/W', '', 2]],
};

function tile(v) {
  const sm = liveSummary(v), rq = sm?.rq, o = sm?.out || {};
  const lim = rq ? limiting(rq.list) : null;
  const figs = (FIGS[v.class] || []).map(([m, l, u, d, k = 1]) => {
    const x = readMetric(o, m);
    return h('div', { class: 'hg-fig' }, h('span', {}, l), h('b', { class: 'num' }, isFinite(x) ? (x * k).toFixed(d) : '—', u ? h('u', {}, ' ' + u) : null));
  });
  const w = n => (100 * n / Math.max(1, rq?.total || 1)) + '%';
  const verdict = !rq ? h('p', { class: 'hg-verdict dim' }, 'Not computed')
    : lim.kind === 'met' ? h('p', { class: 'hg-verdict' }, h('i', { class: 'flag met' }), `All ${rq.total} requirements met`)
    : h('p', { class: 'hg-verdict' }, h('i', { class: 'flag ' + lim.kind }), h('span', {}, lim.req.title.replace(/,.*$/, '').replace(/ \(.*\)$/, ''), ' ', h('b', { class: lim.kind === 'fail' ? 'bad' : 'warn' }, lim.kind === 'fail' ? 'fails' : 'is marginal')));
  return h('a', { class: 'hg-tile', href: '#/v/' + v.id, 'aria-label': `Open ${v.name}` },
    h('div', { class: 'hg-table' }, sketch(v), h('span', { class: 'hg-class' }, CLASS[v.class] || VEHICLE_CLASSES[v.class]?.label)),
    h('div', { class: 'hg-body' },
      h('div', { class: 'hg-name' }, h('h2', {}, v.name), h('span', { class: 'num' }, `rev ${v.revision}`)),
      h('p', { class: 'hg-role' }, v.role || VEHICLE_CLASSES[v.class]?.label),
      h('div', { class: 'hg-figs' }, figs),
      h('div', { class: 'hg-req' },
        h('div', { class: 'hg-bar', title: rq ? `${rq.met} met, ${rq.marginal} marginal, ${rq.failing} failing` : '' },
          rq ? [h('i', { class: 'met', style: { width: w(rq.met) } }), h('i', { class: 'marginal', style: { width: w(rq.marginal) } }), h('i', { class: 'fail', style: { width: w(rq.failing) } })] : null),
        h('span', { class: 'num' }, rq ? `${rq.met} of ${rq.total}` : '')),
      verdict,
      h('p', { class: 'hg-foot' }, `Edited ${ago(v.updated)}`)));
}

async function importVehicle(rerender) {
  try {
    const doc = await pickVehicleFile();
    saveVehicle(doc);
    if (VEHICLE_CLASSES[doc.class]?.implemented) { toast(`Imported ${doc.name}`); location.hash = '#/v/' + doc.id; }
    else { toast(`Imported ${doc.name}. ${VEHICLE_CLASSES[doc.class]?.label || 'This class of'} vehicles are not analysed in this build yet, so it is kept but not shown.`); rerender(); }
  } catch (e) { if (e.message !== 'No file chosen') toast(e.message, true); }
}

function newVehicle() {
  const name = prompt('Name of the new fixed-wing vehicle (it starts as a copy of Kestrel):', 'Kestrel B');
  if (!name) return;
  const doc = clone(kestrel());
  Object.assign(doc, { id: uniqueId(name), name: name.trim(), revision: 1, branch: 'main', updated: new Date().toISOString(), role: 'Fixed-wing UAS' });
  saveVehicle(doc);
  location.hash = '#/v/' + doc.id;
}

export function renderHangar(root) {
  const draw = () => {
    const shell = frame(root, {
      page: 'hangar',
      actions: [h('button', { class: 'sh-act', type: 'button', onclick: () => importVehicle(draw) }, icon('upload'), 'Import'),
        h('button', { class: 'sh-act pri', type: 'button', onclick: newVehicle }, icon('plus'), 'New vehicle')],
    });
    const vs = allVehicles().filter(live).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    shell.main.append(h('div', { class: 'hg' },
      h('header', { class: 'hg-head' }, h('h1', {}, 'Hangar'), h('p', {}, 'Every vehicle runs on the same coupled analyses. Open one to design it.')),
      vs.length ? h('div', { class: 'hg-grid' }, vs.map(tile))
        : h('div', { class: 'empty-page' }, h('h1', {}, 'The hangar is empty'), h('p', {}, 'Start a fixed-wing vehicle from a copy of Kestrel, or import a vehicle file.'),
          h('button', { class: 'btn primary', type: 'button', onclick: newVehicle }, icon('plus'), 'New vehicle'))));
  };
  draw();
}
