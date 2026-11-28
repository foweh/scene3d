import * as THREE from 'three';
import { log } from './log.js';

// ---------- 路径：关键帧打点 → 圆角折线 / 平滑曲线 → 等速回放 ----------
// 直线模式不再画硬折角：每个中间关键帧处做圆弧过渡（二次贝塞尔），
// 曲线模式走 Catmull-Rom。两种都按弧长等速采样，回放不会在拐点“顿一下”。

function quadPoint(a, b, c, t, out) {
  const k = 1 - t;
  out.set(
    k * k * a.x + 2 * k * t * b.x + t * t * c.x,
    k * k * a.y + 2 * k * t * b.y + t * t * c.y,
    k * k * a.z + 2 * k * t * b.z + t * t * c.z
  );
  return out;
}

function roundCorners(points, radiusFrac = 0.42, steps = 16) {
  if (points.length < 3) return points.map((p) => p.clone());
  const out = [points[0].clone()];
  const tmp = new THREE.Vector3();
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    const d1 = b.clone().sub(a);
    const d2 = c.clone().sub(b);
    const l1 = d1.length();
    const l2 = d2.length();
    if (l1 < 1e-4 || l2 < 1e-4) {
      out.push(b.clone());
      continue;
    }
    const r = Math.min(l1, l2) * radiusFrac;
    const p1 = b.clone().sub(d1.normalize().multiplyScalar(r));
    const p2 = b.clone().add(d2.normalize().multiplyScalar(r));
    out.push(p1);
    for (let k = 1; k <= steps; k++) {
      out.push(quadPoint(p1, b, p2, k / steps, tmp).clone());
    }
  }
  out.push(points[points.length - 1].clone());
  return out;
}

// 等速采样：按累计弧长查位置
function makePath(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + points[i].distanceTo(points[i - 1]));
  const total = cum[cum.length - 1];

  function at(u) {
    const d = THREE.MathUtils.clamp(u, 0, 1) * total;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1] || 1;
    const k = (d - cum[i - 1]) / seg;
    return points[i - 1].clone().lerp(points[i], k);
  }
  return { at, total, points };
}

// 速度剖面：前 15% 缓起、后 15% 缓停、中间匀速；积分成位置表，保证不跳速
const EASE_N = 256;
const EASED = (() => {
  const a = 0.15;
  const v = [];
  for (let i = 0; i <= EASE_N; i++) {
    const x = i / EASE_N;
    v.push(Math.min(1, x / a, (1 - x) / a));
  }
  const cum = [0];
  for (let i = 1; i <= EASE_N; i++) cum.push(cum[i - 1] + (v[i] + v[i - 1]) * 0.5);
  const total = cum[EASE_N] || 1;
  return cum.map((c) => c / total);
})();

