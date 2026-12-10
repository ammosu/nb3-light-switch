// 場景合成（線性 HDR 輸出到 render target）
// 全部特效關閉、k 全為 1 時，輸出等於基準圖 P。
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D tColor, tNormal, tDepth;
uniform sampler2D tA0, tA1, tA2, tA3, tA4, tA5;
uniform float k[6];          // 每盞燈亮度倍率（0 關、1 原樣、>1 加亮）
uniform vec3 lightCol[6];
uniform vec2 lightUv[6];
uniform float lightDepth[6];
uniform vec2 depthRange;     // log(m) 範圍
uniform float aspect, tanHalfFov;
uniform float time;
uniform float rain, fog, ripple;
uniform vec3 orbPos;         // 公尺，相機座標（-z 往前）
uniform vec3 orbCol;
uniform float orbI;

vec3 s2l(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash1(float n) { return fract(sin(n) * 43758.5453); }

float depthAt(vec2 uv) { return exp(mix(depthRange.x, depthRange.y, texture(tDepth, uv).r)); }
vec3 posAt(vec2 uv) {
  float z = depthAt(uv);
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3(ndc.x * tanHalfFov * aspect * z, ndc.y * tanHalfFov * z, -z);
}
vec3 normalAt(vec2 uv) {
  vec3 c = texture(tNormal, uv).rgb;
  // NB3 編碼：R=(1-nx)/2、G=(1+ny)/2、B=(1+nz)/2
  return normalize(vec3(1.0 - 2.0 * c.r, 2.0 * c.g - 1.0, 2.0 * c.b - 1.0));
}
vec3 layerA(int i, vec2 uv) {
  vec3 a;
  if (i == 0) a = texture(tA0, uv).rgb; else if (i == 1) a = texture(tA1, uv).rgb;
  else if (i == 2) a = texture(tA2, uv).rgb; else if (i == 3) a = texture(tA3, uv).rgb;
  else if (i == 4) a = texture(tA4, uv).rgb; else a = texture(tA5, uv).rgb;
  return a * a; // 存的是 sqrt(a)
}

// 水窪漣漪：格子裡隨機落點的同心圓，回傳 uv 擾動
vec2 ripples(vec2 uv, float z) {
  vec2 acc = vec2(0);
  vec2 p = vec2(uv.x * aspect, uv.y) * 38.0;
  for (int j = 0; j < 2; j++) {
    vec2 q = p + float(j) * 17.3;
    vec2 cell = floor(q), f = fract(q) - 0.5;
    float h = hash(cell + float(j) * 7.1);
    float t = fract(time * 0.9 + h);
    vec2 c = vec2(hash(cell + 3.1), hash(cell + 5.7)) - 0.5;
    vec2 d = (f - c * 0.6) * vec2(1.0, 2.6); // 地面透視：垂直壓扁
    float r = length(d);
    float ring = sin((r - t * 0.55) * 60.0) * exp(-abs(r - t * 0.55) * 22.0) * (1.0 - t);
    acc += normalize(d + 1e-4) * ring;
  }
  return acc * 0.0016;
}

// 雨絲：一層 = 固定深度 zl 的一片
float rainLayer(vec2 uv, float zl, float seed) {
  float scale = 9.0 / sqrt(zl);                 // 遠的雨絲較細較密
  vec2 p = vec2(uv.x * aspect, uv.y);
  p.x += p.y * 0.12;                            // 微斜
  p *= vec2(14.0, 1.6) * scale;
  p.y += time * (11.0 / sqrt(zl)) * 1.6 + seed * 3.0;
  vec2 cell = floor(p), f = fract(p);
  float h = hash(cell + seed);
  if (h > 0.3) return 0.0;
  float x = hash(cell + seed + 1.7) * 0.8 + 0.1;
  float len = 0.25 + 0.25 * hash(cell + seed + 9.1); // 1/50 秒快門的拖影長度
  float w = 0.022 + (zl < 2.5 ? 0.05 : 0.0); // 近處失焦變粗
  float sx = smoothstep(w, 0.0, abs(f.x - x));
  float y0 = hash(cell + seed + 4.4) * (1.0 - len);
  float sy = smoothstep(0.0, 0.05, f.y - y0) * smoothstep(0.0, 0.05, y0 + len - f.y);
  return sx * sy * (zl < 2.5 ? 0.45 : 1.0);
}

// Henyey-Greenstein 相位函數
float hg(float cosT, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * g * cosT, 1.5)); }

