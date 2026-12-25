// Loads the temple, lights it and draws it on demand.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as GL from './shaders.js';

const STONE = [0.905, 0.885, 0.84], BLUE = [0.030, 0.105, 0.315], RED = [0.36, 0.050, 0.032], GILT = [0.95, 0.66, 0.24];
// base colour, roughness, metalness, marble grain, painted colour, painted metalness
const LOOKS = {
  marmaro: { c: STONE, k: [0.62, 0, 1, 0] }, marmaro_stegi: { c: STONE, k: [0.6, 0, 1, 0] }, marmaro_glypta: { c: [0.915, 0.895, 0.845], k: [0.5, 0, 0.4, 0] },
  marmaro_mple: { c: STONE, k: [0.62, 0, 1, 0], paint: BLUE }, marmaro_kokkino: { c: STONE, k: [0.62, 0, 1, 0], paint: RED }, marmaro_chryso: { c: STONE, k: [0.6, 0, 1, 0.9], paint: GILT },
  xylo: { c: [0.30, 0.18, 0.10], k: [0.7, 0, 0, 0], wood: 1 }, mpronzos: { c: [0.50, 0.33, 0.16], k: [0.42, 0.9, 0.2, 0] }, chrysos: { c: [1.0, 0.645, 0.225], k: [0.32, 1, 0, 0] },
  elefantosto: { c: [0.90, 0.80, 0.66], k: [0.42, 0, 0, 0] }, nero: { c: [0.03, 0.045, 0.05], k: [0.06, 0, 0, 0], water: 1 }, anthropos: { c: [0.16, 0.30, 0.55], k: [0.8, 0, 0, 0] }
};
// the temple comes apart in layers: how far each one rises, in metres
const RISE = [0, 5.0, 11.0, 16.2, 19.8, 26.5];
const layerOf = (group, name) => group.startsWith('stegi') || group === 'akrotiria' ? 5 : group.startsWith('aetomata') ? 4 : group === 'orofes' ? 3 : group === 'thrigkos' || group === 'metopes' ? 2 : group === 'zoforos' || (group === 'sikos' && !/^(toixoi|parastades|thyr|kionas)/.test(name)) ? 1 : 0;
const WHOLE = group => group.startsWith('esoteriko/') || group === 'klimaka'; // never sliced by the section

// sun over Athens in mid August; the east front looks to azimuth 77 degrees
export function sunAt(h) {
  const R = Math.PI / 180, lat = 37.97 * R, dec = 13 * R, H = (h - 13.45) * 15 * R, alt = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) + Math.PI, q = az - 77 * R;
  return new THREE.Vector3(Math.cos(alt) * Math.cos(q), Math.sin(alt), Math.cos(alt) * Math.sin(q));
}

export async function download(url, size, onProgress) {
  const res = await fetch(url); if (!res.ok || !res.body) throw Error('download ' + res.status);
  const rd = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress?.(Math.min(1, got / size)); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}

