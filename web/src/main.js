import * as THREE from 'three';
import sceneFrag from './scene.frag.glsl?raw';
import postFrag from './post.frag.glsl?raw';
import { TIMELINE, DURATION, ACTIONS } from './timeline.js';

const REC = new URLSearchParams(location.search).has('rec');
if (REC) document.body.classList.add('rec');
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
  let down = null;
  b.onpointerdown = e => { down = { x: e.clientX, slid: false }; b.setPointerCapture(e.pointerId); };
  b.onpointermove = e => {
    if (!down) return;
    if (Math.abs(e.clientX - down.x) > 4) down.slid = true;
    if (down.slid) { const r = b.getBoundingClientRect(); addEvent({ light: l.name, to: Math.max(0, Math.min(2, (e.clientX - r.left) / r.width * 2)), dur: 0.05 }); }
  };
  b.onpointerup = () => { if (down && !down.slid) { const on = lightValue(i, now()) > 0.5; addEvent({ light: l.name, to: on ? 0 : 1 }); } down = null; };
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

// ---------- 場景裡的燈：位置、提示圈
const lightPx = i => [LIGHTS[i].uv[0] * innerWidth, (1 - LIGHTS[i].uv[1]) * innerHeight];
const lightR = i => Math.max(26, Math.min(78, 190 / Math.max(LIGHTS[i].depth, 2.4)));
const lightAt = (x, y) => {
  let best = -1, bd = 1e9;
  LIGHTS.forEach((_, i) => { const [lx, ly] = lightPx(i); const d = Math.hypot(x - lx, y - ly); if (d < lightR(i) * 1.15 && d < bd) { bd = d; best = i; } });
  return best;
};
const orbScreen = t => { const p = track('orbPath', t, defaults.orbPath); return [p[0] * innerWidth, (1 - p[1]) * innerHeight]; };
const hoverEl = document.getElementById('hover'), tipEl = document.getElementById('tip');
function drawHover(i, label) {
  if (i < 0) { hoverEl.style.display = tipEl.style.display = 'none'; return; }
  const [x, y] = lightPx(i), r = lightR(i);
  hoverEl.style.display = 'block';
  hoverEl.style.width = hoverEl.style.height = `${r * 2}px`;
  hoverEl.style.transform = `translate(${x - r}px, ${y - r}px)`;
  tipEl.style.display = 'block';
  tipEl.textContent = label ?? LIGHTS[i].label;
  tipEl.style.transform = `translate(${x + r + 10}px, ${y - 14}px)`;
}

// ---------- 互動模式：點燈開關、按住燈往上拖調亮度；其他地方拖曳光球
if (!REC) {
  let st = null;
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId);
    const i = lightAt(e.clientX, e.clientY);
    st = i >= 0 ? { i, y: e.clientY, k0: lightValue(i, now()), slid: false } : { orb: true };
    if (st.orb) moveOrb(e);
  };
  canvas.onpointermove = e => {
    if (!st) { const i = lightAt(e.clientX, e.clientY); drawHover(i); canvas.style.cursor = i >= 0 ? 'pointer' : 'grab'; return; }
    if (st.orb) return moveOrb(e);
    const dy = st.y - e.clientY;
    if (Math.abs(dy) > 6) st.slid = true;
    if (st.slid) { const k = Math.max(0, Math.min(2.5, st.k0 + dy / 100)); addEvent({ light: LIGHTS[st.i].name, to: k, dur: 0.05 }); drawHover(st.i, `亮度 ×${k.toFixed(1)}`); }
  };
  canvas.onpointerup = () => {
    if (st && !st.orb && !st.slid) { const on = lightValue(st.i, now()) > 0.5; addEvent({ light: LIGHTS[st.i].name, to: on ? 0 : 1 }); }
    st = null;
  };
  function moveOrb(e) {
    const u = e.clientX / innerWidth, v = 1 - e.clientY / innerHeight;
    const z = Math.max(1.6, Math.min(12, 2.2 + (v - 0.15) * 14));
    addEvent({ track: 'orbPath', v: [u, v, z] }); addEvent({ track: 'orb', v: 1 });
  }
}

const hud = document.getElementById('hud'), stamp = document.getElementById('stamp');

