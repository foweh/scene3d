import * as THREE from 'three';
import { log } from './log.js';

// 五个环境：全部程序化生成，零贴图、零下载，切换只改色板 + 显隐道具
export const ENVS = {
  space: {
    label: '深空', bg: 0x07080a, fog: 0x07080a, fogNear: 9, fogFar: 24,
    floor: 0x0f1319, g1: 0x243044, g2: 0x161d29, grid: true,
    hemiSky: 0xaecbff, hemiGnd: 0x11151c, key: 0xffffff, rim: 0x7fa8ff,
    exp: 1.05, accent: '#7fd4ff', line: 0x66e0ff,
  },
  server: {
    label: '机房', bg: 0x05080c, fog: 0x05080c, fogNear: 6, fogFar: 20,
    floor: 0x0b1017, g1: 0x1b4a41, g2: 0x0f1c24, grid: true,
    hemiSky: 0x93ffd8, hemiGnd: 0x06120f, key: 0xd8ffe9, rim: 0x2fe3a8,
    exp: 1.0, accent: '#4de2a8', line: 0x3dffc0,
  },
  corridor: {
    label: '走廊', bg: 0x0b0805, fog: 0x0b0805, fogNear: 5, fogFar: 18,
    floor: 0x171008, g1: 0x4a3315, g2: 0x261a0c, grid: true,
    hemiSky: 0xffce8a, hemiGnd: 0x150c04, key: 0xffd9a8, rim: 0xff9c3d,
    exp: 1.05, accent: '#ffb570', line: 0xffa64d,
  },
  desert: {
    label: '沙漠', bg: 0xd7bb92, fog: 0xd7bb92, fogNear: 12, fogFar: 34,
    floor: 0xc9a878, g1: 0xb08e5f, g2: 0xbd9a6a, grid: false,
    hemiSky: 0xfff0d0, hemiGnd: 0x8a6a44, key: 0xffe6bd, rim: 0xffb066,
    exp: 1.0, accent: '#e08a3c', line: 0xd98a3c,
  },
  snow: {
    label: '雪原', bg: 0xdce6f1, fog: 0xdce6f1, fogNear: 12, fogFar: 34,
    floor: 0xe9f0f7, g1: 0xc6d2e0, g2: 0xd8e1ec, grid: false,
    hemiSky: 0xffffff, hemiGnd: 0xa7b8c8, key: 0xffffff, rim: 0xbfd6ff,
    exp: 0.92, accent: '#2b7fff', line: 0x2b7fff,
  },
};

