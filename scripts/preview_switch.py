"""用光層做開關燈預覽影片（CPU，半解析度）。"""
import cv2, numpy as np, subprocess, sys
def s2l(x): x=x/255.0; return np.where(x<=0.04045,x/12.92,((x+0.055)/1.055)**2.4)
def l2s(x): x=np.clip(x,0,1); return (np.where(x<=0.0031308,x*12.92,1.055*x**(1/2.4)-0.055)*255).astype(np.uint8)
W,H=1360,766
P=s2l(cv2.resize(cv2.imread('gen/P.jpg'),(W,H),interpolation=cv2.INTER_AREA).astype(float))
names=sys.argv[1:] or ['red','yellow']
A={n:cv2.resize(cv2.imread(f'layers/{n}_A.png',-1).astype(float)/65535,(W,H),interpolation=cv2.INTER_AREA) for n in names}
fps=30; seg=[]
def ease(t): return 0.5-0.5*np.cos(np.pi*np.clip(t,0,1))
# 每盞燈：1s 全亮 → 1s 漸暗 → 0.7s 關 → 0.6s 亮回
timeline=[]
for n in names:
    for i in range(int(fps*0.6)): timeline.append({n:1})
    for i in range(fps): timeline.append({n:1-ease(i/fps)})
    for i in range(int(fps*0.7)): timeline.append({n:0})
    for i in range(int(fps*0.6)): timeline.append({n:ease(i/(fps*0.6))})
for i in range(fps): timeline.append({n:1-ease(i/fps) for n in names})
for i in range(fps): timeline.append({n:0 for n in names})
for i in range(fps): timeline.append({n:ease(i/fps) for n in names})
p=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','bgr24','-s',f'{W}x{H}','-r',str(fps),'-i','-','-c:v','libx264','-pix_fmt','yuv420p','-crf','18','logs/preview_switch.mp4'],stdin=subprocess.PIPE)
for st in timeline:
    D=P.copy()
    for n,a in A.items():
        k=st.get(n,1); D-= (1-k)*P*a
    p.stdin.write(l2s(np.maximum(D,0)).tobytes())
p.stdin.close(); p.wait()
# 全關的靜態圖與檢查
D=P.copy()
for a in A.values(): D-=P*a
print('all-off negative px frac', float((D<-1e-6).any(2).mean()))
cv2.imwrite('logs/all_off.jpg', l2s(np.maximum(D,0)))
