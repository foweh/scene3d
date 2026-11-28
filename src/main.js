import * as THREE from 'three';
import { initLog, bindCrash, log, exportLog } from './log.js';
import { buildCore } from './core.js';
import { createRig } from './cctv.js';
import { createFeed } from './feed.js';
import { createTimeline } from './timeline.js';
import { createSubjects } from './subjects.js';
import { ENVS, createEnvSet, applyEnv } from './envs.js';
import { MODELS } from './models.js';
import { createPerf } from './perf.js';
import { createSky, SKIES } from './sky.js';
import { createProps } from './props.js';
import { createCollide } from './collide.js';
import { createAudio } from './audio.js';
import { createPoses } from './poses.js';
import { createCrowd } from './crowd.js';
import { compressGlb, blobFromBuffer, saveModel, loadModel } from './compress.js';
import { CATALOG } from './catalog.js';
import { THUMBS } from './thumbs.js';
import { createRecorder } from './record.js';
import { createAPI } from './api.js';

initLog();
bindCrash();

const core = buildCore({ app: document.getElementById('app') });
log('WebGL 初始化完成 · 渲染器就绪');

const perf = createPerf(core.renderer);
const tStart = performance.now();
const rig = createRig(core.scene);
let accent = ENVS.space.accent;

const envSet = createEnvSet(core.scene);
let envName = 'space';
applyEnv(envName, ENVS[envName], core);

const feed = createFeed({
  canvas: document.getElementById('feed'),
  renderer: core.renderer,
  scene: core.scene,
  rtCam: rig.rtCam,
  bokeh: rig.bokeh,
  perf,
  accent: () => accent,
  meta: () => ({ focal: rig.st.focal, fstop: rig.st.fstop }),
  bars: () => barFraction(),
});

// ---------- 天空 / 打光 ----------
const sky = createSky(core);
sky.apply('space');

// ---------- 声音（位置音效） ----------
const audio = createAudio();

// ---------- 道具 + 碰撞 ----------
let contactCount = 0;
const props = createProps(core.scene);
const collide = createCollide({
  onContact: ({ tag, pos }) => {
    contactCount++;
    // 撞击反馈：近处响、远处弱（位置音），并在日志里留痕
    audio.burst(new THREE.Vector3(pos.x, 1.05, pos.z), { freq: 180, vol: 0.45 });
    log('碰撞反馈 · 被' + tag + '挡住 · 已推开（#' + contactCount + '）', 'op');
    const tip = document.getElementById('collide-tip');
    if (tip) tip.textContent = '碰撞体 ' + collide.count() + ' · 已触发 ' + contactCount + ' 次';
  },
});
collide.setColliders(props.colliders);
const collideTip = document.getElementById('collide-tip');
if (collideTip) collideTip.textContent = '碰撞体 ' + props.colliders.length + ' · 贴上去会被推开并回一声';

// ---------- 骨骼动作 ----------
const poses = createPoses();

let currentAction = 'still';

// ---------- 机位 A/B/C ----------
const SHOT_KEYS = ['A', 'B', 'C'];
const shots = { A: null, B: null, C: null };
let curShot = 'A';

function captureCam() {
  return { pos: rig.position.clone(), aim: rig.aim.clone(), focal: rig.st.focal, fstop: rig.st.fstop };
}

function applyCamState(v) {
  tlHold = true;
  rig.applyPose(v.pos.clone(), v.aim.clone(), v.focal, v.fstop);
  rig.syncPolarFromWorld(v.pos);
  syncLensUI();
  syncBaseUI();
}

function shotUI() {
  document.querySelectorAll('.shot-go').forEach((el) => {
    el.classList.toggle('on', el.dataset.go === curShot);
    el.classList.toggle('empty', !shots[el.dataset.go]);
  });
  document.querySelectorAll('.shot-save').forEach((el) => {
    el.classList.toggle('saved', !!shots[el.dataset.shot]);
  });
}

function saveShot(k) {
  shots[k] = captureCam();
  curShot = k;
  shotUI();
  log('机位 ' + k + ' 已保存 · ' + rig.st.focal + 'mm · f/' + rig.st.fstop, 'op');
}

function goShot(k, { quiet = false } = {}) {
  if (!shots[k]) {
    if (!quiet) log('机位 ' + k + ' 是空的，先"存到 ' + k + '"', 'warn');
    return false;
  }
  applyCamState(shots[k]);
  curShot = k;
  shotUI();
  if (!quiet) log('切到机位 ' + k, 'op');
  return true;
}


// 动作模板：人形走程序化骨骼，动物走原生循环动画，道具走微量变换
const HUMAN_ACTS = [
  { id: 'still', label: '静止' }, { id: 'wave', label: '挥手' }, { id: 'walk', label: '原地走' },
  { id: 'raise', label: '举手' }, { id: 'nod', label: '点头' }, { id: 'bow', label: '鞠躬' },
];
const ANIMAL_ACTS = [
  { id: 'animal:play:1', label: '原速' }, { id: 'animal:play:0.45', label: '慢放' },
  { id: 'animal:play:1.9', label: '快放' }, { id: 'animal:freeze', label: '定格' },
];

function applyAction(v) {
  currentAction = v;
  if (v.indexOf('animal:') === 0) {
    const raw = v.split(':')[2];
    const s = raw === undefined || raw === '0' ? 0 : parseFloat(raw);
    subjects.setAnimPaused(s === 0);
    subjects.setAnimSpeed(s > 0 ? s : 1);
    poses.setMode('still');
  } else {
    poses.setMode(v);
    if (subjects.kind() === 'animal') subjects.setAnimPaused(true);
  }
  document.querySelectorAll('.pose-chip').forEach((x) => x.classList.toggle('on', x.dataset.pose === v));
}

function renderActions() {
  const list = document.getElementById('pose-list');
  if (!list) return;
  const animal = subjects.kind() === 'animal';
  const acts = animal ? ANIMAL_ACTS : HUMAN_ACTS;
  list.innerHTML = '';
  acts.forEach((a) => {
    const b = document.createElement('button');
    b.className = 'chip pose-chip' + (a.id === currentAction ? ' on' : '');
    b.dataset.pose = a.id;
    b.textContent = a.label;
    b.addEventListener('click', () => {
      const v = applyAction(a.id);
      tl.invalidate('pose');
      log('动作 → ' + a.label + (animal ? '（原生动画）' : poses.has() ? '' : '（当前主体无骨骼）'), 'op');
    });
    list.appendChild(b);
  });
}

