import * as THREE from 'three';

// 位置音效：WebAudio PannerNode + 距离衰减
// 近处响、远处弱（inverse 模型），声源可粘在主体/道具上，跟着对象走
export function createAudio() {
  let ctx = null;
  let master = null;
  let enabled = false;
  let sources = new Map(); // id -> {panner, gain, osc}
  const posTmp = new THREE.Vector3();

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    return ctx;
  }

  async function setEnabled(v) {
    enabled = !!v;
    if (enabled) {
      ensure();
      if (ctx && ctx.state === 'suspended') await ctx.resume();
      // 打开时给每个声源补一个
      sources.forEach((s, id) => { if (!s.osc) buildHum(id, s); });
    } else {
      sources.forEach((s) => stopSource(s));
    }
    return enabled;
  }

  function stopSource(s) {
    if (s.osc) {
      try { s.osc.stop(); } catch (e) {}
      s.osc = null;
    }
  }

  // 主体底噪：低频嗡鸣，粘在主体上
  function buildHum(id, s) {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 72 + (id.length % 3) * 14;
    g.gain.value = 0.06;
    osc.connect(g).connect(s.panner);
    osc.start();
    s.osc = osc;
  }

  function addSource(id, { pos = new THREE.Vector3(), kind = 'hum' } = {}) {
    ensure();
    if (sources.has(id)) return sources.get(id);
    const s = { pos: pos.clone(), kind, panner: null, gain: null, osc: null };
    if (ctx) {
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.2;
      panner.maxDistance = 16;
      panner.rolloffFactor = 1.4;
      s.panner = panner;
      sources.set(id, s);
      if (enabled && kind === 'hum') buildHum(id, s);
    }
    return s;
  }

  function moveSource(id, pos) {
    const s = sources.get(id);
    if (s) s.pos.copy(pos);
  }

  function update(camera) {
    if (!ctx) return;
    const l = ctx.listener;
    const p = camera.position;
    const q = new THREE.Quaternion();
    camera.getWorldQuaternion(q);
    if (l.positionX) {
      l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
      l.forwardX.value = fwd.x; l.forwardY.value = fwd.y; l.forwardZ.value = fwd.z;
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else if (l.setPosition) {
      l.setPosition(p.x, p.y, p.z);
    }
    sources.forEach((s, id) => {
      if (!s.panner) return;
      if (s.panner.positionX) {
        s.panner.positionX.value = s.pos.x;
        s.panner.positionY.value = s.pos.y;
        s.panner.positionZ.value = s.pos.z;
      } else if (s.panner.setPosition) {
        s.panner.setPosition(s.pos.x, s.pos.y, s.pos.z);
      }
    });
  }

  // 一次性撞击反馈（碰撞时调用），位置取接触点 → 远处自然变小
  function burst(pos, { freq = 220, dur = 0.12, vol = 0.5 } = {}) {
    if (!enabled || !ctx) return;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.0;
    panner.maxDistance = 14;
    panner.rolloffFactor = 1.6;
    panner.positionX ? (panner.positionX.value = pos.x, panner.positionY.value = pos.y, panner.positionZ.value = pos.z)
      : panner.setPosition(pos.x, pos.y, pos.z);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, ctx.currentTime + dur);
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.connect(g).connect(panner).connect(master);
    osc.start();
    osc.stop(ctx.currentTime + dur + 0.02);
  }

  let vol = 0.9;
  function setVolume(v) {
    vol = v;
    if (master) master.gain.value = v;
  }
  function info() { return { on: enabled, vol }; }

  return { addSource, moveSource, update, burst, setEnabled, setVolume, isOn: () => enabled, info, ctx: () => ctx };
}
