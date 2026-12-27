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

/** Shadow and contact shading from the turning sheet; needs vPos. */
const SHEET_SHADOW = /* glsl */ `
  uniform vec2 uSheet[9];
  uniform float uSheetOn;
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
`;

export function pageMaterial(name: 'pageL' | 'pageR', set: BakeSet, paper: THREE.Texture, text: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...light, ...bakeUniforms(name, set), tPaper: { value: paper }, tText: { value: text }, tFacing: { value: text }, tBefore: { value: text }, uShown: { value: 1 } },
    defines: name === 'pageL' ? { LEFT: 1 } : {},
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos;
      void main() { vUv = uv; vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos;
      uniform sampler2D tText, tFacing, tBefore, tPaper;
      uniform float uShown; // while one page's words give way to the next
      ${COMMON} ${PAPER} ${SHEET_SHADOW}
      void main() {
        vec2 fromLeft = vUv;
        #ifdef LEFT
          fromLeft.x = 1.0 - vUv.x;
        #endif
        vec3 l = (bakedAmbient(vUv) + bakedDay(vUv)) * sheetOcclusion() + bakedCandle(vUv) * sheetShadow();
        vec3 p = leaf(tPaper, vUv).rgb;
        vec3 words = ink(tText, fromLeft, p);
        if (uShown < 1.0) words = mix(ink(tBefore, fromLeft, p), words, uShown);
        gl_FragColor = vec4(l * p * words * offset(tFacing, fromLeft), 1.0);
        ${OUTPUT}
      }`,
  });
}

/** The turning sheet: lit analytically in flight, melting into the bake as it comes to rest. */
export function sheetMaterial(right: BakeSet, left: BakeSet, paperR: THREE.Texture, paperL: THREE.Texture, blank: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    // Marks where it is, so the ribbon on the page below never shows through.
    stencilWrite: true,
    stencilRef: 1,
    stencilZPass: THREE.ReplaceStencilOp,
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

const UNDER_SHEET = { stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc };

/** Silk marker: takes the page's own baked light where it lies on paper, and is lit analytically beyond. */
export function ribbonMaterial(name: 'pageL' | 'pageR', set: BakeSet): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    // Drawn after the solid scene, so that a turning sheet has already marked its place.
    transparent: true,
    uniforms: { ...light, ...bakeUniforms(name, set), uLength: { value: 1 }, uDrawn: { value: 1 }, uTuck: { value: 0 } },
    ...UNDER_SHEET,
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -150,
    vertexShader: /* glsl */ `
      attribute vec3 aPage; attribute vec2 aCloth;
      varying vec3 vPos, vN, vPage; varying vec2 vCloth;
      void main() { vPos = position; vN = normal; vPage = aPage; vCloth = aCloth; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vPos, vN, vPage; varying vec2 vCloth;
      uniform float uLength, uDrawn, uTuck;
      ${COMMON} ${SHEET_SHADOW}
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      // How much of a light at q still reaches a point in the lee of the book.
      float clear(vec3 q) {
        if (vPos.y > -1.40) return 1.0;
        float t = (-1.40 - vPos.y) / (q.y - vPos.y);
        vec3 over = mix(vPos, q, t);
        return mix(1.0, smoothstep(-0.10, 0.10, over.z - 0.62), 1.0 - smoothstep(1.95, 2.1, abs(over.x)));
      }
      void main() {
        float along = vCloth.y, left = uLength - along;
        if (vPage.z > 0.5 && 1.0 - vPage.y > uDrawn) discard;
        // frayed, slanting end
        float cut = left - 0.030 * (vCloth.x + 1.0) - 0.022 * noise(vec2(vCloth.x * 26.0, 3.0));
        if (cut < 0.0) discard;
        float edge = 1.0 - abs(vCloth.x);
        if (edge < 0.05 * noise(vec2(along * 60.0, vCloth.x > 0.0 ? 1.0 : 9.0))) discard;

        vec3 n = normalize(vN);
        if (n.z < -0.05 || (abs(n.z) <= 0.05 && n.y > 0.0)) n = -n;
        // grosgrain: fine ribs across the width, softened where they would alias
        float rib = along * 150.0;
        float keep = 1.0 - smoothstep(0.25, 0.7, fwidth(rib));
        float weave = mix(0.5, 0.5 + 0.5 * sin(rib * 6.2832), keep);
        float worn = noise(vec2(vCloth.x * 1.6, along * 5.0)) * 0.65 + noise(vec2(vCloth.x * 9.0, along * 26.0)) * 0.35;
        vec3 silk = mix(vec3(0.112, 0.013, 0.013), vec3(0.205, 0.046, 0.034), smoothstep(0.35, 0.85, worn));
        silk = mix(silk, vec3(0.29, 0.125, 0.080), 0.60 * (1.0 - smoothstep(0.02, 0.16, edge)) * worn);
        silk *= (0.78 + 0.34 * weave) * (0.80 + 0.20 * smoothstep(0.0, 0.25, edge));

        vec3 d = C - vPos;
        float r2 = dot(d, d);
        vec3 toC = d / sqrt(r2);
        vec3 k = vec3(${bakeInfo.candle.join(',')});
        float lee = clear(C);
        float skyLee = clear(vec3(2.55, 5.2, 1.9));
        float low = 1.0 - 0.35 * smoothstep(-1.75, -1.48, vPos.y) * step(vPos.y, 0.0) * (1.0 - smoothstep(0.1, 0.6, vPos.z));
        vec3 off = k * (max(dot(n, toC), 0.0) * lee + 0.035) / r2 * uCandle
          + vec3(${bakeInfo.ambient.join(',')}) * uAmbient * (0.55 + 0.45 * n.z) * low
          + vec3(${bakeInfo.sky.join(',')}) * uSky * (0.18 + 0.72 * skyLee) * low;
        vec3 on = (bakedAmbient(vPage.xy) + bakedDay(vPage.xy)) * sheetOcclusion() + bakedCandle(vPage.xy) * sheetShadow();
        vec3 l = mix(off, on, smoothstep(0.0, 1.0, vPage.z)) / 0.8;
        // Silk's soft shine, strongest where it bends towards the flame.
        vec3 eye = normalize(vec3(0.0, -6.0, 6.5) - vPos);
        float shine = pow(max(dot(n, normalize(toC + eye)), 0.0), 14.0) * (0.4 + 0.6 * weave);
        vec3 c = l * silk + l * vec3(0.10, 0.035, 0.028) * shine;
        // in the shade of the leaves it comes out between
        c *= 1.0 - uTuck * 0.85 * (1.0 - smoothstep(0.035, 0.13, -1.40 - vPos.y));
        gl_FragColor = vec4(c, 1.0);
        ${OUTPUT}
      }`,
  });
}

/** The soft shade a ribbon casts on whatever it lies against. */
export function ribbonShadowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    ...UNDER_SHEET,
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -75,
    uniforms: { uLength: { value: 1 }, uDrawn: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 aPage; attribute vec2 aCloth; varying vec2 vCloth; varying vec3 vPage;
      void main() { vCloth = aCloth; vPage = aPage; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vCloth; varying vec3 vPage; uniform float uLength, uDrawn;
      void main() {
        if (vPage.y > 0.01 && 1.0 - vPage.y > uDrawn) discard;
        // softer and fainter the higher the ribbon hangs
        float far = smoothstep(0.0, 0.35, vPage.z);
        float a = (1.0 - 0.75 * far) * (1.0 - smoothstep(mix(0.35, 0.0, far), 1.0, abs(vCloth.x))) * smoothstep(0.0, 0.07, uLength - vCloth.y);
        gl_FragColor = vec4(0.012, 0.006, 0.003, 0.5 * a);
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
        vec2 p = (vUv - vec2(0.07, 0.0)) * vec2(1.16, 2.0);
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