// ---------- 悬浮窗录制 ----------
const recorder = createRecorder(document.getElementById('feed'), { bars: () => barFraction() });

// ---------- 主体 ----------
const loading = document.getElementById('loading');
const subjRow = document.getElementById('subj-row');
const importChip = document.getElementById('btn-import');
const urls = {};
MODELS.forEach((m) => { urls[m.key] = m.url; });
const crowd = createCrowd({ scene: core.scene, urls, pool: ['astronaut', 'soldier', 'robot'] });

function pivotWorld() {
  return new THREE.Vector3(core.pivot.position.x, core.pivot.position.y + 0.9, core.pivot.position.z);
}

function addChip(m, on) {
  const b = document.createElement('button');
  b.className = 'chip subj-chip' + (on ? ' on' : '');
  b.dataset.subj = m.key;
  b.textContent = m.label;
  b.addEventListener('click', () => {
    log('切换主体 → ' + m.label, 'op');
    const tag = document.getElementById('subj-cur');
    if (tag) tag.textContent = m.label;
    subjects.load(m.key);
    tl.invalidate('model');
  });
  subjRow.insertBefore(b, importChip);
  return b;
}

const subjects = createSubjects({
  pivot: core.pivot,
  urls,
  kinds: Object.fromEntries(MODELS.map((x) => [x.key, x.kind || 'human'])),
  onLoaded: (tris, key, ms) => {
    if (perf) perf.noteDecode(ms || 0);
    loading.classList.add('hide');
    document.querySelectorAll('.subj-chip').forEach((el) => el.classList.toggle('on', el.dataset.subj === key));
    const tag = document.getElementById('subj-cur');
    const mm = MODELS.find((x) => x.key === key);
    if (tag && mm) tag.textContent = mm.label;
    // 跟随点 = 主体胸口高度
    rig.setFollowPoint(new THREE.Vector3(0, 0.95, 0));
    rig.applyPolar();
    core.renderer.shadowMap.needsUpdate = true;

    // 骨骼自动识别 + 动作接管
    const root = subjects.current();
    const isAnimal = subjects.kind() === 'animal';
    const info = root && !isAnimal ? poses.attach(root) : { ok: false, bones: [] };
    const boneTip = document.getElementById('bone-tip');
    if (boneTip) {
      boneTip.textContent = isAnimal
        ? '动物原生动画 · ' + (subjects.anim() ? subjects.anim().clip : '无片段') + ' · 用"原速/慢放/快放/定格"控制'
        : info.ok
        ? '骨骼 ' + info.total + ' 根 · 识别：' + info.bones.map((b) => ({ head: '头', handL: '左手', handR: '右手', armL: '左臂', armR: '右臂', legL: '左腿', legR: '右腿', spine: '脊柱' }[b] || b)).join(' / ')
        : '骨骼：该模型没有蒙皮骨骼，动作不可用';
    }
    log(isAnimal ? '动物原生动画 · ' + (subjects.anim() ? subjects.anim().clip : '无片段') : info.ok ? '骨骼识别完成 · ' + info.total + ' 根 · ' + info.bones.length + ' 个部位' : '该模型无骨骼', 'op');
    renderActions();
    // 音源粘在主体上，远处小声近处大声
    audio.addSource('subject', { pos: pivotWorld() });
    audio.moveSource('subject', pivotWorld());
  },
});
MODELS.forEach((m) => addChip(m, m.key === 'astronaut'));
subjects.load('astronaut');

