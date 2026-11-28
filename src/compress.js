import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { log } from './log.js';

// 浏览器内模型压缩：顶点聚类抽面 + 焊接 + 贴图降采样 → 重新打成 glb
// 不联网、不起后端，纯前端做，跑完可存 IndexedDB 复用
const DB = 'scene3d-models';
const STORE = 'glb';

function idb() {
  return new Promise((res) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
  });
}

async function cacheGet(key) {
  const db = await idb();
  if (!db) return null;
  return new Promise((res) => {
    const t = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    t.onsuccess = () => res(t.result || null);
    t.onerror = () => res(null);
  });
}

async function cachePut(key, buf) {
  const db = await idb();
  if (!db) return;
  return new Promise((res) => {
    const t = db.transaction(STORE, 'readwrite').objectStore(STORE).put(buf, key);
    t.onsuccess = () => res(true);
    t.onerror = () => res(false);
  });
}

// ---- 顶点聚类抽面：把空间切成网格，每格顶点合成一个 ----
function decimate(geo, cell) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const n = pos.count;
  const map = new Map();
  const idx = [];
  const px = [], py = [], pz = [];
  const ux = [], uy = [];
  const keyOf = (i) => {
    const x = Math.floor(pos.getX(i) / cell);
    const y = Math.floor(pos.getY(i) / cell);
    const z = Math.floor(pos.getZ(i) / cell);
    return x + '|' + y + '|' + z;
  };
  const idxOf = (i) => {
    const k = keyOf(i);
    let v = map.get(k);
    if (v === undefined) {
      v = px.length;
      map.set(k, v);
      px.push(pos.getX(i)); py.push(pos.getY(i)); pz.push(pos.getZ(i));
      if (uv) { ux.push(uv.getX(i)); uy.push(uv.getY(i)); }
    }
    return v;
  };
  const srcIndex = geo.index;
  const triCount = srcIndex ? srcIndex.count : n;
  for (let t = 0; t < triCount; t += 3) {
    const a = idxOf(srcIndex ? srcIndex.getX(t) : t);
    const b = idxOf(srcIndex ? srcIndex.getX(t + 1) : t + 1);
    const c = idxOf(srcIndex ? srcIndex.getX(t + 2) : t + 2);
    if (a === b || b === c || a === c) continue; // 退化三角形直接丢
    idx.push(a, b, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(px.length * 3).map((_, i) => {
    const v = Math.floor(i / 3);
    return [px[v], py[v], pz[v]][i % 3];
  }), 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ux.length * 2).map((_, i) => {
    const v = Math.floor(i / 2);
    return i % 2 ? uy[v] : ux[v];
  }), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function weld(geo) {
  try {
    const g = mergeVertices(geo.clone(), 1e-4);
    return g;
  } catch (e) { return geo; }
}

// 贴图降采样：>maxSide 就画到 canvas 再回写
async function shrinkTextures(root, maxSide = 512) {
  let saved = 0;
  const done = new Map();
  const jobs = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
        const tex = m[k];
        if (!tex || !tex.image || done.has(tex)) continue;
        done.set(tex, 1);
        const img = tex.image;
        const w = img.width || img.videoWidth || 0;
        const h = img.height || 0;
        if (!w || !h || Math.max(w, h) <= maxSide) continue;
        jobs.push(() => new Promise((res) => {
          const s = maxSide / Math.max(w, h);
          const c = document.createElement('canvas');
          c.width = Math.round(w * s); c.height = Math.round(h * s);
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, c.width, c.height);
          saved += w * h * 4 - c.width * c.height * 4;
          const nt = new THREE.CanvasTexture(c);
          nt.flipY = tex.flipY; nt.colorSpace = tex.colorSpace;
          nt.userData.mimeType = 'image/jpeg'; // 走 JPEG，别用 PNG 把体积又涨回去
          nt.wrapS = tex.wrapS; nt.wrapT = tex.wrapT;
          nt.needsUpdate = true;
          m[k] = nt;
          res();
        }));
      }
    }
  });
  for (const j of jobs) await j();
  return saved;
}

