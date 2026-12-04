// The hangar: polished concrete, steel trusses, high-bay lights with visible light cones,
// a work lamp for the opening sweep, dust in the air, the glider's stand, the smoke rake and the tip wands.
import * as THREE from 'three';

const W = 64, D = 48, H = 15;          // hangar size (x, z, height)

function floorTexture() {
  const S = 2048;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#20252c';
  g.fillRect(0, 0, S, S);
  // mottled concrete
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 20 + Math.random() * 120;
    const v = Math.random() < 0.5 ? 255 : 0;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${v},${v},${v},${0.018 + Math.random() * 0.02})`);
    gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const m = S / W; // px per metre (texture spans the hangar width)
  // slab joints every 4 m
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.lineWidth = 2;
  for (let x = 0; x <= W; x += 4) { g.beginPath(); g.moveTo(x * m, 0); g.lineTo(x * m, S); g.stroke(); }
  for (let z = 0; z <= W; z += 4) { g.beginPath(); g.moveTo(0, z * m); g.lineTo(S, z * m); g.stroke(); }
  const cx = S / 2, cy = S / 2;
  // bay outline in safety yellow
  g.strokeStyle = 'rgba(233,177,60,0.55)';
  g.lineWidth = 0.14 * m;
  g.strokeRect(cx - 17 * m, cy - 15 * m, 34 * m, 30 * m);
  // hatching at the bay corners
  g.save();
  g.beginPath(); g.rect(cx - 17 * m, cy + 13.6 * m, 34 * m, 1.4 * m); g.clip();
  g.strokeStyle = 'rgba(233,177,60,0.35)'; g.lineWidth = 0.3 * m;
  for (let x = -20; x < 20; x += 1) { g.beginPath(); g.moveTo(cx + x * m, cy + 15 * m); g.lineTo(cx + (x + 1.4) * m, cy + 13.6 * m); g.stroke(); }
  g.restore();
  // turntable circle with degree ticks
  g.strokeStyle = 'rgba(230,236,244,0.22)';
  g.lineWidth = 0.06 * m;
  g.beginPath(); g.arc(cx, cy, 9 * m, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(cx, cy, 9.6 * m, 0, Math.PI * 2); g.stroke();
  for (let a = 0; a < 360; a += 5) {
    const t = a * Math.PI / 180, l = a % 30 === 0 ? 0.6 : 0.25;
    g.beginPath();
    g.moveTo(cx + Math.cos(t) * 9.6 * m, cy + Math.sin(t) * 9.6 * m);
    g.lineTo(cx + Math.cos(t) * (9.6 + l) * m, cy + Math.sin(t) * (9.6 + l) * m);
    g.stroke();
  }
  // flow direction arrows and the centreline
  g.strokeStyle = 'rgba(58,160,216,0.35)';
  g.setLineDash([0.8 * m, 0.6 * m]);
  g.beginPath(); g.moveTo(cx - 16 * m, cy); g.lineTo(cx + 16 * m, cy); g.stroke();
  g.setLineDash([]);
  g.fillStyle = 'rgba(58,160,216,0.4)';
  for (const x of [-14, 12]) {
    g.beginPath(); g.moveTo(cx + (x + 1.6) * m, cy); g.lineTo(cx + x * m, cy - 0.5 * m); g.lineTo(cx + x * m, cy + 0.5 * m); g.fill();
  }
  // stencils
  g.fillStyle = 'rgba(230,236,244,0.13)';
  g.font = `600 ${1.3 * m}px "Space Grotesk", sans-serif`;
  g.textAlign = 'center';
  g.save(); g.translate(cx - 13 * m, cy + 11.5 * m); g.fillText('BAY 01', 0, 0); g.restore();
  g.font = `600 ${0.6 * m}px "JetBrains Mono", monospace`;
  g.fillStyle = 'rgba(233,177,60,0.45)';
  g.fillText('FLOW  →', cx + 13 * m, cy - 1 * m);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function roughTexture() {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#8a8a8a';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 6 + Math.random() * 50;
    const v = Math.random() < 0.6 ? 40 : 200;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${v},${v},${v},0.25)`);
    gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  return t;
}