// ---------- 在线模型库 ----------
async function downloadCatalog(entry) {
  const tip = document.getElementById('lib-tip');
  try {
    if (tip) tip.textContent = '下载中：' + entry.name + '…';
    const r = await fetch(entry.url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = await r.arrayBuffer();
    const file = new File([buf], entry.id + '.glb', { type: 'model/gltf-binary' });
    log('在线模型 ' + entry.name + ' · ' + (buf.byteLength / 1024).toFixed(0) + 'KB · ' + entry.license, 'op');
    await importFiles([file], { persist: entry.id, kind: entry.kind, label: entry.name });
    if (tip) tip.textContent = '已入库：' + entry.name + '（刷新也还在）';
    paintCards();
  } catch (e) {
    if (tip) tip.textContent = '下载失败：' + (e && e.message ? e.message : e);
    log('在线模型下载失败 ' + entry.name + '：' + (e && e.message ? e.message : e), 'error');
  }
}

const libBox = document.getElementById('lib-list');
const libMeta = () => JSON.parse(localStorage.getItem('scene3d_lib_v1') || '[]');

function ownedKey(entry) {
  const hit = libMeta().find((x) => x.source === entry.id);
  return hit ? hit.key : null;
}

function paintCards() {
  if (!libBox) return;
  libBox.innerHTML = '';
  CATALOG.forEach((entry) => {
    const card = document.createElement('button');
    card.className = 'lib-card' + (ownedKey(entry) ? ' owned' : '');
    card.dataset.lib = entry.id;
    card.title = entry.name + ' · ' + entry.license;
    const img = document.createElement('img');
    img.src = THUMBS[entry.id] || '';
    img.alt = entry.name;
    img.loading = 'lazy';
    const name = document.createElement('span');
    name.textContent = entry.name;
    const tag = document.createElement('em');
    tag.textContent = ownedKey(entry) ? '已在库 · 点击使用' : '点击下载';
    card.append(img, name, tag);
    card.addEventListener('click', () => {
      const key = ownedKey(entry);
      if (key) {
        subjects.load(key);
        tl.invalidate('model');
        const mm = MODELS.find((x) => x.key === key);
        log('模型库切换 → ' + (mm ? mm.label : key), 'op');
        return;
      }
      downloadCatalog(entry);
    });
    libBox.appendChild(card);
  });
}
paintCards();

// 刷新后恢复：把上次入库的模型重新挂出来
(async () => {
  const lib = JSON.parse(localStorage.getItem('scene3d_lib_v1') || '[]');
  for (const item of lib) {
    if (MODELS.some((x) => x.key === item.key)) continue;
    const buf = await loadModel(item.key);
    if (!buf) continue;
    const blob = new Blob([buf], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    urls[item.key] = url;
    MODELS.push({ key: item.key, label: item.label, kind: item.kind || 'human', url });
    subjects.setKind(item.key, item.kind || 'human');
    addChip({ key: item.key, label: item.label });
    log('模型库恢复 · ' + item.label, 'op');
  }
  paintCards();
})();

// 本地文件导入
importChip.addEventListener('click', () => document.getElementById('file-input').click());
async function importFiles(files, opts = {}) {
  const list = Array.from(files || []).filter((f) => /\.(glb|gltf)$/i.test(f.name));
  if (!list.length) return;
  const auto = document.getElementById('sw-auto');
  const doCompress = auto && auto.checked;
  let first = null;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const key = 'local_' + Date.now().toString(36) + i;
    const label = opts.label || f.name.replace(/\.(glb|gltf)$/i, '');
    log('导入本地模型 ' + f.name + ' · ' + (f.size / 1024).toFixed(0) + ' KB' + (doCompress ? ' · 走网页内压缩' : ''), 'op');
    let src = f;
    if (doCompress && f.size > 1.2 * 1024 * 1024) {
      try {
        const r = await compressGlb(f, {
          onStep: (s) => { const tip = document.getElementById('rec-tip'); if (tip) tip.textContent = '压缩中：' + s; },
        });
        src = new File([r.buffer], label + '.glb', { type: 'model/gltf-binary' });
        const tip = document.getElementById('rec-tip');
        if (tip) tip.textContent = '压缩完成 ' + (f.size / 1024 / 1024).toFixed(2) + 'MB → ' + (r.after / 1024).toFixed(0) + 'KB';
      } catch (e) {
        log('网页内压缩失败，按原文件加载：' + (e && e.message ? e.message : e), 'error');
      }
    }
    if (opts.persist) {
      try {
        await saveModel(key, new Uint8Array(await src.arrayBuffer()));
        const lib = JSON.parse(localStorage.getItem('scene3d_lib_v1') || '[]');
        lib.push({ key, label, kind: opts.kind || 'human', source: opts.persist });
        localStorage.setItem('scene3d_lib_v1', JSON.stringify(lib));
      } catch (e) {
        log('模型入库失败：' + (e && e.message ? e.message : e), 'error');
      }
    }
    urls[key] = URL.createObjectURL(src);
    MODELS.push({ key, label, kind: opts.kind || 'human', url: urls[key] });
    subjects.setKind(key, opts.kind || 'human');
    addChip({ key, label });
    if (!first) first = key;
  }
  if (first) subjects.load(first);
}

document.getElementById('file-input').addEventListener('change', (ev) => {
  importFiles(ev.target.files);
  ev.target.value = '';
});

// 整批拖进页面也能导入
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
    importFiles(e.dataTransfer.files);
    log('拖入 ' + e.dataTransfer.files.length + ' 个文件', 'op');
  }
});

// ---------- 时间线（多轨道） ----------
// 选中高亮用的 3D 圆环
const selMat = new THREE.MeshBasicMaterial({ color: 0x7fc4ff, transparent: true, opacity: 0.7, depthWrite: false });
const subjRing = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.02, 8, 40), selMat);
subjRing.rotation.x = -Math.PI / 2;
subjRing.visible = false;
core.scene.add(subjRing);
const camRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.02, 8, 32), selMat);
camRing.rotation.x = -Math.PI / 2;
camRing.visible = false;
core.scene.add(camRing);

let tlHold = false; // 时间线接管镜头时，不要被 applyPolar 覆盖

const tl = createTimeline({
  capture: (id) => {
    if (id.startsWith('role:')) return crowd.capture(id.slice(5));
    if (id === 'cut') return curShot;
    if (id === 'cam') {
      return { pos: rig.position.clone(), aim: rig.aim.clone(), focal: rig.st.focal, fstop: rig.st.fstop };
    }
    if (id === 'subj') return core.pivot.position.clone();
    if (id === 'light') return sky.now();
    if (id === 'env') return envName;
    if (id === 'sky') return sky.name();
    if (id === 'model') return subjects.currentKey();
    if (id === 'pose') return currentAction;
    if (id === 'props') return { furniture: document.getElementById('sw-furn').checked, trees: document.getElementById('sw-tree').checked, anim: props.anim() };
    if (id === 'sound') return audio.info();
    return null;
  },
  apply: (id, v) => {
    if (id.startsWith('role:')) { crowd.apply(id.slice(5), v); return; }
    if (id === 'cam') {
      applyCamState(v);
    } else if (id === 'cut') {
      goShot(v, { quiet: true });
    } else if (id === 'subj') {
      core.pivot.position.copy(v);
      rig.setFollowPoint(new THREE.Vector3(v.x, v.y + 0.95, v.z));
    } else if (id === 'light') {
      sky.applyLight(v);
      syncLightUI();
    } else if (id === 'env') {
      applyEnvironment(v);
    } else if (id === 'sky') {
      applySky(v);
    } else if (id === 'model') {
      if (v && subjects.currentKey() !== v) subjects.load(v);
    } else if (id === 'pose') {
      applyAction(v);
    } else if (id === 'props') {
      document.getElementById('sw-furn').checked = !!v.furniture;
      document.getElementById('sw-tree').checked = !!v.trees;
      props.showFurniture(!!v.furniture);
      props.showTrees(!!v.trees);
      if (v.anim) { props.setAnim(v.anim); document.querySelectorAll('.obj-chip').forEach((x) => x.classList.toggle('on', x.dataset.obj === v.anim)); }
    } else if (id === 'sound') {
      document.getElementById('sw-audio').checked = !!v.on;
      audio.setVolume(v.vol);
      audio.setEnabled(!!v.on);
    }
  },
  onSelect: (id) => {
    if (id.startsWith('role:')) crowd.select(id.slice(5)); else crowd.select(null);
    subjRing.visible = id === 'subj';
    camRing.visible = id === 'cam';
    document.querySelector('.sec.light-sec')?.classList.toggle('sel', id === 'light');
    document.getElementById('monitor').classList.toggle('sel-cam', id === 'cam');
  },
});

