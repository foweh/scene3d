import * as THREE from 'three';

// 轻量刚体代理：只在 XZ 平面做圆形分离，不做真实物理引擎
// 目的：贴在一起时检测边缘 → 推开（不穿模）+ 一次接触反馈（声音/轻震/日志）
export function createCollide({ onContact } = {}) {
  const colliders = [];
  let enabled = true;
  let lastContact = 0;
  const lastTags = new Map();
  const tmp = new THREE.Vector3();

  function setColliders(list) {
    colliders.length = 0;
    list.forEach((c) => colliders.push(c));
  }

  // 把点（带半径）推出所有碰撞体，返回是否发生接触
  function resolvePoint(pos, radius, { allowSlide = true } = {}) {
    if (!enabled || !colliders.length) return { hit: false };
    let hit = false;
    for (let iter = 0; iter < 2; iter++) {
      for (const c of colliders) {
        const dx = pos.x - c.x;
        const dz = pos.z - c.z;
        const min = c.r + radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.0001;
        const nx = d2 > 1e-6 ? dx / d : 1;
        const nz = d2 > 1e-6 ? dz / d : 0;
        pos.x = c.x + nx * min;
        pos.z = c.z + nz * min;
        hit = true;
        const now = performance.now();
        const prev = lastTags.get(c.tag) || 0;
        if (now - prev > 700) {
          lastTags.set(c.tag, now);
          if (onContact) onContact({ tag: c.tag, normal: new THREE.Vector3(nx, 0, nz), pos: pos.clone() });
        }
      }
      if (!hit) break;
    }
    return { hit };
  }

  // 镜头也不能钻进树/家具里：把机位沿水平方向推出去
  function resolveCamera(camPos, radius = 0.22) {
    if (!enabled) return false;
    let moved = false;
    for (const c of colliders) {
      if (c.tag === '树' && camPos.y > 3.2) continue;
      const dx = camPos.x - c.x;
      const dz = camPos.z - c.z;
      const min = c.r + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      camPos.x = c.x + (dx / d) * min;
      camPos.z = c.z + (dz / d) * min;
      moved = true;
    }
    return moved;
  }

  return {
    setColliders, resolvePoint, resolveCamera,
    setEnabled(v) { enabled = v; },
    enabled: () => enabled,
    count: () => colliders.length,
  };
}
