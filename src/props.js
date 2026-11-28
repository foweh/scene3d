import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 家具 + 树：全程序化、共享材质、几何合并 / InstancedMesh
// 目标：家具 1~2 个 drawcall，树 2 个 drawcall，并且每个物件都登记碰撞体
function box(w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) g.rotateX(rx), g.rotateY(ry), g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function makeFurniture() {
  const parts = [];
  const woodParts = [];
  // 长桌
  parts.push(box(1.5, 0.06, 0.7, 0, 0.72, 0));
  woodParts.push(box(0.06, 0.72, 0.06, -0.66, 0.36, -0.28));
  woodParts.push(box(0.06, 0.72, 0.06, 0.66, 0.36, -0.28));
  woodParts.push(box(0.06, 0.72, 0.06, -0.66, 0.36, 0.28));
  woodParts.push(box(0.06, 0.72, 0.06, 0.66, 0.36, 0.28));
  // 两把椅子
  for (const sx of [-0.55, 0.55]) {
    parts.push(box(0.46, 0.05, 0.46, sx, 0.44, 0.95));
    parts.push(box(0.46, 0.42, 0.05, sx, 0.66, 1.17));
    for (const [lx, lz] of [[-0.19, -0.19], [0.19, -0.19], [-0.19, 0.19], [0.19, 0.19]]) {
      woodParts.push(box(0.04, 0.42, 0.04, sx + lx, 0.21, 0.95 + lz));
    }
  }
  // 矮柜
  parts.push(box(0.9, 0.55, 0.42, -1.9, 0.275, 0.2));
  parts.push(box(0.86, 0.03, 0.38, -1.9, 0.56, 0.2));
  // 两个木箱
  for (const [x, z, s] of [[4.1, -0.7, 0.42], [4.45, -1.05, 0.3]]) {
    parts.push(box(s, s, s, x, s / 2, z, 0, 0.3, 0));
  }
  const gm = mergeGeometries(parts, false);
  const gw = mergeGeometries(woodParts, false);
  const matTop = new THREE.MeshStandardMaterial({ color: 0x8d7b63, roughness: 0.72, metalness: 0.05 });
  const matWood = new THREE.MeshStandardMaterial({ color: 0x5a4a3b, roughness: 0.85 });
  const a = new THREE.Mesh(gm, matTop);
  const b = new THREE.Mesh(gw, matWood);
  a.castShadow = b.castShadow = true;
  a.receiveShadow = b.receiveShadow = true;
  const g = new THREE.Group();
  g.add(a, b);
  return g;
}

function makeTrees(count) {
  // 松树：圆锥 + 树干，各一个 InstancedMesh（2 个 drawcall 搞定一片林子）
  const coneGeo = new THREE.ConeGeometry(0.42, 1.55, 6);
  const trunkGeo = new THREE.CylinderGeometry(0.09, 0.12, 0.6, 5);
  const coneMat = new THREE.MeshStandardMaterial({ color: 0x2c5c46, roughness: 0.9 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.95 });
  const cones = new THREE.InstancedMesh(coneGeo, coneMat, count);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  cones.castShadow = trunks.castShadow = true;

  const pos = [];
  const dummy = new THREE.Object3D();
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rnd() * 0.5;
    const r = 5.2 + rnd() * 3.2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const s = 0.85 + rnd() * 0.5;
    dummy.position.set(x, 1.35 * s + 0.45, z);
    dummy.scale.setScalar(s);
    dummy.rotation.y = rnd() * 6.28;
    dummy.updateMatrix();
    cones.setMatrixAt(i, dummy.matrix);
    dummy.position.set(x, 0.35 * s, z);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    pos.push({ x, z, r: 0.28 * s });
  }
  cones.instanceMatrix.needsUpdate = trunks.instanceMatrix.needsUpdate = true;
  const g = new THREE.Group();
  g.add(cones, trunks);
  return { group: g, colliders: pos };
}

export function createProps(scene, { onCollider } = {}) {
  const group = new THREE.Group();
  scene.add(group);
  // 家具整体往侧后挪，给主体默认站位（原点）留出空地
  const FX = -2.1, FZ = 0.9;
  const furniture = makeFurniture();
  furniture.position.set(FX, 0, FZ);
  const trees = makeTrees(14);
  group.add(furniture, trees.group);

  // 碰撞体：圆形（XZ 平面），家具按块登记
  const colliders = [
    { x: FX + 0, z: FZ + 0, r: 0.95, tag: '长桌' },
    { x: FX - 0.55, z: FZ + 0.95, r: 0.30, tag: '椅子' },
    { x: FX + 0.55, z: FZ + 0.95, r: 0.30, tag: '椅子' },
    { x: FX - 1.9, z: FZ + 0.2, r: 0.60, tag: '矮柜' },
    { x: FX + 4.1, z: FZ - 0.7, r: 0.38, tag: '木箱' }, { x: FX + 4.45, z: FZ - 1.05, r: 0.30, tag: '木箱' },
    ...trees.colliders.map((c) => ({ ...c, tag: '树' })),
  ];
  if (onCollider) onCollider(colliders);

  // 道具动画：只动外层 group 的微量位移/摆动，不碰碰撞体坐标
  let animMode = 'none';
  let at = 0;
  const furnBase = furniture.position.clone();
  function setAnim(m) { animMode = m || 'none'; if (m === 'none' && trees.group) trees.group.rotation.set(0, 0, 0); if (m === 'none') { furniture.position.copy(furnBase); furniture.rotation.set(0,0,0);} return animMode; }
  function update(dt) {
    if (animMode === 'none') return;
    at += dt;
    if (animMode === 'sway') {
      trees.group.rotation.z = Math.sin(at * 1.15) * 0.028;
      trees.group.rotation.x = Math.sin(at * 0.9 + 1) * 0.012;
    } else if (animMode === 'bob') {
      furniture.position.y = furnBase.y + Math.sin(at * 2.2) * 0.035;
      furniture.rotation.z = Math.sin(at * 1.6) * 0.012;
    } else if (animMode === 'spin') {
      trees.group.rotation.y = at * 0.35;
    }
  }

  // 树在环境切换时保留（室外环境），室内环境自动隐藏树干部分由 main 控制
  return {
    setAnim, update, anim: () => animMode,
    group, furniture, trees: trees.group, colliders,
    setVisible(v) { group.visible = v; },
    showFurniture(v) { furniture.visible = v; },
    showTrees(v) { trees.group.visible = v; },
    setShadows() { group.traverse((o) => { if (o.isMesh) o.castShadow = true; }); },
  };
}