void main() {
  vec2 uv = vUv;
  float z = depthAt(uv);
  vec3 N = normalAt(uv);
  float ground = smoothstep(0.55, 0.8, N.y) * smoothstep(1.2, 2.5, z);

  // 漣漪只擾動取樣位置（反光會跟著晃），不改亮度總量
  vec2 suv = uv + (ripple > 0.0 ? ripples(uv, z) * ripple * ground : vec2(0));
  vec3 P = s2l(texture(tColor, suv).rgb);

  // ---- 逐盞燈：線性空間調暗／加亮
  vec3 col = P;
  for (int i = 0; i < 6; i++) {
    vec3 A = layerA(i, suv);
    if (max(A.r, max(A.g, A.b)) < 1e-4) continue;
    vec3 L = P * A;                                   // 這盞燈貢獻的光
    float kk = k[i];
    if (kk < 1.0) {
      // 白熾／紙燈籠調暗時色溫變低（偏紅）
      vec3 warm = mix(vec3(1.0, 0.32, 0.08), vec3(1.0), pow(kk, 0.6));
      col -= L - L * kk * warm;
    } else {
      col += L * (kk - 1.0);
    }
  }
  col = max(col, 0.0);

  // ---- 光球：深度＋法線重打光
  vec3 pos = posAt(uv);
  if (orbI > 0.0) {
    vec3 Lv = orbPos - pos;
    float d2 = dot(Lv, Lv);
    vec3 Ld = Lv * inversesqrt(d2);
    float ndl = max(dot(N, Ld), 0.0);
    // 接觸陰影：沿螢幕往光球走 18 步比深度
    float sh = 1.0;
    vec3 o = orbPos;
    for (int s = 1; s <= 18; s++) {
      float t = float(s) / 19.0;
      vec3 q = mix(pos, o, t);
      vec2 quv = vec2(q.x / (-q.z * tanHalfFov * aspect), q.y / (-q.z * tanHalfFov)) * 0.5 + 0.5;
      if (quv.x < 0.0 || quv.x > 1.0 || quv.y < 0.0 || quv.y > 1.0) break;
      float zs = depthAt(quv);
      if (zs < -q.z - 0.15 && zs > -q.z - 1.5) { sh = 0.15; break; }
    }
    // 反照率估計：場景很暗，用 P 的色相＋提亮
    vec3 alb = clamp(pow(P, vec3(0.45)) * 0.9, 0.02, 0.9);
    vec3 diff = alb * ndl / (1.0 + d2) * 6.0;
    // 濕石板 GGX 高光（粗糙度 0.09）
    vec3 V = normalize(-pos);
    vec3 Hh = normalize(Ld + V);
    float a = 0.09 * 0.09;
    float nh = max(dot(N, Hh), 0.0);
    float D = a * a / (3.14159 * pow(nh * nh * (a * a - 1.0) + 1.0, 2.0));
    float spec = D * ndl * 0.05 * ground / (1.0 + d2 * 0.3);
    // 濕路面的垂直反光長條
    vec2 ouv = vec2(orbPos.x / (-orbPos.z * tanHalfFov * aspect), orbPos.y / (-orbPos.z * tanHalfFov)) * 0.5 + 0.5;
    float dx = (uv.x - ouv.x) * aspect;
    float streak = exp(-dx * dx / 0.00035) * smoothstep(ouv.y, ouv.y - 0.08, uv.y) * ground
                 * smoothstep(0.02, 0.15, dot(P, vec3(0.33))) * 3.0 / (1.0 + length(orbPos) * 0.15);
    col += orbCol * orbI * (diff * sh + spec * sh + streak);
  }

  // ---- 霧：越遠越濃；每盞燈在霧裡的光暈
  vec3 halo = vec3(0);
  vec3 orbCore = vec3(0);
  for (int i = 0; i < 6; i++) {
    vec2 d = (uv - lightUv[i]) * vec2(aspect, 1.0);
    float r = 0.018 * 6.0 / (lightDepth[i] + 3.0) + 0.012;
    float behind = step(lightDepth[i] - 0.5, z);         // 燈在像素前方才看得到光暈
    halo += lightCol[i] * k[i] * exp(-dot(d, d) / (r * r)) * mix(0.35, 1.0, behind);
  }
  if (orbI > 0.0) {
    vec2 ouv = vec2(orbPos.x / (-orbPos.z * tanHalfFov * aspect), orbPos.y / (-orbPos.z * tanHalfFov)) * 0.5 + 0.5;
    vec2 d = (uv - ouv) * vec2(aspect, 1.0);
    float occl = step(-orbPos.z - 0.3, z);
    float rr = 0.25 / (-orbPos.z + 1.0);
    halo += orbCol * orbI * exp(-dot(d, d) / (rr * rr)) * 0.6;
    orbCore = orbCol * orbI * (exp(-dot(d, d) / (rr * rr * 0.012)) * 3.0 + exp(-dot(d, d) / (rr * rr * 0.08)) * 0.25) * occl;
  }
  float fogAmt = fog * (1.0 - exp(-z * 0.045));
  col = mix(col, vec3(0.010, 0.012, 0.016), fogAmt * 0.6) + halo * fog * 0.06;

  // ---- 雨：8 層不同深度，被前景擋住的不畫；被燈逆光照亮（HG 相位）
  if (rain > 0.0) {
    vec3 rc = vec3(0);
    for (int l = 0; l < 8; l++) {
      float zl = 1.3 * pow(1.45, float(l));
      if (zl > z) break;
      float s = rainLayer(uv, zl, float(l) * 13.7);
      if (s <= 0.0) continue;
      vec3 rp = vec3((uv.x * 2.0 - 1.0) * tanHalfFov * aspect * zl, (uv.y * 2.0 - 1.0) * tanHalfFov * zl, -zl);
      vec3 lit = vec3(0.0025, 0.003, 0.004);          // 環境天光
      for (int i = 0; i < 6; i++) {
        float lz = lightDepth[i];
        vec3 lp = vec3((lightUv[i].x * 2.0 - 1.0) * tanHalfFov * aspect * lz, (lightUv[i].y * 2.0 - 1.0) * tanHalfFov * lz, -lz);
        vec3 toL = lp - rp;
        float dd = dot(toL, toL);
        float ph = hg(dot(normalize(toL), normalize(rp)), 0.55) * 4.0;
        lit += lightCol[i] * k[i] * ph * 0.9 / (0.6 + dd);
      }
      if (orbI > 0.0) {
        vec3 toO = orbPos - rp; float dd = dot(toO, toO);
        lit += orbCol * orbI * hg(dot(normalize(toO), normalize(rp)), 0.55) * 4.0 * 0.6 / (0.3 + dd);
      }
      rc += lit * s * (zl < 2.5 ? 0.35 : 1.0) * 0.55;
    }
    col += rc * rain;
  }

  col += orbCore;
  outColor = vec4(col, 1.0);
}
