"""用深度＋法線推出某盞燈在濕地面上的倒影位置，再從圖本身估倒影強度，輸出倒影光層。

步驟：
1. 深度、法線 → 3D 點；法線朝上的像素擬合地面平面。
2. 燈的 3D 位置對地面做鏡射 → 投影回畫面，得到倒影中心點；
   燈 → 倒影點這條線就是倒影光帶的走向（燈、相機、鏡射點同一個垂直面）。
3. 光帶範圍：沿那條線、寬度約等於燈在畫面上的寬度（倒影是虛像），只取地面像素。
4. 強度：每一列用光帶兩側的地面（低頻、逐通道）內插出「沒倒影時的地面」B，
   A = 1 − B / P_low，只保留比兩側亮的部分（--gate 1 時再只留偏燈色的）。

用法：python scripts/reflection.py yellow --w 1.8   →  layers/yellow_R.png
"""
import argparse, json, cv2, numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('name'); ap.add_argument('--w', type=float, default=2.0, help='光帶半寬，以燈籠半寬為單位（粗糙地面會散開）')
ap.add_argument('--lamp_px', type=float, default=45, help='燈籠在畫面上的半寬（像素）')
ap.add_argument('--start', type=float, default=0.5, help='光帶從燈到鏡射點的幾成處開始')
ap.add_argument('--fov35', type=float, default=35.0); ap.add_argument('--sigma', type=float, default=3)
ap.add_argument('--tol', type=float, default=0.05, help='離地面平面多近算路面')
ap.add_argument('--gate', type=int, default=0, help='1=只留偏燈色的部分')
ap.add_argument('--thr', type=float, default=0.06)
ap.add_argument('--out', default=None, help='預設 layers/<name>_R.png')
a = ap.parse_args()

P8 = cv2.imread('gen/P.jpg'); H, W = P8.shape[:2]
meta = json.load(open('web/public/assets/lights.json'))
L = next(l for l in meta['lights'] if l['name'] == a.name)
lo, hi = meta['depth_log_range']
depth = np.exp(lo + cv2.imread('web/public/assets/depth.png', 0).astype(np.float32) / 255 * (hi - lo))
Nimg = cv2.imread('gen/normal.jpg')[..., ::-1].astype(np.float32) / 255
ny = Nimg[..., 1] * 2 - 1

f = W * a.fov35 / 36.0; cx, cy = W / 2, H / 2
ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
X = (xs - cx) / f * depth; Y = -(ys - cy) / f * depth; Z = depth

# ---- 地面平面：法線朝上、畫面下半、深度 < 25 m
g = (ny > 0.75) & (ys > H * 0.55) & (depth < 25)
pts = np.stack([X[g], Y[g], Z[g]], 1)[::7]
rng = np.random.default_rng(0); best = None
for _ in range(400):
    s = pts[rng.choice(len(pts), 3, replace=False)]
    n = np.cross(s[1] - s[0], s[2] - s[0]); nn = np.linalg.norm(n)
    if nn < 1e-6: continue
    n /= nn; n *= np.sign(n[1]); d = -n @ s[0]
    inl = np.abs(pts @ n + d) < 0.08
    if best is None or inl.sum() > best[2].sum(): best = (n, d, inl)
q = pts[best[2]]; c = q.mean(0); n = np.linalg.svd(q - c, full_matrices=False)[2][-1]; n *= np.sign(n[1]); d = -n @ c
print(f'地面法線 {n.round(3)}  相機離地 {abs(d):.2f} m  內點 {best[2].mean():.0%}')

# ---- 燈 → 鏡射 → 投影
u, v = L['uv']; lx, ly = u * W, (1 - v) * H; z = L['depth']
Lp = np.array([(lx - cx) / f * z, -(ly - cy) / f * z, z])
Mp = Lp - 2 * (n @ Lp + d) * n
mx, my = cx + Mp[0] / Mp[2] * f, cy - Mp[1] / Mp[2] * f
print(f'燈 ({lx:.0f},{ly:.0f})  離地 {n @ Lp + d:.2f} m  鏡射點 ({mx:.0f},{my:.0f})')

