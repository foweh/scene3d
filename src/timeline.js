import * as THREE from 'three';
import { log } from './log.js';

// ---------- 多轨道时间线 ----------
// 摄像头 / 主体 / 灯光各一条轨道，各自打点，按时间插值；拖动播放头即时预览
// kind: 'cont' 连续插值 / 'step' 离散（到点即切换，不插值）
const TRACKS = [
  { id: 'cam', label: '镜头', color: '#7fc4ff', hint: '机位·朝向·焦距·光圈', kind: 'cont' },
  { id: 'cut', label: '镜头切换', color: '#ff8fb0', hint: 'A/B/C 机位', kind: 'step' },
  { id: 'subj', label: '主体', color: '#ffcf7f', hint: '位置 xyz', kind: 'cont' },
  { id: 'env', label: '环境', color: '#9be7c4', hint: '场景切换', kind: 'step' },
  { id: 'sky', label: '天空', color: '#a9c9ff', hint: '天空/打光预设', kind: 'step' },
  { id: 'model', label: '主体模型', color: '#ffd88a', hint: '换哪个模型', kind: 'step' },
  { id: 'pose', label: '动作', color: '#d0a6ff', hint: '人形/动物动作', kind: 'step' },
  { id: 'light', label: '灯光', color: '#ff9a7f', hint: '主光·环境·方位·高度', kind: 'cont' },
  { id: 'props', label: '道具', color: '#c8d6a0', hint: '家具/树 显隐', kind: 'step' },
  { id: 'sound', label: '声音', color: '#8fd8e8', hint: '音效开关·音量', kind: 'step' },
];
const STEP_IDS = TRACKS.filter((t) => t.kind === 'step').map((t) => t.id);
const ROLE_RE = /^role:c\d+$/;

const clamp = THREE.MathUtils.clamp;

function hermite(p0, p1, p2, p3, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
}