async function parse(bytes) { // the pieces of the glTF file that this model uses
  await MeshoptDecoder.ready;
  const dv = new DataView(bytes.buffer), n = dv.getUint32(12, true), J = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + n))), bin = bytes.subarray(28 + n), views = [], arrays = [];
  const T = { 5120: Int8Array, 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const view = i => { if (views[i]) return views[i]; const e = J.bufferViews[i].extensions.EXT_meshopt_compression, out = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(out, e.count, e.byteStride, bin.subarray(e.byteOffset, e.byteOffset + e.byteLength), e.mode, e.filter || 'NONE'); return views[i] = out; };
  const array = i => arrays[i] ||= new T[J.accessors[i].componentType](view(J.accessors[i].bufferView).buffer);
  const pieces = [], walk = (i, path) => { const q = J.nodes[i]; if (q.mesh === undefined) { const p = i === J.scenes[0].nodes[0] ? '' : path ? path + '/' + q.name : q.name; for (const c of q.children || []) walk(c, p); return; }
    pieces.push({ group: path, name: q.name, mesh: q.mesh, m: new THREE.Matrix4().compose(new THREE.Vector3(...(q.translation || [0, 0, 0])), new THREE.Quaternion(...(q.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(q.scale || [1, 1, 1]))) }); };
  walk(J.scenes[0].nodes[0], '');
  return { J, array, pieces, extra: J.scenes[0].extras };
}

export function createEngine(canvas, { phone = false, onFrame = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.autoClear = false; renderer.info.autoReset = false;
  const scene = new THREE.Scene(), screen = new THREE.Scene(), flat = new THREE.Camera(), camera = new THREE.PerspectiveCamera(35, 1, 0.1, 900), temple = new THREE.Group(); scene.add(temple); scene.matrixWorldAutoUpdate = true;
  const controls = new OrbitControls(camera, canvas); Object.assign(controls, { enableDamping: true, dampingFactor: 0.09, rotateSpeed: 0.55, zoomSpeed: 0.9, zoomToCursor: true, minDistance: 0.7, maxDistance: 190, maxPolarAngle: Math.PI * 0.93 });
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), TAPS = 8, FAR = phone ? 2048 : 4096, NEAR = phone ? 1536 : 3072;
  const blank3 = () => { const t = new THREE.Data3DTexture(new Uint8Array([128, 128, 128, 128]), 1, 1, 1); t.needsUpdate = true; return t; };
  const U = { uSun: { value: sunAt(16) }, uSunL: { value: V3(1, 1, 1) }, uSkyL: { value: V3(.1, .14, .2) }, uEye: { value: V3() }, uZen: { value: V3() }, uHor: { value: V3() }, uGlow: { value: V3() }, uExp: { value: 1.7 }, uFrame: { value: 0 }, uOpen: { value: 0 }, uPoly: { value: 0 }, uLamp: { value: 1 }, uM0: { value: new THREE.Matrix4() }, uM1: { value: new THREE.Matrix4() }, uS0: { value: null }, uS1: { value: null }, uSh: { value: new THREE.Vector4(0, 0, 0, 0) }, uBias: { value: new THREE.Vector4() }, uV0: { value: blank3() }, uV1: { value: blank3() }, uLo: { value: V3() }, uHi: { value: V3(1, 1, 1) }, uTex: { value: null }, uCut: { value: new THREE.Vector4(0, 0, 1, 1e4) }, uFill: { value: 0 }, uWater: { value: -100 }, uMir: { value: new THREE.Matrix4() }, uInv: { value: new THREE.Matrix4() }, uRefl: { value: null }, uRes: { value: new THREE.Vector2() } };
  const mats = {}, matFor = (name, whole) => mats[name + whole] ||= (() => { const L = LOOKS[name] || LOOKS.marmaro; return new THREE.ShaderMaterial({ name, vertexShader: GL.STONE_VS, fragmentShader: GL.STONE_FS, defines: { TAPS, ...(L.paint ? { PAINT: 1 } : {}), ...(L.wood ? { WOOD: 1 } : {}), ...(L.water ? { WATER: 1 } : {}) }, uniforms: { ...U, uBase: { value: V3(...L.c) }, uPaint: { value: V3(...(L.paint || L.c)) }, uK: { value: new THREE.Vector4(...L.k) }, uFree: { value: whole ? 1 : 0 } } }); })();
  const depthMat = new THREE.ShaderMaterial({ vertexShader: GL.DEPTH_VS, fragmentShader: GL.DEPTH_FS, uniforms: { uCut: U.uCut }, side: THREE.DoubleSide, colorWrite: false });

  // ---- sky, rock ---------------------------------------------------------------------------
  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const sky = new THREE.Mesh(tri, new THREE.ShaderMaterial({ vertexShader: GL.SKY_VS, fragmentShader: GL.SKY_FS, defines: { TAPS }, uniforms: U, depthWrite: false, depthFunc: THREE.LessEqualDepth })); sky.frustumCulled = false; sky.renderOrder = 10; scene.add(sky);
  const rock = new THREE.Mesh(rockShape(), new THREE.ShaderMaterial({ vertexShader: GL.ROCK_VS, fragmentShader: GL.ROCK_FS, defines: { TAPS }, uniforms: U })); rock.frustumCulled = false; rock.renderOrder = 5; scene.add(rock);

  // ---- the temple in batches of equal pieces -------------------------------------------------
  const batches = [], lift = RISE.map(() => 0); let grid = null, hours = [], light = [], ready = false; const box = new THREE.Box3(V3(-36.6, -1.9, -17.4), V3(36.6, 21.4, 17.4));
  function build({ J, array, pieces, extra }) {
    const geos = [], geo = i => geos[i] ||= (() => {
      const p = J.meshes[i].primitives[0], A = p.attributes, pos = new THREE.BufferAttribute(array(A.POSITION), 3), nor = new THREE.BufferAttribute(array(A.NORMAL), 4, true), tint = new THREE.BufferAttribute(array(A.COLOR_0), 4, true), a = J.accessors[A.POSITION], c = a.min.map((v, k) => (v + a.max[k]) / 2), r = Math.hypot(...a.min.map((v, k) => (a.max[k] - v) / 2));
      return { c, r, levels: [p.indices, ...(p.extras?.lod || [])].map(q => { const g = new THREE.BufferGeometry(); g.setAttribute('position', pos); g.setAttribute('normal', nor); g.setAttribute('tint', tint); g.setIndex(new THREE.BufferAttribute(array(q), 1)); return { g, tris: J.accessors[q].count / 3 }; }), mat: J.materials[p.material].name, shape: J.meshes[i].name };
    })();
    const by = new Map(); for (const q of pieces) { const mirrored = q.m.determinant() < 0, L = q.group === 'klimaka' ? 0 : layerOf(q.group, q.name), key = [q.mesh, L, mirrored, WHOLE(q.group), q.group === 'klimaka'].join(); if (!by.has(key)) by.set(key, { mesh: q.mesh, layer: L, mirrored, whole: WHOLE(q.group), extra: q.group === 'klimaka', list: [] }); by.get(key).list.push(q); }
    const flip = new THREE.Matrix4().makeScale(-1, 1, 1), M = new THREE.Matrix4(), v = V3();
    for (const e of by.values()) {
      const G = geo(e.mesh), n = e.list.length, b = { ...e, n, mat: G.mat, shape: G.shape, M: new Float32Array(16 * n), C: new Float32Array(4 * n), node: new THREE.Group() }; b.node.matrixAutoUpdate = false; if (e.mirrored) b.node.matrix.copy(flip); // three turns the winding when a parent mirrors
      e.list.forEach((q, k) => { M.copy(q.m); if (e.mirrored) M.premultiply(flip); M.toArray(b.M, 16 * k); v.set(...G.c).applyMatrix4(q.m); b.C.set([v.x, v.y, v.z, G.r * q.m.getMaxScaleOnAxis()], 4 * k); });
      b.levels = G.levels.map(L => { const I = new THREE.InstancedMesh(L.g, matFor(G.mat, e.whole), n); I.instanceMatrix.setUsage(THREE.DynamicDrawUsage); I.frustumCulled = false; I.renderOrder = G.mat === 'nero' ? 6 : G.mat.startsWith('marmaro') ? 1 : 2; b.node.add(I); return { I, tris: L.tris, g: L.g, n: 0 }; });
      temple.add(b.node); batches.push(b);
    }
    grid = extra.grid; hours = extra.hours; light = extra.light.map(array); U.uLo.value.set(...grid.lo); U.uHi.value.set(...grid.hi);
    const vol = data => { const t = new THREE.Data3DTexture(data, ...grid.n); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
    U.uV0.value = vol(light[0]); U.uV1.value = vol(new Uint8Array(light[0].length));
  }

  // ---- which pieces to draw, and how finely ---------------------------------------------------
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(); let drawn = 0;
  function choose(matrix, eye, ppm, limit, skip) {
    frustum.setFromProjectionMatrix(matrix); const P = frustum.planes; drawn = 0;
    for (const b of batches) {
      for (const L of b.levels) L.n = 0; const up = lift[b.layer], top = b.levels.length - 1; const hidden = (b.extra && !state.person) || skip?.(b);
      if (!hidden) for (let i = 0; i < b.n; i++) {
        const x = b.C[4 * i], y = b.C[4 * i + 1] + up, z = b.C[4 * i + 2], r = b.C[4 * i + 3]; let out = false;
        for (let k = 0; k < 6; k++) { const q = P[k]; if (q.normal.x * x + q.normal.y * y + q.normal.z * z + q.constant < -r) { out = true; break; } }
        if (out || (!b.whole && z - r > U.uCut.value.w)) continue;
        const px = 2 * r * (eye ? ppm / Math.max(0.05, Math.hypot(x - eye.x, y - eye.y, z - eye.z) - r) : ppm), area = 0.785 * px * px; let k = top; while (k > 0 && area > limit * 0.5 * b.levels[k].tris) k--;
        const L = b.levels[k], A = L.I.instanceMatrix.array, s = 16 * i, d = 16 * L.n++; for (let j = 0; j < 16; j++) A[d + j] = b.M[s + j]; drawn += L.tris;
      }
      for (const L of b.levels) { L.I.count = L.n; L.I.visible = L.n > 0; if (L.n) { const a = L.I.instanceMatrix; a.clearUpdateRanges(); a.addUpdateRange(0, 16 * L.n); a.needsUpdate = true; } }
    }
  }

  // ---- sun shadows ---------------------------------------------------------------------------
  const shadowMap = n => { const t = new THREE.WebGLRenderTarget(n, n, { format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }); t.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); t.depthTexture.compareFunction = THREE.LessEqualCompare; t.depthTexture.minFilter = t.depthTexture.magFilter = THREE.LinearFilter; return t; };
  const sh0 = shadowMap(FAR), sh1 = shadowMap(NEAR), sunCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), corner = V3(); for (const t of [sh0, sh1]) { renderer.initRenderTarget(t); renderer.setRenderTarget(t); renderer.clear(); } renderer.setRenderTarget(null); U.uS0.value = sh0.depthTexture; U.uS1.value = sh1.depthTexture;
  function sunView(focus, R) { // R = 0: the whole temple
    const L = U.uSun.value, hi = box.max.clone(); hi.y += state.apart * RISE[5]; hi.z = Math.min(hi.z, Math.max(0.5, U.uCut.value.w)); const c = V3(0, hi.y / 2, 0);
    sunCam.position.copy(c).addScaledVector(L, 120); sunCam.up.set(0, 1, 0); if (Math.abs(L.y) > 0.98) sunCam.up.set(1, 0, 0); sunCam.lookAt(c); sunCam.updateMatrixWorld(); const inv = sunCam.matrixWorldInverse; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < 8; k++) { corner.set(k & 1 ? hi.x : box.min.x, k & 2 ? hi.y : box.min.y, k & 4 ? hi.z : box.min.z).applyMatrix4(inv); x0 = Math.min(x0, corner.x); x1 = Math.max(x1, corner.x); y0 = Math.min(y0, corner.y); y1 = Math.max(y1, corner.y); z0 = Math.min(z0, corner.z); z1 = Math.max(z1, corner.z); }
    sunCam.near = -z1 - 1; sunCam.far = -z0 + 1;
    if (R) { corner.copy(focus).applyMatrix4(inv); x0 = corner.x - R; x1 = corner.x + R; y0 = corner.y - R; y1 = corner.y + R; }
    const w = Math.max(x1 - x0, y1 - y0) * 1.01, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; sunCam.left = cx - w / 2; sunCam.right = cx + w / 2; sunCam.bottom = cy - w / 2; sunCam.top = cy + w / 2; sunCam.updateProjectionMatrix(); return w;
  }
  function castShadows(map, size, M, focus, R, limit) {
    const w = sunView(focus, R), range = sunCam.far - sunCam.near; M.multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse);
    choose(M, null, size / w, limit, b => /_fonto|asteria|vathos|nero/.test(b.shape)); sky.visible = rock.visible = mark.visible = false; scene.overrideMaterial = depthMat;
    renderer.setRenderTarget(map); renderer.clear(); renderer.render(scene, sunCam); scene.overrideMaterial = null; sky.visible = rock.visible = true;
    return { w, texel: w / size, range };
  }
  function farShadow() { const q = castShadows(sh0, FAR, U.uM0.value, null, 0, 7); U.uSh.value.x = Math.max(0.045, 1.6 * q.texel) / q.w; U.uBias.value.x = Math.max(0.02, 1.25 * q.texel); U.uBias.value.z = 0.018 / q.range; }
  function nearShadow() {
    const d = camera.position.distanceTo(controls.target), R = d * Math.tan(camera.fov * Math.PI / 360) * Math.max(1, camera.aspect) * 1.25; if (R > 26) { U.uSh.value.z = 0; return; }
    const q = castShadows(sh1, NEAR, U.uM1.value, controls.target, Math.max(0.9, R), 5); U.uSh.value.y = Math.max(0.010, 1.6 * q.texel) / q.w; U.uSh.value.z = 1; U.uBias.value.y = Math.max(0.0035, 1.3 * q.texel); U.uBias.value.w = 0.004 / q.range;
  }

  // ---- time of day -----------------------------------------------------------------------------
  const mix = (a, b, t) => a + (b - a) * t, mix3 = (v, a, b, t) => v.set(mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)), soft = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function setHour(h) {
    state.hour = h; const s = sunAt(h); U.uSun.value.copy(s); const alt = Math.max(0.3, Math.asin(s.y) * 180 / Math.PI), air = 1 / (Math.sin(alt * Math.PI / 180) + 0.50572 * (alt + 6.07995) ** -1.6364), k = soft(1, 34, alt), S = [0.085, 0.135, 0.235].map((t, i) => Math.exp(-t * air) * [1.22, 1.20, 1.17][i] * soft(-1.5, 4, alt));
    U.uSunL.value.set(...S); mix3(U.uSkyL.value, [0.070, 0.080, 0.125], [0.104, 0.146, 0.215], k); mix3(U.uZen.value, [0.045, 0.078, 0.195], [0.036, 0.118, 0.345], k); mix3(U.uHor.value, [0.42, 0.275, 0.205], [0.345, 0.475, 0.625], soft(0, 26, alt)); mix3(U.uGlow.value, [1.55, 0.66, 0.24], [0.62, 0.58, 0.50], soft(0, 30, alt)); state.day = 0.2126 * S[0] + 0.7152 * S[1] + 0.0722 * S[2];
    if (hours.length) { let i = 0; while (i < hours.length - 2 && h > hours[i + 1]) i++; const t = Math.min(1, Math.max(0, (h - hours[i]) / (hours[i + 1] - hours[i]))), a = light[i + 1], b = light[i + 2], o = U.uV1.value.image.data, q = Math.round(t * 256); for (let n = 0; n < o.length; n++) o[n] = a[n] + ((b[n] - a[n]) * q >> 8); U.uV1.value.needsUpdate = true; }
    touch(true);
  }
  // the eye opens up in the dark cella and when the sun is low
  let indoors = 0; function exposure() { const p = camera.position, o = Math.max(state.apart, state.cut > 0 ? 1 : 0), e = (a, b, w) => soft(-w, 0, Math.min(b - p.x, p.x - a)), inside = Math.max(e(-7.5, 22.2, 4), e(-22.2, -9, 4)) * soft(-1, 0, 9.6 - Math.abs(p.z)) * soft(-1, 0, 13.4 - p.y) * (1 - o), porch = soft(-1.6, 0.4, 13.4 - Math.abs(p.z)) * soft(-2.4, 0.6, 32.6 - Math.abs(p.x)) * soft(-1, 0.5, 13.5 - p.y) * (1 - o); indoors = inside; U.uLamp.value = mix(0.16 + 0.24 * porch, 1, inside) + 0.35 * o; return 1.58 * mix(1.75, 1, soft(0.10, 0.95, state.day)) * mix(1, 2.3, porch * (1 - inside)) * mix(1, 1.22, inside); }

  // ---- marking the piece somebody asks about ------------------------------------------------------
  const mark = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ vertexShader: GL.STONE_VS, fragmentShader: GL.MARK_FS, uniforms: U, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 1), markNode = new THREE.Group(); mark.frustumCulled = false; mark.visible = false; mark.renderOrder = 20; markNode.matrixAutoUpdate = false; markNode.add(mark); scene.add(markNode); let marked = null;
  function setMark(hit) { marked = hit || null; if (hit) { mark.geometry = hit.b.levels[0].g; mark.instanceMatrix.array.set(hit.b.M.subarray(16 * hit.i, 16 * hit.i + 16)); mark.instanceMatrix.needsUpdate = true; } touch(); }
  function pick(px, py) { // position on the canvas in CSS pixels
    const o = camera.position, d = V3(2 * px / W - 1, 1 - 2 * py / H, 0.5).unproject(camera).sub(o).normalize(), list = [];
    for (const b of batches) if (!(b.extra && !state.person)) for (let i = 0; i < b.n; i++) { const x = b.C[4 * i] - o.x, y = b.C[4 * i + 1] + lift[b.layer] - o.y, z = b.C[4 * i + 2] - o.z, r = b.C[4 * i + 3], t = x * d.x + y * d.y + z * d.z, e = r * r - (x * x + y * y + z * z - t * t); if (e > 0 && t + Math.sqrt(e) > 0) list.push({ b, i, t: Math.max(0, t - Math.sqrt(e)) }); }
    list.sort((p, q) => p.t - q.t); let best = null, T = Infinity; const M = new THREE.Matrix4(), O = V3(), D = V3();
    for (const c of list) { if (c.t > T) break; const { b, i } = c, L = b.levels[Math.min(1, b.levels.length - 1)].g, P = L.attributes.position.array, I = L.index.array; M.fromArray(b.M, 16 * i).premultiply(b.node.matrix).invert(); O.copy(o).applyMatrix4(M); D.copy(o).add(d).applyMatrix4(M).sub(O);
      for (let k = 0; k < I.length; k += 3) { const a = 3 * I[k], e = 3 * I[k + 1], f = 3 * I[k + 2], ax = P[a], ay = P[a + 1], az = P[a + 2], ux = P[e] - ax, uy = P[e + 1] - ay, uz = P[e + 2] - az, vx = P[f] - ax, vy = P[f + 1] - ay, vz = P[f + 2] - az, hx = D.y * vz - D.z * vy, hy = D.z * vx - D.x * vz, hz = D.x * vy - D.y * vx, det = ux * hx + uy * hy + uz * hz; if (Math.abs(det) < 1e-14) continue;
        const sx = O.x - ax, sy = O.y - ay, sz = O.z - az, u = (sx * hx + sy * hy + sz * hz) / det; if (u < 0 || u > 1) continue; const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, w = (D.x * qx + D.y * qy + D.z * qz) / det; if (w < 0 || u + w > 1) continue; const t = (vx * qx + vy * qy + vz * qz) / det; if (t > 0.02 && t < T && (b.whole || o.z + d.z * t <= U.uCut.value.w)) { T = t; best = { b, i }; } } }
    if (!best) return null; const q = best.b.list[best.i]; return { ...best, group: q.group, name: q.name, shape: best.b.shape, point: o.clone().addScaledVector(d, T), distance: T };
  }

  // ---- drawing: a quick frame while moving, then a clean picture built from many -----------------------
  const state = { hour: 16, apart: 0, cut: 0, person: false, poly: 0, day: 1 }; let W = 1, H = 1, dpr = 1, full = null, sum = null, pool = null, raf = 0, count = 0, shadowOld = true, nearOld = true, speed = 1, slow = 0, last = 0, flight = null, holding = false; const STILL = phone ? 14 : 28;
  const quad = new THREE.Mesh(tri, new THREE.ShaderMaterial({ vertexShader: GL.QUAD_VS, fragmentShader: GL.QUAD_FS, uniforms: { uImg: { value: null }, uA: { value: 1 }, uPart: { value: new THREE.Vector2(1, 1) } }, transparent: true, depthTest: false, depthWrite: false })); quad.frustumCulled = false; screen.add(quad);
  const paste = (img, alpha, to, part = 1) => { quad.material.uniforms.uImg.value = img; quad.material.uniforms.uA.value = alpha; quad.material.uniforms.uPart.value.set(part, part); renderer.setRenderTarget(to); renderer.render(screen, flat); };
  function resize(w, h) {
    W = Math.max(2, Math.round(w)); H = Math.max(2, Math.round(h)); dpr = Math.min(window.devicePixelRatio || 1, 2); if (W * H * dpr * dpr > (phone ? 2.2e6 : 6.5e6)) dpr = Math.sqrt((phone ? 2.2e6 : 6.5e6) / W / H);
    renderer.setPixelRatio(dpr); renderer.setSize(W, H, false); const x = renderer.domElement.width, y = renderer.domElement.height; for (const t of [full, sum, pool]) t?.dispose();
    full = new THREE.WebGLRenderTarget(x, y, { samples: 4, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); sum = new THREE.WebGLRenderTarget(x, y, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); pool = new THREE.WebGLRenderTarget(x >> 1, y >> 1, { samples: 0, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); for (const t of [full, sum, pool]) renderer.initRenderTarget(t); U.uRefl.value = pool.texture;
    camera.aspect = W / H; camera.fov = fovFor(state.fov || 35); camera.updateProjectionMatrix(); touch();
  }
  const fovFor = f => camera.aspect >= 1.25 ? f : Math.min(78, 2 * Math.atan(Math.tan(f * Math.PI / 360) * (1.25 / camera.aspect) ** 0.86) * 180 / Math.PI); // narrow screens keep the subject in view
  function touch(shadows) { count = 0; if (shadows) shadowOld = nearOld = true; wake(); }
  function wake() { if (!raf && ready) raf = requestAnimationFrame(frame); }
  function drawScene(scale, jitter) {
    const x = Math.max(2, Math.round(full.width * scale)), y = Math.max(2, Math.round(full.height * scale)); if (jitter) camera.setViewOffset(x, y, jitter[0], jitter[1], x, y); else camera.clearViewOffset();
    U.uEye.value.copy(camera.position); pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); U.uInv.value.copy(pv).invert(); U.uExp.value = exposure(); const ppm = y / 2 / Math.tan(camera.fov * Math.PI / 360);
    const p = camera.position, wet = p.x > -5 && p.x < 33 && p.y > 0.9 && (Math.abs(p.z) < 9.6 || state.cut > 0) && (p.y < 13 || state.apart > 0);
    if (wet) { const y0 = 0.892; U.uMir.value.set(1, 0, 0, 0, 0, -1, 0, 2 * y0, 0, 0, 1, 0, 0, 0, 0, 1); U.uWater.value = y0 + 0.012; const m = pv.clone().multiply(U.uMir.value); choose(m, { x: p.x, y: 2 * y0 - p.y, z: p.z, }, ppm / 2, 14, b => b.mat === 'nero'); for (const k in mats) mats[k].side = THREE.BackSide; sky.visible = rock.visible = false; renderer.setRenderTarget(pool); renderer.setClearColor(0x0a0805, 1); renderer.clear(); renderer.render(scene, camera); U.uMir.value.identity(); U.uWater.value = -100; sky.visible = rock.visible = true; }
    const both = state.apart > 0 || state.cut > 0; for (const k in mats) mats[k].side = both ? THREE.DoubleSide : THREE.FrontSide;
    choose(pv, p, ppm, 9); mark.visible = !!marked; if (marked) { markNode.matrix.copy(marked.b.node.matrix); markNode.matrixWorldNeedsUpdate = true; }
    U.uRes.value.set(x, y); full.viewport.set(0, 0, x, y); full.scissor.set(0, 0, x, y); renderer.setRenderTarget(full); renderer.clear(); renderer.render(scene, camera); return x / full.width;
  }
  function frame(now) {
    raf = 0; const dt = Math.min(100, now - last); last = now; if (flight) fly(now); const moved = controls.update() || !!flight; stayAbove(); if (moved) { count = 0; nearOld = true; }
    const busy = flight || holding || moved; renderer.info.reset(); if (shadowOld) { farShadow(); shadowOld = false; nearOld = true; }
    if (count === 0) {
      if (busy && dt > 1 && dt < 100) { slow = slow * 0.85 + dt * 0.15; if (slow > 30 && speed > 0.5) { speed = Math.max(0.5, speed * 0.85); slow = 20; } else if (slow < 18.5 && speed < 1) speed = Math.min(1, speed * 1.02); }
      if (!busy && nearOld) { nearShadow(); nearOld = false; } U.uFrame.value = 0; const part = drawScene(busy ? speed : 1); paste(full.texture, 1, null, part); if (!busy) { paste(full.texture, 1, sum); count = 1; }
    } else if (count < STILL) {
      const h = (i, b) => { let f = 1, r = 0; while (i) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }; U.uFrame.value = count; drawScene(1, [h(count, 2) - 0.5, h(count, 3) - 0.5]); count++; paste(full.texture, 1 / count, sum); paste(sum.texture, 1, null);
    }
    camera.clearViewOffset(); onFrame({ busy, count }); if (busy || count < STILL) wake();
  }
  controls.addEventListener('start', () => { holding = true; flight = null; controls.enabled = true; touch(); }); controls.addEventListener('end', () => { holding = false; touch(); }); controls.addEventListener('change', wake);
  function stayAbove() { const p = camera.position, low = ((p.x + 34) / 146) ** 2 + ((p.z + 20) / 80) ** 2 < 1 ? (Math.abs(p.x) < 36 && Math.abs(p.z) < 16.6 ? 0.35 : -1.45) : -30; if (p.y < low) { p.y = low; camera.lookAt(controls.target); } camera.updateMatrixWorld(); const d = p.distanceTo(controls.target); camera.near = Math.min(0.6, Math.max(0.03, d * 0.012)); camera.updateProjectionMatrix(); }

  // ---- travelling between views -----------------------------------------------------------------------
  let here = null;
  function go(v, instant) {
    const p1 = V3(...v.eye), t1 = V3(...v.look); if (camera.aspect < 1.5 && v.back) p1.sub(t1).multiplyScalar(1 + (v.back - 1) * Math.min(1, (1.5 - camera.aspect) / 0.35)).add(t1); state.fov = v.fov || 35; const f1 = fovFor(state.fov); controls.minDistance = v.min || 0.7; controls.maxDistance = v.max || 190;
    if (instant || !ready) { camera.position.copy(p1); controls.target.copy(t1); camera.fov = f1; camera.updateProjectionMatrix(); controls.update(); here = v; nearOld = true; touch(); return; }
    const pts = [camera.position.clone(), ...(here?.via && here !== v ? [...here.via].reverse().map(q => V3(...q)) : []), ...(v.via && here !== v ? v.via.map(q => V3(...q)) : []), p1], len = pts.reduce((s, q, k) => k ? s + q.distanceTo(pts[k - 1]) : 0, 0);
    flight = { curve: pts.length > 2 ? new THREE.CatmullRomCurve3(pts, false, 'centripetal') : new THREE.LineCurve3(pts[0], p1), t0: controls.target.clone(), t1, f0: camera.fov, f1, s: performance.now(), d: Math.min(4200, 900 + 26 * len) }; here = v; touch();
  }
  function fly(now) { const k = Math.min(1, (now - flight.s) / flight.d), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2; flight.curve.getPointAt(e, camera.position); controls.target.lerpVectors(flight.t0, flight.t1, e); camera.fov = mix(flight.f0, flight.f1, e); camera.updateProjectionMatrix(); if (k >= 1) flight = null; }
  function approach(point, distance) { const dir = camera.position.clone().sub(point), d = Math.max(1.1, distance ?? dir.length() * 0.34); const eye = point.clone().addScaledVector(dir.normalize(), d); go({ eye: eye.toArray(), look: point.toArray(), fov: state.fov, via: here?.via, min: 0.5, max: 190 }); }
  function nudge(az, pol, zoom = 1) { flight = null; const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)); s.theta += az; s.phi = Math.min(Math.PI * 0.93, Math.max(0.05, s.phi + pol)); s.radius = Math.min(controls.maxDistance, Math.max(controls.minDistance, s.radius * zoom)); camera.position.setFromSpherical(s).add(controls.target); touch(); nearOld = true; }

  const setLift = () => { batches.forEach(b => { const up = lift[b.layer]; b.node.matrix.identity(); if (b.mirrored) b.node.matrix.elements[0] = -1; b.node.matrix.elements[13] = up; b.node.matrixWorldNeedsUpdate = true; }); };
  return {
    renderer, camera, controls, state, uniforms: U, THREE, batches, go, approach, nudge, pick, setMark, resize, setHour, touch,
    async load(bytes, texture) { const model = await parse(bytes); build(model); const t = new THREE.Texture(texture); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.flipY = false; t.needsUpdate = true; U.uTex.value = t; setLift(); renderer.setRenderTarget(full); await Promise.race([renderer.compileAsync(scene, camera), new Promise(r => setTimeout(r, 12000))]); renderer.setRenderTarget(null); ready = true; setHour(state.hour); return batches.reduce((s, b) => s + b.n, 0); },
    setApart(t) { state.apart = t; RISE.forEach((r, k) => { lift[k] = r * t; }); U.uOpen.value = Math.max(Math.min(1, t * 2.2), state.cut > 0 ? 0.5 * Math.min(1, state.cut * 2) : 0); setLift(); touch(true); },
    setCut(t) { state.cut = t; U.uCut.value.w = t > 0 ? 17.3 * (1 - t) + 0.02 : 1e4; U.uFill.value = t > 0 ? 1 : 0; U.uOpen.value = Math.max(Math.min(1, state.apart * 2.2), t > 0 ? 0.5 * Math.min(1, t * 2) : 0); touch(true); },
    picture(type = 'image/jpeg', q = 0.86) { paste(sum.texture, 1, null); return new Promise(r => canvas.toBlob(r, type, q)); },
    setPaint(t) { state.poly = t; U.uPoly.value = t; touch(); }, setPerson(on) { state.person = on; touch(true); },
    project(p, layer = 0) { const v = V3(p[0], p[1] + lift[layer], p[2]).project(camera); return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, front: v.z < 1 }; },
    get drawn() { return drawn; }, get still() { return count; }, get size() { return [W, H]; }, get moving() { return !!flight; }
  };
}