export async function compressGlb(file, { budgetBytes = 1.6 * 1024 * 1024, targetVerts = 12000, onStep } = {}) {
  const t0 = performance.now();
  const name = file.name || 'model.glb';
  const key = 'c_' + name + '_' + (file.size || 0);
  const hit = await cacheGet(key);
  if (hit) {
    log(`压缩缓存命中 · ${name} · ${(hit.byteLength / 1024).toFixed(0)}KB`, 'op');
    return { buffer: hit, before: file.size, after: hit.byteLength, cached: true, ms: performance.now() - t0 };
  }

  const buf = await file.arrayBuffer();
  onStep && onStep('解析模型');
  const gltf = await new Promise((res, rej) => {
    const loader = new GLTFLoader();
    loader.parse(buf, '', res, rej);
  });

  const root = gltf.scene || gltf.scenes[0];
  onStep && onStep('焊接顶点');
  let trisBefore = 0, trisAfter = 0;
  const work = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g0 = o.geometry;
    trisBefore += (g0.index ? g0.index.count : g0.attributes.position.count) / 3;
    work.push(o);
  });

  onStep && onStep('抽面 ' + work.length + ' 个网格');

  for (const o of work) {
    const attrCount = o.geometry.attributes.position.count;
    let g = weld(o.geometry);
    if (attrCount > targetVerts * 0.8) {
      const box = new THREE.Box3().setFromBufferAttribute(g.attributes.position);
      const size = new THREE.Vector3();
      box.getSize(size);
      let cell = Math.max(size.x, size.y, size.z) / 40;
      let out = decimate(g, cell);
      let guard = 0;
      while (out.attributes.position.count > targetVerts && guard++ < 6) {
        cell *= 1.6;
        out = decimate(g, cell);
      }
      g.dispose();
      g = out;
    }
    g.computeBoundingBox();
    trisAfter += (g.index ? g.index.count : g.attributes.position.count) / 3;
    o.geometry = g;
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => { m.envMapIntensity = 0.9; });
    }
  }

  // 贴图是体积大头：>512 一律降采样，JPEG 重编码
  onStep && onStep('贴图降采样');
  await shrinkTextures(root, 512);
  for (const o of work) if (o.material) o.material.needsUpdate = true;

  onStep && onStep('打包 glb');
  const exporter = new GLTFExporter();
  let out = null;
  let after = 0;
  let round = 0;
  // 超预算就再抽一档，最多 3 轮；每轮都是「几何抽面 → 重新打包」
  while (round < 3) {
    out = await new Promise((res, rej) => {
      exporter.parse(root, res, rej, { binary: true, onlyVisible: true, animations: [] });
    });
    after = out.byteLength;
    if (after <= budgetBytes || trisAfter < 1200) break;
    const need = after / budgetBytes;
    const shrink = Math.max(1.25, Math.sqrt(need));
    work.forEach((o) => {
      const b = new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position);
      const size = new THREE.Vector3();
      b.getSize(size);
      const cell = (Math.max(size.x, size.y, size.z) / 40) * shrink * (round + 1);
      const g = decimate(o.geometry, cell);
      trisAfter -= (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      trisAfter += (g.index ? g.index.count : g.attributes.position.count) / 3;
      o.geometry = g;
    });
    round++;
    onStep && onStep('再抽一档（第 ' + (round + 1) + ' 轮）');
  }

  const ms = performance.now() - t0;
  const gain = 1 - after / file.size;
  const triGain = 1 - trisAfter / Math.max(1, trisBefore);
  // 没有收益就别换文件（贴图重编码有时反而更大）
  if (gain < 0.03 && triGain < 0.1) {
    log(`网页内压缩 ${name} · 无收益（${(file.size / 1024 / 1024).toFixed(2)}MB → ${(after / 1024).toFixed(0)}KB）· 保留原文件 · ${ms.toFixed(0)}ms`, 'warn');
    return { buffer: buf, before: file.size, after: file.size, trisBefore, trisAfter: trisBefore, ms, skipped: true };
  }
  await cachePut(key, out);
  log(
    `网页内压缩 ${name} · ${(file.size / 1024 / 1024).toFixed(2)}MB → ${(after / 1024).toFixed(0)}KB（${(gain * 100).toFixed(0)}%）` +
    ` · 面 ${Math.round(trisBefore)} → ${Math.round(trisAfter)} · ${ms.toFixed(0)}ms` + (after > budgetBytes ? ' · 仍超预算' : ''),
    after > budgetBytes ? 'warn' : 'op'
  );
  return { buffer: out, before: file.size, after, trisBefore, trisAfter, ms, cached: false, skipped: false };
}

// 模型库持久化：原样存一份，刷新后还能直接用
export async function saveModel(key, buffer) { return cachePut('lib_' + key, buffer); }
export async function loadModel(key) { return cacheGet('lib_' + key); }

export function blobFromBuffer(buffer, name) {
  return URL.createObjectURL(new Blob([buffer], { type: 'model/gltf-binary' }));
}
