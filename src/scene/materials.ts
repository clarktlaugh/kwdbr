import * as THREE from 'three';
import bakeInfo from './bake.json';

/** Uniforms shared by every lit surface, so the whole room flickers together. */
export const light = {
  uCandle: { value: 1 },
  uAmbient: { value: 1 },
  /** Blend between two baked flame positions; this is what makes the shadows sway. */
  uSway: { value: 0.5 },
  uSeed: { value: 0 },
  /** Colour and strength of the light through the window. */
  uSky: { value: new THREE.Color(0, 0, 0) },
  uSun: { value: new THREE.Color(0, 0, 0) },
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
  uniform vec3 uSky, uSun;
  uniform sampler2D tAmb, tA, tB, tSky, tSun;
  uniform vec3 uScale;
  uniform vec2 uScaleDay;
  vec3 dec(sampler2D t, vec2 uv) { vec3 c = texture2D(t, uv).rgb; return c * c; }
  vec3 bakedCandle(vec2 uv) { return mix(dec(tA, uv) * uScale.y, dec(tB, uv) * uScale.z, uSway) * uCandle; }
  vec3 bakedDay(vec2 uv) { return dec(tSky, uv) * uScaleDay.x * uSky + dec(tSun, uv) * uScaleDay.y * uSun; }
  vec3 bakedAmbient(vec2 uv) { return dec(tAmb, uv) * uScale.x * uAmbient; }
`;

export const PASSES = ['amb', 'A', 'B', 'sky', 'sun'] as const;
export type BakeSet = Record<(typeof PASSES)[number], THREE.Texture>;

const scaleOf = (name: string) => new THREE.Vector3(...(bakeInfo.scale as Record<string, number[]>)[name].slice(0, 3));
const dayScaleOf = (name: string) => new THREE.Vector2(...(bakeInfo.scale as Record<string, number[]>)[name].slice(3));

const bakeUniforms = (name: string, set: BakeSet) => ({
  tAmb: { value: set.amb },
  tA: { value: set.A },
  tB: { value: set.B },
  tSky: { value: set.sky },
  tSun: { value: set.sun },
  uScale: { value: scaleOf(name) },
  uScaleDay: { value: dayScaleOf(name) },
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
        gl_FragColor = vec4(bakedAmbient(vUv) + bakedCandle(vUv) + bakedDay(vUv), 1.0);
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
        vec3 l = (bakedAmbient(vUv) + bakedDay(vUv)) * sheetOcclusion() + bakedCandle(vUv) * sheetShadow();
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
      tSkyL: { value: left.sky },
      tSunL: { value: left.sun },
      uScaleL: { value: scaleOf('pageL') },
      uScaleDayL: { value: dayScaleOf('pageL') },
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
      uniform sampler2D tPaper, tPaperL, tFront, tBack, tAmbL, tAL, tBL, tSkyL, tSunL;
      uniform vec3 uScaleL;
      uniform vec2 uScaleDayL;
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
        // The window is behind the book, so a leaf standing up catches it on its far side and glows.
        vec3 day = vec3(${bakeInfo.sky.join(',')}) * uSky * (0.75 + 0.35 * abs(n.x)) + vec3(${bakeInfo.sun.join(',')}) * uSun * (0.4 + 0.6 * abs(dot(n, vec3(0.41, 0.86, 0.30))));
        vec3 fly = k * (max(c, 0.0) + through * vec3(1.0, 0.72, 0.42)) / r2 * uCandle + amb + day;
        vec3 rest;
        float settle;
        vec2 tuv = vUv;
        if (front) {
          rest = bakedAmbient(vUv) + bakedCandle(vUv) + bakedDay(vUv);
          settle = 1.0 - smoothstep(0.0, 0.3, uT);
        } else {
          tuv.x = 1.0 - vUv.x;
          vec3 a = dec(tAmbL, vUv) * uScaleL.x * uAmbient;
          a += dec(tSkyL, vUv) * uScaleDayL.x * uSky + dec(tSunL, vUv) * uScaleDayL.y * uSun;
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

export function skyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...light,
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uAltitude: { value: 0 },
      uWest: { value: 0 },
      uNight: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uZenith, uHorizon, uSky, uSun;
      uniform float uAltitude, uWest, uNight, uTime, uSeed, uCandle;
      // smoothstep that may also run downwards
      float ramp(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1) * 0.27 + noise(p * 4.3) * 0.15 + noise(p * 8.7) * 0.08; }
      void main() {
        // Diamond panes of old glass, each bowed and tilted a little differently.
        vec2 e = vUv * vec2(7.2, 5.6);
        vec2 g = vec2(e.x + e.y, e.x - e.y);
        vec2 cell = floor(g), f = fract(g);
        vec2 tilt = vec2(h(cell), h(cell + 7.3)) - 0.5;
        vec2 p = vUv + tilt * 0.022 + (f - 0.5) * 0.010 + 0.004 * (vec2(noise(vUv * 26.0), noise(vUv * 26.0 + 9.0)) - 0.5);
        float y = p.y;
        vec3 c = mix(uHorizon, uZenith, pow(ramp(0.12, 1.05, y), 0.65));
        // cloud, lit from below when the sun is low
        float cl = ramp(0.42, 0.78, fbm(vec2(p.x * 2.2 + uTime * 0.004, y * 5.5)));
        c = mix(c, mix(uHorizon * 1.15, vec3(dot(uZenith, vec3(0.5))) + uHorizon * 0.55, 0.5), cl * 0.65);
        // stars and moon
        vec2 sg = p * vec2(34.0, 44.0);
        vec2 sc = floor(sg);
        float star = step(0.90, h(sc)) * ramp(0.16, 0.0, length(fract(sg) - 0.3 - 0.4 * vec2(h(sc + 1.0), h(sc + 2.0))));
        c += uNight * (1.0 - cl) * star * (0.10 + 0.5 * h(sc + 4.0)) * vec3(0.85, 0.92, 1.0);
        float moon = length((p - vec2(0.70, 0.74)) * vec2(1.0, 1.14));
        c += uNight * (ramp(0.052, 0.044, moon) * vec3(0.95, 0.95, 0.85) * (0.75 + 0.25 * noise(p * 40.0)) + exp(-moon * 11.0) * vec3(0.06, 0.08, 0.13));
        // the sun going down
        vec2 sp = vec2(0.40, 0.20 + clamp(uAltitude, -0.3, 1.0) * 1.5);
        float s = length((p - sp) * vec2(1.0, 1.14));
        c += uWest * ramp(-0.12, 0.05, uAltitude) * (exp(-s * 26.0) * vec3(6.0, 3.6, 1.6) + exp(-s * 5.0) * vec3(0.55, 0.26, 0.08));
        // far hills, hazed by the horizon's own light
        float hill1 = 0.215 + 0.05 * noise(vec2(p.x * 3.0, 1.0)) + 0.012 * noise(vec2(p.x * 14.0, 2.0));
        float hill2 = 0.125 + 0.07 * noise(vec2(p.x * 2.3 + 5.0, 3.0)) + 0.014 * noise(vec2(p.x * 22.0, 4.0));
        c = mix(c, uHorizon * vec3(0.34, 0.37, 0.42) + uZenith * 0.10, ramp(0.004, -0.004, y - hill1));
        c = mix(c, uHorizon * vec3(0.10, 0.12, 0.09) + uZenith * 0.05, ramp(0.004, -0.004, y - hill2));
        c *= 1.0 + 0.45 * smoothstep(0.0, 0.4, uAltitude);
        // grime, lead, and the candle caught in a few panes
        c *= (0.80 + 0.20 * h(cell + 3.0)) * mix(vec3(1.0), vec3(0.93, 0.98, 0.88), h(cell + 5.0));
        c *= 0.62 + 0.38 * ramp(0.0, 0.22, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
        float lead = ramp(0.060, 0.030, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
        c = mix(c, vec3(0.010, 0.009, 0.008) + 0.05 * uSky, lead);
        float glint = step(0.86, h(cell + 11.0)) * ramp(0.35, 0.0, length(f - 0.5 - tilt * 0.5));
        c += (1.0 - lead) * vec3(1.0, 0.48, 0.16) * uCandle * (0.010 + 0.10 * glint);
        gl_FragColor = vec4(c, 1.0);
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
        float body = (1.0 - smoothstep(0.45, 1.0, abs(x) / max(w, 0.001))) * step(0.0, y) * step(y, 1.0);
        float core = (1.0 - smoothstep(0.0, 1.0, length(vec2(x / 0.30, (y - 0.42) / 0.36))));
        vec3 col = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.80, 0.42), smoothstep(0.05, 0.5, body * (1.0 - y * 0.45)));
        col = mix(col, vec3(1.0, 0.96, 0.82), core * 0.95);
        float a = body * smoothstep(0.02, 0.30, y) * (1.0 - 0.45 * smoothstep(0.7, 1.0, y));
        // the darker cone about the wick, and the blue at its foot
        a *= 1.0 - 0.50 * (1.0 - smoothstep(0.0, 0.17, length(vec2(x * 0.75, y - 0.12))));
        vec3 blue = vec3(0.10, 0.22, 0.85) * (1.0 - smoothstep(0.3, 1.0, abs(x) / max(w, 0.001))) * (1.0 - smoothstep(0.05, 0.24, y)) * step(0.0, y) * 0.55;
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
