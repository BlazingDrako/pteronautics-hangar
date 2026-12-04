// Pteronautics Hangar — prototype of the first ten seconds:
// lights come up on a glider, you pull a wingtip, and the smoke shows the tip vortex change.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { figures, Wake, SPAN_MIN, SPAN_MAX } from './aero.js';
import { Glider } from './glider.js';
import { Hangar } from './hangar.js';
import { Smoke } from './gpuSmoke.js';

const canvas = document.getElementById('view');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- renderer, scene, camera ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch (e) {
  document.getElementById('fallback').hidden = false;
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x040609);
scene.fog = new THREE.FogExp2(0x070a0f, 0.021);

const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 200);
const HERO_POS = new THREE.Vector3(18.5, 6.6, 16.5);
const HERO_TARGET = new THREE.Vector3(0.2, 2.6, 0.3);
const START_POS = new THREE.Vector3(30, 9.5, 27);
camera.position.copy(START_POS);

const controls = new OrbitControls(camera, canvas);
controls.target.copy(HERO_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 4.5;
controls.maxDistance = 34;
controls.maxPolarAngle = Math.PI / 2 - 0.04;
controls.enabled = false;

// ---------- the hangar, its reflections, the glider ----------
const hangar = new Hangar(scene);

// capture the hangar (lamps lit) as the environment the gelcoat and floor reflect
{
  for (const L of hangar.lamps) L.tubeMat.color.setRGB(2.6, 2.9, 3.2);
  hangar.leakMat.color.setRGB(0.6, 1.0, 1.4);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(scene, 0.03, 0.1, 100, { position: new THREE.Vector3(0, 3, 0) });
  scene.environment = env.texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  for (const L of hangar.lamps) L.tubeMat.color.setRGB(0, 0, 0);
  hangar.leakMat.color.set(0x6fb4e0);
}

const glider = new Glider();
glider.group.position.set(0, 2.75, 0);
scene.add(glider.group);
const aeroOrigin = new THREE.Vector3(0, 2.75 + 0.2, 0);   // the wing root's quarter chord

const wake = new Wake();
const smoke = new Smoke(wake, renderer);
smoke.points.position.copy(aeroOrigin);
scene.add(smoke.points);
hangar.buildRig(glider.group, aeroOrigin, -6.2);

// wingtip handles: a glowing ring with a pair of arrows, and a larger invisible hit target
const handleMat = new THREE.MeshBasicMaterial({ color: 0x3aa0d8, transparent: true, opacity: 0 });
const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
const handles = [1, -1].map((side) => {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.016, 10, 64), handleMat);
  ring.rotation.y = Math.PI / 2;   // ring in the x–y plane, around the span axis
  const arrowGeo = new THREE.ConeGeometry(0.07, 0.18, 16);
  arrowGeo.rotateX(Math.PI / 2 * side);
  const arrow = new THREE.Mesh(arrowGeo, handleMat);
  arrow.position.z = 0.5 * side;
  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.85, 12, 8), hitMat);
  hit.userData.side = side;
  g.add(ring, arrow, hit);
  glider.group.add(g);
  return { g, ring, arrow, hit, side };
});

