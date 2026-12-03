// Pteronautics Works: routing. Every vehicle page draws inside the shell (src/ui/shell.js), whose modes are
// Design · Mission · Explore · Fly · Report.
//   #/                       hangar
//   #/v/<id>                 Design (a launcher's stack editor for launch vehicles)
//   #/v/<id>/mission         Mission: the segment profile (fixed-wing, eVTOL) or cross-country (sailplane)
//   #/v/<id>/orbit           Mission for a launcher: payload to orbit
//   #/v/<id>/explore         Explore › Sizing chart (fixed-wing, eVTOL)
//   #/v/<id>/trade, /map, /sensitivity   Explore › Sweep, Map, Sensitivity
//   #/v/<id>/optimize        Explore › Optimise
//   #/v/<id>/fly             Fly: flight dynamics and controls
//   #/v/<id>/report          Report, printable
//   #/v/<id>/requirements    the requirements, editable, with their history
//   #/v/<id>/compare         snapshots and compare
//   #/library/<tab>?v=<id>   part libraries
//   #/orbit[/<id>], #/pilot[/<id>]  the old tool links, sent to the vehicle's mode
import { initTheme, h } from './ui/dom.js';
import { renderHangar, opensWorkspace } from './ui/hangar.js';
import { renderWorkspace } from './ui/workspace.js';
import { shellPage, renderSizing, renderCrossCountry } from './ui/pages.js';
import { frame, hasSizing } from './ui/shell.js';
import { flies } from './analyses/pilot.js';
import { renderLauncher } from './ui/launcher.js';
import { renderTrade } from './ui/trade.js';
import { renderMission } from './ui/mission.js';
import { renderRequirements } from './ui/requirements.js';
import { renderReport } from './ui/report.js';
import { renderCompare } from './ui/compare.js';
import { renderLibrary } from './ui/library.js';
import { renderOptimize } from './ui/optimize.js';
import { renderOrbit } from './ui/orbit.js';
import { renderPilot } from './ui/pilot.js';
import { loadVehicle } from './model/store.js';
import { VEHICLE_CLASSES } from './model/vehicle.js';

initTheme();
const root = document.getElementById('app');

function route() {
  window.scrollTo(0, 0);
  const t = location.hash.match(/^#\/(orbit|pilot)(?:\/([a-z0-9-]+))?/);
  if (t) {
    // the old tool links: open the vehicle's own mode when there is one
    const v = t[2] && loadVehicle(t[2]);
    if (v && t[1] === 'pilot' && flies(v)) return location.replace(`#/v/${v.id}/fly`);
    if (v && t[1] === 'orbit' && v.class === 'launch-vehicle') return location.replace(`#/v/${v.id}/orbit`);
    document.title = `${t[1] === 'orbit' ? 'Orbit' : 'Fly'} · Pteronautics Works`;
    return (t[1] === 'orbit' ? renderOrbit : renderPilot)(root, { vehicle: t[2] });
  }
  const m = location.hash.match(/^#\/v\/([a-z0-9-]+)(\/[a-z]+)?/);
  const lib = location.hash.match(/^#\/library(?:\/([a-z]+))?(?:\?v=([a-z0-9-]+))?/);
  if (lib) {
    document.title = 'Libraries · Pteronautics Works';
    const doc = lib[2] && loadVehicle(lib[2]);
    return shellPage(root, doc && opensWorkspace(doc) ? doc : null, { page: 'library', render: el => renderLibrary(el, lib[1], lib[2]) });
  }
  if (!m) { document.title = 'Pteronautics Works'; return renderHangar(root); }
  const doc = loadVehicle(m[1]);
  if (!doc || !opensWorkspace(doc)) {
    document.title = 'Pteronautics Works';
    const shell = frame(root, { page: 'missing' });
    shell.main.append(h('div', { class: 'empty-page' }, h('h1', {}, doc ? `${doc.name} is a concept` : 'No such vehicle'),
      h('p', {}, doc ? `${VEHICLE_CLASSES[doc.class]?.label} vehicles are not analysed in this build yet.` : 'It may have been removed from this browser.'), h('a', { class: 'btn small', href: '#/' }, 'Back to the hangar')));
    return;
  }
  const sub = m[2] || '', name = doc.name, title = t => { document.title = `${name}${t ? ' · ' + t : ''} · Pteronautics Works`; };
  const launcher = doc.class === 'launch-vehicle', sail = doc.class === 'sailplane';
  switch (sub) {
    case '/mission':
      if (sail) { title('Cross-country'); return renderCrossCountry(root, doc); }
      if (doc.class === 'fixed-wing' || doc.class === 'rotorcraft') { title('Mission'); return shellPage(root, doc, { mode: 'mission', render: el => renderMission(el, doc) }); }
      break;
    case '/orbit':
      if (launcher) { title('Orbit'); return shellPage(root, doc, { mode: 'mission', page: 'orbit', render: el => renderOrbit(el, { vehicle: doc.id }) }); }
      break;
    case '/explore':
      if (hasSizing(doc)) { title('Sizing chart'); return renderSizing(root, doc); }
      return location.replace(`#/v/${doc.id}/trade`);
    case '/trade': title('Sweep'); return shellPage(root, doc, { mode: 'explore', explore: 'trade', render: el => renderTrade(el, doc, { mode: 'sweep' }) });
    case '/map': title('Map'); return shellPage(root, doc, { mode: 'explore', explore: 'map', render: el => renderTrade(el, doc, { mode: 'map' }) });
    case '/sensitivity': title('Sensitivity'); return shellPage(root, doc, { mode: 'explore', explore: 'sens', render: el => renderTrade(el, doc, { mode: 'sens' }) });
    case '/optimize': title('Optimise'); return shellPage(root, doc, { mode: 'explore', explore: 'optimize', render: el => renderOptimize(el, doc) });
    case '/fly':
      if (flies(doc)) { title('Fly'); return shellPage(root, doc, { mode: 'fly', page: 'fly', render: el => renderPilot(el, { vehicle: doc.id }) }); }
      break;
    case '/report': title('Report'); return shellPage(root, doc, { mode: 'report', page: 'report', render: el => renderReport(el, doc) });
    case '/requirements': title('Requirements'); return shellPage(root, doc, { page: 'requirements', render: el => renderRequirements(el, doc) });
    case '/compare': title('Compare'); return shellPage(root, doc, { page: 'compare', render: el => renderCompare(el, doc) });
  }
  if (sub) return location.replace('#/v/' + doc.id);
  title('');
  if (launcher) return renderLauncher(root, doc);
  renderWorkspace(root, doc);
}

addEventListener('hashchange', route);
route();
