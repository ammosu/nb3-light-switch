"""拆單盞燈光層。

關燈圖 off 與「不改」對照圖 N 都經過 NB3 重繪，彼此相比只剩燈光差；
取低頻衰減比 r = blur(off)/blur(N)，套回基準圖 P：L = P·(1-r)，細節沿用 P、不帶重繪雜訊。
k=1 時 P 不變；k=0 時 P-L = P·r。

用法: diff_light.py gen/off_red.jpg --name red
輸出 layers/<name>_A.png（16-bit 衰減量 a=1-r，3 通道）、logs/<name>_check.jpg
"""
import argparse, json
import cv2, numpy as np
from skimage.registration import phase_cross_correlation

def srgb2lin(x):
    x = x / 255.0
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)

def lin2srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055) * 255

def load_aligned(path, ref_gray):
    im = cv2.imread(path).astype(np.float64)
    g = cv2.cvtColor(im.astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(float)
    sh, _, _ = phase_cross_correlation(ref_gray, g, upsample_factor=50)
    M = np.float32([[1, 0, sh[1]], [0, 1, sh[0]]])
    im = cv2.warpAffine(im, M, (im.shape[1], im.shape[0]), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    return im, [round(float(s), 3) for s in sh]

ap = argparse.ArgumentParser()
ap.add_argument('off'); ap.add_argument('--name', required=True)
ap.add_argument('--P', default='gen/P.jpg'); ap.add_argument('--N', default='gen/null.jpg')
ap.add_argument('--sigma', type=float, default=3.0)
ap.add_argument('--roi', default=None, help='x0,y0,x1,y1（2720×1530 座標），範圍外歸零')
ap.add_argument('--thr', type=float, default=0.06, help='衰減量低於此值視為雜訊')
a = ap.parse_args()

P8 = cv2.imread(a.P).astype(np.float64)
gP = cv2.cvtColor(P8.astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(float)
N8, shN = load_aligned(a.N, gP)
O8, shO = load_aligned(a.off, gP)
P, N, O = srgb2lin(P8), srgb2lin(N8), srgb2lin(O8)

eps = 2e-4
bl = lambda x: cv2.GaussianBlur(x, (0, 0), a.sigma)
# 全圖曝光漂移：用亮度比的中位數（燈照不到的大部分區域）校正
rr = (bl(O) + eps) / (bl(N) + eps)
gain = 1.0 / np.median(rr.reshape(-1, 3), axis=0)
r = np.clip(rr * gain, 0, 1)
A = 1 - r                                     # 每通道衰減量
Al = A.max(2)
# 去雜點：低於門檻軟截斷，再用連通元件只留夠大的區塊
soft = np.clip((Al - a.thr) / a.thr, 0, 1)
mask = (soft > 0).astype(np.uint8)
n, lab, st, _ = cv2.connectedComponentsWithStats(mask, 8)
w = P.mean(2) * Al
keep = np.zeros(n, bool)
energy = np.bincount(lab.ravel(), weights=w.ravel(), minlength=n)
tot = energy[1:].sum()
keep[1:] = energy[1:] > 0.002 * tot
soft *= keep[lab]
if a.roi:
    x0, y0, x1, y1 = map(int, a.roi.split(','))
    roi = np.zeros_like(soft); roi[y0:y1, x0:x1] = 1
    soft *= roi
soft = cv2.GaussianBlur(soft, (0, 0), 2)
A = A * soft[..., None]
L = P * A

# 對照：N 對 P 的同樣衰減量＝雜訊底線
rn = np.clip((bl(N) + eps) / (bl(P) + eps), 0, 2)
noise = np.abs(1 - rn).max(2)
stats = dict(name=a.name, shiftN=shN, shiftO=shO, gain=gain.round(4).tolist(),
             noise_p50=float(np.median(noise)), noise_p95=float(np.percentile(noise, 95)),
             light_energy=float(L.sum()), area_frac=float((soft > 0.5).mean()))
print(json.dumps(stats))
cv2.imwrite(f'layers/{a.name}_A.png', np.round(np.clip(A, 0, 1) * 65535).astype(np.uint16))

amp = lambda x: np.clip(lin2srgb(x * 6), 0, 255).astype(np.uint8)
off_rec = lin2srgb(P - L).astype(np.uint8)
row = np.hstack([P8.astype(np.uint8), O8.astype(np.uint8)])
row2 = np.hstack([amp(L), off_rec])
out = cv2.resize(np.vstack([row, row2]), None, fx=0.35, fy=0.35, interpolation=cv2.INTER_AREA)
for (t, x, y) in [('P', 10, 30), ('NB3 off', 962, 30), ('light layer x6', 10, 566), ('P - layer', 962, 566)]:
    cv2.putText(out, t, (x, y), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
cv2.imwrite(f'logs/{a.name}_check.jpg', out, [cv2.IMWRITE_JPEG_QUALITY, 85])