// ---------- post-processing ----------
const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(Math.min(devicePixelRatio, 2));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.5, 0.6, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uT: { value: 0 }, uAspect: { value: innerWidth / innerHeight } },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uT; uniform float uAspect; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5; d.x *= uAspect;
      // a touch of lateral colour at the edges, like a real lens
      float r2 = dot(d, d);
      vec2 off = (vUv - 0.5) * r2 * 0.006;
      vec3 c;
      c.r = texture2D(tDiffuse, vUv + off).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv - off).b;
      c *= mix(1.0, 0.55, smoothstep(0.25, 1.15, r2 * 1.6));          // vignette
      c += (hash(vUv * 1000.0 + uT) - 0.5) * 0.022;                    // grain
      gl_FragColor = vec4(c, 1.0);
    }`,
});
composer.addPass(grade);

// ---------- state ----------
const SPAN0 = 15;
const state = {
  span: SPAN0, vel: 0, target: SPAN0,
  flex: 0, flexVel: 0,             // wobble of the tips, driven by the span's acceleration
  dragging: null, hover: null,
  grabFig: figures(SPAN0),
  touched: false, lastRelease: -10,
};

// ---------- the intro ----------
let t = 0;
let introStart = 0;
let introDone = false;
const workAim = new THREE.Vector3();
const AIM_PATH = [new THREE.Vector3(-4.5, 2.4, -3), new THREE.Vector3(1.5, 3.3, 2.5), new THREE.Vector3(4.6, 3.6, 0.2), new THREE.Vector3(0.4, 2.9, 0.4)];
const ease = (x) => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
function aimAt(u) {
  u = Math.min(0.9999, Math.max(0, u)) * (AIM_PATH.length - 1);
  const i = Math.floor(u), f = ease(u - i);
  return workAim.copy(AIM_PATH[i]).lerp(AIM_PATH[i + 1], f);
}

function startIntro() {
  introStart = t;
  introDone = false;
  document.body.classList.remove('ready');
  document.getElementById('veil').classList.remove('gone');
  for (const L of hangar.lamps) { L.target = 0; L.level = 0; L.flick = 0; }
  hangar.fill.intensity = 0;
  hangar.dustMat.uniforms.uLevel.value = 0;
  smoke.on = false; smoke.clear();
  controls.enabled = false;
  camera.position.copy(START_POS);
  controls.target.copy(HERO_TARGET);
  setTimeout(() => document.getElementById('veil').classList.add('gone'), 250);
  introTimers.forEach(clearTimeout);
  introTimers = [setTimeout(() => hangar.switchOn(0.16), 2400)];
}
let introTimers = [];

function finishIntro() {
  introDone = true;
  hangar.allOn();
  hangar.fill.intensity = 0.55;
  hangar.dustMat.uniforms.uLevel.value = 1;
  smoke.on = smokeMode !== 'off';
  controls.enabled = true;
  document.body.classList.add('ready');
  document.getElementById('veil').classList.add('gone');
  hangar.aimWork(aimAt(1), 0.32);
}

function skipIntro() {
  if (introDone) return;
  introTimers.forEach(clearTimeout);
  camera.position.copy(HERO_POS);
  controls.target.copy(HERO_TARGET);
  finishIntro();
}

function runIntro(dt) {
  const s = t - introStart;
  // work lamp: clicks on at 0.5 s and sweeps the glider, then settles as a warm rim light
  const lampOn = s < 0.5 ? 0 : s < 0.56 ? 1 : s < 0.62 ? 0.15 : 1;
  const settle = 1 - 0.68 * ease((s - 3.4) / 1.2);
  hangar.aimWork(aimAt((s - 0.55) / 3.2), lampOn * settle);
  // camera pushes in
  const c = Math.min(1, s / 5.0);
  camera.position.lerpVectors(START_POS, HERO_POS, 1 - Math.pow(1 - c, 3));
  hangar.fill.intensity = 0.55 * ease((s - 2.6) / 1.5);
  hangar.dustMat.uniforms.uLevel.value = ease((s - 0.6) / 2.0);
  if (s > 3.3 && !smoke.on && smokeMode !== 'off') smoke.on = true;
  if (s > 3.8 && !document.body.classList.contains('ready')) document.body.classList.add('ready');
  if (s > 5.0) finishIntro();
}

// ---------- interaction ----------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const tmpV = new THREE.Vector3();
const plane = new THREE.Plane();

function setNdc(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function pickHandle(e) {
  setNdc(e);
  const hits = ray.intersectObjects(handles.map((h) => h.hit), false);
  return hits.length ? handles.find((h) => h.hit === hits[0].object) : null;
}

canvas.addEventListener('pointerdown', (e) => {
  if (!introDone) { skipIntro(); return; }
  const h = pickHandle(e);
  if (!h) return;
  e.stopImmediatePropagation();
  state.dragging = h;
  state.grabFig = figures(state.span);
  state.touched = true;
  controls.enabled = false;
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('grabbing');
  audioKick();
}, { capture: true });

canvas.addEventListener('pointermove', (e) => {
  if (state.dragging) {
    setNdc(e);
    // a plane through the span axis that faces the camera as squarely as it can
    const n = tmpV.subVectors(camera.position, controls.target);
    n.z = 0;
    if (n.lengthSq() < 1e-4) n.set(0, 1, 0);
    n.normalize();
    plane.setFromNormalAndCoplanarPoint(n, glider.group.localToWorld(state.dragging.g.position.clone()));
    const p = new THREE.Vector3();
    if (ray.ray.intersectPlane(plane, p)) {
      const raw = 2 * state.dragging.side * (p.z - glider.group.position.z);
      // rubber band past the limits
      let tgt = raw;
      if (raw > SPAN_MAX) tgt = SPAN_MAX + (1 - Math.exp(-(raw - SPAN_MAX) / 3)) * 1.2;
      if (raw < SPAN_MIN) tgt = SPAN_MIN - (1 - Math.exp(-(SPAN_MIN - raw) / 3)) * 1.2;
      state.target = tgt;
    }
    return;
  }
  if (!introDone) return;
  const h = pickHandle(e);
  state.hover = h;
  canvas.classList.toggle('grab', !!h);
});

function endDrag(e) {
  if (!state.dragging) return;
  state.dragging = null;
  state.target = Math.min(SPAN_MAX, Math.max(SPAN_MIN, state.target));
  state.lastRelease = t;
  controls.enabled = true;
  canvas.classList.remove('grabbing');
  try { canvas.releasePointerCapture(e.pointerId); } catch { /* already released */ }
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------- layers ----------
let smokeMode = 'both';
function setSmoke(mode) {
  smokeMode = mode;
  document.querySelectorAll('[data-smoke]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.smoke === mode)));
  if (mode === 'off') { smoke.on = false; }
  else { smoke.mode = mode; if (introDone || t - introStart > 3.3) smoke.on = true; }
}
document.querySelectorAll('[data-smoke]').forEach((b) => b.addEventListener('click', () => setSmoke(b.dataset.smoke)));
const liftBtn = document.getElementById('lift');
function toggleLift() {
  glider.liftTarget = glider.liftTarget ? 0 : 1;
  liftBtn.setAttribute('aria-pressed', String(!!glider.liftTarget));
}
liftBtn.addEventListener('click', toggleLift);
document.getElementById('replay').addEventListener('click', () => { state.target = SPAN0; startIntro(); });

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (!introDone) { skipIntro(); return; }
  const k = e.key.toLowerCase();
  if (k === '[' || k === ']') {
    state.grabFig = state.touched ? state.grabFig : figures(state.span);
    state.touched = true;
    state.target = Math.min(SPAN_MAX, Math.max(SPAN_MIN, Math.round((state.target + (k === ']' ? 1 : -1)) * 2) / 2));
    state.lastRelease = t;
  } else if (k === 'l') toggleLift();
  else if (k === 's') {
    const order = ['both', 'rake', 'tips', 'off'];
    setSmoke(order[(order.indexOf(smokeMode) + 1) % order.length]);
  } else if (k === 'r') { state.target = SPAN0; state.lastRelease = t; }
});

// ---------- sound: air over the wing, louder while the wing is moving ----------
const soundBtn = document.getElementById('sound');
let audio = null;
function audioKick() { if (audio && audio.ctx.state === 'suspended') audio.ctx.resume(); }
soundBtn.addEventListener('click', () => {
  if (!audio) {
    const ctx = new AudioContext();
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.7;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(bp).connect(gain).connect(ctx.destination);
    src.start();
    audio = { ctx, bp, gain, on: false };
  }
  audio.on = !audio.on;
  audioKick();
  soundBtn.setAttribute('aria-pressed', String(audio.on));
});

// ---------- readouts ----------
const ro = {};
document.querySelectorAll('.ro').forEach((el) => { ro[el.dataset.k] = { el, v: el.querySelector('.ro-v b'), d: el.querySelector('.ro-d') }; });
const LO = figures(SPAN_MIN), HI = figures(SPAN_MAX);
const fmt = (x, n) => x.toFixed(n);
function setRo(k, val, digits, delta, unit, betterUp, lo, hi) {
  const r = ro[k];
  r.v.textContent = fmt(val, digits);
  r.el.style.setProperty('--p', `${Math.max(2, Math.min(100, (val - lo) / (hi - lo) * 100))}%`);
  if (state.touched && Math.abs(delta) >= Math.pow(10, -digits) / 2) {
    const sign = delta > 0 ? '+' : '−';
    r.d.textContent = `${sign}${fmt(Math.abs(delta), digits)}${unit} since grab`;
    const good = betterUp === null ? null : (delta > 0) === betterUp;
    r.d.className = 'ro-d' + (good === null ? '' : good ? ' good' : ' bad');
  } else { r.d.textContent = ''; r.d.className = 'ro-d'; }
}
let roClock = 0;
function updateReadouts(f) {
  const g = state.grabFig;
  setRo('span', f.span, 1, f.span - g.span, ' m', null, LO.span, HI.span);
  setRo('AR', f.AR, 1, f.AR - g.AR, '', null, LO.AR, HI.AR);
  setRo('ld', f.ldMax, 0, f.ldMax - g.ldMax, '', true, LO.ldMax, HI.ldMax);
  setRo('gamma', f.gamma0, 1, f.gamma0 - g.gamma0, '', false, HI.gamma0, LO.gamma0);
  setRo('moment', f.rootMoment / 1000, 1, (f.rootMoment - g.rootMoment) / 1000, '', false, LO.rootMoment / 1000, HI.rootMoment / 1000);
}

// the label that rides on a wingtip
const tag = document.getElementById('tag');
const tagText = document.getElementById('tagText');
function updateTag(f) {
  if (!introDone && t - introStart < 4.2) { tag.hidden = true; return; }
  const live = !!state.dragging || t - state.lastRelease < 1.4;
  const show = !state.touched || live || state.hover;
  tag.hidden = !show;
  if (!show) return;
  // the tip nearer the camera, or the one in hand
  let h = state.dragging || state.hover;
  if (!h) {
    const d0 = glider.group.localToWorld(handles[0].g.position.clone()).distanceTo(camera.position);
    const d1 = glider.group.localToWorld(handles[1].g.position.clone()).distanceTo(camera.position);
    h = d0 < d1 ? handles[0] : handles[1];
  }
  const p = glider.group.localToWorld(h.g.position.clone()).project(camera);
  const x = (p.x * 0.5 + 0.5) * innerWidth, y = (-p.y * 0.5 + 0.5) * innerHeight;
  const tw = tag.offsetWidth || 160, th = tag.offsetHeight || 32;
  const tx = Math.min(innerWidth - tw - 12, Math.max(12, x + 28));
  const ty = Math.min(innerHeight - th - 120, Math.max(64, y - 46));
  tag.style.transform = `translate(${Math.round(tx)}px, ${Math.round(ty)}px)`;
  tag.classList.toggle('live', live);
  tagText.innerHTML = live || state.touched
    ? `<b>${f.span.toFixed(1)} m</b> span · glide <b>${f.ldMax.toFixed(0)}:1</b>`
    : 'Pull the wingtip';
}

// ---------- loop ----------
const clock = new THREE.Clock();
let lastWakeSpan = -1;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 1 / 30);
  t += dt;

  if (!introDone) runIntro(dt);

  // span spring: slightly underdamped so the wing has weight
  const k = 140, c = 2 * 0.52 * Math.sqrt(k);
  const acc = k * (state.target - state.span) - c * state.vel;
  state.vel += acc * dt;
  state.span += state.vel * dt;
  // tip wobble: a stiffer, lightly damped mode pushed by the span's acceleration
  const kf = 260, cf = 2 * 0.12 * Math.sqrt(kf);
  const af = -kf * state.flex - cf * state.flexVel - acc * 0.0035;
  state.flexVel += af * dt;
  state.flex += state.flexVel * dt;
  const span = Math.max(SPAN_MIN - 1.5, Math.min(SPAN_MAX + 1.5, state.span));

  glider.update(span, state.flex, dt);
  const f = glider.fig;
  if (Math.abs(span - lastWakeSpan) > 1e-4 || Math.abs(state.flexVel) > 1e-3) {
    wake.build(span, f.gamma0, (eta) => glider.yAt(eta));
    lastWakeSpan = span;
  }
  const yTip = glider.tipY - 0.2;            // tip height above the wing root
  smoke.step(dt, span, yTip);
  hangar.placeWands(span, aeroOrigin.y + yTip);
  for (const w of hangar.wands) w.glowMat.opacity = smoke.on && smokeMode !== 'rake' ? 0.9 : 0;
  hangar.update(dt, t);

  // handles sit at the tips; they glow when the lights are up and swell under the pointer
  const glowIn = introDone ? 1 : ease((t - introStart - 4.0) / 0.8);
  handles.forEach((h, i) => {
    const tip = glider.tips[i].position;
    h.g.position.set(tip.x, tip.y, tip.z + h.side * 0.12);
    const active = state.dragging === h || state.hover === h;
    const s = active ? 1.25 : 1 + (state.touched ? 0 : 0.08 * Math.sin(t * 3.2));
    h.g.scale.setScalar(h.g.scale.x + (s - h.g.scale.x) * Math.min(1, dt * 10));
  });
  handleMat.opacity = 0.85 * glowIn;
  handleMat.color.setHex(state.dragging ? 0xff8b72 : 0x3aa0d8);

  if (audio) {
    const target = audio.on ? 0.05 + Math.min(0.25, Math.abs(state.vel) * 0.02) : 0;
    audio.gain.gain.setTargetAtTime(target, audio.ctx.currentTime, 0.08);
    audio.bp.frequency.setTargetAtTime(420 + Math.min(1200, Math.abs(state.vel) * 90), audio.ctx.currentTime, 0.1);
  }

  if (introDone) controls.update();
  else camera.lookAt(controls.target);

  roClock += dt;
  if (roClock > 0.05) { roClock = 0; updateReadouts(f); }
  updateTag(f);

  grade.uniforms.uT.value = t % 10;
  composer.render();
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight, false);
  composer.setSize(innerWidth, innerHeight);
  grade.uniforms.uAspect.value = innerWidth / innerHeight;
  smoke.material.uniforms.uScale.value = 600 * innerHeight / 900;
});
smoke.material.uniforms.uScale.value = 600 * innerHeight / 900;

if (reduced) { introStart = -10; camera.position.copy(HERO_POS); finishIntro(); }
else startIntro();
frame();

// for poking at it from the console
window.hangar = { state, glider, smoke, wake, camera, controls, renderer, scene, composer, hangar, bloom };