// ---- the Acropolis rock: a stage set, not a survey -------------------------------------------------------
function rockShape() {
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }, noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f *= f * (3 - 2 * f); g *= g * (3 - 2 * g); return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g; }, fbm = (x, y) => { let s = 0, a = 0.5; for (let k = 0; k < 4; k++) { s += a * noise(x, y); [x, y] = [1.6 * x + 1.2 * y + 3.1, 1.6 * y - 1.2 * x + 1.7]; a *= 0.5; } return s; }, soft = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const cx = -34, cz = -20, A = 150, B = 84, rings = [], NT = 300; for (let s = 0; s < 0.9; s += 0.0125) rings.push(s); for (let s = 0.9; s < 1.14; s += 0.008) rings.push(s); for (let s = 1.14; s < 2.6; s += 0.05) rings.push(s);
  const place = (s, t) => { const c = Math.cos(t), n = Math.sin(t), p = 1 / (Math.abs(c) ** 2.7 + Math.abs(n) ** 2.7) ** (1 / 2.7), w = 1 + 0.10 * (fbm(c * 2.2 + 9, n * 2.2 + 4) - 0.5) * soft(0.3, 1, s); return [cx + A * s * p * c * w, cz + B * (s > 1.1 ? 1 + (s - 1.1) * 1.9 / s : 1) * s * p * n * w]; };
  const height = (x, z, s) => { const dx = Math.max(0, Math.abs(x) - 37), dz = Math.max(0, Math.abs(z) - 17.6), d = Math.hypot(dx, dz), near = soft(0.6, 11, d); let y = -1.85 - 0.012 * near * d + near * ((fbm(x * 0.09, z * 0.09) - 0.47) * 1.9 + (fbm(x * 0.55 + 7, z * 0.55) - 0.47) * 0.42) + (d > 0 ? (fbm(x * 0.8, z * 0.8) - 0.5) * 0.10 : -0.1); const f = s + 0.05 * (fbm(x * 0.06 + 3, z * 0.06) - 0.5); y -= 30 * soft(0.955, 1.05, f) + 58 * soft(1.03, 2.0, s); return y + (fbm(x * 0.05, z * 0.05 + 8) - 0.5) * 9 * soft(1.0, 1.15, s) * soft(2.5, 1.6, s); };
  const n = rings.length, pos = new Float32Array(n * NT * 3), edge = new Float32Array(n * NT), idx = []; rings.forEach((s, r) => { for (let k = 0; k < NT; k++) { const [x, z] = place(s, k / NT * 2 * Math.PI), v = r * NT + k; pos.set([x, height(x, z, s), z], 3 * v); edge[v] = soft(1.5, 2.45, s); if (r) { const a = v, b = r * NT + (k + 1) % NT; idx.push(a - NT, a, b, a - NT, b, b - NT); } } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('edge', new THREE.BufferAttribute(edge, 1)); g.setIndex(idx); g.computeVertexNormals(); const nn = g.attributes.normal.array; let up = 0; for (let k = 1; k < 3000; k += 3) up += nn[k]; if (up < 0) { const I = g.index.array; for (let k = 0; k < I.length; k += 3) { const t = I[k]; I[k] = I[k + 1]; I[k + 1] = t; } g.computeVertexNormals(); } return g;
}
