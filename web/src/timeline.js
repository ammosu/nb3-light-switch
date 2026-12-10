// 錄影腳本：燈 {t, light, to}；軌道 {t, track, v}（數字／陣列會內插，mode 直接跳）
// orbPath 的 v = [u, v, 深度公尺]，u/v 是畫面座標（左下為 0,0）
const L = (t, light, to, dur) => ({ t, light, to, dur });
const K = (t, track, v) => ({ t, track, v });

export const TIMELINE = [
  K(0, 'rain', 1), K(0, 'fog', 1), K(0, 'ripple', 1), K(0, 'mode', 0), K(0, 'orb', 0),
  K(0, 'orbPath', [0.735, 0.56, 16]),
  // 一盞一盞關掉
  L(2.0, 'red', 0), L(3.6, 'yellow', 0), L(5.0, 'lamp', 0), L(5.9, 'window', 0),
  L(6.8, 'midred', 0), L(7.7, 'distant', 0),
  // 全暗之後，巷尾飄來一顆光球
  K(9.0, 'orb', 0), K(10.2, 'orb', 1),
  K(9.0, 'orbPath', [0.735, 0.56, 16]),
  K(12.0, 'orbPath', [0.66, 0.42, 7.5]),
  K(14.5, 'orbPath', [0.52, 0.27, 3.6]),
  K(17.0, 'orbPath', [0.33, 0.33, 2.9]),
  K(19.0, 'orbPath', [0.24, 0.5, 3.3]),
  // 光球停在茶室前，燈一盞一盞亮回來
  L(18.6, 'lamp', 1), L(19.4, 'window', 1), L(20.4, 'distant', 1), L(21.0, 'midred', 1),
  L(21.8, 'yellow', 1), L(22.6, 'red', 1),
  K(22.0, 'orb', 1), K(23.4, 'orb', 0),
  // 紅燈籠加亮再收回
  L(24.0, 'red', 2.2, 1.2), L(26.0, 'red', 1, 1.0),
  // 切到監視器畫面，燈再關、光球走一趟
  K(27.0, 'mode', 0), K(27.5, 'mode', 1),
  L(28.5, 'yellow', 0), L(29.0, 'red', 0), L(29.5, 'lamp', 0),
  K(29.6, 'orb', 0), K(30.3, 'orb', 1),
  K(29.6, 'orbPath', [0.62, 0.3, 5.5]),
  K(33.5, 'orbPath', [0.4, 0.24, 3.0]),
  L(32.5, 'lamp', 1), L(33.2, 'red', 1), L(33.9, 'yellow', 1),
  K(34.2, 'orb', 1), K(35.0, 'orb', 0),
  K(35.5, 'mode', 1), K(36.0, 'mode', 0),
  // 收尾：雨停、霧散，回到原圖
  K(37.0, 'rain', 1), K(39.0, 'rain', 0),
  K(37.0, 'fog', 1), K(39.0, 'fog', 0),
  K(37.0, 'ripple', 1), K(39.0, 'ripple', 0),
].sort((a, b) => a.t - b.t);

export const DURATION = 41;
