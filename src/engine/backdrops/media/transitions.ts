/**
 * transitions.ts — GLSL shaders encapsulating all 12 Mutv v2 transitions
 * inside SlideshowBackdrop (soft: 0-3, cool: 4-7, hard: 8-11).
 */

import {FULLSCREEN_VERTEX_SHADER} from '../../sceneToolkit.ts';

export const TRANSITION_IDS: Record<string, number> = {
  fade: 0,
  'zoom-fade': 1,
  'blur-dissolve': 2,
  wipe: 3,
  swirl: 4,
  ripple: 5,
  'cube-flip': 6,
  radial: 7,
  'glitch-cut': 8,
  pixelize: 9,
  burn: 10,
  flash: 11,
};

export const SLIDESHOW_VERTEX_SHADER = FULLSCREEN_VERTEX_SHADER;

export const SLIDESHOW_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTexA;
  uniform sampler2D uTexB;
  uniform vec4 uFromTransform; // xy = cover scale, zw = cover offset
  uniform vec4 uToTransform;
  uniform vec2 uFromContain;
  uniform vec2 uToContain;
  uniform float uFromBlurContain;
  uniform float uToBlurContain;
  uniform float uProgress;
  uniform int uTransId;
  uniform float uSeed;
  uniform float uAspect;
  varying vec2 vUv;

  const float PI = 3.14159265359;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21) + uSeed * 0.001);
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  vec3 sampleBlur(sampler2D tex, vec2 uv, float radius) {
    vec3 sum = vec3(0.0);
    sum += texture2D(tex, clamp(uv + vec2(-radius, -radius), 0.0, 1.0)).rgb * 0.075;
    sum += texture2D(tex, clamp(uv + vec2(0.0, -radius), 0.0, 1.0)).rgb * 0.125;
    sum += texture2D(tex, clamp(uv + vec2(radius, -radius), 0.0, 1.0)).rgb * 0.075;
    sum += texture2D(tex, clamp(uv + vec2(-radius, 0.0), 0.0, 1.0)).rgb * 0.125;
    sum += texture2D(tex, clamp(uv, 0.0, 1.0)).rgb * 0.2;
    sum += texture2D(tex, clamp(uv + vec2(radius, 0.0), 0.0, 1.0)).rgb * 0.125;
    sum += texture2D(tex, clamp(uv + vec2(-radius, radius), 0.0, 1.0)).rgb * 0.075;
    sum += texture2D(tex, clamp(uv + vec2(0.0, radius), 0.0, 1.0)).rgb * 0.125;
    sum += texture2D(tex, clamp(uv + vec2(radius, radius), 0.0, 1.0)).rgb * 0.075;
    return sum;
  }

  vec3 sampleSlide(
    sampler2D tex,
    vec2 uv,
    vec4 transform,
    vec2 containScale,
    float blurContain,
    float extraBlur
  ) {
    vec2 coverUv = clamp((uv - 0.5) * transform.xy + 0.5 + transform.zw, 0.0, 1.0);
    if (blurContain > 0.5) {
      vec3 bg = sampleBlur(tex, coverUv, 0.025 + extraBlur) * 0.55;
      vec2 cUv = (uv - 0.5) * containScale + 0.5;
      if (cUv.x >= 0.0 && cUv.x <= 1.0 && cUv.y >= 0.0 && cUv.y <= 1.0) {
        return extraBlur > 0.001
          ? sampleBlur(tex, cUv, extraBlur)
          : texture2D(tex, cUv).rgb;
      }
      return bg;
    }
    return extraBlur > 0.001
      ? sampleBlur(tex, coverUv, extraBlur)
      : texture2D(tex, coverUv).rgb;
  }

  vec3 sampleA(vec2 uv, float extraBlur) {
    return sampleSlide(uTexA, uv, uFromTransform, uFromContain, uFromBlurContain, extraBlur);
  }

  vec3 sampleB(vec2 uv, float extraBlur) {
    return sampleSlide(uTexB, uv, uToTransform, uToContain, uToBlurContain, extraBlur);
  }

  void main() {
    float p = clamp(uProgress, 0.0, 1.0);
    vec3 col;

    if (p <= 0.0) {
      col = sampleA(vUv, 0.0);
    } else if (p >= 1.0) {
      col = sampleB(vUv, 0.0);
    } else if (uTransId == 0) {
      // soft: fade
      col = mix(sampleA(vUv, 0.0), sampleB(vUv, 0.0), smoothstep(0.0, 1.0, p));
    } else if (uTransId == 1) {
      // soft: zoom-fade
      vec2 uvA = (vUv - 0.5) * (1.0 - 0.18 * p) + 0.5;
      vec2 uvB = (vUv - 0.5) * (1.18 - 0.18 * p) + 0.5;
      col = mix(sampleA(uvA, 0.0), sampleB(uvB, 0.0), smoothstep(0.0, 1.0, p));
    } else if (uTransId == 2) {
      // soft: blur-dissolve
      float blur = sin(p * PI) * 0.022;
      col = mix(sampleA(vUv, blur), sampleB(vUv, blur), smoothstep(0.0, 1.0, p));
    } else if (uTransId == 3) {
      // soft: wipe
      float edge = vUv.x * 0.9 + vUv.y * 0.1;
      float m = smoothstep(p - 0.08, p + 0.08, edge);
      col = mix(sampleB(vUv, 0.0), sampleA(vUv, 0.0), m);
    } else if (uTransId == 4) {
      // cool: swirl
      vec2 c = vUv - 0.5;
      float dist = length(c * vec2(uAspect, 1.0));
      float angle = (1.0 - smoothstep(0.0, 0.75, dist)) * sin(p * PI) * 4.0;
      float s = sin(angle);
      float co = cos(angle);
      vec2 rot = mat2(co, -s, s, co) * c + 0.5;
      col = mix(sampleA(rot, 0.0), sampleB(rot, 0.0), smoothstep(0.0, 1.0, p));
    } else if (uTransId == 5) {
      // cool: ripple
      vec2 c = vUv - 0.5;
      float dist = length(c);
      vec2 dir = dist > 0.0001 ? c / dist : vec2(0.0);
      float wave = sin(dist * 34.0 - p * 12.0) * 0.03 * sin(p * PI);
      col = mix(sampleA(vUv + dir * wave, 0.0), sampleB(vUv - dir * wave, 0.0), smoothstep(0.0, 1.0, p));
    } else if (uTransId == 6) {
      // cool: cube-flip
      float split = 1.0 - p;
      if (vUv.x < split) {
        vec2 uvA = vec2(vUv.x / max(split, 0.001), vUv.y);
        float shade = 0.45 + 0.55 * split;
        col = sampleA(uvA, 0.0) * shade;
      } else {
        vec2 uvB = vec2((vUv.x - split) / max(p, 0.001), vUv.y);
        float shade = 0.45 + 0.55 * p;
        col = sampleB(uvB, 0.0) * shade;
      }
    } else if (uTransId == 7) {
      // cool: radial
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
      float maxR = length(vec2(0.5 * uAspect, 0.5));
      float r = length(d) / maxR;
      float m = smoothstep(p - 0.06, p + 0.06, r);
      col = mix(sampleB(vUv, 0.0), sampleA(vUv, 0.0), m);
    } else if (uTransId == 8) {
      // hard: glitch-cut
      float band = floor(vUv.y * 28.0);
      float tick = floor(p * 12.0);
      float rnd = hash21(vec2(band, tick));
      float shift = (rnd - 0.5) * 0.16 * sin(p * PI);
      vec2 gUv = vec2(fract(vUv.x + shift), vUv.y);
      float pickB = step(rnd, p * 1.15 - 0.05);
      vec3 cR = pickB > 0.5 ? sampleB(gUv + vec2(0.012, 0.0), 0.0) : sampleA(gUv + vec2(0.012, 0.0), 0.0);
      vec3 cG = pickB > 0.5 ? sampleB(gUv, 0.0) : sampleA(gUv, 0.0);
      vec3 cB = pickB > 0.5 ? sampleB(gUv - vec2(0.012, 0.0), 0.0) : sampleA(gUv - vec2(0.012, 0.0), 0.0);
      col = vec3(cR.r, cG.g, cB.b);
    } else if (uTransId == 9) {
      // hard: pixelize
      float blocks = mix(180.0, 12.0, sin(p * PI));
      vec2 grid = vec2(blocks * uAspect, blocks);
      vec2 pUv = (floor(vUv * grid) + 0.5) / grid;
      col = mix(sampleA(pUv, 0.0), sampleB(pUv, 0.0), smoothstep(0.35, 0.65, p));
    } else if (uTransId == 10) {
      // hard: burn
      float n = valueNoise(vUv * vec2(8.0 * uAspect, 8.0));
      float threshold = p * 1.2 - 0.1;
      float edge = smoothstep(threshold - 0.08, threshold, n) - smoothstep(threshold, threshold + 0.06, n);
      vec3 base = n < threshold ? sampleB(vUv, 0.0) : sampleA(vUv, 0.0);
      vec3 flame = vec3(1.0, 0.42, 0.06) * edge * 2.2;
      col = base + flame;
    } else if (uTransId == 11) {
      // hard: flash
      vec3 base = p < 0.5 ? sampleA(vUv, 0.0) : sampleB(vUv, 0.0);
      float spike = pow(max(0.0, 1.0 - abs(p - 0.5) * 2.4), 2.0);
      col = mix(base, vec3(1.0), spike);
    } else {
      col = mix(sampleA(vUv, 0.0), sampleB(vUv, 0.0), p);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;