function box(w, h, d, color, opts = {}) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.7, metalness: opts.metal ?? 0.2 })
  );
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function createEnvSet(scene) {
  const group = new THREE.Group();
  scene.add(group);

  // ---- 机房：两排机柜 ----
  const server = new THREE.Group();
  const rackMat = 0x121821;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 6; i++) {
      const r = box(0.86, 2.2, 0.62, rackMat, { metal: 0.4, rough: 0.5 });
      r.position.set(-3 + i * 1.2, 1.1, -2.6 - row * 1.5);
      server.add(r);
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 0.045, 0.02),
        new THREE.MeshBasicMaterial({ color: row ? 0x2fe3a8 : 0x39ffbf })
      );
      strip.position.set(r.position.x, 1.55 + row * 0.15, r.position.z + 0.32);
      server.add(strip);
      const strip2 = strip.clone();
      strip2.position.y = 0.75;
      strip2.material = new THREE.MeshBasicMaterial({ color: 0x39ffbf, transparent: true, opacity: 0.7 });
      server.add(strip2);
    }
  }
  group.add(server);
  server.visible = false;

  // ---- 走廊：三面墙（前口敞开），墙灯 ----
  const corridor = new THREE.Group();
  for (const x of [-5.0, 5.0]) {
    const w = box(0.18, 3.2, 8, 0x2a2118, { rough: 0.85, metal: 0.1 });
    w.position.set(x, 1.6, -2);
    corridor.add(w);
    for (let i = 0; i < 3; i++) {
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.34, 0.34),
        new THREE.MeshBasicMaterial({ color: 0xffbe70 })
      );
      lamp.position.set(x > 0 ? x - 0.1 : x + 0.1, 2.5, -5 + i * 2.6);
      corridor.add(lamp);
    }
  }
  const backWall = box(10.2, 3.2, 0.18, 0x241c14, { rough: 0.9, metal: 0.05 });
  backWall.position.set(0, 1.6, -6);
  corridor.add(backWall);
  group.add(corridor);
  corridor.visible = false;

  // ---- 沙漠：沙丘 + 几块石头 ----
  const desert = new THREE.Group();
  const dune = new THREE.Mesh(
    new THREE.SphereGeometry(6, 24, 12),
    new THREE.MeshStandardMaterial({ color: 0xc2a171, roughness: 1 })
  );
  dune.scale.set(1, 0.22, 1);
  dune.position.set(-1.5, -1.3, -7.5);
  dune.receiveShadow = true;
  desert.add(dune);
  for (let i = 0; i < 6; i++) {
    const rock = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.32 + Math.random() * 0.26, 0),
      new THREE.MeshStandardMaterial({ color: 0x9c7f57, roughness: 1, flatShading: true })
    );
    const a = i * 1.1 + 0.4;
    rock.position.set(Math.cos(a) * (3.2 + i * 0.35), 0.2, Math.sin(a) * (3 + i * 0.3));
    rock.rotation.set(a, a * 2, a * 0.5);
    rock.castShadow = true;
    desert.add(rock);
  }
  group.add(desert);
  desert.visible = false;

  // ---- 雪原：雪堆 + 冰块 ----
  const snow = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(1.2, 16, 10),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 })
    );
    m.scale.set(1.15, 0.55, 1.0);
    const a = i * 1.25;
    m.position.set(Math.cos(a) * (4 + i * 0.6), -0.3, Math.sin(a) * (3.6 + i * 0.5) - 1.2);
    m.receiveShadow = true;
    snow.add(m);
  }
  for (let i = 0; i < 4; i++) {
    const ice = box(0.6 + i * 0.08, 0.42, 0.45, 0xcfe8ff, { rough: 0.06, metal: 0.2 });
    ice.material.transparent = true;
    ice.material.opacity = 0.72;
    ice.position.set(-2.6 + i * 1.5, 0.15, 2.2 + (i % 2) * 0.5);
    ice.rotation.y = i * 0.4;
    snow.add(ice);
  }
  // 远处几棵松树，给雪原一点纵深
  const treeMat = new THREE.MeshStandardMaterial({ color: 0x1f3a2e, roughness: 0.9 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x2a211a, roughness: 1 });
  [[-4.4, -3.4, 1.6], [3.4, -4.8, 2.2], [-1.6, -5.4, 1.8], [5.4, -2.8, 1.4], [0.6, -6.2, 2.4]].forEach(
    ([x, z, h]) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.5, 8), trunkMat);
      trunk.position.set(x, 0.25, z);
      snow.add(trunk);
      const crown = new THREE.Mesh(new THREE.ConeGeometry(0.55, h, 10), treeMat);
      crown.position.set(x, 0.45 + h / 2, z);
      crown.castShadow = true;
      snow.add(crown);
      const top = crown.clone();
      top.scale.set(0.7, 0.58, 0.7);
      top.position.y = 0.45 + h * 0.8;
      snow.add(top);
    }
  );

  group.add(snow);
  snow.visible = false;


  const sets = { space: null, server, corridor, desert, snow };

  function show(name, env) {
    Object.entries(sets).forEach(([k, g]) => {
      if (g) g.visible = k === name;
    });
    log('环境切换 → ' + env.label, 'op');
  }

  // 环境道具全是静态的，关掉矩阵自动更新省 CPU
  group.traverse((o) => {
    if (o !== group) { o.matrixAutoUpdate = false; o.updateMatrix(); }
  });

  return { show };
}

export function applyEnv(name, env, core) {
  core.scene.background = new THREE.Color(env.bg);
  core.scene.fog = new THREE.Fog(env.fog, env.fogNear, env.fogFar);
  core.floorMat.color.setHex(env.floor);
  core.grid.material.color.setHex(env.g2);
  core.grid.visible = env.grid;
  core.hemi.color.setHex(env.hemiSky);
  core.hemi.groundColor.setHex(env.hemiGnd);
  core.key.color.setHex(env.key);
  core.rim.color.setHex(env.rim);
  core.renderer.toneMappingExposure = env.exp;
  document.documentElement.style.setProperty('--accent', env.accent);
  document.querySelectorAll('.env-chip').forEach((el) => el.classList.toggle('on', el.dataset.env === name));
}
