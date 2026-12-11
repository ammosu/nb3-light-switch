// 錄影腳本：一份「操作清單」，燈光事件與滑鼠游標軌跡都從這裡推出來，保證畫面跟游標對得上。
//   click(t, 'light:red', to)   點某盞燈（to=0 關、1 開）
//   click(t, 'fx:rain', v)      點特效按鈕（rain/fog/orb/mode），v 是點完的值
//   drag(t0, t1, path)          按住光球拖著走；path = [[t, u, v, 深度m], ...]（u/v 畫面座標，左下 0,0）
//   slide(t0, t1, 'red', a, b)  按住亮度條從 a 拉到 b（0–2 倍）
const A = [];
const click = (t, target, v) => A.push({ type: 'click', t, target, v });
const drag = (t0, t1, path) => A.push({ type: 'drag', t: t0, t1, path });
const slide = (t0, t1, light, a, b) => A.push({ type: 'slide', t: t0, t1, light, a, b });

// ?promo：Threads 用的短版，節奏快、光球飛進茶室
const PROMO = typeof location !== 'undefined' && new URLSearchParams(location.search).has('promo');
if (PROMO) {
  click(0.8, 'light:red', 0); click(1.4, 'light:yellow', 0); click(1.95, 'light:lamp', 0);
  click(2.45, 'light:window', 0); click(2.9, 'light:midred', 0); click(3.35, 'light:distant', 0);
  click(4.0, 'fx:orb', 1);
  // 從巷尾飛過來，經過紅燈籠下方，穿過柱子之間進到茶室、繞過桌子
  drag(4.8, 12.4, [[4.8, 0.735, 0.56, 16], [6.0, 0.64, 0.40, 7], [7.2, 0.47, 0.28, 3.4], [8.4, 0.32, 0.36, 3.0],
                   [9.4, 0.23, 0.46, 4.0], [10.6, 0.17, 0.52, 4.7], [11.5, 0.11, 0.56, 4.9], [12.4, 0.16, 0.6, 4.6]]);
  click(13.0, 'light:lamp', 1); click(13.35, 'light:window', 1); click(13.7, 'light:red', 1);
  click(14.05, 'light:yellow', 1); click(14.4, 'light:midred', 1); click(14.75, 'light:distant', 1);
  click(15.3, 'fx:orb', 0);
  slide(15.9, 16.8, 'red', 1, 2.2);
  click(17.4, 'fx:mode', 1); click(19.2, 'fx:mode', 0);
} else {
// 一盞一盞關掉
click(2.0, 'light:red', 0); click(3.4, 'light:yellow', 0); click(4.6, 'light:lamp', 0);
click(5.5, 'light:window', 0); click(6.4, 'light:midred', 0); click(7.3, 'light:distant', 0);
// 全暗後叫出光球，拖著它從巷尾走到茶室前
click(8.8, 'fx:orb', 1);
drag(9.8, 18.6, [[9.8, 0.735, 0.56, 16], [12.0, 0.66, 0.42, 7.5], [14.4, 0.52, 0.27, 3.6], [16.6, 0.33, 0.33, 2.9], [18.6, 0.24, 0.5, 3.3]]);
// 燈一盞一盞點回來
click(19.4, 'light:lamp', 1); click(20.1, 'light:window', 1); click(20.8, 'light:distant', 1);
click(21.5, 'light:midred', 1); click(22.2, 'light:yellow', 1); click(22.9, 'light:red', 1);
click(23.8, 'fx:orb', 0);
// 紅燈籠亮度條拉高再拉回
slide(24.8, 26.0, 'red', 1, 2.2); slide(27.0, 27.8, 'red', 2.2, 1);
// 監視器畫面：關燈、拖光球、再開燈
click(28.6, 'fx:mode', 1);
click(29.4, 'light:yellow', 0); click(30.0, 'light:red', 0); click(30.6, 'light:lamp', 0);
click(31.3, 'fx:orb', 1);
drag(32.0, 34.6, [[32.0, 0.62, 0.3, 5.5], [34.6, 0.4, 0.24, 3.0]]);
click(35.2, 'light:lamp', 1); click(35.8, 'light:red', 1); click(36.4, 'light:yellow', 1);
click(37.0, 'fx:orb', 0); click(37.8, 'fx:mode', 0);
// 收尾：雨停、霧散，回到原圖
click(38.8, 'fx:rain', 0); click(39.5, 'fx:fog', 0);

}

export const ACTIONS = A.sort((a, b) => a.t - b.t);
export const DURATION = PROMO ? 20.5 : 42.5;

// ---- 推出燈光事件與軌道關鍵影格（main.js 用）
const FADE = { rain: 1.4, fog: 1.4, orb: 1.0, mode: 0.0 };
const ev = [];
const K = (t, track, v) => ev.push({ t, track, v });
K(0, 'rain', 1); K(0, 'fog', 1); K(0, 'ripple', 1); K(0, 'mode', 0); K(0, 'orb', 0);
const cur = { rain: 1, fog: 1, orb: 0, mode: 0 };
for (const a of ACTIONS) {
  if (a.type === 'click' && a.target.startsWith('light:')) ev.push({ t: a.t, light: a.target.slice(6), to: a.v });
  if (a.type === 'click' && a.target.startsWith('fx:')) {
    const tr = a.target.slice(3);
    K(a.t, tr, cur[tr]); K(a.t + FADE[tr] + 0.001, tr, a.v); cur[tr] = a.v;
    if (tr === 'rain') { K(a.t, 'ripple', 1); K(a.t + FADE.rain, 'ripple', a.v); }
  }
  if (a.type === 'drag') { K(a.t - 1.0, 'orbPath', a.path[0].slice(1)); for (const [t, u, v, z] of a.path) K(t, 'orbPath', [u, v, z]); }
  if (a.type === 'slide') ev.push({ t: a.t, light: a.light, to: a.b, dur: a.t1 - a.t });
}
export const TIMELINE = ev.sort((a, b) => a.t - b.t);