function wallTexture() {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 256;
  const g = cv.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#0b0f15'); gr.addColorStop(1, '#151b23');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
  for (let x = 0; x < 512; x += 16) {
    g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(x, 0, 3, 256);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + 8, 0, 2, 256);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// soft additive cone under a lamp
function lightCone(top, bottom, height, color) {
  const geo = new THREE.CylinderGeometry(top, bottom, height, 48, 1, true);
  geo.translate(0, -height / 2, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uLevel: { value: 0 }, uH: { value: height } },
    vertexShader: /* glsl */`
      varying float vY; varying vec3 vN; varying vec3 vV;
      void main() {
        vY = position.y;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uLevel; uniform float uH;
      varying float vY; varying vec3 vN; varying vec3 vV;
      void main() {
        float t = clamp(-vY / uH, 0.0, 1.0);
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
        float a = (1.0 - t) * (1.0 - t) * edge * 0.085 * uLevel;
        gl_FragColor = vec4(uColor * a, 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 5;
  return m;
}

export class Hangar {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.lamps = [];   // { level, target, mats, light, cone, flick }

    // ---- floor ----
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTexture(), roughness: 0.42, roughnessMap: roughTexture(), metalness: 0.0, envMapIntensity: 0.6,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, W), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.root.add(floor);

    // ---- walls ----
    const wt = wallTexture();
    const wallMat = new THREE.MeshStandardMaterial({ map: wt, roughness: 0.8, metalness: 0.2 });
    const mkWall = (w, x, z, ry) => {
      const t = wt.clone(); t.repeat.set(w / 8, 1); t.needsUpdate = true;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, H), wallMat.clone());
      m.material.map = t;
      m.position.set(x, H / 2, z); m.rotation.y = ry;
      m.receiveShadow = true;
      this.root.add(m);
    };
    mkWall(W, 0, -D / 2, 0);
    mkWall(W, 0, D / 2, Math.PI);
    mkWall(D, -W / 2, 0, Math.PI / 2);
    mkWall(D, W / 2, 0, -Math.PI / 2);
    // hangar door on the +x wall: light leaking through the seams
    const leak = new THREE.MeshBasicMaterial({ color: 0x6fb4e0 });
    this.leakMat = leak;
    for (let k = -3; k <= 3; k++) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.05, 11, 0.04), leak);
      seam.position.set(W / 2 - 0.05, 5.5, k * 4.2);
      this.root.add(seam);
    }
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 29), leak);
    sill.position.set(W / 2 - 0.05, 0.03, 0);
    this.root.add(sill);

    // ---- roof trusses ----
    const steel = new THREE.MeshStandardMaterial({ color: 0x1c232c, roughness: 0.55, metalness: 0.7 });
    for (let x = -W / 2 + 4; x < W / 2; x += 8) {
      const chord = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.45, D), steel);
      chord.position.set(x, H - 3.2, 0);
      this.root.add(chord);
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.35, D), steel);
      top.position.set(x, H - 0.6, 0);
      this.root.add(top);
      for (let z = -D / 2 + 2; z < D / 2; z += 3) {
        const diag = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.2, 0.12), steel);
        diag.position.set(x, H - 1.9, z);
        diag.rotation.x = ((z / 3) % 2 ? 1 : -1) * 0.75;
        this.root.add(diag);
      }
    }
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: 0x07090d, roughness: 1 }));
    ceil.rotation.x = Math.PI / 2; ceil.position.y = H;
    this.root.add(ceil);

    // ---- high-bay lights: 3 rows × 3, the middle row lights the glider ----
    const housing = new THREE.MeshStandardMaterial({ color: 0x2a323c, roughness: 0.4, metalness: 0.8 });
    let order = 0;
    for (const lx of [-8, 0, 8]) {
      for (const lz of [-9, 0, 9]) {
        const y = H - 3.9;
        const g = new THREE.Group();
        g.position.set(lx, y, lz);
        const box = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.18, 0.5), housing);
        g.add(box);
        const tubeMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
        const tube = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.06, 0.36), tubeMat);
        tube.position.y = -0.11;
        g.add(tube);
        const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 3.4), steel);
        wire.position.y = 1.8;
        g.add(wire);
        this.root.add(g);
        const lamp = { level: 0, target: 0, tubeMat, order: order++, flick: 0, light: null, cone: null };
        const near = Math.abs(lz) < 1 || (Math.abs(lx) < 1);
        if (near) {
          const cone = lightCone(0.5, 4.6, y - 0.1, 0xbfdcf0);
          cone.position.set(lx, y - 0.12, lz);
          this.root.add(cone);
          lamp.cone = cone;
        }
        if (Math.abs(lz) < 1) {
          const sp = new THREE.SpotLight(0xdcecff, 0, 30, 0.62, 0.65, 1.6);
          sp.position.set(lx, y - 0.2, lz);
          sp.target.position.set(lx * 0.6, 0, 0);
          this.root.add(sp, sp.target);
          if (lx === 0) {
            sp.castShadow = true;
            sp.shadow.mapSize.set(2048, 2048);
            sp.shadow.camera.near = 2; sp.shadow.camera.far = 20;
            sp.shadow.bias = -0.0002;
            sp.shadow.radius = 4;
            sp.shadow.blurSamples = 16;
          }
          lamp.light = sp;
          lamp.peak = lx === 0 ? 150 : 70;
        }
        this.lamps.push(lamp);
      }
    }
    // soft fill so nothing is pure black once the lights are on
    this.fill = new THREE.HemisphereLight(0x5a7a99, 0x0c0f14, 0);
    this.root.add(this.fill);

    // ---- work lamp on a tripod: the opening sweep, then a warm rim light ----
    const lampG = new THREE.Group();
    lampG.position.set(-9, 0, 7.5);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x15191f, roughness: 0.5, metalness: 0.6 });
    for (let k = 0; k < 3; k++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.2), legMat);
      const a = k * Math.PI * 2 / 3;
      leg.position.set(Math.cos(a) * 0.4, 1.0, Math.sin(a) * 0.4);
      leg.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
      lampG.add(leg);
    }
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.6), legMat);
    mast.position.y = 2.6;
    lampG.add(mast);
    const head = new THREE.Group();
    head.position.y = 3.4;
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 0.4, 24, 1, true), legMat);
    can.rotation.x = Math.PI / 2;
    head.add(can);
    this.workLens = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.26, 24), this.workLens);
    lens.position.z = 0.2;
    head.add(lens);
    lampG.add(head);
    this.root.add(lampG);
    this.workHead = head;
    this.work = new THREE.SpotLight(0xffd9a8, 0, 40, 0.28, 0.5, 1.4);
    this.work.position.set(-9, 3.4, 7.5);
    this.work.castShadow = true;
    this.work.shadow.mapSize.set(1024, 1024);
    this.work.shadow.bias = -0.0003;
    this.root.add(this.work, this.work.target);
    this.workCone = lightCone(0.25, 3.5, 14, 0xffd9a8);
    this.root.add(this.workCone);

    // ---- dust motes ----
    const N = 500;
    const dp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      dp[i * 3] = (Math.random() - 0.5) * 26;
      dp[i * 3 + 1] = Math.random() * 10;
      dp[i * 3 + 2] = (Math.random() - 0.5) * 24;
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    this.dustMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uT: { value: 0 }, uLevel: { value: 0 } },
      vertexShader: /* glsl */`
        uniform float uT; varying float vA;
        void main() {
          vec3 p = position;
          float s = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
          p.x += sin(uT * 0.13 + s * 30.0) * 0.6;
          p.y = mod(p.y + uT * (0.03 + 0.05 * s), 10.0);
          p.z += cos(uT * 0.11 + s * 20.0) * 0.6;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (1.2 + 2.0 * s) * 30.0 / -mv.z;
          // brighter inside the central light column
          float r = length(p.xz - vec2(0.0, 0.0));
          vA = (0.25 + 0.75 * smoothstep(7.0, 1.5, r)) * (0.4 + 0.6 * s);
        }`,
      fragmentShader: /* glsl */`
        uniform float uLevel; varying float vA;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float a = exp(-dot(p, p) * 4.0) * vA * uLevel * 0.3;
          gl_FragColor = vec4(vec3(0.85, 0.92, 1.0) * a, 1.0);
        }`,
    });
    const dust = new THREE.Points(dg, this.dustMat);
    dust.frustumCulled = false;
    this.root.add(dust);
  }

  // things that belong with the glider: the stand, the rake and the two tip wands
  buildRig(gliderGroup, aeroOrigin, xRake) {
    const metal = new THREE.MeshStandardMaterial({ color: 0x8d99a8, roughness: 0.28, metalness: 0.95 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a2028, roughness: 0.5, metalness: 0.6 });
    const gy = gliderGroup.position.y;
    // stand: base disc and a tapered pylon up into the pod
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.25, 0.12, 64), dark);
    base.position.set(gliderGroup.position.x - 0.7, 0.06, 0);
    base.receiveShadow = true; base.castShadow = true;
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x3aa0d8 });
    this.baseRingMat = ringMat;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.012, 8, 96), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(base.position.x, 0.125, 0);
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, gy - 0.45, 24), metal);
    pylon.position.set(base.position.x, (gy - 0.45) / 2 + 0.1, 0);
    pylon.castShadow = true;
    this.root.add(base, ring, pylon);

    // smoke rake: a bar across the tunnel with a nozzle per streak
    const y = aeroOrigin.y + 0.32;
    this.rake = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 28, 12), metal);
    bar.rotation.x = Math.PI / 2;
    bar.position.set(xRake - 0.12, y, 0);
    this.rake.add(bar);
    for (const z of [-14, 14]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, y), dark);
      post.position.set(xRake - 0.12, y / 2, z);
      post.castShadow = true;
      this.rake.add(post);
    }
    const nozzleGeo = new THREE.CylinderGeometry(0.012, 0.018, 0.16, 8);
    nozzleGeo.rotateZ(-Math.PI / 2);
    for (let k = -13; k <= 13; k++) {
      if (k === 0) continue;
      const n = new THREE.Mesh(nozzleGeo, metal);
      n.position.set(xRake - 0.04, y, k);
      this.rake.add(n);
    }
    this.root.add(this.rake);

    // tip wands: a pole with a ring head, sliding with each wingtip
    this.wands = [1, -1].map(() => {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 1, 12), metal);
      pole.castShadow = true;
      const head = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.022, 10, 64), metal);
      head.rotation.y = Math.PI / 2;
      const glowMat = new THREE.MeshBasicMaterial({ color: 0x3aa0d8, transparent: true, opacity: 0.0 });
      const glow = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.008, 8, 96), glowMat);
      glow.rotation.y = Math.PI / 2;
      glow.position.x = 0.03;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.06, 24), dark);
      g.add(pole, head, glow, foot);
      this.root.add(g);
      return { g, pole, head, glow, glowMat, foot };
    });
    this.xRake = xRake;
  }

  placeWands(span, yCoreWorld) {
    const h = span / 2;
    this.wands.forEach((w, i) => {
      const side = i === 0 ? 1 : -1;
      const z = side * (h - 0.1);
      w.g.position.set(this.xRake - 0.15, 0, z);
      w.pole.scale.y = yCoreWorld - 0.7;
      w.pole.position.y = (yCoreWorld - 0.7) / 2;
      w.head.position.y = yCoreWorld;
      w.glow.position.y = yCoreWorld;
      w.foot.position.y = 0.03;
    });
  }

  // lamp levels ease toward their targets; a lamp switched on flickers like a warming tube
  update(dt, t) {
    for (const L of this.lamps) {
      if (L.target > L.level) {
        L.flick += dt;
        const f = L.flick;
        const on = f > 0.42 || (f > 0.08 && f < 0.14) || (f > 0.22 && f < 0.27);
        L.level = on ? Math.min(L.target, L.level + dt * 3.5) : L.level * 0.3;
      } else L.level += (L.target - L.level) * Math.min(1, dt * 4);
      const v = L.level;
      L.tubeMat.color.setRGB(2.6 * v, 2.9 * v, 3.2 * v);
      if (L.light) L.light.intensity = L.peak * v;
      if (L.cone) L.cone.material.uniforms.uLevel.value = v;
    }
    this.dustMat.uniforms.uT.value = t;
  }

  switchOn(delayStep = 0.18) {
    // middle row first, then outward
    const sorted = [...this.lamps].sort((a, b) => (Math.abs(a.order % 3 - 1) - Math.abs(b.order % 3 - 1)) || a.order - b.order);
    sorted.forEach((L, i) => setTimeout(() => { L.target = 1; L.flick = 0; }, i * delayStep * 1000));
  }

  allOn() {
    for (const L of this.lamps) { L.target = 1; L.level = 1; L.flick = 1; }
  }

  // point the work lamp (and its cone) at a world position
  aimWork(target, level) {
    this.work.target.position.copy(target);
    this.work.intensity = 320 * level;
    this.workHead.lookAt(target.x, target.y, target.z);
    this.workLens.color.setRGB(3 * level, 2.6 * level, 2.0 * level);
    const cone = this.workCone;
    cone.position.copy(this.work.position);
    const dir = new THREE.Vector3().subVectors(target, this.work.position).normalize();
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    cone.material.uniforms.uLevel.value = level * 0.8;
  }
}
