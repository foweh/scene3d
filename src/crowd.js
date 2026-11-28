import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { log } from './log.js';

// 群演 / 复制：物体复制是"一模一样"，人物默认"各不相同"（外观/动作相位/站位/朝向/身高微差），可切换成统一
export function createCrowd({ scene, urls, pool }) {
  const group = new THREE.Group();
  group.name = 'crowd';
  scene.add(group);
  const loader = new GLTFLoader();
  const tpl = new Map();
  let items = [];
  let mode = 'varied';
  let anchorKey = 'astronaut';
  let count = 0;

  const ready = Promise.all(
    (pool || []).map(
      (k) =>
        new Promise((res) => {
          if (!urls[k]) return res();
          loader.load(
            urls[k],
            (g) => {
              tpl.set(k, { root: g.scene, anims: g.animations || [] });
              res();
            },
            undefined,
            () => {
              log('群演模板 ' + k + ' 加载失败', 'error');
              res();
            }
          );
        })
    )
  ).then(() => log('群演模板就绪 · ' + tpl.size + ' 个 · 低模共享材质'));

  function normalize(root) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    box.getSize(size);
    const s = 1.75 / Math.max(0.5, size.y);
    root.scale.setScalar(s);
    root.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(root);
    const c = new THREE.Vector3();
    b2.getCenter(c);
    root.position.set(-c.x, -b2.min.y, -c.z);
  }

  const listeners = new Set();
  function emit(type) { listeners.forEach((fn) => fn(type, items)); }
  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  function clear() {
    items.forEach((it) => {
      if (it.mixer) it.mixer.stopAllAction();
      group.remove(it.obj);
      if (it.ring) { scene.remove(it.ring); it.ring.geometry.dispose(); it.ring.material.dispose(); }
    });
    items = [];
    count = 0;
    emit('clear');
  }

  function spawn({ n = 6, m = 'varied', anchor = 'astronaut', cam = null, center = null } = {}) {
    ready.then(() => {
      clear();
      mode = m;
      anchorKey = anchor;
      const keys = Array.from(tpl.keys());
      if (!keys.length) return log('群演没有可用模板', 'warn');
      const total = Math.max(1, Math.min(12, n));
      // 群演放在"镜头 → 主体"这条视线的远端，别挡镜头
      const C = center ? center.clone() : new THREE.Vector3(0, 0, 0);
      C.y = 0;
      const dir = cam ? C.clone().sub(cam.clone().setY(0)) : new THREE.Vector3(0, 0, -1);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
      dir.normalize();
      const lat = new THREE.Vector3(-dir.z, 0, dir.x);
      for (let i = 0; i < total; i++) {
        const key = mode === 'same' ? (tpl.has(anchor) ? anchor : keys[0]) : keys[i % keys.length];
        const t = tpl.get(key);
        const obj = skClone(t.root);
        normalize(obj);
        const shadow = i < 4; // 只让前排 4 个投影，后排省一次 shadow pass
        obj.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = shadow;
            o.receiveShadow = true;
            o.frustumCulled = true;
          }
        });
        // 站位：围绕主体摆成松散的半月形，面朝中心
        const spread = Math.ceil(Math.sqrt(total));
        const row = Math.floor(i / spread);
        const col = i % spread;
        const x = (col - (spread - 1) / 2) * 1.15;
        const z = 1.1 + row * 1.0;
        const jitter = mode === 'same' ? 0 : 0.18;
        const side = (col - (spread - 1) / 2) * 1.05 + (mode === 'same' ? 0 : (Math.random() - 0.5) * jitter * 2);
        const depth = 2.2 + row * 1.0 + (mode === 'same' ? 0 : (Math.random() - 0.5) * jitter * 2);
        const px = C.x + dir.x * depth + lat.x * side;
        const pz = C.z + dir.z * depth + lat.z * side;
        obj.position.x = px;
        obj.position.z = pz;
        obj.lookAt(C.x, obj.position.y + 0.9, C.z);
        if (mode !== 'same') obj.rotation.y += (Math.random() - 0.5) * 0.25;
        if (mode !== 'same') obj.scale.multiplyScalar(0.94 + Math.random() * 0.12);

        let mixer = null;
        let action = null;
        if (t.anims.length) {
          mixer = new THREE.AnimationMixer(obj);
          action = mixer.clipAction(t.anims[0]);
          action.play();
          mixer.setTime(mode === 'same' ? 0.5 : Math.random() * 1.6);
          obj.userData.mixer = mixer;
        }
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.30, 0.34, 24), new THREE.MeshBasicMaterial({ color: 0x9be7c4, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.025;
        ring.visible = false;
        scene.add(ring);
        group.add(obj);
        items.push({ id: 'c' + i, obj, mixer, action, ring, key, mode: 'idle', baseY: obj.position.y });
      }
      count = items.length;
      emit('spawn');
      log('群演 → ' + count + ' 人 · ' + (mode === 'same' ? '统一（同一模型同一姿态）' : '各异（模型/相位/站位随机）'), 'op');
    });
    return count;
  }

  function update(dt) {
    for (const it of items) {
      if (it.mixer && it.mode !== 'freeze') it.mixer.update(dt);
      if (it.ring.visible) { it.ring.position.x = it.obj.position.x; it.ring.position.z = it.obj.position.z; }
      if (it.mode === 'startled') {
        it.obj.rotation.z = Math.sin(performance.now() * 0.018) * 0.035;
      } else if (it.mode === 'walk') {
        it.obj.position.y = it.baseY + Math.abs(Math.sin(performance.now() * 0.012)) * 0.025;
      } else {
        it.obj.rotation.z = 0;
        it.obj.position.y = it.baseY;
      }
    }
  }

  function get(id) { return items.find((it) => it.id === id) || null; }
  function select(id) { items.forEach((it) => { it.ring.visible = it.id === id; }); }
  function setMode(id, mode) {
    const it = get(id); if (!it) return;
    it.mode = mode;
    if (it.action) it.action.timeScale = mode === 'walk' ? 1.5 : mode === 'startled' ? 0.4 : mode === 'freeze' ? 0 : 0.65;
  }
  function capture(id) {
    const it = get(id); if (!it) return null;
    return { pos: it.obj.position.clone(), yaw: it.obj.rotation.y, action: it.mode };
  }
  function apply(id, v) {
    const it = get(id); if (!it || !v) return;
    // 时间线只有"值发生变化"才覆盖手动位置，避免打完首帧后走位被立刻拉回
    const samePos = Math.abs(it.obj.position.x - v.pos.x) < 1e-6 && Math.abs(it.obj.position.y - v.pos.y) < 1e-6 && Math.abs(it.obj.position.z - v.pos.z) < 1e-6;
    const sameYaw = Math.abs(it.obj.rotation.y - v.yaw) < 1e-6;
    if (samePos && sameYaw && it.mode === (v.action || 'idle')) return;
    it.obj.position.copy(v.pos);
    it.baseY = v.pos.y;
    it.obj.rotation.y = v.yaw;
    setMode(id, v.action || 'idle');
  }
  function nudge(id, dx, dz, dyaw = 0) {
    const it = get(id); if (!it) return false;
    it.obj.position.x += dx; it.obj.position.z += dz; it.obj.rotation.y += dyaw;
    return true;
  }

  return {
    spawn,
    clear,
    update,
    ready,
    count: () => count,
    mode: () => mode,
    group, onChange, get, select, setMode, capture, apply, nudge,
    list: () => items,
    info: () => ({ count, mode, templates: tpl.size }),
  };
}
