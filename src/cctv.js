import * as THREE from 'three';
import { log } from './log.js';
import { buildBokehPass } from './dof.js';

export const SENSOR_W_MM = 36;
export const FEED_W = 320;
export const FEED_H = 180;

// 摄像头实体 + 立杆 + 可变焦渲染目标（带景深）
export function createRig(scene) {
  const shell = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.42, metalness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.35, metalness: 0.4 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x0a1a2e, roughness: 0.08, metalness: 0.9, emissive: 0x0a2c5c, emissiveIntensity: 0.6,
  });

  const group = new THREE.Group();

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.5, 20), shell);
  body.rotation.x = Math.PI / 2;
  body.castShadow = true;
  group.add(body);

  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.1, 0.1, 20), dark);
  tail.rotation.x = Math.PI / 2;
  tail.position.z = -0.3;
  group.add(tail);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 0.16, 20), dark);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.3;
  group.add(barrel);

  const lens = new THREE.Mesh(
    new THREE.SphereGeometry(0.115, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2),
    glass
  );
  lens.rotation.x = Math.PI / 2;
  lens.position.z = 0.365;
  group.add(lens);

  const led = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  led.position.set(0.1, 0.07, 0.29);
  group.add(led);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.3), shell);
  arm.position.set(0, 0.02, -0.42);
  group.add(arm);

  scene.add(group);

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.055, 1, 12),
    new THREE.MeshStandardMaterial({ color: 0x1b2028, roughness: 0.5, metalness: 0.5 })
  );
  pole.castShadow = true;
  scene.add(pole);

  const poleBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.18, 0.05, 16),
    new THREE.MeshStandardMaterial({ color: 0x15191f, roughness: 0.7 })
  );
  poleBase.receiveShadow = true;
  scene.add(poleBase);

  const aspect = FEED_W / FEED_H;
  const rt = new THREE.WebGLRenderTarget(FEED_W, FEED_H, {
    depthBuffer: true,
    depthTexture: new THREE.DepthTexture(FEED_W, FEED_H, THREE.UnsignedIntType),
  });
  rt.texture.colorSpace = THREE.SRGBColorSpace;

  const rtCam = new THREE.PerspectiveCamera(45, aspect, 0.05, 60);
  rtCam.position.set(0, 0, 0.3);
  rtCam.rotation.y = Math.PI; // 视轴朝 +Z，和镜头方向一致
  group.add(rtCam);

  // 机位状态：极坐标位置 + 俯仰 + 目标平移 + 镜头参数
  const st = {
    az: 2.42, h: 1.95, r: 2.9,
    pitch: 0, panX: 0, panY: 0,
    focal: 24, fstop: 2.0,
    free: true,                                   // 自由模式：在地面平面前后左右挪
    fpos: new THREE.Vector3(),                    // 自由模式的机位
    yaw: Math.atan2(-2.9 * Math.sin(2.42), -2.9 * Math.cos(2.42)), // 不跟随时的朝向
    yawPitch: 0,
  };
  const aim = new THREE.Vector3(0, 1.0, 0);          // 镜头看向的点（世界坐标）
  const followPoint = new THREE.Vector3(0, 1.0, 0);  // 跟随主体时的基准点
  let follow = true;
  const position = new THREE.Vector3();

  function fovFromFocal(mm) {
    const h = 2 * Math.atan(SENSOR_W_MM / (2 * mm));
    return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / aspect));
  }

  function applyFocal() {
    rtCam.fov = fovFromFocal(st.focal);
    rtCam.updateProjectionMatrix();
  }

  function placePole(p) {
    const h = Math.max(0.3, p.y - 0.12);
    pole.scale.y = h;
    pole.position.set(p.x, h / 2, p.z);
    poleBase.position.set(p.x, 0.025, p.z);
  }

  function place(look) {
    group.position.copy(position);
    group.lookAt(look);
    if (st.pitch) group.rotateX(st.pitch); // 俯仰：绕自身横轴转
    placePole(position);
  }

  function clampPos(v) {
    const r = Math.hypot(v.x, v.z);
    if (r > 9) { v.x *= 9 / r; v.z *= 9 / r; }
    v.y = Math.max(0.35, Math.min(4.2, v.y));
    return v;
  }

  // 不跟随时用 yaw/pitch 决定看向哪里
  function freeAim(out) {
    const d = new THREE.Vector3(
      Math.sin(st.yaw) * Math.cos(st.yawPitch),
      Math.sin(st.yawPitch),
      Math.cos(st.yaw) * Math.cos(st.yawPitch)
    );
    return out.copy(position).addScaledVector(d, 3);
  }

  // 统一切换机位：自由模式走 fpos，环绕模式走极坐标
  function applyPolar() {
    if (st.free) position.copy(st.fpos);
    else position.set(Math.cos(st.az) * st.r, st.h, Math.sin(st.az) * st.r);

    if (follow) aim.set(followPoint.x + st.panX, followPoint.y + st.panY, followPoint.z);
    else freeAim(aim);

    clampPos(position);
    place(aim);
    return position;
  }
  const applyView = applyPolar;

  // 自由模式：屏幕右/上 分量换算成地面上的右/前
  function panCB(dx, dy) {
    const fwd = new THREE.Vector3(aim.x - position.x, 0, aim.z - position.z);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    st.fpos.addScaledVector(right, dx * 0.009).addScaledVector(fwd, -dy * 0.011);
    st.az = Math.atan2(st.fpos.z, st.fpos.x);
    st.r = Math.max(0.6, Math.hypot(st.fpos.x, st.fpos.z));
    st.h = st.fpos.y;
    applyPolar();
  }

  // 自由模式滚轮：沿视线前后推
  function dolly(step) {
    const fwd = new THREE.Vector3(aim.x - position.x, 0, aim.z - position.z);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    st.fpos.addScaledVector(fwd.normalize(), step * 0.28);
    st.az = Math.atan2(st.fpos.z, st.fpos.x);
    st.r = Math.max(0.6, Math.hypot(st.fpos.x, st.fpos.z));
    st.h = st.fpos.y;
    applyPolar();
  }

  function setFree(on) {
    st.free = on;
    if (on) st.fpos.copy(position);
    else {
      st.r = Math.max(0.6, Math.hypot(position.x, position.z));
      st.az = Math.atan2(position.z, position.x);
      st.h = position.y;
    }
  }

  // 底座 XYZ 直接摆位：X/Z 在地面上平移，Y 是云台高度（立杆自动伸缩，底座始终贴地）
  function setBase(x, y, z) {
    st.free = true;
    st.fpos.set(
      THREE.MathUtils.clamp(x, -9, 9),
      THREE.MathUtils.clamp(y, 0.35, 4.2),
      THREE.MathUtils.clamp(z, -9, 9)
    );
    st.az = Math.atan2(st.fpos.z, st.fpos.x);
    st.r = Math.max(0.6, Math.hypot(st.fpos.x, st.fpos.z));
    st.h = st.fpos.y;
    applyPolar();
    return position;
  }

  function baseInfo() {
    return { x: position.x, y: position.y, z: position.z, groundY: poleBase.position.y, poleH: pole.scale.y };
  }

  // 关键帧回放：世界坐标 + 朝向点 + 焦距 + 光圈
  function applyPose(p, look, focal, fstop) {
    position.copy(p);
    if (focal) { st.focal = focal; applyFocal(); }
    if (fstop) { st.fstop = fstop; bokeh.setFstop(fstop); }
    place(look);
  }

  function syncPolarFromWorld(p) {
    st.az = Math.atan2(p.z, p.x);
    st.h = p.y;
    st.r = Math.max(0.6, Math.hypot(p.x, p.z));
    st.fpos.copy(p);
  }

  function setFollowPoint(p) { followPoint.copy(p); }
  function setFollow(on) { follow = on; }

  const bokeh = buildBokehPass({ rt, rtCam, w: FEED_W, h: FEED_H });

  st.fpos.set(Math.cos(st.az) * st.r, st.h, Math.sin(st.az) * st.r);
  applyFocal();
  applyPolar();
  log('镜头就绪 · 24mm 起 · 焦距 12–85mm 可调 · 景深 f/1.4–f/16');

  function hit(ev, camera) {
    const ndc = new THREE.Vector2(
      (ev.clientX / window.innerWidth) * 2 - 1,
      -(ev.clientY / window.innerHeight) * 2 + 1
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    if (ray.intersectObject(group, true).length > 0) return true;
    const world = new THREE.Vector3();
    group.getWorldPosition(world).project(camera);
    const sx = (world.x + 1) * 0.5 * window.innerWidth;
    const sy = (-world.y + 1) * 0.5 * window.innerHeight;
    return Math.hypot(sx - ev.clientX, sy - ev.clientY) < 42;
  }

  return {
    group, pole, poleBase, rt, rtCam, aim, st, position, bokeh, aspect,
    applyPolar, applyView, applyPose, syncPolarFromWorld, setFollowPoint, setFollow, applyFocal, setBase, baseInfo,
    panCB, dolly, setFree, fovFromFocal, hit,
  };
}