crowd.onChange((type, list) => {
  if (type === 'clear') {
    tl.tracks.filter((t) => t.id.startsWith('role:')).forEach((t) => tl.unregisterRole(t.id));
  } else {
    list.forEach((it, i) => tl.registerRole('role:' + it.id, '角色 ' + (i + 1) + ' · ' + (it.key === 'soldier' ? '士兵' : it.key === 'robot' ? '机器人' : '宇航员')));
  }
});

function syncKeyCount() {
  const c = tl.keyCounts();
  const total = Object.values(c).reduce((s, n) => s + n, 0);
  const el = document.getElementById('key-count');
  if (el) el.textContent = total + '（镜' + c.cam + '/人' + c.subj + '/灯' + c.light + '）';
}
setInterval(syncKeyCount, 400);

// ---------- 悬浮窗拖动 ----------
const panel = document.getElementById('monitor');
const head = panel.querySelector('.mhead');
let pmoving = false;
let px = 0, py = 0, ox = 0, oy = 0;

head.addEventListener('pointerdown', (ev) => {
  pmoving = true;
  const r = panel.getBoundingClientRect();
  panel.style.right = 'auto';
  panel.style.left = r.left + 'px';
  panel.style.top = r.top + 'px';
  px = r.left;
  py = r.top;
  ox = ev.clientX;
  oy = ev.clientY;
  head.setPointerCapture(ev.pointerId);
  ev.preventDefault();
});

head.addEventListener('pointermove', (ev) => {
  if (!pmoving) return;
  panel.style.left = Math.max(4, Math.min(window.innerWidth - 140, px + ev.clientX - ox)) + 'px';
  panel.style.top = Math.max(4, Math.min(window.innerHeight - 60, py + ev.clientY - oy)) + 'px';
});

head.addEventListener('pointerup', () => {
  if (!pmoving) return;
  pmoving = false;
  log('悬浮窗移到 (' + Math.round(parseFloat(panel.style.left)) + ', ' + Math.round(parseFloat(panel.style.top)) + ')', 'op');
});

// ---------- 面板折叠 ----------
const panelHead = document.getElementById('panel-toggle');
const panelBody = document.getElementById('panel-body');
panelHead.addEventListener('click', () => {
  panelBody.classList.toggle('closed');
  panelHead.classList.toggle('closed');
});

// ---------- 镜头模式 ----------
document.querySelectorAll('.cam-chip').forEach((el) => {
  el.addEventListener('click', () => {
    document.querySelectorAll('.cam-chip').forEach((x) => x.classList.toggle('on', x === el));
    rig.setFree(el.dataset.cam === 'free');
    log('镜头模式 → ' + (el.dataset.cam === 'free' ? '自由（地面平移）' : '环绕（绕主体）'), 'op');
  });
});

// ---------- 镜头参数 ----------
const fPitch = document.getElementById('pitch');
const fPitchV = document.getElementById('pitch-v');
fPitch.addEventListener('input', () => {
  rig.st.pitch = THREE.MathUtils.degToRad(parseFloat(fPitch.value));
  fPitchV.textContent = fPitch.value + '°';
  rig.applyPolar();
});
const fFocal = document.getElementById('focal');
const fStop = document.getElementById('fstop');
const fFocalV = document.getElementById('focal-v');
const fStopV = document.getElementById('fstop-v');
const cFollow = document.getElementById('follow');

const mmTag = document.querySelector('.mhead .mm');
function syncLensUI() {
  if (mmTag) mmTag.textContent = rig.st.focal.toFixed(0) + 'mm';
  fFocal.value = rig.st.focal;
  fStop.value = rig.st.fstop;
  fFocalV.textContent = rig.st.focal.toFixed(0) + 'mm';
  fStopV.textContent = 'f/' + rig.st.fstop.toFixed(1);
}

fFocal.addEventListener('input', () => {
  rig.st.focal = parseFloat(fFocal.value);
  rig.applyFocal();
  syncLensUI();
});
// ---------- 底座 XYZ（贴地） ----------
const bx = document.getElementById('bx');
const bz = document.getElementById('bz');
const by = document.getElementById('by');
function syncBaseUI() {
    const b = rig.baseInfo();
    bx.value = b.x.toFixed(2);
    bz.value = b.z.toFixed(2);
    by.value = b.y.toFixed(2);
    document.getElementById('bx-v').textContent = b.x.toFixed(2);
    document.getElementById('bz-v').textContent = b.z.toFixed(2);
    document.getElementById('by-v').textContent = b.y.toFixed(2) + 'm';
}
[bx, bz, by].forEach((el) => el.addEventListener('input', () => {
    rig.setBase(parseFloat(bx.value), parseFloat(by.value), parseFloat(bz.value));
    syncBaseUI();
}));
[bx, bz, by].forEach((el) => el.addEventListener('change', () => {
    const b = rig.baseInfo();
    log('底座位置 X' + b.x.toFixed(2) + ' Z' + b.z.toFixed(2) + ' · 云台高' + b.y.toFixed(2) + 'm（底座贴地 y=' + b.groundY.toFixed(3) + '）', 'op');
}));

fStop.addEventListener('input', () => {
  rig.st.fstop = parseFloat(fStop.value);
  rig.bokeh.setFstop(rig.st.fstop);
  syncLensUI();
});
cFollow.addEventListener('change', () => {
  rig.setFollow(cFollow.checked);
  rig.applyPolar();
  log('跟随主体 ' + (cFollow.checked ? '开' : '关'), 'op');
});
syncLensUI();

// ---------- 手动接管：拖=环绕，滚轮=推拉，Shift+拖=平移，右键/Alt+拖=俯仰 ----------
let dragging = false;
let mode = 'orbit';

// 点中主体 = 挪主体（地面平面移动，Shift 抬起/放下）
const subjRay = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hitTmp = new THREE.Vector3();

