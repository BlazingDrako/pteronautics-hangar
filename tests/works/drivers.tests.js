// Design drivers (what limits the design and what would fix it), the sizing chart's boundaries, the modes each
// class of vehicle offers in the shell, and the vortex system drawn in 3D.
import { CouplingGraph } from '../../src/engine/graph.js';
import { analysisNodes } from '../../src/analyses/classes.js';
import { limiting, shortfall, findLevers } from '../../src/analyses/drivers.js';
import { makeEvaluator } from '../../src/analyses/trade.js';
import { kestrel, concepts } from '../../src/model/seeds.js';
import { clone } from '../../src/model/vehicle.js';
import { G0 } from '../../src/adapters/aircraft.js';
import { sizingModel } from '../../src/ui/pages.js';
import { modesFor, exploreTabs } from '../../src/ui/shell.js';
import { buildMesh, airModel } from '../../src/ui/view3d.js';

const solve = d => { const g = new CouplingGraph(analysisNodes(d)); g.runSync(d); const o = {}; for (const id of g.order) o[id] = g.outputs(id); return o; };

export async function driversTests(log) {
  const ok = (name, cond, detail = '') => log(name, !!cond, detail);

  // ---------- limiting ----------
  const L = [{ id: 'a', status: 'met', margin: 0.3 }, { id: 'b', status: 'marginal', margin: 0.01 }, { id: 'c', status: 'fail', margin: -0.02 }, { id: 'd', status: 'fail', margin: -0.2 }];
  const lim = limiting(L);
  ok('drivers: the worst failing requirement limits the design', lim.req.id === 'd' && lim.kind === 'fail' && lim.count === 2);
  ok('drivers: with none failing, the worst marginal one does', limiting(L.slice(0, 2)).req.id === 'b' && limiting(L.slice(0, 2)).kind === 'marginal');
  ok('drivers: with all met, the one with least margin', limiting([L[0], { id: 'e', status: 'met', margin: 0.1 }]).req.id === 'e');
  ok('drivers: no requirements, no driver', limiting([]) === null);
  ok('drivers: a 5% shortfall on a target of 150 is 7.5', Math.abs(shortfall({ target: 150, margin: -0.05 }, 'fail') - 7.5) < 1e-9);

  // ---------- levers on Kestrel's range ----------
  const k = kestrel(), o = solve(k);
  const lk = limiting(o.requirements.list);
  ok('drivers: Kestrel as seeded is limited by its range (R-02)', lk.req.id === 'R-02' && lk.kind === 'fail', `${lk.req.id} ${lk.kind}`);
  const res = await findLevers({ doc: clone(k), nodes: analysisNodes(k), reqId: 'R-02', kind: 'fail' });
  ok('drivers: up to three levers are found', res && res.levers.length >= 1 && res.levers.length <= 3, `${res?.levers.length} levers, ${res?.runs} runs`);
  ok('drivers: each lever is a different part', new Set(res.levers.map(l => l.group)).size === res.levers.length, res.levers.map(l => l.group).join(', '));
  ok('drivers: every lever improves the range', res.levers.every(l => l.gain > 0));
  ok('drivers: levers that close the gap without breaking anything rank first',
    res.levers.every((l, i, a) => i === 0 || !(l.closes && !l.broke.length) || (a[i - 1].closes && !a[i - 1].broke.length)));
  const top = res.levers[0], ev = makeEvaluator({ doc: clone(k), nodes: analysisNodes(k), fidelity: {} });
  const s = await ev.at([[top.path, top.to]]), r = s.reqs.find(q => q.id === 'R-02');
  ok('drivers: applying the top lever gives the gain it reported', Math.abs(r.value - o.requirements.list.find(q => q.id === 'R-02').value - top.gain) < 1e-6 * Math.max(1, top.gain), `${top.path} → ${top.to}: ${top.gain}`);
  ok('drivers: the payload and the mission are never offered as levers', res.levers.every(l => !/^(payload|avionics|systems)\.|^mission\.(?!cruiseSpeed$)/.test(l.path)));

  // ---------- sizing chart ----------
  const M = sizingModel(k, o);
  const stall = M.C.find(c => c.id === 'stall'), vs = k.requirements.find(q => q.metric === 'performance.Vs');
  ok('sizing: the stall boundary is ½ρV²CL,max / g', Math.abs(stall.vertical - 0.5 * o.atmosphere.sea.rho * vs.target ** 2 * o.aero.CLmax / G0) < 1e-9);
  ok('sizing: the design point is mass over area and power over mass', Math.abs(M.ws0 - o.mass.total / o.geometry.S) < 1e-9 && Math.abs(M.pw0 - k.components.find(c => c.type === 'propulsor').power / o.mass.total) < 1e-9);
  const metStall = o.requirements.list.find(q => q.id === vs.id).status !== 'fail';
  ok('sizing: Kestrel is inside the stall boundary exactly when it meets the stall requirement', (M.ws0 <= stall.vertical) === metStall, `${M.ws0.toFixed(2)} vs ${stall.vertical.toFixed(2)}`);
  const cruise = M.C.find(c => c.id === 'cruise');
  ok('sizing: cruise power falls then rises with wing loading (a bucket)', cruise.pw(2) > cruise.pw(M.ws0 * 0.8) && cruise.pw(M.ws0 * 8) > cruise.pw(M.ws0 * 0.8));
  ok('sizing: the least-power point meets every boundary', M.best && M.C.every(c => (c.vertical ? M.best.ws <= c.vertical + 1e-9 : M.best.pw >= c.pw(M.best.ws) - 1e-9)));
  const climb = M.C.find(c => c.id === 'climb');
  ok('sizing: a steeper climb needs more power at every wing loading', climb && (() => { const k2 = clone(k); k2.requirements.find(q => q.metric === 'performance.RoC').target += 1; const c2 = sizingModel(k2, o).C.find(c => c.id === 'climb'); return [10, 20, 30].every(w => c2.pw(w) > climb.pw(w)); })());

  // ---------- modes ----------
  const all = [kestrel(), ...concepts()];
  const modes = id => modesFor(all.find(v => v.id === id)).map(m => m.label).join(' · ');
  ok('shell: a fixed-wing gets Design · Mission · Explore · Fly · Report', modes('kestrel') === 'Design · Mission · Explore · Fly · Report', modes('kestrel'));
  ok('shell: a sailplane flies cross-country', modes('tern') === 'Design · Cross-country · Explore · Fly · Report', modes('tern'));
  ok('shell: a launcher\'s mission is its orbit, and it does not fly', modes('vireo-2') === 'Design · Orbit · Explore · Report', modes('vireo-2'));
  ok('shell: a launcher explores with the trade study (no sizing chart)', modesFor(all.find(v => v.id === 'vireo-2')).find(m => m.id === 'explore').href.endsWith('/trade'));
  ok('shell: Explore holds the sizing chart, the three trade studies and the optimiser', exploreTabs(kestrel()).map(t => t.label).join(' · ') === 'Sizing chart · Sweep · Map · Sensitivity · Optimise', exploreTabs(kestrel()).map(t => t.label).join(' · '));

  // ---------- the air in 3D: horseshoe vortices, downwash, tip vortices ----------
  const mesh = buildMesh(k, o), air = airModel(k, o, mesh, o.aero.spanLoad(o.stability.CLtrim));
  const hs = air.horseshoes;
  ok('3D air: six horseshoe vortices on each half of the wing', hs.length === 12 && hs.filter(x => x.side > 0).length === 6);
  ok('3D air: each horseshoe runs wake → trailing edge → quarter chord and back', hs.every(({ pts: p }) => p[0][0] > p[1][0] && p[1][0] > p[2][0] && p[4][0] > p[3][0] && p[5][0] > p[4][0] && Math.abs(p[0][0] - p[5][0]) < 1e-9));
  const A = mesh.anchors, root = hs.find(x => x.side > 0 && Math.abs(x.pts[2][1]) < 1e-9), tip = hs.find(x => x.side > 0 && Math.abs(x.pts[3][1] - A.wingLE(1)[1]) < 1e-9);
  ok('3D air: the bound vortex lies on the quarter-chord line, root to tip', root && tip && Math.abs(root.pts[2][0] - (A.wingLE(0)[0] + 0.25 * A.chord(0))) < 1e-9 && Math.abs(tip.pts[3][0] - (A.wingLE(1)[0] + 0.25 * A.chord(1))) < 1e-9
    && Math.abs(root.pts[1][0] - (A.wingLE(0)[0] + A.chord(0))) < 1e-9);
  const inb = hs.filter(x => x.side > 0).sort((a, b) => a.pts[2][1] - b.pts[2][1]);
  ok('3D air: circulation is strongest at the root and falls toward the tip', inb[0].gamma >= inb[inb.length - 1].gamma && Math.max(...hs.map(x => x.gamma)) <= 1 + 1e-9 && hs.every(x => x.gamma > 0), inb.map(x => x.gamma.toFixed(2)).join(' '));
  const eps = 2 * o.stability.CLtrim / (Math.PI * o.geometry.AR * (o.aero.e || 0.8));
  ok('3D air: the wake drifts down at half the far-field downwash angle ε = 2CL/πAe', hs.every(({ pts: p }) => Math.abs((p[1][2] - p[0][2]) / (p[0][0] - p[1][0]) - eps / 2) < 1e-9), `ε ${eps.toFixed(4)}`);
  ok('3D air: two tip vortices turning opposite ways', air.tips.length === 2 && air.tips[0].sense === -air.tips[1].sense && air.tips[0].y * air.tips[1].y < 0);
  const mid = air.lines.find(l => Math.abs(l[0][1]) < 1e-9);
  ok('3D air: a streamline inside the span leaves lower than it came (downwash)', mid && mid[mid.length - 1][2] < mid[0][2]);
}

