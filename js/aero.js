// Aerodynamics of the prototype glider: an elliptically loaded wing at a fixed cruise speed,
// its glide figures, and the wake as a set of vortex filaments for the smoke to follow.
// Frame: glider-local, flow along +x, lift along +y, span along z, root quarter chord at the origin.

export const RHO = 1.225;          // kg/m³, sea-level ISA
export const V_CRUISE = 25;        // m/s, the speed the wake is drawn at (90 km/h)
export const MASS = 380;           // kg, glider with pilot
export const G = 9.80665;
export const ROOT_CHORD = 0.95;    // m
export const TIP_CHORD = 0.38;     // m
export const E_OSWALD = 0.95;
export const CD0_WING = 0.0085;    // wing profile drag coefficient
export const FUSE_DRAG_AREA = 0.08; // m², fuselage and tail D/q

export const SPAN_MIN = 10;
export const SPAN_MAX = 26;

// tip rounding: the last few percent of the half span curve the chord to zero
export function chordAt(eta, span) {
  const a = Math.abs(eta);
  let c = ROOT_CHORD + (TIP_CHORD - ROOT_CHORD) * a;
  const r = 0.55 / (span / 2); // rounding starts ~0.55 m from the tip
  const e0 = 1 - r;
  if (a > e0) {
    const u = (a - e0) / r;
    c *= Math.sqrt(Math.max(0, 1 - u * u));
  }
  return c;
}

export function wingArea(span) {
  return span * (ROOT_CHORD + TIP_CHORD) / 2;
}

// Everything the readouts show, for a given span.
export function figures(span) {
  const W = MASS * G;
  const S = wingArea(span);
  const AR = span * span / S;
  const cd0 = CD0_WING + FUSE_DRAG_AREA / S;
  const k = 1 / (Math.PI * E_OSWALD * AR);
  const ldMax = 0.5 / Math.sqrt(k * cd0);
  const q = 0.5 * RHO * V_CRUISE * V_CRUISE;
  const CL = W / (q * S);
  const CD = cd0 + k * CL * CL;
  const sink = V_CRUISE * CD / CL;                       // m/s at cruise speed
  // elliptic loading: L = ρ V Γ0 π b / 4
  const gamma0 = 4 * W / (RHO * V_CRUISE * Math.PI * span);
  // root bending at 1 g: half the lift acting at 2b/(3π) from the root... per side, 4b/(3π)/2
  const rootMoment = (W / 2) * (2 * span / (3 * Math.PI));
  const tipFlex = 0.25 * Math.pow(span / 15, 2.6);       // m, 1 g tip deflection (illustrative)
  return { span, S, AR, cd0, ldMax, CL, CD, sink, gamma0, rootMoment, tipFlex };
}

// Spanwise circulation and local lift coefficient (for the lift colour on the wing)
export function gammaAt(eta, gamma0) {
  return gamma0 * Math.sqrt(Math.max(0, 1 - eta * eta));
}
export function localCl(eta, span, gamma0) {
  const c = Math.max(chordAt(eta, span), 0.05);
  return 2 * gammaAt(eta, gamma0) / (V_CRUISE * c);
}

// ---- the wake: nested horseshoe vortices whose trailing legs roll up into two tip vortices ----
// segments are packed as [ax, ay, az, bx, by, bz, strength, coreSquared] in a Float32Array

const N_SHOE = 9;

export class Wake {
  constructor() {
    this.seg = new Float32Array(8 * (N_SHOE * 9));
    this.count = 0;
    this.gain = 3;          // induced flow is drawn this many times stronger, so it shows
  }

