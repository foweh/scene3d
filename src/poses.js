import * as THREE from 'three';

// 骨骼自动识别 + 动作模板（不依赖绑骨数据规范，靠名字/高度猜）
// 识别结果：头 / 左右手 / 左右脚 / 脊柱；动作在本地空间叠加，不影响原绑定
const RULES = [
  [/head|neck/i, 'head'],
  [/l(eft)?[_. ]?hand|hand_l|lhand/i, 'handL'],
  [/r(ight)?[_. ]?hand|hand_r|rhand/i, 'handR'],
  [/forearm.*l|lowerarm.*l|arm.*l$|leftarm/i, 'armL'],
  [/forearm.*r|lowerarm.*r|arm.*r$|rightarm/i, 'armR'],
  [/left.*upleg|left.*thigh|upperleg.*l|thigh.*l|l_upleg/i, 'legL'],
  [/right.*upleg|right.*thigh|upperleg.*r|thigh.*r|r_upleg/i, 'legR'],
  [/spine|chest|hips|pelvis/i, 'spine'],
];

export const POSES = {
  still: { label: '静止' },
  wave: { label: '挥手' },
  walk: { label: '原地走' },
  raise: { label: '举手' },
  nod: { label: '点头' },
  bow: { label: '鞠躬' },
};

export function createPoses() {
  let rig = null; // {root, bones:{}, mesh, rootObj}
  let rest = new Map(); // bone -> Quaternion
  let mode = 'still';
  let t = 0;

  function findSkinned(root) {
    const meshes = [];
    root.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) meshes.push(o); });
    return meshes[0] || null;
  }

  function classify(bones) {
    const map = {};
    for (const b of bones) {
      const n = b.name || '';
      for (const [re, key] of RULES) {
        if (map[key]) continue;
        if (re.test(n)) { map[key] = b; break; }
      }
    }
    // 名字不规范就按世界高度/左右位置兜底
    if (!map.head || !map.handL || !map.handR) {
      const arr = bones
        .map((b) => ({ b, y: b.getWorldPosition(new THREE.Vector3()).y, x: b.getWorldPosition(new THREE.Vector3()).x }))
        .sort((a, c) => c.y - a.y);
      if (!map.head && arr.length) map.head = arr[0].b;
      const mid = arr.filter((o) => o.y < arr[0].y - 0.05 && Math.abs(o.x) > 0.08);
      if (!map.handL) map.handL = (mid.filter((o) => o.x > 0).pop() || {}).b;
      if (!map.handR) map.handR = (mid.filter((o) => o.x < 0).pop() || {}).b;
    }
    if (!map.legL || !map.legR) {
      const low = bones
        .map((b) => ({ b, y: b.getWorldPosition(new THREE.Vector3()).y, x: b.getWorldPosition(new THREE.Vector3()).x }))
        .filter((o) => o.y < 1.0)
        .sort((a, c) => a.y - c.y);
      if (!map.legL) map.legL = (low.filter((o) => o.x > 0).pop() || {}).b;
      if (!map.legR) map.legR = (low.filter((o) => o.x < 0).pop() || {}).b;
    }
    return map;
  }

  function attach(rootObj) {
    const mesh = findSkinned(rootObj);
    if (!mesh) { rig = null; return { ok: false, bones: [] }; }
    const bones = mesh.skeleton.bones || [];
    const map = classify(bones);
    rest.clear();
    bones.forEach((b) => rest.set(b, b.quaternion.clone()));
    rig = { mesh, bones, map, rootObj };
    if (rootObj.userData && rootObj.userData.mixer) rootObj.userData.mixer.timeScale = 0; // 动作接管时停 Idle
    const found = Object.keys(map).filter((k) => map[k]);
    return { ok: true, bones: found, total: bones.length };
  }

  function setMode(m) {
    mode = POSES[m] ? m : 'still';
    if (mode === 'still' && rig && rig.rootObj.userData && rig.rootObj.userData.mixer) {
      rig.rootObj.userData.mixer.timeScale = 1;
    }
    // 非静止时先把 mixer 停掉，避免两套姿态互抢
    if (mode !== 'still' && rig && rig.rootObj.userData && rig.rootObj.userData.mixer) {
      rig.rootObj.userData.mixer.timeScale = 0;
    }
    t = 0;
    return mode;
  }

  const qd = new THREE.Quaternion();
  const ax = new THREE.Vector3();

  const qParent = new THREE.Quaternion();
  const qInv = new THREE.Quaternion();
  const axisW = new THREE.Vector3();
  const rootQ = new THREE.Quaternion();

  // 绕「世界方向」转：把世界轴换算到骨骼父空间，符号不随模型绑骨朝向漂移
  function rotW(b, axis, ang) {
    if (!b) return;
    const r = rest.get(b);
    if (!r) return;
    axisW.set(...axis).applyQuaternion(rootQ).normalize();
    b.parent.getWorldQuaternion(qParent);
    qInv.copy(qParent).invert();
    axisW.applyQuaternion(qInv).normalize();
    qd.setFromAxisAngle(axisW, ang);
    b.quaternion.copy(r).multiply(qd);
  }

  function update(dt) {
    if (!rig || mode === 'still') return;
    t += dt;
    const m = rig.map;
    if (rig.rootObj) rig.rootObj.getWorldQuaternion(rootQ);
    const s = Math.sin(t * 2.4);
    const s2 = Math.sin(t * 2.4 + Math.PI);
    if (mode === 'wave') {
      // mixamo 系骨骼的 Z 轴才是抬手臂的轴（Y 是拧骨头）
      rotW(m.armR, [0, 0, 1], -1.25 + s * 0.2);
      rotW(m.handR, [0, 0, 1], -s * 0.4);
      rotW(m.armL, [0, 0, 1], 0.08);
      rotW(m.head, [0, 1, 0], s * 0.05);
    } else if (mode === 'walk') {
      rotW(m.legL, [1, 0, 0], s * 0.5);
      rotW(m.legR, [1, 0, 0], s2 * 0.5);
      rotW(m.armL, [1, 0, 0], s2 * 0.25);
      rotW(m.armR, [1, 0, 0], s * 0.25);
      rotW(m.spine, [0, 0, 1], s * 0.03);
    } else if (mode === 'raise') {
      rotW(m.armL, [0, 0, 1], 1.35 + s * 0.1);
      rotW(m.armR, [0, 0, 1], -1.35 + s * 0.1);
      rotW(m.head, [1, 0, 0], -0.06);
    } else if (mode === 'bow') {
      rotW(m.spine, [1, 0, 0], 0.4 + s * 0.03);
      rotW(m.head, [1, 0, 0], 0.15);
      rotW(m.armL, [0, 0, 1], 0.2);
      rotW(m.armR, [0, 0, 1], -0.2);
    } else if (mode === 'nod') {
      rotW(m.head, [1, 0, 0], 0.22 * (Math.sin(t * 3.1) > 0 ? 1 : -0.12));
      rotW(m.spine, [0, 0, 1], s * 0.02);
    }
  }

  return { attach, setMode, update, mode: () => mode, has: () => !!rig, map: () => (rig ? rig.map : {}) };
}
