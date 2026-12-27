import * as THREE from 'three';
import bakeInfo from './bake.json';

/** Uniforms shared by every lit surface, so the whole room flickers together. */
export const light = {
  uCandle: { value: 1 },
  uAmbient: { value: 1 },
  /** Blend between two baked flame positions; this is what makes the shadows sway. */
  uSway: { value: 0.5 },
  uSeed: { value: 0 },
  /** The turning sheet's cross-section in (x, z), for the shadow it throws. */
  uSheet: { value: Array.from({ length: 9 }, () => new THREE.Vector2(0, -1)) },
  uSheetOn: { value: 0 },
};

// Everything here works in the art file's axes: x right, y away, z up.
export const CANDLE = new THREE.Vector3(-2.85, 1.95, 2.02);

const OUTPUT = /* glsl */ `
  // Candle-lit grade: AgX alone washes the warmth out of the highlights.
  float luma = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor.rgb = max(mix(vec3(luma), gl_FragColor.rgb, 1.22), 0.0) * vec3(1.07, 0.98, 0.84);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Dither: candle falloff is smooth enough to band in 8 bits.
  float grain = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor.rgb += (grain - 0.5) * (2.5 / 255.0);
`;

const COMMON = /* glsl */ `
  uniform float uCandle, uAmbient, uSway, uSeed;
  uniform sampler2D tAmb, tA, tB;
  uniform vec3 uScale;
  vec3 dec(sampler2D t, vec2 uv) { vec3 c = texture2D(t, uv).rgb; return c * c; }
  vec3 bakedCandle(vec2 uv) { return mix(dec(tA, uv) * uScale.y, dec(tB, uv) * uScale.z, uSway) * uCandle; }
  vec3 bakedAmbient(vec2 uv) { return dec(tAmb, uv) * uScale.x * uAmbient; }
`;

export type BakeSet = { amb: THREE.Texture; A: THREE.Texture; B: THREE.Texture };

const scaleOf = (name: string) => new THREE.Vector3(...(bakeInfo.scale as Record<string, number[]>)[name]);

const bakeUniforms = (name: string, set: BakeSet) => ({
  tAmb: { value: set.amb },
  tA: { value: set.A },
  tB: { value: set.B },
  uScale: { value: scaleOf(name) },
});

export function bakedMaterial(name: string, set: BakeSet): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...light, ...bakeUniforms(name, set) },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      ${COMMON}
      void main() {
        gl_FragColor = vec4(bakedAmbient(vUv) + bakedCandle(vUv), 1.0);
        ${OUTPUT}
      }`,
  });
}

/** Ink is multiplied into parchment; the page was baked as plain 80% white. */
const PAPER = /* glsl */ `
  vec4 leaf(sampler2D t, vec2 uv) {
    vec4 p = texture2D(t, uv);
    if (p.a < 0.5) discard; // ragged edge
    return vec4(p.rgb / 0.8, 1.0);
  }
  // Old ink: thin where the paper is rough, browned at its edges, never quite black.
  vec3 ink(sampler2D t, vec2 uv, vec3 paper) {
    vec3 c = texture2D(t, uv).rgb;
    float tooth = clamp((dot(paper, vec3(0.33)) - 0.50) * 0.7, 0.0, 0.17);
    return mix(c, vec3(1.0, 0.86, 0.68), tooth * (1.0 - c.g));
  }
  // Four centuries pressed shut: the facing page has left a ghost of itself.
  vec3 offset(sampler2D t, vec2 uv) { return mix(vec3(1.0), vec3(0.72, 0.60, 0.46), (1.0 - texture2D(t, uv, 2.5).g) * 0.30); }
`;

export function pageMaterial(name: 'pageL' | 'pageR', set: BakeSet, paper: THREE.Texture, text: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...light, ...bakeUniforms(name, set), tPaper: { value: paper }, tText: { value: text }, tFacing: { value: text } },
    defines: name === 'pageL' ? { LEFT: 1 } : {},
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos;
      void main() { vUv = uv; vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos;
      uniform sampler2D tText, tFacing, tPaper;
      uniform vec2 uSheet[9];
      uniform float uSheetOn;
      ${COMMON} ${PAPER}
      const vec3 C = vec3(${CANDLE.toArray().join(',')});
      // Does the turning sheet stand between this point and the flame?
      float sheetShadow() {
        if (uSheetOn < 0.01) return 1.0;
        float lit = atan(C.z - vPos.z, max(vPos.x - C.x, 0.02));
        float hi = -1.0;
        for (int i = 0; i < 8; i++) for (int j = 0; j < 3; j++) {
          vec2 q = mix(uSheet[i], uSheet[i + 1], float(j) / 3.0);
          float dx = vPos.x - q.x;
          if (dx < 0.015 || q.x < C.x) continue;
          float y = mix(vPos.y, C.y, dx / (vPos.x - C.x));
          float inside = 1.0 - smoothstep(1.32, 1.5, abs(y));
          hi = max(hi, mix(-1.0, atan(q.y - vPos.z - 0.012, dx), inside));
        }
        return 1.0 - uSheetOn * 0.86 * smoothstep(-0.07, 0.05, hi - lit);
      }
      // Contact shading where the sheet hovers just above the page.
      float sheetOcclusion() {
        if (uSheetOn < 0.01) return 1.0;
        float o = 0.0;
        for (int i = 0; i < 9; i++) {
          vec2 d = uSheet[i] - vPos.xz;
          o = max(o, exp(-dot(d, d) * 5.0));
        }
        return 1.0 - 0.4 * uSheetOn * o;
      }
      void main() {
        vec2 fromLeft = vUv;
        #ifdef LEFT
          fromLeft.x = 1.0 - vUv.x;
        #endif
        vec3 l = bakedAmbient(vUv) * sheetOcclusion() + bakedCandle(vUv) * sheetShadow();
        vec3 p = leaf(tPaper, vUv).rgb;
        gl_FragColor = vec4(l * p * ink(tText, fromLeft, p) * offset(tFacing, fromLeft), 1.0);
        ${OUTPUT}
      }`,
  });
}

