import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { log } from './log.js';

// 主体模型：切换时只挂一个，旧的留在缓存里，显存不重复占用
const MODEL_KIND = {};

export function createSubjects({ pivot, urls, onLoaded, kinds }) {
  Object.assign(MODEL_KIND, kinds || {});
  const loader = new GLTFLoader();
  const cache = new Map();
  let currentKey = null;

  const LIFT = { parrot: 1.05, flamingo: 0.95 };

  function normalize(obj, kind) {
    obj.scale.setScalar(1);
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3();
    box.getSize(size);
    // 按最长边归一：竖人 1.8m，横板/宽体也不会顶出画面
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const target = size.y > maxDim * 0.9 ? 1.8 : 1.7;
    // 动物按"肩高"归一，别被拉成长条；飞行类再抬起来
    obj.scale.setScalar(kind === 'animal' ? 1.35 / Math.max(0.2, size.y) : target / maxDim);
    obj.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(obj);
    const c = new THREE.Vector3();
    b2.getCenter(c);
    obj.position.set(-c.x, -b2.min.y + (LIFT_FOR(obj) || 0), -c.z);
  }

  function count(obj) {
    let tris = 0;
    obj.traverse((o) => {
      if (o.isMesh && o.geometry) {
        const g = o.geometry;
        tris += (g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0) / 3;
      }
    });
    return tris;
  }

  // 每个模型朝向不同：士兵/机器人原本背对观众
  const FACING = { astronaut: 0, soldier: Math.PI, robot: 0 };

  function pose(obj, animations, kind) {
    // 只保留了 Idle 片段：定格在 0.8s 的姿势，静止但自然，不跑动画
    obj.userData.kind = kind || 'human';
    if (!animations || !animations.length) return;
    const mixer = new THREE.AnimationMixer(obj);
    const act = mixer.clipAction(animations[0]);
    act.play();
    obj.userData.mixer = mixer;
    obj.userData.act = act;
    obj.userData.clip = animations[0].name;
    if (kind === 'animal') return; // 动物直接循环播原生动作
    mixer.setTime(0.8);
  }

  let pendingLift = 0;
  function LIFT_FOR() { return pendingLift; }

  function attach(key, obj) {
    if (pivot.children.length) pivot.clear();
    if (key !== 'astronaut') obj.rotation.y = FACING[key] || 0;
    pendingLift = LIFT[key] || 0;
    normalize(obj, MODEL_KIND[key] || 'human');
    pivot.add(obj);
    currentKey = key;
  }

  function load(key) {
    if (!urls[key]) return;
    if (key === currentKey) return;
    const t0 = performance.now();

    if (cache.has(key)) {
      attach(key, cache.get(key));
      log(`主体 → ${key} · 缓存命中 ${(performance.now() - t0).toFixed(1)}ms`);
      if (onLoaded) onLoaded(count(cache.get(key)), key, true, performance.now() - t0);
      return;
    }

    loader.load(
      urls[key],
      (gltf) => {
        const obj = gltf.scene;
        obj.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
            if (o.material) o.material.envMapIntensity = 0.9;
          }
        });
        pose(obj, gltf.animations, (MODEL_KIND[key] || 'human'));
        cache.set(key, obj);
        attach(key, obj);
        const tris = count(obj);
        const ms = performance.now() - t0;
        log(`主体 → ${key} · 首次加载 ${ms.toFixed(0)}ms · ${tris.toLocaleString()} 三角面 · 缓存 ${cache.size} 个`, 'op');
        if (onLoaded) onLoaded(tris, key, false, ms);
      },
      undefined,
      (err) => log(`主体 ${key} 加载失败：${err && err.message ? err.message : err}`, 'error')
    );
  }

  function setKind(k, v) { MODEL_KIND[k] = v; const o = cache.get(k); if (o) o.userData.kind = v; }
  function kindOf(k) { const o = k === undefined ? pivot.children[0] : cache.get(k); return (o && o.userData.kind) || MODEL_KIND[k] || 'human'; }
  function anim() { const o = pivot.children[0]; return o && o.userData.mixer ? { clip: o.userData.clip, speed: o.userData.mixer.timeScale } : null; }
  function setAnimSpeed(v) { const o = pivot.children[0]; if (o && o.userData.mixer) { o.userData.mixer.timeScale = v; return true; } return false; }
  function setAnimPaused(p) { const o = pivot.children[0]; if (o && o.userData.act) { p ? o.userData.act.stop() : o.userData.act.play(); return true; } return false; }

  return { load, keys: () => Array.from(cache.keys()), current: () => pivot.children[0] || null, currentKey: () => currentKey, setKind, tris: () => (pivot.children[0] ? count(pivot.children[0]) : 0), kind: () => kindOf(currentKey), anim, setAnimSpeed, setAnimPaused };
}
