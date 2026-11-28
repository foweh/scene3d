import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// 渲染器 / 场景 / 灯光 / 地面 / 主体挂点（主体由 subjects.js 负责）
export function buildCore({ app }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft 每像素 9 次采样，PCF 够用
  // 阴影不每帧重算：只有机位/主体/环境变化时才刷新（省一次全场景 pass）
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x07080a);

  const mainCamera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 120);
  mainCamera.position.set(4.3, 2.9, 6.8);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.85;

  const controls = new OrbitControls(mainCamera, renderer.domElement);
  controls.target.set(0.1, 1.0, 0.05);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 2.2;
  controls.maxDistance = 14;
  controls.maxPolarAngle = Math.PI / 2.02;
  controls.update();

  const hemi = new THREE.HemisphereLight(0xaecbff, 0x11151c, 0.9);
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(3.2, 5.4, 3.6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { near: 0.5, far: 20, left: -5, right: 5, top: 5, bottom: -5 });
  key.shadow.bias = -0.0008;
  const rim = new THREE.DirectionalLight(0x7fa8ff, 1.1);
  rim.position.set(-4, 3, -4);
  scene.add(hemi, key, rim);

  const floorMat = new THREE.MeshStandardMaterial({ color: 0x0f1319, roughness: 0.52, metalness: 0.15 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(15, 48), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  const grid = new THREE.GridHelper(28, 40, 0x243044, 0x161d29);
  grid.position.y = 0.002;
  grid.material.transparent = true;
  grid.material.opacity = 0.55;
  scene.add(floor, grid);

  const pivot = new THREE.Group();
  scene.add(pivot);

  window.addEventListener('resize', () => {
    mainCamera.aspect = window.innerWidth / window.innerHeight;
    mainCamera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return { renderer, scene, mainCamera, controls, hemi, key, rim, floorMat, grid, pivot };
}
