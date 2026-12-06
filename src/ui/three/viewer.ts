// three.js 三维查看器：通道渲染 + 轨道视角 + 水下手电第一人称
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import type { StationCoord, SurveyLeg, TunnelGeometry } from '../../core/types';

export interface ViewerHandle {
  dispose: () => void;
  setFpv: (on: boolean) => void;
  isFpv: () => boolean;
  rebuild: (geometry: TunnelGeometry, stations: StationCoord[], legs: SurveyLeg[]) => void;
}

export function createViewer(
  container: HTMLElement,
  geometry: TunnelGeometry | null,
  stations: StationCoord[],
  legs: SurveyLeg[],
): ViewerHandle {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x04101f);
  scene.fog = new THREE.FogExp2(0x06182b, 0.012);

  const camera = new THREE.PerspectiveCamera(72, container.clientWidth / container.clientHeight, 0.05, 800);
  camera.position.set(12, 12, 18);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.append(renderer.domElement);

  // 光照：环境弱光 + 头顶方向光（轨道模式用）
  scene.add(new THREE.AmbientLight(0x88aacc, 0.55));
  const dir = new THREE.DirectionalLight(0xbfe3ff, 1.1);
  dir.position.set(30, 40, 20);
  scene.add(dir);

  // 水下手电（SpotLight 跟随相机）
  const flashlight = new THREE.SpotLight(0xaee6ff, 90, 60, Math.PI / 5.5, 0.45, 1.2);
  flashlight.visible = false;
  scene.add(flashlight);
  scene.add(flashlight.target);

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.08;

  const pointer = new PointerLockControls(camera, renderer.domElement);
  let fpv = false;

  let tunnelMesh: THREE.Mesh | null = null;
  let lineMesh: THREE.LineSegments | null = null;
  let markerGroup: THREE.Group | null = null;

  function depthColor(z: number, min: number, max: number): THREE.Color {
    const t = max > min ? (z - min) / (max - min) : 0.5;
    // 浅处青蓝 → 深处靛蓝
    const c = new THREE.Color();
    c.setHSL(0.58 - t * 0.12, 0.75, 0.55 - t * 0.28);
    return c;
  }

  function buildTunnel(g: TunnelGeometry): void {
    if (tunnelMesh) {
      scene.remove(tunnelMesh);
      tunnelMesh.geometry.dispose();
      (tunnelMesh.material as THREE.Material).dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.normals, 3));
    geo.setIndex(new THREE.Uint32BufferAttribute(g.indices, 1));
    const minZ = Math.min(...g.depths);
    const maxZ = Math.max(...g.depths);
    const colors = new Float32Array(g.vertexCount * 3);
    for (let i = 0; i < g.vertexCount; i++) {
      const c = depthColor(g.depths[i], minZ, maxZ);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.05,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    tunnelMesh = new THREE.Mesh(geo, mat);
    scene.add(tunnelMesh);

    const box = new THREE.Box3().setFromObject(tunnelMesh);
    orbit.target.copy(box.getCenter(new THREE.Vector3()));
    if (!fpv) {
      const size = box.getSize(new THREE.Vector3()).length();
      camera.position.copy(box.getCenter(new THREE.Vector3()).add(new THREE.Vector3(size * 0.35, size * 0.35, size * 0.45)));
      camera.far = Math.max(800, size * 4);
      camera.updateProjectionMatrix();
    }
    orbit.update();
  }

  function buildCenterline(st: StationCoord[], ls: SurveyLeg[]): void {
    if (lineMesh) { scene.remove(lineMesh); lineMesh.geometry.dispose(); }
    if (markerGroup) { scene.remove(markerGroup); markerGroup = null; }
    const map = new Map(st.map((x) => [x.name, x]));
    const pts: number[] = [];
    const seen = new Set<string>();
    for (const leg of ls) {
      const a = map.get(leg.fromStation);
      const b = map.get(leg.toStation);
      if (!a || !b) continue;
      pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    lineMesh = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 }));
    scene.add(lineMesh);

    // 站点小球（仅抽样，避免 300 个球的开销）
    markerGroup = new THREE.Group();
    const sphGeo = new THREE.SphereGeometry(0.22, 8, 8);
    const sphMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
    st.forEach((s, i) => {
      if (i % 5 !== 0) return;
      const m = new THREE.Mesh(sphGeo, sphMat);
      m.position.set(s.x, s.y, s.z);
      markerGroup!.add(m);
    });
    scene.add(markerGroup);
  }

  if (geometry) buildTunnel(geometry);
  if (stations.length) buildCenterline(stations, legs);

  // FPV 键盘移动
  const keys: Record<string, boolean> = {};
  const onKeyDown = (e: KeyboardEvent): void => { keys[e.code] = true; };
  const onKeyUp = (e: KeyboardEvent): void => { keys[e.code] = false; };
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);

  const clock = new THREE.Clock();
  let raf = 0;
  const animate = (): void => {
    raf = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    if (fpv) {
      const speed = keys.ShiftLeft || keys.ShiftRight ? 9 : 4;
      const forward = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
      const strafe = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
      pointer.moveForward(forward * speed * dt);
      pointer.moveRight(strafe * speed * dt);
      flashlight.position.copy(camera.position);
      flashlight.target.position.copy(camera.position).add(
        new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).multiplyScalar(6),
      );
    } else {
      orbit.update();
    }
    renderer.render(scene, camera);
  };
  animate();

  const onResize = (): void => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
  };
  const resizeObs = new ResizeObserver(onResize);
  resizeObs.observe(container);

  // 进入 FPV 时把相机放到入口站
  function enterFpv(): void {
    fpv = true;
    orbit.enabled = false;
    flashlight.visible = true;
    const entry = stations[0];
    if (entry) camera.position.set(entry.x, entry.y, entry.z);
    pointer.lock();
  }
  function exitFpv(): void {
    fpv = false;
    orbit.enabled = true;
    flashlight.visible = false;
    if (pointer.isLocked) pointer.unlock();
  }
  renderer.domElement.addEventListener('click', () => { if (fpv && !pointer.isLocked) pointer.lock(); });

  return {
    dispose: () => {
      cancelAnimationFrame(raf);
      resizeObs.disconnect();
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      renderer.dispose();
      renderer.domElement.remove();
    },
    setFpv: (on) => (on ? enterFpv() : exitFpv()),
    isFpv: () => fpv,
    rebuild: (g, st, ls) => {
      buildTunnel(g);
      buildCenterline(st, ls);
    },
  };
}