function hitSubject(ev) {
  const ndc = new THREE.Vector2(
    (ev.clientX / window.innerWidth) * 2 - 1,
    -(ev.clientY / window.innerHeight) * 2 + 1
  );
  subjRay.setFromCamera(ndc, core.mainCamera);
  return subjRay.intersectObject(core.pivot, true).length > 0;
}

function groundPoint(ev, out) {
  const ndc = new THREE.Vector2(
    (ev.clientX / window.innerWidth) * 2 - 1,
    -(ev.clientY / window.innerHeight) * 2 + 1
  );
  subjRay.setFromCamera(ndc, core.mainCamera);
  return subjRay.ray.intersectPlane(groundPlane, out);
}
let lastX = 0;
let lastY = 0;

core.renderer.domElement.addEventListener('pointerdown', (ev) => {
  if (tl.playing()) return;
  if (hitSubject(ev)) {
    dragging = true;
    mode = ev.altKey || ev.button === 2 ? 'subjY' : 'subj';
    core.controls.enabled = false;
    lastX = ev.clientX;
    lastY = ev.clientY;
    core.renderer.domElement.setPointerCapture(ev.pointerId);
    log('拖动主体 · ' + (mode === 'subjY' ? '上下' : '前后左右'), 'op');
    return;
  }
  if (!rig.hit(ev, core.mainCamera)) return;
  tlHold = false;
  dragging = true;
  if (rig.st.free) {
    mode = (ev.button === 2 || ev.altKey) ? 'up' : 'free';
  } else {
    mode = ev.shiftKey ? 'pan' : (ev.button === 2 || ev.altKey) ? 'pitch' : 'orbit';
  }
  core.controls.enabled = false;
  lastX = ev.clientX;
  lastY = ev.clientY;
  core.renderer.domElement.style.cursor = 'grabbing';
  core.renderer.domElement.setPointerCapture(ev.pointerId);
  log('手动接管镜头 · ' + mode, 'op');
});

core.renderer.domElement.addEventListener('pointermove', (ev) => {
  if (!dragging) {
    core.renderer.domElement.style.cursor = tl.playing() ? '' : rig.hit(ev, core.mainCamera) ? 'grab' : '';
    return;
  }
  const dx = ev.clientX - lastX;
  const dy = ev.clientY - lastY;
  if (mode === 'subj' || mode === 'subjY') {
    if (mode === 'subjY') {
      core.pivot.position.y = Math.min(2, Math.max(0, core.pivot.position.y - dy * 0.008));
    } else if (groundPoint(ev, hitTmp)) {
      core.pivot.position.x = Math.max(-4, Math.min(4, hitTmp.x));
      core.pivot.position.z = Math.max(-4, Math.min(4, hitTmp.z));
    }
    rig.setFollowPoint(new THREE.Vector3(core.pivot.position.x, core.pivot.position.y + 0.95, core.pivot.position.z));
  } else if (mode === 'free') {
    rig.panCB(dx, dy);
  } else if (mode === 'up') {
    rig.st.fpos.y = Math.max(0.35, Math.min(4.2, rig.st.fpos.y - dy * 0.008));
    rig.applyPolar();
  } else if (mode === 'orbit') {
    rig.st.az -= dx * 0.006;
    rig.st.h = Math.min(4.2, Math.max(0.5, rig.st.h - dy * 0.01));
  } else if (mode === 'pan') {
    rig.st.panX = Math.max(-3, Math.min(3, rig.st.panX - dx * 0.006));
    rig.st.panY = Math.max(-1.6, Math.min(1.6, rig.st.panY - dy * 0.008));
  } else {
    rig.st.pitch = Math.max(-0.7, Math.min(0.7, rig.st.pitch + dy * 0.006));
  }
  lastX = ev.clientX;
  lastY = ev.clientY;
  rig.applyPolar();
});

['pointerup', 'pointercancel'].forEach((t) =>
  core.renderer.domElement.addEventListener(t, () => {
    if (!dragging) return;
    dragging = false;
    core.controls.enabled = true;
    core.renderer.domElement.style.cursor = '';
    if (mode === 'subj' || mode === 'subjY') {
      log('主体位置 (' + core.pivot.position.x.toFixed(2) + ', ' + core.pivot.position.y.toFixed(2) + ', ' + core.pivot.position.z.toFixed(2) + ')', 'op');
    } else {
      log('机位更新 · az=' + rig.st.az.toFixed(2) + ' h=' + rig.st.h.toFixed(2) + ' r=' + rig.st.r.toFixed(2), 'op');
    }
  })
);

core.renderer.domElement.addEventListener('wheel', (ev) => {
  if (tl.playing() || !rig.hit(ev, core.mainCamera)) return;
  if (rig.st.free) rig.dolly(Math.sign(ev.deltaY));
  else {
    rig.st.r = Math.max(0.9, Math.min(8, rig.st.r + Math.sign(ev.deltaY) * 0.12));
    rig.applyPolar();
  }
}, { passive: true });

core.renderer.domElement.addEventListener('contextmenu', (ev) => {
  if (rig.hit(ev, core.mainCamera)) ev.preventDefault();
});

// ---------- 关键帧 ----------
const hint = document.getElementById('hint');

document.getElementById('btn-key').addEventListener('click', () => {
  const n = tl.addKey();
  syncKeyCount();
  const sel = tl.selected();
  hint.textContent = '已给「' + (sel === 'cam' ? '镜头' : sel === 'subj' ? '主体' : '灯光') + '」轨道打帧 · 当前 ' + n + ' 帧 · 拖时间线可预览';
});

document.getElementById('btn-play').addEventListener('click', () => {
  if (tl.playing()) tl.pause();
  else if (tl.play()) hint.textContent = '时间线回放中：拖播放头可随时预览';
});

document.getElementById('btn-clear').addEventListener('click', () => {
  tl.clear();
  syncKeyCount();
  core.pivot.position.set(0, 0, 0);
  rig.setFollowPoint(new THREE.Vector3(0, 0.95, 0));
  tlHold = false;
  rig.applyPolar();
  hint.textContent = '选中一条轨道 → 拖播放头 → 打帧';
});

document.getElementById('btn-log').addEventListener('click', exportLog);

// 切到后台就停读回，回来再恢复
document.addEventListener('visibilitychange', () => {
  feed.setRate(document.hidden ? 2 : 15);
});