// 数值通道：Catmull-Rom（Hermite）平滑插值，端点切线取零
// 关键帧多于 2 个时不再出现直线折角，和机位路径一样丝滑；结果夹在相邻值之间防过冲
function lerpList(list, u) {
  if (!list.length) return 0;
  if (list.length === 1) return list[0];
  const span = list.length - 1;
  const f = THREE.MathUtils.clamp(u * span, 0, span);
  const i = Math.min(span - 1, Math.floor(f));
  const t = f - i;
  const p0 = list[i];
  const p1 = list[i + 1];
  const m0 = i === 0 ? 0 : (list[i + 1] - list[i - 1]) * 0.5;
  const m1 = i + 1 === span ? 0 : (list[i + 2] - list[i]) * 0.5;
  const t2 = t * t;
  const t3 = t2 * t;
  const v = (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1;
  const lo = Math.min(p0, p1);
  const hi = Math.max(p0, p1);
  return Math.min(hi, Math.max(lo, v));
}

// 方位角走最短弧：关键帧 350° → 10° 不会倒转一整圈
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

function eased(u) {
  const x = THREE.MathUtils.clamp(u, 0, 1) * EASE_N;
  const i = Math.min(EASE_N - 1, Math.floor(x));
  return EASED[i] + (EASED[i + 1] - EASED[i]) * (x - i);
}

export function createPaths({ scene, applyPose, applySubject, applyLight, onFinish }) {
  const keys = [];
  let curveMode = false;
  let playing = false;
  let t = 0;
  const SPEED = 0.85; // 米/秒，等速

  const geo = new THREE.BufferGeometry();
  const lineMat = new THREE.LineBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.8 });
  const line = new THREE.Line(geo, lineMat);
  line.visible = false;
  scene.add(line);

  const markerMat = new THREE.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.9 });
  const markers = new THREE.Group();
  scene.add(markers);

  let path = null; // { at, total, points }
  let lookCurve = null;

  function buildLook(list) {
    // 朝向点也做平滑：有 3 个以上关键帧就用 Catmull-Rom，2 个就线性
    if (list.length < 3) {
      return {
        at: (u) => {
          const span = list.length - 1;
          const f = THREE.MathUtils.clamp(u * span, 0, span - 1e-4);
          const i = Math.floor(f);
          return list[i].clone().lerp(list[Math.min(i + 1, span)], f - i);
        },
      };
    }
    const c = new THREE.CatmullRomCurve3(list, false, 'catmullrom', 0.5);
    return { at: (u) => c.getPoint(THREE.MathUtils.clamp(u, 0, 1)) };
  }

  function rebuild() {
    markers.clear();
    keys.forEach((k, i) => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), markerMat);
      s.position.copy(k.pos);
      markers.add(s);
      if (i === 0) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.011, 8, 24), markerMat);
        ring.position.copy(k.pos);
        ring.rotation.x = Math.PI / 2;
        markers.add(ring);
      }
    });

    if (keys.length < 2) {
      path = null;
      lookCurve = null;
      line.visible = false;
      return;
    }

    const raw = keys.map((k) => k.pos);
    let pts;
    if (curveMode) {
      const c = new THREE.CatmullRomCurve3(raw, false, 'catmullrom', 0.5);
      pts = c.getPoints(96);
    } else {
      pts = roundCorners(raw);
    }
    path = makePath(pts);
    lookCurve = buildLook(keys.map((k) => k.look));

    geo.setFromPoints(path.points);
    line.visible = true;
  }

  function add(kf) {
    keys.push({
      pos: kf.pos.clone(),
      look: kf.look.clone(),
      focal: kf.focal || 24,
      fstop: kf.fstop || 2,
      subj: kf.subj ? kf.subj.clone() : new THREE.Vector3(),
      light: kf.light ? { ...kf.light } : null,
    });
    rebuild();
    log('打关键帧 #' + keys.length + ' · 机位(' + kf.pos.x.toFixed(2) + ', ' + kf.pos.y.toFixed(2) + ', ' + kf.pos.z.toFixed(2) +
      ') · ' + (kf.focal || 24).toFixed(0) + 'mm · f/' + (kf.fstop || 2).toFixed(1) +
      ' · 主体(' + (kf.subj ? kf.subj.x.toFixed(2) + ', ' + (kf.subj.y || 0).toFixed(2) + ', ' + kf.subj.z.toFixed(2) : '0,0,0') + ')' +
      (kf.light ? ' · 主光' + Math.round(kf.light.keyI * 100) + '% 方位' + Math.round(kf.light.keyAz) + '° 高度' + Math.round(kf.light.keyElev) + '° 环境' + Math.round(kf.light.hemiI * 100) + '%' : ''), 'op');
    return keys.length;
  }

  function clear() {
    keys.length = 0;
    playing = false;
    rebuild();
    log('关键帧已清空', 'op');
  }

  function toggleMode() {
    curveMode = !curveMode;
    rebuild();
    log('路径插值 = ' + (curveMode ? '曲线' : '圆角折线'), 'op');
    return curveMode;
  }

  function play() {
    if (keys.length < 2) {
      log('需要至少 2 个关键帧才能回放', 'warn');
      return false;
    }
    playing = true;
    t = 0;
    log('开始沿路径回放 · ' + (curveMode ? '曲线' : '圆角折线') + ' · 等速 ' + SPEED + ' m/s', 'op');
    return true;
  }

  function update(dt) {
    if (!playing || !path) return false;
    t += dt;
    const dur = Math.max(0.9, path.total / SPEED);
    const u = Math.min(t / dur, 1);

    // 端点缓入缓出（速度表积分），中段匀速，拐弯由圆角平滑过渡
    const e = eased(u);
    const pos = path.at(e);
    const look = lookCurve.at(e);
    const focal = lerpList(keys.map((k) => k.focal), e);
    const fstop = lerpList(keys.map((k) => k.fstop), e);

    applyPose(pos, look, focal, fstop);

    // 灯光通道：主光强度 / 环境光 / 方位 / 高度，和机位一样平滑过渡
    if (applyLight && keys.some((k) => k.light)) {
      const has = (f) => keys.some((k) => k.light && k.light[f] !== undefined);
      applyLight({
        keyI: has('keyI') ? lerpList(keys.map((k) => (k.light ? k.light.keyI : 1)), e) : undefined,
        hemiI: has('hemiI') ? lerpList(keys.map((k) => (k.light ? k.light.hemiI : 1)), e) : undefined,
        keyAz: has('keyAz') ? lerpList(unwrapAz(keys.map((k) => (k.light ? k.light.keyAz : 42))), e) : undefined,
        keyElev: has('keyElev') ? lerpList(keys.map((k) => (k.light ? k.light.keyElev : 48)), e) : undefined,
      });
    }

    // 主体也跟着位移（上下左右前后）
    if (applySubject && keys.some((k) => k.subj && (k.subj.x || k.subj.y || k.subj.z))) {
      const sx = lerpList(keys.map((k) => k.subj.x), e);
      const sy = lerpList(keys.map((k) => k.subj.y), e);
      const sz = lerpList(keys.map((k) => k.subj.z), e);
      applySubject(new THREE.Vector3(sx, sy, sz));
    }

    if (u >= 1) {
      playing = false;
      log('路径回放结束，停在最后一帧', 'op');
      if (onFinish) onFinish(pos.clone(), look.clone());
    }
    return true;
  }

  return { add, clear, toggleMode, play, update, keys, isPlaying: () => playing, isCurve: () => curveMode, setLineColor: (c) => lineMat.color.setHex(c) };
}
