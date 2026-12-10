import * as THREE from 'three';
import sceneFrag from './scene.frag.glsl?raw';
import postFrag from './post.frag.glsl?raw';
import { TIMELINE, DURATION } from './timeline.js';

const REC = new URLSearchParams(location.search).has('rec');
const meta = await (await fetch('assets/lights.json')).json();
const LIGHTS = meta.lights;
const ASPECT = meta.width / meta.height;
const TAN_HALF_V = Math.tan((54.4 / 2) * Math.PI / 180) / ASPECT; // 35mm 等效焦距

// ---------- renderer
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: REC });
renderer.setPixelRatio(1);
const loader = new THREE.TextureLoader();
const tex = (url, mip = true) => new Promise(r => loader.load(url, t => {
  t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = mip;
  t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  r(t);
}));
const [tColor, tNormal, tDepth, ...tA] = await Promise.all([
  tex('assets/color.jpg'), tex('assets/normal.jpg'), tex('assets/depth.png', false),
  ...LIGHTS.map(l => tex(`assets/A_${l.name}.png`)),
]);

const vert = `out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const sceneU = {
  tColor: { value: tColor }, tNormal: { value: tNormal }, tDepth: { value: tDepth },
  ...Object.fromEntries(tA.map((t, i) => [`tA${i}`, { value: t }])),
  k: { value: LIGHTS.map(() => 1) },
  lightCol: { value: LIGHTS.map(l => new THREE.Vector3(...l.color)) },
  lightUv: { value: LIGHTS.map(l => new THREE.Vector2(...l.uv)) },
  lightDepth: { value: LIGHTS.map(l => Math.min(l.depth, 30)) },
  depthRange: { value: new THREE.Vector2(...meta.depth_log_range) },
  aspect: { value: ASPECT }, tanHalfFov: { value: TAN_HALF_V },
  time: { value: 0 }, rain: { value: 1 }, fog: { value: 1 }, ripple: { value: 1 },
  orbPos: { value: new THREE.Vector3(0, 0, -5) }, orbCol: { value: new THREE.Vector3(0.55, 0.8, 1.0) }, orbI: { value: 0 },
};
const sceneMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader: sceneFrag, uniforms: sceneU });
const postU = {
  tScene: { value: null }, mode: { value: 0 }, bloom: { value: 1 }, grain: { value: 1 }, vignette: { value: 0.6 },
  time: { value: 0 }, aspect: { value: ASPECT }, res: { value: new THREE.Vector2() },
};
const postMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader: postFrag, uniforms: postU });
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sceneMat);
const cam = new THREE.OrthographicCamera();
let rt;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  rt?.dispose();
  rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  postU.res.value.set(w, h);
}
resize(); addEventListener('resize', resize);

// ---------- 狀態：全部由時間 t 推出來（錄影可重現）；互動時把事件插到時間軸上
const events = REC ? TIMELINE : [];
const hash = x => { const s = Math.sin(x * 127.1) * 43758.5453; return s - Math.floor(s); };
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x);

function lightValue(i, t) {
  const l = LIGHTS[i];
  let v = 1, from = 1, to = 1, t0 = -1e9, dur = 1, lastOn = -1e9;
  for (const e of events) {
    if (e.t > t) break;
    if (e.light !== l.name) continue;
    from = from + (to - from) * ease((e.t - t0) / dur);
    to = e.to; t0 = e.t;
    // 紙燈籠慢慢暗；燈泡關得快
    dur = e.dur ?? (to < from ? (l.kind === 'bulb' ? 0.35 : 1.6) : (l.kind === 'bulb' ? 0.25 : 1.0));
    if (to > from) lastOn = e.t;
  }
  v = from + (to - from) * ease((t - t0) / dur);
  // 燈泡開燈時閃幾下
  const since = t - lastOn;
  if (l.kind === 'bulb' && since >= 0 && since < 0.9) {
    const f = Math.floor(since * 22);
    if (hash(f + i * 13) < 0.45 * (1 - since / 0.9)) v *= 0.15;
  }
  // 紙燈籠的燭火微晃
  if (l.kind === 'paper' && v > 0.05) v *= 1 + 0.025 * (Math.sin(t * 7.3 + i) * 0.6 + Math.sin(t * 17.1 + i * 3) * 0.4);
  return Math.max(v, 0);
}
function track(name, t, def) {
  // 關鍵影格：[{t, v}]，數字線性內插、其他直接跳
  const ks = events.filter(e => e.track === name);
  if (!ks.length || t <= ks[0].t) return ks.length ? ks[0].v : def;
  for (let j = 0; j < ks.length - 1; j++) {
    const a = ks[j], b = ks[j + 1];
    if (t < b.t) {
      if (typeof a.v !== 'number' && !Array.isArray(a.v)) return a.v;
      const s = ease((t - a.t) / (b.t - a.t));
      return Array.isArray(a.v) ? a.v.map((x, n) => x + (b.v[n] - x) * s) : a.v + (b.v - a.v) * s;
    }
  }
  return ks.at(-1).v;
}
const uvToCam = ([u, v, z]) => new THREE.Vector3((u * 2 - 1) * TAN_HALF_V * ASPECT * z, (v * 2 - 1) * TAN_HALF_V * z, -z);

// ---------- UI
const panel = document.getElementById('lights');
const rows = LIGHTS.map((l, i) => {
  const b = document.createElement('button');
  b.innerHTML = `<i style="background:rgb(${l.color.map(c => Math.round(c * 255)).join(',')})"></i><span>${l.label}</span><b></b>`;
  b.onclick = () => { const on = lightValue(i, now()) > 0.5; addEvent({ light: l.name, to: on ? 0 : 1 }); };
  panel.appendChild(b);
  return b;
});
const toggles = {};
for (const el of document.querySelectorAll('[data-t]')) {
  toggles[el.dataset.t] = el;
  el.onclick = () => {
    const cur = track(el.dataset.t, now(), defaults[el.dataset.t]);
    const nv = el.dataset.t === 'mode' ? (cur ? 0 : 1) : el.dataset.t === 'orb' ? (cur > 0.5 ? 0 : 1) : (cur > 0.5 ? 0 : 1);
    addEvent({ track: el.dataset.t, v: cur }, -0.001); addEvent({ track: el.dataset.t, v: nv }, el.dataset.t === 'mode' ? 0 : 0.8);
  };
}
const defaults = { rain: 1, fog: 1, ripple: 1, mode: 0, orb: 0, orbPath: [0.5, 0.5, 6] };
const t0 = performance.now();
const now = () => (performance.now() - t0) / 1000;
function addEvent(e, dt = 0) { e.t = now() + dt; events.push(e); events.sort((a, b) => a.t - b.t); }

// 互動模式：拖曳畫面移動光球
if (!REC) {
  let drag = false;
  canvas.onpointerdown = e => { drag = true; move(e); };
  onpointerup = () => drag = false;
  canvas.onpointermove = e => drag && move(e);
  function move(e) {
    const u = e.clientX / innerWidth, v = 1 - e.clientY / innerHeight;
    const z = Math.max(1.6, Math.min(12, 2.2 + (v - 0.15) * 14));
    addEvent({ track: 'orbPath', v: [u, v, z] }); addEvent({ track: 'orb', v: 1 });
  }
}

const hud = document.getElementById('hud'), stamp = document.getElementById('stamp');
function render(t) {
  const k = LIGHTS.map((_, i) => lightValue(i, t));
  sceneU.k.value = k;
  sceneU.time.value = t; postU.time.value = t;
  sceneU.rain.value = track('rain', t, 1); sceneU.fog.value = track('fog', t, 1); sceneU.ripple.value = track('ripple', t, 1);
  const orb = track('orb', t, 0);
  sceneU.orbI.value = orb * (1 + 0.06 * Math.sin(t * 9.0));
  const p = track('orbPath', t, defaults.orbPath);
  const bob = [Math.sin(t * 1.3) * 0.004, Math.sin(t * 2.1) * 0.01, 0];
  sceneU.orbPos.value.copy(uvToCam(p.map((x, n) => x + bob[n])));
  const mode = track('mode', t, 0);
  postU.mode.value = mode;

  quad.material = sceneMat; renderer.setRenderTarget(rt); renderer.render(quad, cam);
  postU.tScene.value = rt.texture;
  quad.material = postMat; renderer.setRenderTarget(null); renderer.render(quad, cam);

  rows.forEach((b, i) => { b.classList.toggle('on', k[i] > 0.5); b.querySelector('b').style.width = `${Math.min(k[i], 2) * 50}%`; });
  toggles.rain.classList.toggle('on', sceneU.rain.value > 0.5);
  toggles.fog.classList.toggle('on', sceneU.fog.value > 0.5);
  toggles.orb.classList.toggle('on', orb > 0.5);
  toggles.mode.classList.toggle('on', mode > 0.5);
  hud.classList.toggle('cctv', mode > 0.5);
  const s = Math.floor(t + 2 * 3600 + 14 * 60 + 7);
  stamp.textContent = `CAM 03  2026-12-11  ${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

window.__DURATION = DURATION;
window.__render = t => { render(t); return true; };
window.__ready = true;
if (!REC) { const loop = () => { render(now()); requestAnimationFrame(loop); }; loop(); }
