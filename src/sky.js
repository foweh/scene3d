import * as THREE from 'three';

// 天空贴纸（程序化，零贴图）：正午 / 日落 / 夜晚 / 阴天 / 深空
// 只改背景色、雾、半球光与主光色，不新增任何几何体，切换成本≈0
export const SKIES = {
  noon: {
    label: '正午',
    bg: 0x9fc8ef, fog: 0xbcd6ee, fogD: 26,
    hemiSky: 0xdff0ff, hemiGround: 0x6c7a86, hemiI: 1.15,
    keyColor: 0xfff6e2, keyI: 2.6, rim: 0xdfeaff,
    accent: '#7fc4ff',
  },
  sunset: {
    label: '日落',
    bg: 0x2b1a2e, fog: 0x40232e, fogD: 24,
    hemiSky: 0xff9a6a, hemiGround: 0x2a1a22, hemiI: 0.85,
    keyColor: 0xff8a4c, keyI: 2.2, rim: 0xff5a7a,
    accent: '#ff8a4c',
  },
  night: {
    label: '夜晚',
    bg: 0x05070f, fog: 0x080c18, fogD: 22,
    hemiSky: 0x2b3f6b, hemiGround: 0x080a12, hemiI: 0.55,
    keyColor: 0x9fc0ff, keyI: 1.7, rim: 0x5f7fff,
    accent: '#7f9fff',
  },
  overcast: {
    label: '阴天',
    bg: 0x9aa4ad, fog: 0xa8b1b8, fogD: 30,
    hemiSky: 0xd8dee4, hemiGround: 0x555c63, hemiI: 1.35,
    keyColor: 0xf2f6fa, keyI: 1.6, rim: 0xc9d4de,
    accent: '#b8c4cf',
  },
  space: {
    label: '深空',
    bg: 0x07080a, fog: 0x07080a, fogD: 30,
    hemiSky: 0xaecbff, hemiGround: 0x11151c, hemiI: 0.9,
    keyColor: 0xffffff, keyI: 2.4, rim: 0x7fa8ff,
    accent: '#8fb6ff',
  },
};

export function createSky(core) {
  const scene = core.scene;
  if (!scene.fog) scene.fog = new THREE.FogExp2(0x07080a, 0.03);
  let cur = 'space';
  // 用户可调：主光强度、环境亮度、主光方位（打光方向）
  const st = { keyI: 1, hemiI: 1, keyAz: 42, keyElev: 48 };

  function apply(name) {
    const s = SKIES[name] || SKIES.space;
    cur = name;
    scene.background = new THREE.Color(s.bg);
    if (scene.fog) {
      scene.fog.color.set(s.fog);
      scene.fog.density = 1 / (s.fogD * 1.6);
    }
    core.hemi.color.set(s.hemiSky);
    core.hemi.groundColor.set(s.hemiGround);
    core.key.color.set(s.keyColor);
    core.rim.color.set(s.rim);
    lightSync();
    return s;
  }

  // 主光绕场景转：az 方位角、elev 高度角，滑块直接看得见明暗变化
  function lightSync() {
    const s = SKIES[cur];
    const az = THREE.MathUtils.degToRad(st.keyAz);
    const el = THREE.MathUtils.degToRad(st.keyElev);
    const r = 6.5;
    core.key.position.set(Math.cos(az) * Math.cos(el) * r, Math.sin(el) * r + 1.5, Math.sin(az) * Math.cos(el) * r);
    core.key.intensity = s.keyI * st.keyI;
    core.hemi.intensity = s.hemiI * st.hemiI;
    if (core.scene.environmentIntensity !== undefined) {
      core.scene.environmentIntensity = 0.35 + 0.6 * st.hemiI;
    }
    core.renderer.shadowMap.needsUpdate = true;
  }

  return {
    apply, lightSync, st,
    set(name, patch) { Object.assign(st, patch || {}); return apply(name); },
    now: () => ({ keyI: st.keyI, hemiI: st.hemiI, keyAz: st.keyAz, keyElev: st.keyElev }),
    applyLight: (v) => {
      if (v.keyI !== undefined) st.keyI = v.keyI;
      if (v.hemiI !== undefined) st.hemiI = v.hemiI;
      if (v.keyAz !== undefined) st.keyAz = v.keyAz;
      if (v.keyElev !== undefined) st.keyElev = v.keyElev;
      lightSync();
    },
    name: () => cur,
    label: () => (SKIES[cur] || {}).label,
  };
}
