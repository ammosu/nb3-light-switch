"""逐格算繪 web/dist（時間由外部給，畫面可重現）。

  預覽幾格： xvfb-run -a uv run --with playwright python -I scripts/render.py stills logs/stills 1 9 15 24 31
  整支影片： xvfb-run -a uv run --with playwright python -I scripts/render.py video out/light_switch.mp4 [fps]
"""
import subprocess, sys, threading, http.server, functools
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'web' / 'dist'
mode, out = sys.argv[1], Path(sys.argv[2])
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(DIST)))
srv.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/index.html?rec' + ('&promo' if __import__('os').environ.get('PROMO') else '')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=False,
                          ignore_default_args=['--enable-unsafe-swiftshader'],
                          args=['--force-device-scale-factor=1', '--enable-features=Vulkan', '--use-angle=vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist',
                                '--ozone-platform=x11', '--window-size=1920,1200'],
                          env={k: v for k, v in __import__('os').environ.items() if k != 'WAYLAND_DISPLAY'})
    pg = b.new_page(viewport={'width': 1920, 'height': 1080})
    pg.on('console', lambda m: print('[page]', m.text) if m.type in ('error', 'warning') else None)
    pg.goto(URL); pg.wait_for_function('window.__ready === true', timeout=60000)
    print('GPU:', pg.evaluate("(()=>{const g=document.createElement('canvas').getContext('webgl2');const e=g.getExtension('WEBGL_debug_renderer_info');return g.getParameter(e.UNMASKED_RENDERER_WEBGL)})()"))
    if mode == 'stills':
        out.mkdir(parents=True, exist_ok=True)
        for t in sys.argv[3:]:
            pg.evaluate(f'__render({t})')
            pg.screenshot(path=str(out / f't{float(t):05.2f}.jpg'), quality=90, type='jpeg')
    else:
        fps = int(sys.argv[3]) if len(sys.argv) > 3 else 30
        dur = pg.evaluate('__DURATION')
        out.parent.mkdir(parents=True, exist_ok=True)
        ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', str(fps), '-i', '-',
                               '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', str(out)],
                              stdin=subprocess.PIPE)
        n = int(dur * fps)
        for i in range(n):
            pg.evaluate(f'__render({i / fps})')
            ff.stdin.write(pg.screenshot(type='png'))
            if i % 90 == 0: print(f'{i}/{n}', flush=True)
        ff.stdin.close(); ff.wait()
    b.close()
srv.shutdown()
