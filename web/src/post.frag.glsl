// 後製：bloom（取 render target 的 mipmap）、相片模式雜訊／暗角、監視器模式
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tScene;
uniform float mode;        // 0 相片、1 監視器
uniform float bloom, grain, vignette;
uniform float time, aspect;
uniform vec2 res;

vec3 l2s(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 bloomAt(vec2 uv) {
  vec3 b = vec3(0);
  b += max(textureLod(tScene, uv, 2.0).rgb - 0.45, 0.0) * 0.35;
  b += max(textureLod(tScene, uv, 4.0).rgb - 0.25, 0.0) * 0.45;
  b += max(textureLod(tScene, uv, 6.0).rgb - 0.12, 0.0) * 0.5;
  return b;
}

void main() {
  vec2 uv = vUv;
  if (mode < 0.5) {
    vec3 c = textureLod(tScene, uv, 0.0).rgb + bloomAt(uv) * bloom;
    // 感光元件：shot noise（跟亮度開根號成正比）＋讀出雜訊
    float n = hash(uv * res + fract(time * 61.0) * 100.0) - 0.5;
    c += grain * (sqrt(max(c, 0.0)) * 0.035 + 0.0015) * n;
    vec2 d = uv - 0.5;
    c *= 1.0 - vignette * dot(d, d) * 1.1;
    outColor = vec4(l2s(c), 1.0);
  } else {
    // 監視器：桶狀變形 → 640×360 取樣 → 降飽和、偏綠、掃描線、雜訊
    vec2 d = uv - 0.5;
    float r2 = dot(d * vec2(aspect, 1.0), d * vec2(aspect, 1.0));
    vec2 buv = 0.5 + d * (1.0 + 0.12 * r2) / 1.06;
    if (buv.x < 0.0 || buv.x > 1.0 || buv.y < 0.0 || buv.y > 1.0) { outColor = vec4(0, 0, 0, 1); return; }
    vec2 px = vec2(640.0, 360.0);
    vec2 q = (floor(buv * px) + 0.5) / px;
    vec3 c = textureLod(tScene, q, 1.5).rgb * 2.2 + bloomAt(q) * 1.2;   // 自動增益：監視器把暗部拉亮
    c = l2s(c);
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(vec3(l), c, 0.25) * vec3(0.92, 1.04, 0.95);
    c += (hash(floor(buv * px) + floor(time * 15.0)) - 0.5) * 0.07;
    c *= 0.88 + 0.12 * sin(buv.y * px.y * 3.14159);
    c *= 1.0 - 0.55 * r2;
    outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  }
}