// 环境
function applyEnvironment(name) {
  const env = ENVS[name] || ENVS.space;
  envName = name;
  applyEnv(name, env, core);
  envSet.show(name, env);
  const s = sky.apply(sky.name());
  accent = s.accent;
  document.documentElement.style.setProperty('--accent', s.accent);
  const outdoor = name === 'desert' || name === 'snow' || name === 'space';
  props.showTrees(outdoor && document.getElementById('sw-tree').checked);
  const indoor = name === 'server' || name === 'corridor';
  props.showFurniture(document.getElementById('sw-furn').checked && (indoor || name === 'space'));
  document.querySelectorAll('.env-chip').forEach((el) => el.classList.toggle('on', el.dataset.env === name));
  core.renderer.shadowMap.needsUpdate = true;
}
document.querySelectorAll('.env-chip').forEach((el) => {
  el.addEventListener('click', () => {
    applyEnvironment(el.dataset.env);
    tl.invalidate('env');
    log('环境 → ' + el.dataset.env, 'op');
  });
});

// 天空切换抽成函数（时间线要用）
function applySky(name) {
  const s = sky.apply(name);
  document.querySelectorAll('.sky-chip').forEach((x) => x.classList.toggle('on', x.dataset.sky === name));
  accent = s.accent;
  document.documentElement.style.setProperty('--accent', s.accent);
  return s;
}

// ---------- 天空 / 打光 ----------
document.querySelectorAll('.sky-chip').forEach((el) => {
  el.addEventListener('click', () => {
    const s = applySky(el.dataset.sky);
    tl.invalidate('sky');
    log('天空 → ' + s.label, 'op');
  });
});

const keyEl = document.getElementById('keyEl');
function syncLightUI() {
  const v = sky.now();
  const set = (id, val, text) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
    const lab = document.getElementById(id + '-v');
    if (lab) lab.textContent = text;
  };
  set('keyI', v.keyI, Math.round(v.keyI * 100) + '%');
  set('hemiI', v.hemiI, Math.round(v.hemiI * 100) + '%');
  set('keyAz', v.keyAz, Math.round(v.keyAz) + '°');
  set('keyEl', v.keyElev, Math.round(v.keyElev) + '°');
}
keyEl.addEventListener('input', () => {
  sky.st.keyElev = parseFloat(keyEl.value);
  document.getElementById('keyEl-v').textContent = keyEl.value + '°';
  sky.lightSync();
});

const keyI = document.getElementById('keyI');
const hemiI = document.getElementById('hemiI');
const keyAz = document.getElementById('keyAz');
keyI.addEventListener('input', () => {
  sky.st.keyI = parseFloat(keyI.value);
  document.getElementById('keyI-v').textContent = Math.round(parseFloat(keyI.value) * 100) + '%';
  sky.lightSync();
});
hemiI.addEventListener('input', () => {
  sky.st.hemiI = parseFloat(hemiI.value);
  document.getElementById('hemiI-v').textContent = Math.round(parseFloat(hemiI.value) * 100) + '%';
  sky.lightSync();
});
keyAz.addEventListener('input', () => {
  sky.st.keyAz = parseFloat(keyAz.value);
  document.getElementById('keyAz-v').textContent = keyAz.value + '°';
  sky.lightSync();
});

// ---------- 道具 / 碰撞 ----------
document.getElementById('sw-furn').addEventListener('change', (e) => {
  props.showFurniture(e.target.checked);
  tl.invalidate('props');
  log('家具 ' + (e.target.checked ? '开' : '关'), 'op');
  core.renderer.shadowMap.needsUpdate = true;
});
document.getElementById('sw-tree').addEventListener('change', (e) => {
  props.showTrees(e.target.checked);
  tl.invalidate('props');
  log('树 ' + (e.target.checked ? '开' : '关'), 'op');
  core.renderer.shadowMap.needsUpdate = true;
});
document.getElementById('sw-collide').addEventListener('change', (e) => {
  collide.setEnabled(e.target.checked);
  log('碰撞防穿模 ' + (e.target.checked ? '开' : '关'), 'op');
});

// ---------- 声音 / 动作 ----------
document.getElementById('sw-audio').addEventListener('change', async (e) => {
  try {
    const on = await audio.setEnabled(e.target.checked);
    tl.invalidate('sound');
    log('立体声音效 ' + (on ? '开 · 位置音，近大远小' : '关'), 'op');
  } catch (err) {
    log('音效启动失败：' + (err && err.message ? err.message : err), 'error');
  }
});
// ---------- 机位 / 遮幅 ----------
const BAR_RATIO = { '2.39': 2.39, '2.00': 2.0, '1.85': 1.85, '16:9': 16 / 9 };
const barsBox = document.getElementById('bars');
const barRatio = document.getElementById('bar-ratio');
const barTag = document.getElementById('bar-tag');

function barFraction() {
  const on = document.getElementById('sw-bar');
  if (on && !on.checked) return 0;
  const r = BAR_RATIO[barRatio ? barRatio.value : '2.39'] || 2.39;
  const base = 16 / 9;
  return Math.max(0, (1 - base / r) / 2);
}

function syncBars() {
  const f = barFraction();
  if (barsBox) {
    barsBox.style.setProperty('--bar', (f * 100).toFixed(2) + '%');
    barsBox.classList.toggle('hide', f <= 0.0001);
  }
  if (barTag) barTag.textContent = (barRatio ? (barRatio.value === '16:9' ? '16:9' : barRatio.value + ':1') : '2.39:1');
  return f;
}

document.querySelectorAll('.shot-save').forEach((el) => {
  el.addEventListener('click', () => saveShot(el.dataset.shot));
});
document.querySelectorAll('.shot-go').forEach((el) => {
  el.addEventListener('click', () => { goShot(el.dataset.go); tl.invalidate('cut'); });
});
if (document.getElementById('sw-bar')) document.getElementById('sw-bar').addEventListener('change', () => { syncBars(); log('电影遮幅 ' + (document.getElementById('sw-bar').checked ? '开' : '关'), 'op'); });
if (barRatio) barRatio.addEventListener('change', () => { syncBars(); log('画幅 → ' + barRatio.value + ':1', 'op'); });
syncBars();
shotUI();

