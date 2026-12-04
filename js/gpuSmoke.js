// Smoke on the GPU. Each particle is one texel of a float texture (x = release slot, y = emitter);
// a fragment pass advects them through the wake (Biot–Savart over the vortex segments, midpoint rule)
// and a slot respawns at its emitter on a fixed schedule, so releases stay evenly spaced.
// The same texture feeds two draws: soft puffs, and filaments joining each emitter's particles.
import * as THREE from 'three';
import { V_CRUISE } from './aero.js';

const LIFE = 4.6;          // s
const RATE = 55;           // releases per second per emitter
const K = Math.ceil(LIFE * RATE) + 4;
const MAXE = 128;          // emitters (texture rows)
const MAXSEG = 128;        // wake segments
const X_START = -6.2;      // aero frame
const X_END = 17;

const INDUCED = /* glsl */`
  uniform sampler2D uWake; uniform int uNSeg; uniform float uGain;
  vec3 induced(vec3 p) {
    vec3 u = vec3(0.0);
    for (int i = 0; i < ${MAXSEG}; i++) {
      if (i >= uNSeg) break;
      vec4 A = texelFetch(uWake, ivec2(2 * i, 0), 0);
      vec4 B = texelFetch(uWake, ivec2(2 * i + 1, 0), 0);
      vec3 r1 = p - A.xyz, r2 = p - B.xyz, r0 = B.xyz - A.xyz;
      vec3 c = cross(r1, r2);
      float k = A.w * 0.0795774715 * dot(r0, r1 / (length(r1) + 1e-6) - r2 / (length(r2) + 1e-6))
              / (dot(c, c) + B.w * dot(r0, r0));
      u += k * c;
    }
    return u * uGain;
  }`;

// alpha and colour shared by both draws
const LOOK = /* glsl */`
  uniform sampler2D uState; uniform float uLife; uniform float uXEnd; uniform float uRakeRows; uniform float uRakeDim;
  float rowGain(float row) { return row < uRakeRows ? uRakeDim : 1.0; }
  float smokeAlpha(vec4 s) {
    if (s.w > uLife || s.x > uXEnd) return 0.0;
    float fadeIn = min(1.0, s.w / 0.3);
    float fadeOut = min(1.0, min((uLife - s.w) / 1.4, (uXEnd - s.x) / 9.0));
    return fadeIn * max(fadeOut, 0.0) / (1.0 + 0.05 * max(s.x, 0.0));
  }
  float smokeHeat(vec3 p) {
    vec3 w = induced(p);
    return clamp(length(w.yz) / ${V_CRUISE.toFixed(1)} * 2.4, 0.0, 1.0);
  }`;