// 标量 Hermite：端点切线取零，结果夹在相邻值之间防过冲
function hermScalar(a, b, m0, m1, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  const v = (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * b + (u3 - u2) * m1;
  return Math.min(Math.max(a, b), Math.max(Math.min(a, b), v));
}

function unwrapAz(list) {
  let prev = list[0];
  return list.map((v, i) => {
    if (i === 0) { prev = v; return v; }
    let x = v;
    while (x - prev > 180) x -= 360;
    while (x - prev < -180) x += 360;
    prev = x;
    return x;
  });
}

export function createTimeline({ capture, apply, onSelect, dom }) {
  const tracks = TRACKS.map((t) => ({ ...t, keys: [] }));
  let sel = 'cam';
  let time = 0;
  let duration = 6;
  let playing = false;
  let drag = false;

  // ---------------- DOM ----------------
  const root = document.getElementById('timeline');
  const body = root.querySelector('.tl-body');
  const head = root.querySelector('.tl-head');
  const timeLab = root.querySelector('#tl-time');
  const playBtn = root.querySelector('#tl-play');
  const addBtn = root.querySelector('#tl-add');
  const clrBtn = root.querySelector('#tl-clear');
  const ruler = root.querySelector('.tl-ruler');
  const playhead = null; // 动态插入 .tl-body

  const rows = new Map();
  function addTrackRow(t) {
    const row = document.createElement('div');
    row.className = 'tl-row';
    row.dataset.track = t.id;
    row.innerHTML = '<div class="tl-name"><span class="tl-dot" style="background:' + t.color + '"></span>' +
      t.label + '<small>' + t.hint + '</small></div><div class="tl-bar"></div>';
    body.appendChild(row);
    rows.set(t.id, { row, bar: row.querySelector('.tl-bar') });
    row.addEventListener('pointerdown', (e) => {
      select(t.id);
      if (e.target === row.querySelector('.tl-bar')) startScrub(e);
    });
    row.addEventListener('click', () => select(t.id));
    // 空白处双击 = 在该时间点给这条轨道补一帧
    row.querySelector('.tl-bar').addEventListener('dblclick', (e) => {
      if (e.target.classList.contains('tl-key')) return;
      select(t.id);
      setTime(timeFromEvent(e), { logOp: false });
      addKey();
    });
  }
  TRACKS.forEach(addTrackRow);

  const ph = document.createElement('div');
  ph.className = 'tl-playhead';
  body.appendChild(ph);
  const playhead2 = ph;

  function select(id) {
    if (!rows.has(id)) return;
    sel = id;
    rows.forEach((r, k) => r.row.classList.toggle('sel', k === id));
    const tr = tracks.find((x) => x.id === id);
    log('选中轨道 ' + tr.label, 'op');
    if (onSelect) onSelect(id);
  }

  // ---------------- 数据 ----------------
  function recomputeDuration() {
    let maxT = 0;
    tracks.forEach((t) => t.keys.forEach((k) => { maxT = Math.max(maxT, k.t); }));
    duration = clamp(maxT + 2, 6, 60);
    ruler.innerHTML = '';
    const step = duration <= 12 ? 1 : duration <= 30 ? 2 : 5;
    for (let s = 0; s <= duration; s += step) {
      const d = document.createElement('div');
      d.className = 'tl-tick';
      d.style.left = (s / duration) * 100 + '%';
      d.innerHTML = '<i></i><b>' + s + 's</b>';
      ruler.appendChild(d);
    }
    root.style.setProperty('--tl-dur', duration);
  }

  function renderTrack(t) {
    const r = rows.get(t.id);
    r.bar.querySelectorAll('.tl-key').forEach((n) => n.remove());
    const keys = t.keys.slice().sort((a, b) => a.t - b.t);
    keys.slice(0, 30).forEach((k) => {
      const m = document.createElement('div');
      m.className = 'tl-key';
      m.style.left = (k.t / duration) * 100 + '%';
      m.style.background = t.color;
      m.style.boxShadow = '0 0 6px ' + t.color + '88';
      m.title = k.t.toFixed(2) + 's';
      m.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        removeKey(t.id, k.t);
      });
      r.bar.appendChild(m);
    });
    if (keys.length > 30) log('轨道 ' + t.label + ' 关键帧超过 30 个，只画前 30 个', 'warn');
  }

  function refresh() {
    recomputeDuration();
    tracks.forEach(renderTrack);
    updatePlayhead();
  }

  function beginManual(id) { const tr = tracks.find((t) => t.id === id); if (tr) tr.manual = true; }
  function endManual(id) { const tr = tracks.find((t) => t.id === id); if (tr) tr.manual = false; }

  function addKey() {
    endManual(sel);
    const t = tracks.find((x) => x.id === sel);
    const v = capture(sel);
    if (!v) { log('当前轨道无法取值', 'warn'); return 0; }
    const at = +time.toFixed(2);
    const old = t.keys.findIndex((k) => Math.abs(k.t - at) < 0.02);
    if (old >= 0) t.keys[old] = { t: at, v };
    else t.keys.push({ t: at, v });
    t.keys.sort((a, b) => a.t - b.t);
    refresh();
    log((old >= 0 ? '覆盖' : '打') + '关键帧 · ' + t.label + ' · ' + at.toFixed(2) + 's · 共 ' + t.keys.length + ' 帧', 'op');
    return t.keys.length;
  }

  function removeKey(id, t) {
    const tr = tracks.find((x) => x.id === id);
    const i = tr.keys.findIndex((k) => Math.abs(k.t - t) < 0.02);
    if (i < 0) return;
    tr.keys.splice(i, 1);
    refresh();
    log('删除关键帧 · ' + tr.label + ' · ' + t.toFixed(2) + 's', 'op');
  }

  function clear() {
    tracks.forEach((t) => { t.keys.length = 0; });
    time = 0;
    playing = false;
    refresh();
    log('时间线已清空（所有轨道）', 'op');
  }

  // ---------------- 求值 --------------
  function sampleScalar(keys, t, get, wrap = false) {
    let list = keys.map((k) => get(k.v));
    if (wrap) list = unwrapAz(list);
    if (keys.length === 1) return list[0];
    if (t <= keys[0].t) return list[0];
    if (t >= keys[keys.length - 1].t) return list[list.length - 1];
    let i = 0;
    while (i < keys.length - 2 && keys[i + 1].t <= t) i++;
    const a = list[i];
    const b = list[i + 1];
    const m0 = i === 0 ? 0 : (list[i + 1] - list[i - 1]) * 0.5;
    const m1 = i + 1 === list.length - 1 ? 0 : (list[i + 2] - list[i]) * 0.5;
    const u = (t - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
    return hermScalar(a, b, m0, m1, u);
  }

  const v3 = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  function sampleVec(keys, t, get) {
    if (keys.length === 1) return get(keys[0].v).clone();
    if (t <= keys[0].t) return get(keys[0].v).clone();
    if (t >= keys[keys.length - 1].t) return get(keys[keys.length - 1].v).clone();
    let i = 0;
    while (i < keys.length - 2 && keys[i + 1].t <= t) i++;
    const p0 = get(keys[Math.max(0, i - 1)].v);
    const p1 = get(keys[i].v);
    const p2 = get(keys[i + 1].v);
    const p3 = get(keys[Math.min(keys.length - 1, i + 2)].v);
    const u = (t - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
    const out = new THREE.Vector3();
    out.set(
      hermite(p0.x, p1.x, p2.x, p3.x, u),
      hermite(p0.y, p1.y, p2.y, p3.y, u),
      hermite(p0.z, p1.z, p2.z, p3.z, u)
    );
    return out;
  }

  const lastStep = new Map();

  function evaluateStep(track, t) {
    const keys = track.keys;
    let v = keys[0].v;
    for (const k of keys) { if (k.t <= t + 1e-6) v = k.v; }
    const sig = JSON.stringify(v);
    if (lastStep.get(track.id) === sig) return;
    lastStep.set(track.id, sig);
    apply(track.id, v);
  }

  function evaluate(t) {
    STEP_IDS.forEach((id) => {
      const tr = tracks.find((x) => x.id === id);
      if (tr.keys.length) evaluateStep(tr, t);
    });
    tracks.forEach((tr) => {
      if (!ROLE_RE.test(tr.id) || !tr.keys.length || tr.manual) return;
      apply(tr.id, {
        pos: sampleVec(tr.keys, t, (v) => v.pos),
        yaw: sampleScalar(tr.keys, t, (v) => v.yaw, true),
        action: tr.keys.reduce((a, k) => (k.t <= t + 1e-6 ? k.v.action : a), tr.keys[0].v.action),
      });
    });
    const cam = tracks.find((x) => x.id === 'cam');
    if (cam.keys.length) {
      apply('cam', {
        pos: sampleVec(cam.keys, t, (v) => v.pos),
        aim: sampleVec(cam.keys, t, (v) => v.aim),
        focal: sampleScalar(cam.keys, t, (v) => v.focal),
        fstop: sampleScalar(cam.keys, t, (v) => v.fstop),
      });
    }
    const subj = tracks.find((x) => x.id === 'subj');
    if (subj.keys.length) apply('subj', sampleVec(subj.keys, t, (v) => v));
    const lg = tracks.find((x) => x.id === 'light');
    if (lg.keys.length) {
      apply('light', {
        keyI: sampleScalar(lg.keys, t, (v) => v.keyI),
        hemiI: sampleScalar(lg.keys, t, (v) => v.hemiI),
        keyAz: sampleScalar(lg.keys, t, (v) => v.keyAz, true),
        keyElev: sampleScalar(lg.keys, t, (v) => v.keyElev),
      });
    }
    // 机位切换最后覆盖：有 cut 关键帧时机位以它为准
    const cut = tracks.find((x) => x.id === 'cut');
    if (cut.keys.length) evaluateStep(cut, t);
  }

  // ---------------- 播放头 ----------------
  function updatePlayhead() {
    ph.style.setProperty('--p', (time / duration).toFixed(4));
    if (timeLab) timeLab.textContent = time.toFixed(2) + 's / ' + duration.toFixed(0) + 's';
  }

  function setTime(t, { applyNow = true, logOp = false } = {}) {
    time = clamp(t, 0, duration);
    updatePlayhead();
    if (applyNow) evaluate(time);
    if (logOp) log('播放头 → ' + time.toFixed(2) + 's', 'op');
  }

  function timeFromEvent(e) {
    const bar = rows.get(sel).bar.getBoundingClientRect();
    return clamp((e.clientX - bar.left) / bar.width, 0, 1) * duration;
  }

  function startScrub(e) {
    drag = true;
    playing = false;
    setTime(timeFromEvent(e));
  }

  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    setTime(timeFromEvent(e));
  });
  window.addEventListener('pointerup', () => { drag = false; });

  // ---------------- 播放 ----------------
  function play() {
    const total = tracks.reduce((s, t) => s + t.keys.length, 0);
    if (!total) { log('时间线是空的，先打关键帧', 'warn'); return false; }
    playing = true;
    if (time >= duration - 0.02) time = 0;
    log('时间线播放 · 从 ' + time.toFixed(2) + 's 到 ' + duration.toFixed(0) + 's', 'op');
    return true;
  }

  function pause() {
    playing = false;
    log('时间线暂停 @ ' + time.toFixed(2) + 's', 'op');
  }

  // 手动改了状态（点环境/天空/换模型等）后，让离散轨道下次重新生效
  function invalidate(id) { lastStep.delete(id); }

  function update(dt) {
    if (!playing) return false;
    time += dt;
    if (time >= duration) {
      time = duration;
      playing = false;
      log('时间线播放结束 @ ' + time.toFixed(2) + 's', 'op');
    }
    updatePlayhead();
    evaluate(time);
    return true;
  }

  addBtn.addEventListener('click', (e) => { e.stopPropagation(); addKey(); });
  playBtn.addEventListener('click', () => {
    if (playing) pause();
    else play();
  });
  clrBtn.addEventListener('click', (e) => { e.stopPropagation(); clear(); });
  ruler.addEventListener('pointerdown', (e) => { startScrub(e); });

  recomputeDuration();
  select('cam');
  rows.get('cam').row.classList.add('sel');

  function registerRole(id, label) {
    if (rows.has(id)) return;
    const t = { id, label, color: '#9be7c4', hint: '位置·朝向·动作', kind: 'role', keys: [] };
    let at = tracks.findIndex((x) => x.id === 'subj') + 1;
    while (at < tracks.length && tracks[at].kind === 'role') at += 1;
    tracks.splice(at, 0, t);
    addTrackRow(t);
    // 行顺序跟 tracks 一致（角色按 c0…cN 排），插到主体之后
    tracks.forEach((x) => body.appendChild(rows.get(x.id).row));
  }

  function unregisterRole(id) {
    const i = tracks.findIndex((t) => t.id === id);
    if (i < 0) return;
    const r = rows.get(id);
    if (r) r.row.remove();
    rows.delete(id);
    tracks.splice(i, 1);
    lastStep.delete(id);
    if (sel === id) select('cam');
  }

  return {
    registerRole, unregisterRole, beginManual, endManual, tracks, addKey, removeKey, clear, play, pause, update, setTime, select, invalidate,
    time: () => time, duration: () => duration,
    playing: () => playing, selected: () => sel,
    keyCounts: () => Object.fromEntries(tracks.map((t) => [t.id, t.keys.length])),
  };
}
