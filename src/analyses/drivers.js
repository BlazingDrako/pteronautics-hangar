// Design drivers: which requirement limits the design, and which design values would fix it.
//
//   limiting(list)       the requirement in charge: the worst failing one, else the worst marginal one, else the
//                        one with the least margin
//   findLevers(spec)     every design value nudged both ways (a coupled run each), the ones that help ranked, then the
//                        strongest moved far enough to close the gap (up to three nudges) and run again, so each lever
//                        reports what that move actually does: its gain and the requirements it breaks
//
// Nothing here touches the DOM; the Design mode draws the result.
import { makeEvaluator, tradeVariables, sensitivityStep } from './trade.js';
import { MARGINAL } from './requirements.js';
import { firstOf } from '../model/vehicle.js';

// Values that are not design choices (what is carried, how the mission is flown) or not continuous
const SKIP = /^(payload|avionics|systems)\.|^mission\.(?!cruiseSpeed$)|\.laminar$/;
const discrete = v => Number.isInteger(v.step) && v.step >= 1 && !v.unit;

const byMargin = (a, b) => (isFinite(a.margin) ? a.margin : -1e9) - (isFinite(b.margin) ? b.margin : -1e9);
export function limiting(list) {
  if (!list || !list.length) return null;
  const fail = list.filter(r => r.status === 'fail').sort(byMargin);
  if (fail.length) return { req: fail[0], kind: 'fail', count: fail.length };
  const marg = list.filter(r => r.status === 'marginal').sort(byMargin);
  if (marg.length) return { req: marg[0], kind: 'marginal', count: marg.length };
  return { req: list.slice().sort(byMargin)[0], kind: 'met', count: 0 };
}

// How far a requirement's value has to move (in its own units, in its good direction) to pass (failing), to be met
// with the 5% margin (marginal), or to gain 5% more margin (met)
export function shortfall(req, kind) {
  const scale = Math.abs(req.target) || 1, m = isFinite(req.margin) ? req.margin : -1;
  if (kind === 'fail') return -m * scale;
  if (kind === 'marginal') return (MARGINAL - m) * scale;
  return MARGINAL * scale;
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const snap = (x, step) => (step > 0 ? +(Math.round(x / step) * step).toPrecision(8) : x);
const tick = () => new Promise(r => setTimeout(r, 0));

// spec: { doc, nodes, fidelity, reqId, kind, signal, max, onProgress }
// Returns { reqId, need, base, levers: [{ path, label, group, unit, from, to, gain, closes, broke: [ids], dMass }], runs }
export async function findLevers({ doc, nodes, fidelity = {}, reqId, kind = 'fail', signal, max = 3, onProgress, paths = null }) {
  const ev = makeEvaluator({ doc, nodes, fidelity });
  let runs = 0;
  const at = async edits => { runs++; return ev.at(edits); };
  const base = await at([]);
  const r0 = base.reqs.find(r => r.id === reqId);
  const req = doc.requirements.find(r => r.id === reqId);
  if (!r0 || !req || !isFinite(r0.value)) return null;
  const sgn = req.op === '>=' ? 1 : -1;
  const need = shortfall({ ...req, ...r0 }, kind);
  const L = firstOf(doc, 'fuselage')?.length || 2;
  const vars = tradeVariables(doc).filter(v => (paths ? paths.includes(v.path) : !SKIP.test(v.path)) && !discrete(v) && isFinite(v.value));

  // 1. one nudge each way
  const best = new Map();
  for (const [i, v] of vars.entries()) {
    if (signal?.aborted) return null;
    const step = sensitivityStep(v, 0.1, L);
    for (const dir of [1, -1]) {
      const x = snap(clamp(v.value + dir * step, v.min, v.max), v.step);
      if (x === v.value) continue;
      const s = await at([[v.path, x]]);
      const g = sgn * (s.reqs.find(q => q.id === reqId).value - r0.value);
      if (isFinite(g) && g > 0 && (!best.has(v.path) || best.get(v.path).g < g)) best.set(v.path, { v, dir, step: Math.abs(x - v.value), g });
    }
    onProgress?.((i + 1) / vars.length);
    if (i % 3 === 2) await tick();
  }

  // 2. the strongest, moved far enough to close the gap (at most three nudges), run again
  const levers = [];
  // the strongest value of each part, so the ways on offer are different ways rather than one part three times
  const seen = new Set(), picks = [];
  for (const c of [...best.values()].sort((a, b) => b.g - a.g)) { if (seen.has(c.v.group)) continue; seen.add(c.v.group); picks.push(c); if (picks.length >= max + 3) break; }
  for (const c of picks) {
    if (signal?.aborted) return null;
    const k = clamp(need / c.g, 1, 3);
    const to = snap(clamp(c.v.value + c.dir * c.step * k, c.v.min, c.v.max), c.v.step);
    const s = await at([[c.v.path, to]]);
    const after = s.reqs.find(q => q.id === reqId);
    const gain = sgn * (after.value - r0.value);
    if (!(gain > 0)) continue;
    const was = id => base.reqs.find(b => b.id === id)?.status;
    const broke = s.reqs.filter(q => q.id !== reqId && q.status === 'fail' && was(q.id) !== 'fail').map(q => q.id);
    const fixed = s.reqs.filter(q => q.id !== reqId && q.status !== 'fail' && was(q.id) === 'fail').map(q => q.id);
    levers.push({ path: c.v.path, label: c.v.label, group: c.v.group, unit: c.v.unit, step: c.v.step, from: c.v.value, to, gain, closes: gain >= need - 1e-9,
      broke, fixed, dMass: (s.outputs['mass.total'] ?? NaN) - (base.outputs['mass.total'] ?? NaN), status: after.status });
    await tick();
  }
  const rank = l => (l.closes && !l.broke.length ? 3 : !l.broke.length ? 2 : l.closes ? 1 : 0);
  levers.sort((a, b) => rank(b) - rank(a) || b.gain - a.gain);
  return { reqId, kind, need, value: r0.value, levers: levers.slice(0, max), runs };
}