  // yAt(eta): height of the wing's quarter-chord line at that station (dihedral and flex)
  build(span, gamma0, yAt = () => 0) {
    const h = span / 2;
    const seg = this.seg;
    let n = 0;
    const push = (ax, ay, az, bx, by, bz, s, rc) => {
      const o = n * 8;
      seg[o] = ax; seg[o + 1] = ay; seg[o + 2] = az;
      seg[o + 3] = bx; seg[o + 4] = by; seg[o + 5] = bz;
      seg[o + 6] = s; seg[o + 7] = rc * rc;
      n++;
    };
    // edges e_k = sin(π/2 · k/N): clustered toward the tip where the shed vorticity is
    const edge = (k) => Math.sin(0.5 * Math.PI * k / N_SHOE);
    const mid = (k) => 0.5 * (edge(k - 1) + edge(k));
    const g = (eta) => gammaAt(eta, gamma0);
    // rolled-up vortex: at ±πb/8, descending with the pair's mutual downwash
    const zr = Math.PI * span / 8;
    const bPair = Math.PI * span / 4;
    const wDesc = gamma0 / (2 * Math.PI * bPair) * this.gain; // m/s at cruise speed
    const Lroll = 0.45 * span;
    const drop = (x) => -wDesc * x / V_CRUISE;
    const xFar = 70;
    for (let k = 1; k <= N_SHOE; k++) {
      const s = g(mid(k)) - (k < N_SHOE ? g(mid(k + 1)) : 0);
      if (Math.abs(s) < 1e-6) continue;
      const zk = edge(k) * h;
      // the tip filaments are tight; the weak inboard ones are smeared, like the real sheet
      const rc = 0.035 + 0.01 * span / 15 + 0.32 * (1 - k / N_SHOE);
      // bound leg along -z (so V∞ × Γ points up)
      const yk = yAt(edge(k));
      const yr = yAt(0.785);
      push(0, yk, zk, 0, yk, -zk, s, Math.max(rc, 0.18));
      for (const side of [1, -1]) {
        const z0 = side * zk;
        const z1 = side * (0.6 * zk + 0.4 * zr);
        const z2 = side * zr * (1 + 0.002 * (N_SHOE - k)); // a hair of spread keeps the bundle smooth
        const pts = [
          [0, yk, z0],
          [0.9, yk, z0],
          [Lroll * 0.45, 0.5 * (yk + yr) + drop(Lroll * 0.45) * 0.6, z1],
          [Lroll, yr + drop(Lroll), z2],
          [xFar, yr + drop(xFar), z2],
        ];
        // right side (+z): flow comes in from downstream to the bound leg; left side: goes out
        if (side > 0) {
          for (let i = pts.length - 1; i > 0; i--) push(...pts[i], ...pts[i - 1], s, rc + 0.02 * i);
        } else {
          for (let i = 0; i < pts.length - 1; i++) push(...pts[i], ...pts[i + 1], s, rc + 0.02 * (i + 1));
        }
      }
    }
    this.count = n;
    this.span = span;
    this.zCore = zr;
    this.yCore = yAt(0.785);
  }

  // induced velocity at (px, py, pz), written to out[0..2]; scaled by the drawing gain
  induced(px, py, pz, out) {
    const seg = this.seg;
    let ux = 0, uy = 0, uz = 0;
    for (let i = 0, o = 0; i < this.count; i++, o += 8) {
      const r1x = px - seg[o], r1y = py - seg[o + 1], r1z = pz - seg[o + 2];
      const r2x = px - seg[o + 3], r2y = py - seg[o + 4], r2z = pz - seg[o + 5];
      const r0x = seg[o + 3] - seg[o], r0y = seg[o + 4] - seg[o + 1], r0z = seg[o + 5] - seg[o + 2];
      const cx = r1y * r2z - r1z * r2y;
      const cy = r1z * r2x - r1x * r2z;
      const cz = r1x * r2y - r1y * r2x;
      const r1 = Math.sqrt(r1x * r1x + r1y * r1y + r1z * r1z) + 1e-9;
      const r2 = Math.sqrt(r2x * r2x + r2y * r2y + r2z * r2z) + 1e-9;
      const l2 = r0x * r0x + r0y * r0y + r0z * r0z;
      const dot = r0x * (r1x / r1 - r2x / r2) + r0y * (r1y / r1 - r2y / r2) + r0z * (r1z / r1 - r2z / r2);
      const k = seg[o + 6] / (4 * Math.PI) * dot / (cx * cx + cy * cy + cz * cz + seg[o + 7] * l2);
      ux += k * cx; uy += k * cy; uz += k * cz;
    }
    out[0] = ux * this.gain; out[1] = uy * this.gain; out[2] = uz * this.gain;
  }
}
