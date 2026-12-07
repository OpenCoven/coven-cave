// React Bits RippleDistortion adapted for CMUX: all panes share one OGL
// canvas. Evaluate the small wave field in the image pass and sleep at rest.
import { Renderer, Triangle, Texture, Mesh, Program } from "ogl";

const capacity = 12;
const lifetime = 1.6;
let scene;
let owner;
let frame = 0;
let lastPoint;
let waves = [];

const vertex = `
attribute vec2 position, uv;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position, 0., 1.); }`;
const fragment = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uImage;
uniform vec2 uSize, uImageSize;
uniform vec3 uWaves[12];
void main() {
  float field = 0.;
  for (int i = 0; i < 12; i++) {
    float age = uWaves[i].z;
    if (age >= 1.) continue;
    float radius = mix(70., 230., age);
    float r = length(vUv * uSize - uWaves[i].xy) / radius;
    float brush = exp(-5. * r * r) * (1. - smoothstep(.8, 1., r));
    field += brush * (.55 + .45 * cos(25.13 * r)) * pow(1. - age, 3.);
  }
  field = min(field, 1.);
  vec2 size = uImageSize * max(uSize.x / uImageSize.x, uSize.y / uImageSize.y);
  vec2 uv = .5 + (vUv - .5) * uSize / size;
  vec2 push = vec2(sin(field * 6.283), cos(field * 6.283)) * field * .12;
  gl_FragColor = texture2D(uImage, uv + push);
}`;

function createScene(src) {
  const canvas = document.createElement("canvas");
  const options = { alpha: false, antialias: false, depth: false };
  if (!canvas.getContext("webgl2", options) && !canvas.getContext("webgl", options)) throw new Error("WebGL unavailable");
  const renderer = new Renderer({ canvas, dpr: 1, ...options });
  const gl = renderer.gl;
  const image = new Image();
  const texture = new Texture(gl, { generateMipmaps: false, minFilter: gl.LINEAR, magFilter: gl.LINEAR });
  const uniforms = {
    uImage: { value: texture }, uSize: { value: [1, 1] }, uImageSize: { value: [1, 1] },
    uWaves: { value: new Float32Array(capacity * 3) },
  };
  const program = new Program(gl, { vertex, fragment, uniforms, depthTest: false, depthWrite: false });
  const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });
  const state = { renderer, uniforms, mesh, ready: false };
  image.onload = () => {
    texture.image = image;
    uniforms.uImageSize.value = [image.naturalWidth, image.naturalHeight];
    state.ready = true;
    if (owner && !frame) frame = requestAnimationFrame(draw);
  };
  image.onerror = () => { if (scene === state && owner) release(owner); };
  image.src = src;
  gl.canvas.addEventListener("webglcontextlost", () => { if (owner) release(owner); scene = undefined; });
  return state;
}

function draw(now) {
  frame = 0;
  if (!owner || !scene.ready) return;
  waves = waves.filter(wave => (now - wave.time) / 1000 < lifetime);
  const width = owner.clientWidth, height = owner.clientHeight;
  if (!waves.length || !width || !height) { release(owner); return; }
  const { renderer, mesh, uniforms } = scene;
  if (renderer.width !== width || renderer.height !== height) renderer.setSize(width, height);
  uniforms.uSize.value = [width, height];
  const buffer = uniforms.uWaves.value;
  for (let i = 0; i < capacity; i++) {
    const wave = waves[i];
    if (wave) buffer.set([wave.x, wave.y, (now - wave.time) / (1000 * lifetime)], i * 3);
    else buffer[i * 3 + 2] = 1;
  }
  renderer.render({ scene: mesh });
  renderer.gl.canvas.hidden = false;
  frame = requestAnimationFrame(draw);
}

export function disturb(surface, src, point) {
  if (owner !== surface) {
    if (owner) release(owner);
    scene ??= createScene(src);
    owner = surface;
    scene.renderer.gl.canvas.hidden = true;
    surface.appendChild(scene.renderer.gl.canvas);
  }
  if (lastPoint && Math.hypot(point[0] - lastPoint[0], point[1] - lastPoint[1]) < 15) return;
  lastPoint = point;
  waves.push({ x: point[0], y: point[1], time: performance.now() });
  if (waves.length > capacity) waves.shift();
  if (!frame && scene.ready) frame = requestAnimationFrame(draw);
}

export function release(surface) {
  if (surface !== owner) return;
  cancelAnimationFrame(frame);
  frame = 0;
  scene.renderer.gl.canvas.remove();
  waves = [];
  lastPoint = undefined;
  owner = undefined;
}
