"""把 P、光層、深度、法線轉成網頁素材，並抽出每盞燈的位置與顏色。

輸出 web/public/assets/：color.jpg、A_<name>.png（8-bit，存 sqrt(a)）、depth.png（8-bit log 公尺）、normal.jpg、lights.json
"""
import json, cv2, numpy as np
from scipy.spatial import cKDTree

OUT = 'web/public/assets'
cfg = json.load(open('scripts/lights.json'))
P8 = cv2.imread('gen/P.jpg'); H, W = P8.shape[:2]
cv2.imwrite(f'{OUT}/color.jpg', P8, [cv2.IMWRITE_JPEG_QUALITY, 93])
cv2.imwrite(f'{OUT}/normal.jpg', cv2.medianBlur(cv2.imread('gen/normal.jpg'), 5), [cv2.IMWRITE_JPEG_QUALITY, 92])

# ---- 深度：rainbow → 公尺
stops = [(0, (0, 0, 0)), (.38, (128, 0, 0)), (.80, (255, 0, 0)), (1.28, (255, 165, 0)), (1.83, (255, 255, 0)),
         (2.47, (154, 205, 50)), (3.23, (0, 200, 0)), (4.14, (127, 255, 212)), (5.28, (0, 255, 255)),
         (6.73, (135, 206, 235)), (8.71, (0, 0, 255)), (11.6, (138, 43, 226)), (16.5, (255, 0, 255)),
         (27.4, (255, 192, 203)), (50, (255, 228, 232)), (120, (255, 255, 255))]
lut_c, lut_d = [], []
for (d0, c0), (d1, c1) in zip(stops[:-1], stops[1:]):
    for t in np.linspace(0, 1, 64, endpoint=False):
        lut_c.append(np.array(c0) * (1 - t) + np.array(c1) * t); lut_d.append(np.exp(np.log(max(d0, .05)) * (1 - t) + np.log(d1) * t))
tree = cKDTree(np.array(lut_c))
D8 = cv2.imread('gen/depth.jpg')[..., ::-1].reshape(-1, 3).astype(float)
_, idx = tree.query(D8, k=1)
depth = np.array(lut_d)[idx].reshape(H, W).astype(np.float32)
depth = cv2.medianBlur(depth, 5)
lo, hi = np.log(0.3), np.log(120)
enc = np.clip((np.log(np.maximum(depth, .3)) - lo) / (hi - lo), 0, 1)
cv2.imwrite(f'{OUT}/depth.png', np.round(enc * 255).astype(np.uint8))
print('depth p5/p50/p95 m:', np.percentile(depth, [5, 50, 95]).round(2))

# ---- 光層＋燈的位置
def s2l(x): x = x / 255.0; return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)
Pl = s2l(P8.astype(float))
meta = dict(width=W, height=H, depth_log_range=[float(lo), float(hi)], lights=[])
# 光層重疊處總和超過 1 時等比例縮回，全關才不會被扣成死黑
As = {n: cv2.imread(f'layers/{n}_A.png', -1).astype(float) / 65535 for n in cfg['order']}
As0 = dict(As)  # 燈色只從原光層取，不讓倒影拉淡
# NB3 沒關掉的地面倒影：scripts/reflection.py 用深度＋法線補算的倒影層，跟原光層聯集
import os
for n in cfg['order']:
    if os.path.exists(f'layers/{n}_R.png'):
        R = cv2.imread(f'layers/{n}_R.png', -1).astype(float) / 65535
        As[n] = 1 - (1 - As[n]) * (1 - R); print('併入倒影層', n)
S = sum(As.values()); norm = np.maximum(S, 1.0)
print('sumA max before', S.max().round(3), 'px>1', float((S > 1).any(2).mean()))
for n in cfg['order']:
    A = As[n] / norm
    cv2.imwrite(f'{OUT}/A_{n}.png', np.round(np.sqrt(np.clip(A, 0, 1)) * 255).astype(np.uint8))
    L = (Pl * A).mean(2)
    Lb = cv2.GaussianBlur(L, (0, 0), 8)
    y, x = np.unravel_index(np.argmax(Lb), Lb.shape)
    m = L > np.percentile(L[L > 0], 98) if (L > 0).any() else L > 0
    L0 = (Pl * As0[n] / norm).mean(2); m = L0 > np.percentile(L0[L0 > 0], 98)
    col = (Pl * As0[n] / norm)[m].mean(0)[::-1]; col = col / col.max()
    uv = cfg.get('uv_override', {}).get(n, [x / W, 1 - y / H])
    y, x = int((1 - uv[1]) * H), int(uv[0] * W)
    meta['lights'].append(dict(name=n, label=cfg['label'][n], kind=cfg['kind'][n], uv=[float(uv[0]), float(uv[1])], color=col.round(3).tolist(),
                               depth=float(depth[y, x]), energy=float(L.sum())))
json.dump(meta, open(f'{OUT}/lights.json', 'w'), indent=1, ensure_ascii=False)
for l in meta['lights']: print(l)
