/**
 * postShaders.ts — Alpha-preserving GLSL post-processing shaders (none, bloom, film, crt).
 * Strictly deterministic (zero Math.random/wall clock).
 * Unpremultiplies before sRGB transfer and repremultiplies afterward so transparent
 * foreground exports never develop bright fringes or non-zero blank alpha.
 */

import {FULLSCREEN_VERTEX_SHADER} from '../sceneToolkit.ts';

export {FULLSCREEN_VERTEX_SHADER};

const BEAT_GRADE_FN = /* glsl */ `
  vec3 applyBeatGrade(vec3 rgb, float brightness, float saturate) {
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    return max(vec3(0.0), mix(vec3(luma), rgb, saturate) * brightness);
  }
`;

export const PASSTHROUGH_FRAGMENT = /* glsl */ `
  uniform sampler2D uInput;
  uniform float uTransparent;
  uniform float uBrightness;
  uniform float uSaturate;
  varying vec2 vUv;
  ${BEAT_GRADE_FN}

  void main() {
    vec4 c = texture2D(uInput, vUv);
    if (uTransparent > 0.5) {
      if (c.a <= 0.0001) {
        gl_FragColor = vec4(0.0);
        return;
      }
      vec3 straight = clamp(c.rgb / c.a, 0.0, 1.0);
      straight = clamp(applyBeatGrade(straight, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(straight, c.a);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    } else {
      vec3 graded = clamp(applyBeatGrade(c.rgb, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(graded, 1.0);
      #include <colorspace_fragment>
    }
  }
`;

export const BLOOM_BRIGHT_FRAGMENT = /* glsl */ `
  uniform sampler2D uInput;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;

  void main() {
    vec4 c = texture2D(uInput, vUv);
    if (c.a <= 0.0001) {
      gl_FragColor = vec4(0.0);
      return;
    }
    float luma = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
    float soft = clamp((luma - uThreshold + uKnee) / (2.0 * uKnee), 0.0, 1.0);
    float contrib = max(luma - uThreshold, 0.0) + soft * soft * uKnee;
    float factor = luma > 0.0001 ? clamp(contrib / luma, 0.0, 1.5) : 0.0;
    gl_FragColor = vec4(c.rgb * factor, c.a * factor);
  }
`;

export const BLOOM_BLUR_FRAGMENT = /* glsl */ `
  uniform sampler2D uInput;
  uniform vec2 uDirection; // (1/W, 0) or (0, 1/H)
  varying vec2 vUv;

  void main() {
    vec4 sum = vec4(0.0);
    sum += texture2D(uInput, clamp(vUv - 4.0 * uDirection, 0.0, 1.0)) * 0.01621622;
    sum += texture2D(uInput, clamp(vUv - 3.0 * uDirection, 0.0, 1.0)) * 0.05405405;
    sum += texture2D(uInput, clamp(vUv - 2.0 * uDirection, 0.0, 1.0)) * 0.12162162;
    sum += texture2D(uInput, clamp(vUv - 1.0 * uDirection, 0.0, 1.0)) * 0.19459459;
    sum += texture2D(uInput, vUv) * 0.22702703;
    sum += texture2D(uInput, clamp(vUv + 1.0 * uDirection, 0.0, 1.0)) * 0.19459459;
    sum += texture2D(uInput, clamp(vUv + 2.0 * uDirection, 0.0, 1.0)) * 0.12162162;
    sum += texture2D(uInput, clamp(vUv + 3.0 * uDirection, 0.0, 1.0)) * 0.05405405;
    sum += texture2D(uInput, clamp(vUv + 4.0 * uDirection, 0.0, 1.0)) * 0.01621622;
    gl_FragColor = sum;
  }
`;

export const BLOOM_COMPOSITE_FRAGMENT = /* glsl */ `
  uniform sampler2D uBase;
  uniform sampler2D uBloom;
  uniform float uStrength;
  uniform float uTransparent;
  uniform float uBrightness;
  uniform float uSaturate;
  varying vec2 vUv;
  ${BEAT_GRADE_FN}

  void main() {
    vec4 base = texture2D(uBase, vUv);
    vec4 glow = texture2D(uBloom, vUv) * uStrength;

    if (uTransparent > 0.5) {
      float outAlpha = clamp(base.a + glow.a, 0.0, 1.0);
      if (outAlpha <= 0.0001) {
        gl_FragColor = vec4(0.0);
        return;
      }
      vec3 straight = clamp((base.rgb + glow.rgb) / outAlpha, 0.0, 1.0);
      straight = clamp(applyBeatGrade(straight, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(straight, outAlpha);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    } else {
      vec3 graded = clamp(applyBeatGrade(base.rgb + glow.rgb, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(graded, 1.0);
      #include <colorspace_fragment>
    }
  }
`;

export const FILM_FRAGMENT = /* glsl */ `
  uniform sampler2D uInput;
  uniform float uFrame;
  uniform float uSeed;
  uniform float uTransparent;
  uniform float uBrightness;
  uniform float uSaturate;
  varying vec2 vUv;
  ${BEAT_GRADE_FN}

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345) + uSeed * 0.001 + uFrame * 0.137);
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  void main() {
    vec4 base = texture2D(uInput, vUv);
    if (uTransparent > 0.5 && base.a <= 0.0001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float dist = distance(vUv, vec2(0.5));
    float vig = 1.0 - smoothstep(0.45, 0.95, dist) * 0.30;
    float grain = (hash21(vUv * 512.0) - 0.5) * 0.065;
    vec3 warm = base.rgb * vec3(1.03, 1.0, 0.95) * vig + grain * (uTransparent > 0.5 ? base.a : 1.0);

    if (uTransparent > 0.5) {
      vec3 straight = clamp(warm / base.a, 0.0, 1.0);
      straight = clamp(applyBeatGrade(straight, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(straight, base.a);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    } else {
      vec3 graded = clamp(applyBeatGrade(warm, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(graded, 1.0);
      #include <colorspace_fragment>
    }
  }
`;

export const CRT_FRAGMENT = /* glsl */ `
  uniform sampler2D uInput;
  uniform float uHeight;
  uniform float uBeat;
  uniform float uTransparent;
  uniform float uBrightness;
  uniform float uSaturate;
  varying vec2 vUv;
  ${BEAT_GRADE_FN}

  void main() {
    float shift = 0.0022 * (1.0 + uBeat * 0.6);
    vec4 rS = texture2D(uInput, clamp(vUv + vec2(shift, 0.0), 0.0, 1.0));
    vec4 gS = texture2D(uInput, vUv);
    vec4 bS = texture2D(uInput, clamp(vUv - vec2(shift, 0.0), 0.0, 1.0));

    float outAlpha = uTransparent > 0.5 ? max(rS.a, max(gS.a, bS.a)) : 1.0;
    if (uTransparent > 0.5 && outAlpha <= 0.0001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float scan = 0.87 + 0.13 * sin(vUv.y * uHeight * 3.14159265);
    float dist = distance(vUv, vec2(0.5));
    float vig = 1.0 - smoothstep(0.42, 0.98, dist) * 0.25;
    vec3 rgb = vec3(rS.r, gS.g, bS.b) * scan * vig;

    if (uTransparent > 0.5) {
      vec3 straight = clamp(rgb / outAlpha, 0.0, 1.0);
      straight = clamp(applyBeatGrade(straight, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(straight, outAlpha);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    } else {
      vec3 graded = clamp(applyBeatGrade(rgb, uBrightness, uSaturate), 0.0, 1.0);
      gl_FragColor = vec4(graded, 1.0);
      #include <colorspace_fragment>
    }
  }
`;