// ---------- 群演 / 复制 ----------
const roleModes = [['idle','待机'],['walk','走路'],['startled','惊退'],['freeze','定格']];
const roleBox = document.getElementById('role-actions');
if (roleBox) roleModes.forEach(([id,label]) => {
  const b = document.createElement('button'); b.className = 'chip'; b.textContent = label; b.dataset.roleMode = id;
  b.addEventListener('click', () => {
    const sel = tl.selected(); if (!sel.startsWith('role:')) return log('先选中一个角色轨道', 'warn');
    crowd.setMode(sel.slice(5), id); tl.beginManual(sel); tl.invalidate(sel); log('角色动作 → ' + label, 'op');
  }); roleBox.appendChild(b);
});
const nudgeMap = [['role-left',-0.35,0],['role-right',0.35,0],['role-back',0,0.35],['role-forward',0,-0.35]];
nudgeMap.forEach(([id,dx,dz]) => document.getElementById(id)?.addEventListener('click', () => {
  const sel = tl.selected(); if (!sel.startsWith('role:')) return log('先选中一个角色轨道', 'warn');
  crowd.nudge(sel.slice(5), dx, dz); tl.beginManual(sel); tl.invalidate(sel);
}));
let crowdMode = 'varied';
const crowdNum = document.getElementById('crowd-n');
const crowdLab = document.getElementById('crowd-num');
if (crowdNum) {
  crowdNum.addEventListener('input', () => { crowdLab.textContent = crowdNum.value; });
  document.getElementById('crowd-go').addEventListener('click', () => {
    crowd.spawn({ n: +crowdNum.value, m: crowdMode, anchor: subjects.currentKey() || 'astronaut', cam: core.mainCamera.position, center: core.pivot.position });
  });
  document.getElementById('crowd-clear').addEventListener('click', () => { crowd.clear(); log('群演已清空', 'op'); });
  document.querySelectorAll('.crowd-mode').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('.crowd-mode').forEach((x) => x.classList.toggle('on', x === el));
      crowdMode = el.dataset.mode;
      log('复制模式 → ' + (crowdMode === 'same' ? '统一' : '各异'), 'op');
    });
  });
}

document.querySelectorAll('.obj-chip').forEach((el) => {
  el.addEventListener('click', () => {
    document.querySelectorAll('.obj-chip').forEach((x) => x.classList.toggle('on', x === el));
    props.setAnim(el.dataset.obj);
    tl.invalidate('props');
    log('道具动作 → ' + el.textContent, 'op');
  });
});

// ---------- 导出 ----------
const btnRec = document.getElementById('btn-rec');
const recTip = document.getElementById('rec-tip');
let recTimer = null;
btnRec.addEventListener('click', () => {
  if (recorder.recording()) {
    recorder.stop();
    btnRec.textContent = '录悬浮窗';
    return;
  }
  let ok = false;
  try { ok = recorder.start(); } catch (err) { log('录制启动失败：' + (err && err.message ? err.message : err), 'error'); }
  if (!ok) return;
  btnRec.textContent = '停止录制';
  const tick = () => {
    if (!recorder.recording()) { recTip.textContent = '已导出到下载文件夹'; return; }
    recTip.textContent = '录制中 ' + recorder.elapsed().toFixed(1) + 's（成片画幅 640×360）';
    recTimer = setTimeout(tick, 300);
  };
  tick();
});

// ---------- 代码控制层（SCENE） ----------
function getCamState() {
  return {
    az: +THREE.MathUtils.radToDeg(rig.st.az).toFixed(2),
    h: +rig.st.h.toFixed(3), r: +rig.st.r.toFixed(3),
    focal: rig.st.focal, fstop: rig.st.fstop,
    mode: rig.st.free ? 'free' : 'orbit', follow: !!rig.st.follow,
  };
}
function setCamMode(m) {
  const free = m === 'free';
  document.querySelectorAll('.cam-chip').forEach((x) => x.classList.toggle('on', (x.dataset.cam === 'free') === free));
  rig.setFree(free);
  return getCamState();
}
function setFollow(v) {
  if (cFollow) cFollow.checked = !!v;
  rig.setFollow(!!v);
  rig.applyPolar();
  return getCamState();
}
function setBars(ratio, on) {
  if (ratio && barRatio) {
    const opt = Array.from(barRatio.options).find((o) => o.value === String(ratio));
    if (opt) barRatio.value = opt.value;
  }
  const sw = document.getElementById('sw-bar');
  if (on !== undefined && sw) sw.checked = !!on;
  syncBars();
  return { on: sw ? sw.checked : false, ratio: barRatio ? barRatio.value : '2.39' };
}
function getBars() {
  const sw = document.getElementById('sw-bar');
  return { on: sw ? sw.checked : false, ratio: barRatio ? barRatio.value : '2.39' };
}
function syncSwitch(id, v) { const el = document.getElementById('sw-' + id); if (el) el.checked = !!v; }
function orbit(seconds = 4, dir = 1) {
  const a0 = rig.st.az, dur = Math.max(0.5, seconds) * 1000, t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / dur);
    rig.st.az = a0 + dir * Math.PI * 2 * (k * k * (3 - 2 * k));
    rig.applyPolar();
    if (k < 1) requestAnimationFrame(step);
  };
  rig.setFree(false);
  requestAnimationFrame(step);
  log('镜头环绕 ' + seconds + 's', 'op');
  return { seconds, dir };
}

const SCENE = createAPI({
  core, sky, props, poses, crowd, audio, tl, subjects, recorder, syncBars,
  applyEnvironment, applySky, applyAction,
  getEnv: () => envName, getAction: () => currentAction,
  goShot, saveShot, shots: () => shots.map((s) => (s ? { az: +s.az.toFixed(3), h: +s.h.toFixed(3), r: +s.r.toFixed(3), focal: s.focal, fstop: s.fstop } : null)), log,
  cctv: rig, getCamMode: () => (rig.st.free ? 'free' : 'orbit'), camState: getCamState,
  setCamMode, setFollow, orbit, setBars, getBars, syncSwitch, rig,
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
});
window.SCENE = SCENE;

