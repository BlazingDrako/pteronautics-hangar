// The glider: a white gelcoat sailplane built from lofted NACA sections.
// The wing is rebuilt in place every frame (fixed topology), so span, flex and wobble are free.
import * as THREE from 'three';
import { chordAt, localCl, figures } from './aero.js';

const NC = 34;          // points along each surface of a section
const NS = 70;          // span stations per side

// NACA 4-digit style section, cosine spaced, from the upper TE round the LE to the lower TE.
// Each point is [x, camber y, unit thickness y]: y = camber + t · thickness.
function sectionPoints(m, p) {
  const xs = [];
  for (let i = 0; i <= NC; i++) xs.push(0.5 * (1 - Math.cos(Math.PI * i / NC)));
  const yt = (x) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const yc = (x) => {
    if (m === 0) return 0;
    if (x < p) return m / (p * p) * (2 * p * x - x * x);
    return m / ((1 - p) ** 2) * ((1 - 2 * p) + 2 * p * x - x * x);
  };
  const pts = [];
  for (let i = NC; i >= 0; i--) pts.push([xs[i], yc(xs[i]), yt(xs[i])]);
  for (let i = 1; i <= NC; i++) pts.push([xs[i], yc(xs[i]), -yt(xs[i])]);
  return pts; // 2·NC + 1 points
}

const WING_SECTION = sectionPoints(0.035, 0.45);
const TAIL_SECTION = sectionPoints(0, 0.4);

// grid indices for a (rows × cols) surface
function gridIndex(rows, cols) {
  const idx = [];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return idx;
}

// lift colour: deep blue (lightly loaded) → Pteronautics blue → warm coral (highly loaded)
const LIFT_STOPS = [
  [0.0, new THREE.Color('#1b3550')],
  [0.45, new THREE.Color('#3aa0d8')],
  [0.75, new THREE.Color('#9fe3ff')],
  [1.0, new THREE.Color('#ff7a6b')],
];
function liftColor(u, out) {
  u = Math.min(1, Math.max(0, u));
  for (let i = 1; i < LIFT_STOPS.length; i++) {
    if (u <= LIFT_STOPS[i][0]) {
      const [u0, c0] = LIFT_STOPS[i - 1];
      const [u1, c1] = LIFT_STOPS[i];
      return out.copy(c0).lerp(c1, (u - u0) / (u1 - u0));
    }
  }
  return out.copy(LIFT_STOPS[LIFT_STOPS.length - 1][1]);
}