// ---------- 錄影用的滑鼠游標：由 ACTIONS 推出位置、按下狀態與點擊波紋
const cursorEl = document.getElementById('cursor'), rippleEl = document.getElementById('ripple');
const center = el => { const r = el.getBoundingClientRect(); return [r.left + r.width * 0.42, r.top + r.height * 0.55]; };
const li = name => LIGHTS.findIndex(l => l.name === name);
let holds = null;
function buildHolds() {
  holds = ACTIONS.map(a => {
    if (a.type === 'click' && a.target.startsWith('light:')) {
      const i = li(a.target.slice(6)), c = lightPx(i);
      return { t0: a.t - 0.25, t1: a.t + 0.3, pos: () => c, press: [a.t, a.t + 0.13], click: a.t, light: i, el: rows[i] };
    }
    if (a.type === 'click' && a.target === 'fx:orb') {
      // 叫出光球：點下它要出現的地方；收掉：點光球本身
      const c = orbScreen(a.t + (a.v ? 1.2 : 0));
      return { t0: a.t - 0.1, t1: a.t + 0.3, pos: () => c, press: [a.t, a.t + 0.13], click: a.t, el: toggles.orb };
    }
    if (a.type === 'click') { const el = toggles[a.target.slice(3)], c = center(el); return { t0: a.t - 0.1, t1: a.t + 0.3, pos: () => c, press: [a.t, a.t + 0.13], click: a.t, el }; }
    if (a.type === 'drag') return { t0: a.t - 0.1, t1: a.t1 + 0.25, pos: t => orbScreen(Math.min(Math.max(t, a.t), a.t1)), press: [a.t, a.t1], grab: true };
    // 調亮度：按住燈往上拖，每 100 px = 1 倍
    const i = li(a.light), c = lightPx(i);
    const kAt = t => a.a + (a.b - a.a) * ease((t - a.t) / (a.t1 - a.t));
    return { t0: a.t - 0.25, t1: a.t1 + 0.3, pos: t => [c[0], c[1] - (kAt(t) - a.a) * 100], press: [a.t, a.t1], light: i, slide: kAt, el: rows[i] };
  });
}
function cursorAt(t) {
  if (!holds) buildHolds();
  const rest = [innerWidth * 0.62, innerHeight * 0.62];
  let prev = null;
  for (const h of holds) {
    if (t >= h.t0 && t <= h.t1) return { p: h.pos(t), down: t >= h.press[0] && t <= h.press[1], h };
    if (t < h.t0) {
      const a = prev ? prev.pos(prev.t1) : rest, b = h.pos(h.t0);
      const start = Math.max(prev ? prev.t1 : 0, h.t0 - 0.75);
      if (t <= start) return { p: a, down: false };
      const s = ease((t - start) / (h.t0 - start));
      const dx = b[0] - a[0], dy = b[1] - a[1], arc = Math.sin(Math.PI * s) * 0.12;
      return { p: [a[0] + dx * s - dy * arc, a[1] + dy * s + dx * arc], down: false };
    }
    prev = h;
  }
  return { p: prev ? prev.pos(prev.t1) : rest, down: false };
}
function drawCursor(t) {
  const c = cursorAt(t);
  cursorEl.style.transform = `translate(${c.p[0]}px, ${c.p[1]}px) scale(${c.down ? 0.86 : 1})`;
  cursorEl.classList.toggle('down', c.down);
  // 游標移到燈上就出現提示圈；拖亮度時顯示倍率
  const hi = c.h ? (c.h.light ?? -1) : lightAt(c.p[0], c.p[1]);
  drawHover(hi, c.h?.slide && t >= c.h.press[0] ? `亮度 ×${Math.max(0, c.h.slide(Math.min(t, c.h.press[1]))).toFixed(1)}` : undefined);
  const last = holds.filter(h => h.click !== undefined && h.click <= t).at(-1);
  const age = last ? t - last.click : 9;
  if (age < 0.55) {
    const [x, y] = last.pos();
    rippleEl.style.display = 'block';
    rippleEl.style.transform = `translate(${x}px, ${y}px) scale(${0.3 + age * 2.4})`;
    rippleEl.style.opacity = String(1 - age / 0.55);
  } else rippleEl.style.display = 'none';
  for (const el of [...rows, ...Object.values(toggles)]) el.classList.toggle('press', !!(c.down && c.h?.el === el));
}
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
  if (REC) drawCursor(t);
  const s = Math.floor(t + 2 * 3600 + 14 * 60 + 7);
  stamp.textContent = `CAM 03  2026-12-11  ${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

window.__DURATION = DURATION;
window.__render = t => { render(t); return true; };
window.__ready = true;
if (!REC) { const loop = () => { render(now()); requestAnimationFrame(loop); }; loop(); }