export class Smoke {
  constructor(wake, renderer) {
    this.wake = wake;
    this.renderer = renderer;
    this.U = 5.5;            // m/s on screen
    this.on = true;
    this.mode = 'both';
    this.T = 0;
    this.onTime = 0;
    this.wasOn = false;
    this.kill = true;

    // ---- emitters ----
    this.emit = Array.from({ length: MAXE }, () => new THREE.Vector4(0, 0, 0, 0));
    this.kinds = [];
    this.layout(15, 0.5);
    this.E = this.kinds.length;

    // ---- wake segments as a data texture: two texels per segment ----
    this.wakeData = new Float32Array(MAXSEG * 2 * 4);
    this.wakeTex = new THREE.DataTexture(this.wakeData, MAXSEG * 2, 1, THREE.RGBAFormat, THREE.FloatType);
    this.wakeTex.minFilter = this.wakeTex.magFilter = THREE.NearestFilter;
    this.wakeTex.needsUpdate = true;

    const shared = {
      uWake: { value: this.wakeTex }, uNSeg: { value: 0 }, uGain: { value: 1 },
      uLife: { value: LIFE }, uXEnd: { value: X_END }, uRakeRows: { value: 26 }, uRakeDim: { value: 0.45 },
    };
    this.shared = shared;

    // ---- state ping-pong ----
    const rtOpts = { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false };
    this.rt = [new THREE.WebGLRenderTarget(K, this.E, rtOpts), new THREE.WebGLRenderTarget(K, this.E, rtOpts)];
    this.cur = 0;
    this.sim = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        ...shared,
        uState: { value: null }, uT: { value: 0 }, uDt: { value: 0 }, uU: { value: this.U }, uScale: { value: 1 },
        uOnTime: { value: 0 }, uKill: { value: 1 }, uEmit: { value: this.emit },
      },
      vertexShader: /* glsl */`void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform sampler2D uState; uniform float uT, uDt, uU, uScale, uOnTime, uKill, uLife, uXEnd;
        uniform vec4 uEmit[${MAXE}];
        layout(location = 0) out highp vec4 fragOut;
        ${INDUCED}
        const float RATE = ${RATE.toFixed(1)};
        const float PERIOD = ${(K / RATE).toFixed(6)};
        void main() {
          ivec2 ij = ivec2(gl_FragCoord.xy);
          vec4 s = texelFetch(uState, ij, 0);
          if (uKill > 0.5) { fragOut = vec4(0.0, 0.0, 0.0, 1e4); return; }
          float age = s.w + uDt;
          float since = mod(uT - float(ij.x) / RATE, PERIOD);   // time since this slot's latest release
          // a release came round since this particle left (half an interval of slack absorbs rounding)
          if (since + 0.5 / RATE < age) {
            vec4 em = uEmit[ij.y];
            if (em.w > 0.5 && uT - since >= uOnTime) fragOut = vec4(${X_START.toFixed(2)} + uU * since, em.y, em.z, since);
            else fragOut = vec4(0.0, 0.0, 0.0, 1e4);
            return;
          }
          vec3 p = s.xyz;
          if (age > uLife || p.x > uXEnd) { fragOut = vec4(p, min(age, 1e4)); return; }
          vec3 v1 = vec3(uU, 0.0, 0.0) + induced(p) * uScale;
          vec3 pm = p + 0.5 * uDt * v1;
          vec3 v2 = vec3(uU, 0.0, 0.0) + induced(pm) * uScale;
          fragOut = vec4(p + uDt * v2, age);
        }`,
    });
    this.quadScene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.sim);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // ---- puffs ----
    const n = K * this.E;
    const ref = new Float32Array(n * 2);
    const seed = new Float32Array(n);
    for (let e = 0, i = 0; e < this.E; e++) for (let k = 0; k < K; k++, i++) { ref[i * 2] = k; ref[i * 2 + 1] = e; seed[i] = Math.random(); }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    pg.setAttribute('aRef', new THREE.BufferAttribute(ref, 2));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const look = {
      uState: { value: null },
      uCold: { value: new THREE.Color('#cfe6f5') },
      uHot: { value: new THREE.Color('#3aa0d8') },
      uBright: { value: 1 },
    };
    this.look = look;
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...shared, ...look, uScale: { value: 600 } },
      vertexShader: /* glsl */`
        in vec2 aRef; in float aSeed;
        uniform float uScale;
        ${INDUCED}
        ${LOOK}
        out float vA; out float vH;
        void main() {
          vec4 s = texelFetch(uState, ivec2(aRef), 0);
          float a = smokeAlpha(s) * rowGain(aRef.y);
          if (a <= 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; vH = 0.0; return; }
          vec4 mv = modelViewMatrix * vec4(s.xyz, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          vH = smokeHeat(s.xyz);
          float size = (0.30 + 0.2 * aSeed) * (1.0 + 0.5 * vH) * (1.0 + 0.03 * max(s.x, 0.0));
          gl_PointSize = clamp(size * uScale / d, 1.0, 80.0);
          vA = a * smoothstep(0.6, 2.5, d);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uCold; uniform vec3 uHot; uniform float uBright;
        in float vA; in float vH;
        layout(location = 0) out highp vec4 fragOut;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float a = exp(-r2 * 2.6) * vA * uBright;
          fragOut = vec4(mix(uCold, uHot, vH) * a * 0.06, 1.0);
        }`,
    });
    this.points = new THREE.Points(pg, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;

    // ---- filaments: slot k joined to slot k+1 of the same emitter ----
    const segs = (K - 1) * this.E;
    const lref = new Float32Array(segs * 2 * 4);
    let o = 0;
    for (let e = 0; e < this.E; e++) {
      for (let k = 0; k < K - 1; k++) {
        lref.set([k, e, k + 1, e], o); o += 4;
        lref.set([k + 1, e, k, e], o); o += 4;
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segs * 2 * 3), 3));
    lg.setAttribute('aRef', new THREE.BufferAttribute(lref, 4));
    this.lineMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...shared, ...look },
      vertexShader: /* glsl */`
        in vec4 aRef;
        ${INDUCED}
        ${LOOK}
        out float vA; out float vH;
        void main() {
          vec4 s = texelFetch(uState, ivec2(aRef.xy), 0);
          vec4 q = texelFetch(uState, ivec2(aRef.zw), 0);
          // neighbours in time only: released one interval apart, and close in space
          float gap = abs(s.w - q.w) * ${RATE.toFixed(1)};
          vec3 dd = s.xyz - q.xyz;
          float a = min(smokeAlpha(s), smokeAlpha(q));
          if (a <= 0.002 || gap > 1.5 || dot(dd, dd) > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; vH = 0.0; return; }
          gl_Position = projectionMatrix * modelViewMatrix * vec4(s.xyz, 1.0);
          vA = smokeAlpha(s) * rowGain(aRef.y);
          vH = smokeHeat(s.xyz);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uCold; uniform vec3 uHot; uniform float uBright;
        in float vA; in float vH;
        layout(location = 0) out highp vec4 fragOut;
        void main() { fragOut = vec4(mix(uCold, uHot, vH) * vA * uBright * 0.5, 1.0); }`,
    });
    this.lines = new THREE.LineSegments(lg, this.lineMaterial);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 11;
    this.points.add(this.lines);
  }

  // emitter positions in the aero frame: a full-span rake row, and rings centred on each wingtip.
  // yTip: height of the tip above the wing root's quarter chord
  layout(span, yTip) {
    const kinds = this.kinds;
    let i = 0;
    const set = (kind, y, z) => { kinds[i] = kind; this.emit[i].set(0, y, z, this.emit[i].w); i++; };
    for (let k = -13; k <= 13; k++) if (k !== 0) set('rake', 0.32, k);
    const h = span / 2;
    for (const side of [1, -1]) {
      const zc = side * (h - 0.1);
      const rings = [[0.1, 5], [0.2, 9], [0.32, 13], [0.46, 17], [0.62, 3]];
      for (let r = 0; r < rings.length; r++) {
        const [R, n] = rings[r];
        for (let q = 0; q < n; q++) {
          const a = (q / n) * Math.PI * 2 + r * 0.4;
          set('tips', yTip + R * Math.sin(a), zc + R * Math.cos(a));
        }
      }
    }
    for (let j = 0; j < i; j++) this.emit[j].w = (this.on && (this.mode === 'both' || this.mode === kinds[j])) ? 1 : 0;
  }

  step(dt, span, yTip = 0.5) {
    this.layout(span, yTip);
    if (this.on && !this.wasOn) this.onTime = this.T;
    this.wasOn = this.on;
    this.T += dt;

    // wake → texture
    const w = this.wake, d = this.wakeData;
    const nSeg = Math.min(w.count, MAXSEG);
    for (let i = 0; i < nSeg; i++) {
      const o = i * 8;
      d[o] = w.seg[o]; d[o + 1] = w.seg[o + 1]; d[o + 2] = w.seg[o + 2]; d[o + 3] = w.seg[o + 6];
      d[o + 4] = w.seg[o + 3]; d[o + 5] = w.seg[o + 4]; d[o + 6] = w.seg[o + 5]; d[o + 7] = w.seg[o + 7];
    }
    this.wakeTex.needsUpdate = true;
    this.shared.uNSeg.value = nSeg;
    this.shared.uGain.value = w.gain;

    const u = this.sim.uniforms;
    u.uState.value = this.rt[this.cur].texture;
    u.uT.value = this.T;
    u.uDt.value = dt;
    u.uU.value = this.U;
    u.uScale.value = this.U / V_CRUISE;
    u.uOnTime.value = this.onTime;
    u.uKill.value = this.kill ? 1 : 0;
    this.kill = false;
    const next = 1 - this.cur;
    const r = this.renderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rt[next]);
    r.render(this.quadScene, this.quadCam);
    r.setRenderTarget(prev);
    this.cur = next;
    this.look.uState.value = this.rt[this.cur].texture;
  }

  clear() {
    this.kill = true;
    this.onTime = this.T;
  }
}