export class Glider {
  constructor(envMap) {
    this.group = new THREE.Group();
    this.liftMix = 0;      // 0 = gelcoat, 1 = lift colour; eased
    this.liftTarget = 0;

    this.gelcoat = new THREE.MeshPhysicalMaterial({
      color: 0xd9dee4, roughness: 0.38, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08,
      vertexColors: true, envMapIntensity: 0.8,
    });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0a1622, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02,
      envMapIntensity: 1.6,
    });
    const accent = new THREE.MeshPhysicalMaterial({ color: 0x3aa0d8, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
    const plain = new THREE.MeshPhysicalMaterial({ color: 0xd9dee4, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.06 });

    // ---- fuselage: lathe around the flow axis, then given a drooping pod ----
    const prof = [];
    const NF = 60;
    const x0 = -2.7, x1 = 5.0;
    for (let i = 0; i <= NF; i++) {
      const s = i / NF;
      const x = x0 + (x1 - x0) * (0.5 - 0.5 * Math.cos(Math.PI * s));
      let r;
      if (x < -1.0) { const u = (x - x0) / (-1.0 - x0); r = 0.34 * Math.sqrt(Math.sin(u * Math.PI / 2)); }
      else if (x < 1.2) { const u = (x + 1.0) / 2.2; r = 0.34 - 0.24 * (u * u * (3 - 2 * u)); }
      else { const u = (x - 1.2) / (x1 - 1.2); r = 0.10 - 0.035 * u; }
      if (i === NF) r = 0.0;
      prof.push(new THREE.Vector2(Math.max(r, 0.0001), x));
    }
    prof[0].x = 0.0001;
    const fus = new THREE.LatheGeometry(prof, 48);
    fus.rotateZ(-Math.PI / 2);
    {
      const p = fus.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const pod = Math.max(0, Math.min(1, (1.4 - x) / 2.6));
        let y = p.getY(i);
        y *= 1 + 0.18 * pod;                      // pod taller than wide
        y += -0.13 * pod * pod;                   // and hung below the boom line
        p.setY(i, y);
      }
      fus.computeVertexNormals();
      const col = new Float32Array(p.count * 3).fill(1);
      fus.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    this.fuselage = new THREE.Mesh(fus, this.gelcoat);
    this.fuselage.castShadow = true;
    this.fuselage.receiveShadow = true;
    this.group.add(this.fuselage);

    const canopy = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), glass);
    canopy.scale.set(1.05, 0.3, 0.27);
    canopy.position.set(-1.55, 0.13, 0);
    canopy.castShadow = true;
    this.group.add(canopy);

    // ---- tail: fin and T-tail, static ----
    const fin = this.loft(TAIL_SECTION, 16, 0, (u) => {
      const r = u > 0.92 ? Math.sqrt(Math.max(0, 1 - ((u - 0.92) / 0.08) ** 2)) : 1;
      const c = (0.9 - 0.38 * u) * r + 0.002;
      return { le: [4.0 + 0.36 * u + (0.9 - 0.38 * u) * (1 - r) * 0.3, 0.02 + 1.18 * u, 0], c, t: 0.11, vertical: true };
    });
    const finMesh = new THREE.Mesh(fin, plain);
    finMesh.castShadow = true;
    this.group.add(finMesh);
    const stab = this.loft(TAIL_SECTION, 41, -1, (u) => {
      const a = Math.abs(u);
      const r = a > 0.88 ? Math.sqrt(Math.max(0, 1 - ((a - 0.88) / 0.12) ** 2)) : 1;
      const c0 = 0.56 - 0.2 * a;
      return { le: [4.33 + 0.06 * a + c0 * (1 - r) * 0.3, 1.19, 1.3 * u], c: c0 * r + 0.002, t: 0.1 };
    }, true);
    const stabMesh = new THREE.Mesh(stab, plain);
    stabMesh.castShadow = true;
    this.group.add(stabMesh);

    // accent stripe on the fin tip
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.07), accent);
    stripe.position.set(4.62, 1.05, 0);
    this.group.add(stripe);

    // ---- wing: topology fixed, positions rewritten each frame ----
    this.cols = WING_SECTION.length;
    this.rows = NS * 2 + 1;
    const wing = new THREE.BufferGeometry();
    this.wingPos = new Float32Array(this.rows * this.cols * 3);
    this.wingCol = new Float32Array(this.rows * this.cols * 3).fill(1);
    wing.setAttribute('position', new THREE.BufferAttribute(this.wingPos, 3));
    wing.setAttribute('color', new THREE.BufferAttribute(this.wingCol, 3));
    {
      const idx = gridIndex(this.rows, this.cols);
      for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      wing.setIndex(idx);
    }
    this.wingGeo = wing;
    // span stations from -1 to 1, clustered at the tips and the root
    this.etas = [];
    for (let j = 0; j < this.rows; j++) {
      const s = j / (this.rows - 1) * 2 - 1;
      this.etas.push(Math.sign(s) * Math.sin(Math.abs(s) * Math.PI / 2));
    }
    this.wing = new THREE.Mesh(wing, this.gelcoat);
    this.wing.castShadow = true;
    this.wing.receiveShadow = true;
    this.wing.position.y = 0.2;   // shoulder wing
    this.group.add(this.wing);

    // blue wingtip caps (where the handles sit)
    this.tips = [1, -1].map(() => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 8), accent);
      this.group.add(m);
      return m;
    });

    this._c = new THREE.Color();
    this.update(15, 0, 0);
  }

  // generic lofted surface along u ∈ [u0, 1]; sample(u) gives the LE point, chord and thickness.
  // vertical surfaces put the thickness along z; flip reverses the winding.
  loft(section, rows, u0, sample, flip = false) {
    const cols = section.length;
    const pos = [];
    for (let j = 0; j < rows; j++) {
      const u = u0 + (1 - u0) * j / (rows - 1);
      const s = sample(u);
      for (const [x, yc, yt] of section) {
        const y = (yc + yt * s.t) * s.c;
        if (s.vertical) pos.push(s.le[0] + x * s.c, s.le[1], y);
        else pos.push(s.le[0] + x * s.c, s.le[1] + y, s.le[2]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const idx = gridIndex(rows, cols);
    if (flip) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  // height of the quarter-chord line at station eta, relative to the wing root (for the wake)
  yAt(eta) {
    const a = Math.abs(eta);
    const h = this.span / 2;
    return a * h * Math.tan(2.2 * Math.PI / 180) + this.flex * a * a * (1 + 0.15 * a);
  }

  // span in m, wobble: extra tip deflection in m (from the spring), dt for easing colours
  update(span, wobble, dt) {
    const f = figures(span);
    this.fig = f;
    const h = span / 2;
    const P = this.wingPos;
    const C = this.wingCol;
    this.liftMix += (this.liftTarget - this.liftMix) * Math.min(1, dt * 6);
    const clMax = 1.25 * localCl(0.9, span, f.gamma0);
    const dihedral = Math.tan(2.2 * Math.PI / 180);
    const flex = f.tipFlex + wobble;
    this.span = span;
    this.flex = flex;
    let o = 0;
    for (let j = 0; j < this.rows; j++) {
      const eta = this.etas[j];
      const a = Math.abs(eta);
      const z = eta * h;
      const c = Math.max(chordAt(eta, span), 0.0005);
      const t = 0.15 - 0.03 * a;
      const twist = (1.5 - 3.5 * a) * Math.PI / 180;    // washout to the tip
      const yb = a * h * dihedral + flex * a * a * (1 + 0.15 * a);
      const ct = Math.cos(twist), st = Math.sin(twist);
      if (this.liftMix > 0.001) liftColor(localCl(eta, span, f.gamma0) / clMax, this._c);
      else this._c.setRGB(1, 1, 1);
      const r = 1 + (this._c.r - 1) * this.liftMix;
      const g = 1 + (this._c.g - 1) * this.liftMix;
      const b = 1 + (this._c.b - 1) * this.liftMix;
      for (let i = 0; i < this.cols; i++) {
        const [sx, syc, syt] = WING_SECTION[i];
        // rotate about the quarter chord for the twist
        const xc = (sx - 0.25) * c;
        const yc = (syc + syt * t) * c;
        P[o] = xc * ct + yc * st;
        P[o + 1] = -xc * st + yc * ct + yb;
        P[o + 2] = z;
        C[o] = r; C[o + 1] = g; C[o + 2] = b;
        o += 3;
      }
    }
    this.wingGeo.attributes.position.needsUpdate = true;
    this.wingGeo.attributes.color.needsUpdate = true;
    this.wingGeo.computeVertexNormals();
    this.wingGeo.computeBoundingSphere();
    // tip markers (local to group; wing sits at y 0.2)
    const tipY = 0.2 + h * dihedral + flex * 1.15;
    this.tips[0].position.set(0.02, tipY, h - 0.02);
    this.tips[1].position.set(0.02, tipY, -h + 0.02);
    this.tipY = tipY;
  }
}