// 面板里的代码输入框：JSON 命令数组或任意 JS 表达式
const codeIn = document.getElementById('code-in');
const codeOut = document.getElementById('code-out');
function showOut(v, err) {
  if (!codeOut) return;
  codeOut.classList.toggle('err', !!err);
  let text;
  if (v === undefined) text = '执行完成（没有返回值；要结果就写成表达式或用 SCENE.run([...])）';
  else { try { text = typeof v === 'string' ? v : JSON.stringify(v, null, 1); } catch (e) { text = String(v); } }
  codeOut.textContent = text && text.length > 4000 ? text.slice(0, 4000) + ' …' : text;
}
async function runCode() {
  const src = (codeIn && codeIn.value || '').trim();
  if (!src) return showOut('先写点命令', true);
  let v;
  try {
    let parsed = null;
    try { parsed = JSON.parse(src); } catch (e) { parsed = null; }
    if (parsed && (Array.isArray(parsed) || parsed.op)) {
      v = SCENE.run(parsed);
    } else {
      const made = new Function('SCENE', '"use strict"; return (async () => { ' + src + '\n})();');
      v = await made(SCENE);
      if (v === undefined) {
        // 没写 return 的表达式再兜一次：1+1 / SCENE.call(...) 这种直接返回结果
        try { v = await (new Function('SCENE', 'return (' + src + ')')(SCENE)); } catch (e) { /* 语句块就算了 */ }
      }
    }
    showOut(v);
    log('代码执行 · ' + src.slice(0, 60), 'op');
  } catch (err) {
    showOut(String(err && err.message || err), true);
    log('代码出错：' + String(err && err.message || err), 'error');
  }
  return v;
}
document.getElementById('code-run')?.addEventListener('click', runCode);
document.getElementById('code-help')?.addEventListener('click', () => showOut(SCENE.help()));
document.getElementById('code-clear')?.addEventListener('click', () => { if (codeOut) codeOut.textContent = ''; });
window.runSceneCode = runCode;

// ---------- 主循环 ----------
if (perf.enabled) {
  // 调试钩子：perf 模式下暴露核心对象，便于外部脚本做 A/B
  window.__scene = { SCENE, crowd, shots, goShot, saveShot, syncBars, renderer: core.renderer, scene: core.scene, mainCamera: core.mainCamera, rig, core, feed, sky, tl, props, collide, poses, audio, subjects, envNow: () => envName, selRing: { subj: subjRing, cam: camRing } };
}

const clock = new THREE.Clock();
let frames = 0;
const focusTmp = new THREE.Vector3();

// ---------- 阴影按需刷新 ----------
const prevCamPos = new THREE.Vector3(1e9, 0, 0);
const prevCamQ = new THREE.Quaternion();
const prevPivot = new THREE.Vector3(1e9, 0, 0);
function touchShadow() { core.renderer.shadowMap.needsUpdate = true; }

// ---------- 自适应像素比（弱机自动降档） ----------
const dprTarget = Math.min(window.devicePixelRatio || 1, 1.5);
let dprNow = dprTarget;
let emaMs = 16;
let dprTick = 0;
function adaptDpr(dt) {
  emaMs = emaMs * 0.9 + dt * 1000 * 0.1;
  // 读回频率：紧跟帧耗时走（有回差，避免抖动）
  if (emaMs > 24) { if (feed.hz() > 10) feed.setRate(10); }
  else if (emaMs < 12) { if (feed.hz() < 18) feed.setRate(18); }

  if (++dprTick < 90) return;
  dprTick = 0;
  if (emaMs > 26 && dprNow > 1.0) {
    dprNow = Math.max(1.0, +(dprNow - 0.25).toFixed(2));
    core.renderer.setPixelRatio(dprNow);
    log('自适应像素比降档 → ' + dprNow + '（帧均 ' + emaMs.toFixed(1) + 'ms）', 'op');
  } else if (emaMs < 15 && dprNow < dprTarget) {
    dprNow = Math.min(dprTarget, +(dprNow + 0.25).toFixed(2));
    core.renderer.setPixelRatio(dprNow);
    log('自适应像素比回升 → ' + dprNow, 'op');
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  core.controls.update();
  const tlPlaying = tl.update(dt);
  if (!tlPlaying && !dragging && !tlHold) rig.applyPolar();

  // 碰撞：主体贴到家具/树上会被推开（不穿模），一次接触回一声
  if (collide.enabled()) {
    const r = collide.resolvePoint(core.pivot.position, 0.36);
    if (r.hit) rig.setFollowPoint(new THREE.Vector3(core.pivot.position.x, core.pivot.position.y + 0.95, core.pivot.position.z));
  }
  audio.moveSource('subject', pivotWorld());
  audio.update(core.mainCamera);
  poses.update(dt);
  props.update(dt);
  crowd.update(dt);

  // 景深对焦：对在镜头到目标点的距离上
  rig.rtCam.getWorldPosition(focusTmp);
  rig.bokeh.setFocus(focusTmp.distanceTo(rig.aim));

  // 机位/主体一变就刷新一次阴影
  if (!core.mainCamera.position.equals(prevCamPos) || !core.mainCamera.quaternion.equals(prevCamQ) || !core.pivot.position.equals(prevPivot)) {
    prevCamPos.copy(core.mainCamera.position);
    prevCamQ.copy(core.mainCamera.quaternion);
    prevPivot.copy(core.pivot.position);
    core.renderer.shadowMap.needsUpdate = true;
  }

  // 选中高亮环跟随
  selMat.opacity = 0.55 + 0.25 * Math.sin(performance.now() * 0.004);
  subjRing.position.set(core.pivot.position.x, core.pivot.position.y + 0.01, core.pivot.position.z);
  camRing.position.set(rig.position.x, 0.02, rig.position.z);

  if (frames % 30 === 0) syncBaseUI();

  feed.draw(dt);
  core.renderer.render(core.scene, core.mainCamera);
  perf.tick();
  adaptDpr(dt);
  if (frames === 0) log('首帧渲染完成 · 悬浮窗 = 镜头实时画面 · ' + Math.round(performance.now() - tStart) + 'ms');
  frames++;
}

animate();