# ---- 光帶範圍：燈→鏡射點的直線，往下延伸到畫面底
dirx = (mx - lx) / (my - ly)
xline = mx + (ys - my) * dirx
plane_d = np.abs(X * n[0] + Y * n[1] + Z * n[2] + d)
ground = (ny > 0.55) & (plane_d < a.tol)          # 只取貼在路面平面上的像素（排除石階頂、牆）
ground = cv2.morphologyEx(ground.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)).astype(bool)
halfw = a.lamp_px * a.w                         # 倒影是燈的虛像，畫面寬度約等於燈本身，不隨地面遠近改變
dist = np.abs(xs - xline) / halfw
start = ly + (my - ly) * a.start                       # 粗糙地面上倒影會從鏡射點往上拉長一些
band = ground & (dist < 1.0) & (ys > start)
flank = ground & (dist > 1.4) & (dist < 3.2) & (ys > start)

def s2l(x): x = x / 255.0; return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)
Pl = s2l(P8[..., ::-1].astype(np.float32))
Plow = cv2.GaussianBlur(Pl, (0, 0), a.sigma)

# 每列：左右兩側地面低頻中位數 → 線性內插到光帶
B = np.zeros_like(Pl); A = np.zeros((H, W, 3), np.float32)
y0 = int(max(start, 0))
for y in range(y0, H):
    xc = xline[y, 0]; xb = np.where(band[y])[0]
    if len(xb) == 0: continue
    # 用上下 ±6 列的兩側取樣，壓掉石縫紋理
    r0, r1 = max(y - 6, 0), min(y + 7, H)
    side = []
    for left in (True, False):
        mm = flank[r0:r1] & ((xs[r0:r1] < xline[r0:r1]) if left else (xs[r0:r1] > xline[r0:r1]))
        side.append((np.median(Pl[r0:r1][mm], 0), xs[r0:r1][mm].mean()) if mm.sum() > 20 else None)
    if side[0] is None and side[1] is None: continue
    if side[0] is None or side[1] is None:
        bg = (side[0] or side[1])[0]; B[y, xb] = bg
    else:
        t = np.clip((xb - side[0][1]) / (side[1][1] - side[0][1]), 0, 1)[:, None]
        B[y, xb] = side[0][0] * (1 - t) + side[1][0] * t
Bl = cv2.GaussianBlur(B, (0, 0), a.sigma)
w = cv2.GaussianBlur(band.astype(np.float32), (0, 0), a.sigma)
Bl = np.where(w[..., None] > 1e-3, Bl / np.maximum(w[..., None], 1e-3), 0)
A = np.clip(1 - Bl / np.maximum(Plow, 1e-4), 0, 1) * band[..., None]

# 只留偏燈色：倒影的 (R−B) 增量要跟燈色一致
col = np.array(L['color'], np.float32)
warm = np.clip(((Plow - Bl) * band[..., None]) @ (col - col.mean()) / (np.linalg.norm(col - col.mean()) * np.maximum((Plow - Bl).sum(2), 1e-4) + 1e-6), 0, 1)
A *= (np.clip(warm * 2, 0, 1) if a.gate else np.ones_like(warm))[..., None]
A = np.where(A < a.thr, A * (A / a.thr), A)
soft = np.clip(1.6 - dist, 0, 1)                    # 邊緣羽化
A *= soft[..., None]
A = cv2.GaussianBlur(A, (0, 0), 1.5)

out = a.out or f'layers/{a.name}_R.png'
cv2.imwrite(out, np.round(np.clip(A[..., ::-1], 0, 1) * 65535).astype(np.uint16))
json.dump(dict(mx=float(mx), my=float(my), lx=lx, ly=ly, dirx=float(dirx), start=float(start)), open(f"logs/refl/{a.name}_geom.json", "w"))
cv2.imwrite(f'logs/refl/{a.name}_band.jpg', np.where(band[..., None], P8 // 2 + np.array([0, 0, 120], np.uint8), np.where(flank[..., None], P8 // 2 + np.array([120, 0, 0], np.uint8), P8)))
print('寫出', out, ' 光帶像素', int(band.sum()), ' A 平均（光帶內）', A[band].mean().round(3))