/** The turning sheet: lit analytically in flight, melting into the bake as it comes to rest. */
export function sheetMaterial(right: BakeSet, left: BakeSet, paperR: THREE.Texture, paperL: THREE.Texture, blank: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...light,
      ...bakeUniforms('pageR', right),
      tAmbL: { value: left.amb },
      tAL: { value: left.A },
      tBL: { value: left.B },
      uScaleL: { value: scaleOf('pageL') },
      tPaper: { value: paperR },
      tPaperL: { value: paperL },
      tFront: { value: blank },
      tBack: { value: blank },
      uT: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos; varying vec3 vN;
      void main() { vUv = uv; vPos = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos; varying vec3 vN;
      uniform sampler2D tPaper, tPaperL, tFront, tBack, tAmbL, tAL, tBL;
      uniform vec3 uScaleL;
      uniform float uT;
      ${COMMON} ${PAPER}
      const vec3 C = vec3(${CANDLE.toArray().join(',')});
      void main() {
        // The recto faces up when the sheet lies on the right.
        bool front = gl_FrontFacing;
        vec3 n = normalize(vN) * (front ? 1.0 : -1.0);
        vec3 d = C - vPos;
        float r2 = dot(d, d);
        float c = dot(n, d) / sqrt(r2);
        float through = 0.22 * max(-c, 0.0);
        vec3 k = vec3(${bakeInfo.candle.join(',')});
        vec3 amb = vec3(${bakeInfo.ambient.join(',')}) * uAmbient * (0.62 + 0.38 * n.z);
        vec3 fly = k * (max(c, 0.0) + through * vec3(1.0, 0.72, 0.42)) / r2 * uCandle + amb;
        vec3 rest;
        float settle;
        vec2 tuv = vUv;
        if (front) {
          rest = bakedAmbient(vUv) + bakedCandle(vUv);
          settle = 1.0 - smoothstep(0.0, 0.3, uT);
        } else {
          tuv.x = 1.0 - vUv.x;
          vec3 a = dec(tAmbL, vUv) * uScaleL.x * uAmbient;
          rest = a + mix(dec(tAL, vUv) * uScaleL.y, dec(tBL, vUv) * uScaleL.z, uSway) * uCandle;
          settle = smoothstep(0.7, 1.0, uT);
        }
        vec3 p = front ? leaf(tPaper, vUv).rgb : leaf(tPaperL, vUv).rgb;
        vec3 text = front ? ink(tFront, tuv, p) : ink(tBack, tuv, p);
        gl_FragColor = vec4(mix(fly, rest, settle) * p * text, 1.0);
        ${OUTPUT}
      }`,
  });
}

export function flameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: { uTime: { value: 0 }, uLean: { value: 0 }, uCandle: light.uCandle },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime, uLean, uCandle;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        // y: 0 at the base of the flame, 1 at the tip
        float tall = 0.80 + 0.16 * (uCandle - 1.0) * 3.0;
        float y = (vUv.y - 0.06) / tall;
        float x = (vUv.x - 0.5) * 2.0;
        x -= uLean * y * y * 0.9 + (noise(vec2(vUv.y * 3.0 - uTime * 2.6, uTime * 0.7)) - 0.5) * 0.24 * y * y;
        float w = 0.56 * pow(max(y, 0.0), 0.42) * pow(max(1.0 - y, 0.0), 0.72) * 1.55;
        float body = smoothstep(1.0, 0.45, abs(x) / max(w, 0.001)) * step(0.0, y) * step(y, 1.0);
        float core = smoothstep(1.0, 0.0, length(vec2(x / 0.30, (y - 0.42) / 0.36)));
        vec3 col = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.80, 0.42), smoothstep(0.05, 0.5, body * (1.0 - y * 0.45)));
        col = mix(col, vec3(1.0, 0.96, 0.82), core * 0.95);
        float a = body * smoothstep(0.02, 0.30, y) * (1.0 - 0.45 * smoothstep(0.7, 1.0, y));
        // the darker cone about the wick, and the blue at its foot
        a *= 1.0 - 0.50 * smoothstep(0.17, 0.0, length(vec2(x * 0.75, y - 0.12)));
        vec3 blue = vec3(0.10, 0.22, 0.85) * smoothstep(1.0, 0.3, abs(x) / max(w, 0.001)) * smoothstep(0.24, 0.05, y) * step(0.0, y) * 0.55;
        gl_FragColor = vec4(col * a * 1.25 + blue, 1.0);
      }`,
  });
}

export function glowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: { uCandle: light.uCandle, uFade: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uCandle, uFade;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        float e = max(1.0 - r, 0.0);
        vec3 c = vec3(1.0, 0.52, 0.18) * (0.20 * pow(e, 2.2) + 0.45 * pow(e, 9.0));
        gl_FragColor = vec4(c * uCandle * uFade, 1.0);
      }`,
  });
}
