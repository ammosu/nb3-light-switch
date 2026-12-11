# NB3 Light Switch：一張圖，逐盞開關燈

一張雨夜老街的圖，請 Google AI Studio 的 Nano Banana 3（NB3）每次只關掉一盞燈，相減拆出每盞燈的光層，再加上 NB3 出的深度圖和法線圖，在瀏覽器裡即時合成：逐盞調光、雨、霧、水窪漣漪、會照亮場景的光球，還有監視器模式。

![](out/preview.gif)

完整影片：[out/light_switch_web.mp4](out/light_switch_web.mp4)（1920×1080、42.5 秒）。影片裡的游標由腳本控制：直接點畫面上的燈開關、按住燈往上拖調亮度、拖著光球走；燈光變化跟點擊用的是同一份操作清單（`web/src/timeline.js`）。

這個做法參考 X 上 [@KanaWorks_AI](https://x.com/KanaWorks_AI/status/2130907191117062567) 的雨夜巷弄重打光展示。場景圖不同，程式自己寫；合成用的參數（35 mm 焦距、粗糙度 0.09、18 步陰影、8 層雨、640×360 監視器、調暗偏紅、開燈閃爍）照原文的技術筆記實作。拆層方法跟原文有幾處不同（見下方「拆層」）。

| 點燈籠關燈 | 拖著光球走 | 往上拖調亮度 | 監視器模式 |
|---|---|---|---|
| ![](out/still_2.1.jpg) | ![](out/still_13.jpg) | ![](out/still_25.5.jpg) | ![](out/still_33.jpg) |

## 流程

| 步驟 | 工具 | 產出 |
|---|---|---|
| 0. 原圖 | Codex CLI 生圖 | `src/original.png`（1672×941）：雨後老街 |
| 1. 基準圖 P | NB3「原樣重畫」 | `gen/P.jpg`：把原圖重畫成 2720×1530 |
| 2. 對照圖 | NB3「什麼都不改」 | `gen/null.jpg`：量 NB3 每次編輯本身帶來的雜訊 |
| 3. 關燈圖 | NB3，每盞燈開一個新對話，都從 P 出發 | `gen/off_*.jpg`：紅燈籠、黃燈籠、茶室吊燈、窗燈、中段紅燈、巷尾燈火，共 6 張 |
| 4. 深度、法線 | NB3 | `gen/depth.jpg`（rainbow 公尺色階）、`gen/normal.jpg` |
| 5. 拆層 | `scripts/diff_light.py` | `layers/<燈>_A.png`：每盞燈的衰減量 |
| 6. 素材 | `scripts/prepare_assets.py` | `web/public/assets/`：深度轉回公尺、燈的位置與顏色 |
| 7. 合成 | `web/`（three.js、GLSL） | 即時頁面，可以點燈開關、拖曳光球 |
| 8. 錄影 | `scripts/render.py` | 時間由外部給，逐格截圖後交給 ffmpeg，每次輸出都一樣 |

prompt 都在 [`prompts/`](prompts/)。AI Studio 設定：Images only、16:9、2K、Background Opaque、關閉 Google 搜尋。

![](out/layers_sheet.jpg)

## 拆層

在這個設定下（基準圖是外來圖重畫、每盞燈開新對話重新上傳 JPEG），直接拿關燈圖減 P，整張都是 NB3 重畫造成的細碎紋理，燈光反而被蓋掉。改成以下做法：

1. **跟對照圖比，不跟 P 比**：關燈圖和「什麼都不改」的對照圖都經過 NB3 編輯，雜訊特性一樣，相比之後只剩燈光差。
2. **只取低頻衰減比**：`r = blur(關燈圖) / blur(對照圖)`（σ=3 px），光層 `L = P·(1−r)`。細節全部沿用 P，不會帶進重畫的紋理。
3. **去雜點**：衰減量低於 6% 視為雜訊，連通區塊能量低於總量 0.2% 的丟掉；中段紅燈和茶室吊燈另外限定範圍（`scripts/lights.json` 的 `roi`）。
4. **補算地面倒影**（`scripts/reflection.py`）：NB3 關燈時常常不關地上的倒影。用深度＋法線還原 3D、RANSAC 擬合路面平面，把燈對路面鏡射後投影回畫面，倒影就在燈→鏡射點那條線上，寬度約等於燈籠在畫面上的寬度（虛像）。強度看不出來，改從圖本身估：每一列用光帶兩側的路面內插出「沒倒影的樣子」，`R = 1 − B/P`。倒影層跟原光層聯集：`A' = 1 − (1−A)(1−R)`。目前補了黃燈籠、紅燈籠和中段紅燈。

調光在線性空間做：`D = P − Σ (1−kᵢ)·Lᵢ`。紙燈籠、燈泡調暗時一起往紅色偏，加亮時直接加上 `(k−1)·L`。公式上全部 k=1 時就是 P。6 層光層有 0.01% 的像素總和超過 1，`prepare_assets.py` 會把這些地方等比例縮回 1，全關時才不會被扣成死黑。

- 6 張關燈圖跟 P 的位移都是 0 px（`skimage` phase correlation，精度 1/50 px）。
- 這次量到 NB3 編輯後整張會變暗、變糊（一組樣本；P 用 Thinking High，其餘用 Medium）：「什麼都不改」的對照圖比 P 暗 4–8%（各色通道的中位數，綠色最多），細節（高頻能量）少了約 27%。原文提到每次會暗 3–5%，方向一致。關燈圖跟對照圖之間的全圖曝光差就小於 0.1%，所以拿對照圖來比，這個漂移會自己抵銷。
- **NB3 給的影響範圍偏保守**：紅燈籠關掉後，柱子、屋簷、窗格的光都會消失，但前景台階上的暖光只少一點。紅燈籠、黃燈籠、中段紅燈的地上倒影也沒有跟著消失（紅燈籠的倒影原本只扣了約 17%），這部分用第 4 步補算。以黃燈籠為例，光帶裡的紅藍比從 3–5 降到 1.6–2.7（旁邊路面約 0.85），最上段還留一點暖色。
- 叫 NB3 關茶室吊燈時，最左側的窗燈會一起被關掉，所以吊燈要限定範圍，免得兩層重疊。

## 即時合成（`web/src/scene.frag.glsl`）

- **光球**：用深度（35 mm 等效焦距）還原每個像素的 3D 位置，算漫射，濕石板另外算 GGX 高光（粗糙度 0.09）。陰影是沿螢幕往光球走 18 步、比對深度做出來的接觸陰影，濕路面上還有垂直反光長條。
- **雨**：8 層不同深度的雨絲，被前景擋住的就不畫。燈在雨後方時用 Henyey-Greenstein 相位函數算逆光，近處的雨絲失焦變粗變淡。
- **霧與漣漪**：霧越遠越濃，每盞燈在霧裡有光暈；地面（法線朝上的區域）的漣漪只擾動取樣位置，所以倒影會跟著晃。
- **燈的個性**：紙燈籠慢慢暗、帶燭火微晃；燈泡關得快，開燈時會閃幾下。
- **後製**（`post.frag.glsl`）：bloom 直接取 render target 的 mipmap；相片模式有 shot noise 和暗角；監視器模式是 640×360、桶狀變形、降飽和、掃描線。

## 自己跑一次

```bash
uv venv .venv && uv pip install --python .venv opencv-python-headless numpy scikit-image scipy
.venv/bin/python scripts/diff_light.py gen/off_red.jpg --name red        # 其餘燈同理，roi 見 scripts/lights.json
.venv/bin/python scripts/reflection.py yellow --w 1.8                    # 補算地面倒影 → layers/yellow_R.png
.venv/bin/python scripts/reflection.py red --w 1.8 --start 0.55
.venv/bin/python scripts/reflection.py midred --lamp_px 30 --w 2.2 --gate 1
.venv/bin/python scripts/prepare_assets.py

cd web && npm install && npx vite          # 互動：點畫面上的燈開關、按住燈往上拖調亮度，其他地方拖曳移動光球
npx vite build && cd ..
xvfb-run -a -s "-screen 0 1920x1200x24" uv run --with playwright python -I scripts/render.py video out/light_switch.mp4
```

`render.py` 在 Linux 上用 xvfb＋有頭 Chrome＋Vulkan，可以吃到 GPU（RTX 4090 上每格約 0.37 秒）。headless 模式只會用 CPU 軟體算圖，會慢很多。

## 限制

- 燈的光層基本上只能跟 NB3 給的一樣大。地面倒影可以用深度法線補算，但其他沒關掉的光（例如紅燈籠照在台階上的暖光）拆不出來。
- 光球用的反照率是從 P 推估的（場景很暗，只能靠提亮色相），照到暗木頭時會偏灰。
- 深度是單張圖估出來的，細碎懸空的東西（樹葉、燈籠穗）深度不準，接觸陰影在那裡會有破洞。

## 授權

程式碼採 MIT License。`src/original.png` 是用 Codex CLI 生成的原創場景圖，`gen/` 是 NB3 依它產生的圖。
