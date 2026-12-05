import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { getState } from '../store';
import { el, fmt, toast } from '../ui/dom';
import { toStationPoints } from '../core/passage';
import type { PassageGeometry, Shot } from '../types';
import type { Route } from '../router';
import type { BuildRequest, BuildResponse } from '../workers/passage.worker';

interface SceneBundle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  passageMesh: THREE.Mesh | null;
  stationMarkers: THREE.Points | null;
  centerLine: THREE.Line | null;
  flashlight: THREE.SpotLight;
  raf: number;
  disposed: boolean;
}

function buildThreeScene(canvas: HTMLCanvasElement): SceneBundle {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060d13);
  scene.fog = new THREE.FogExp2(0x060d13, 0.012);

  const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 500);
  camera.position.set(6, 6, 12);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxDistance = 200;

  const ambient = new THREE.AmbientLight(0x335566, 0.7);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xbfd8e6, 1.1);
  key.position.set(20, 40, 30);
  scene.add(key);

  // 水下手电:聚光绑定在相机上
  const flashlight = new THREE.SpotLight(0xcfefff, 90, 60, Math.PI / 7, 0.45, 1.4);
  flashlight.position.set(0, 0, 0);
  camera.add(flashlight);
  camera.add(flashlight.target);
  scene.add(camera);

  const bundle: SceneBundle = {
    renderer, scene, camera, controls,
    passageMesh: null, stationMarkers: null, centerLine: null,
    flashlight, raf: 0, disposed: false,
  };

  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  const loop = () => {
    if (bundle.disposed) return;
    controls.update();
    renderer.render(scene, camera);
    bundle.raf = requestAnimationFrame(loop);
  };
  loop();
  return bundle;
}

function geometryToBuffer(g: PassageGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(g.uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(g.colors, 3));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

export function renderPassagePage(container: HTMLElement, _route: Route): void {
  const state = getState();
  if (!state.currentCaveId || state.shots.length === 0) {
    container.replaceChildren(el('div', { class: 'empty' }, '请先选择包含导线数据的洞穴。'));
    return;
  }
  if (!state.adjustment) {
    container.replaceChildren(
      el('div', { class: 'empty' },
        el('div', { style: 'font-size:16px;margin-bottom:8px;' }, '还没有平差结果'),
        el('div', {}, '通道重建基于平差后坐标。请先到「导线」页执行闭合平差。')),
    );
    return;
  }

  let roughness = 0.08;
  let walkMode = false;
  let worker: Worker | null = null;
  let bundle: SceneBundle | null = null;
  let keyHandler: ((e: KeyboardEvent) => void) | null = null;

  const canvas = el('canvas', { style: 'width:100%;height:100%;display:block;' }) as HTMLCanvasElement;
  const hud = el('div', { class: 'hud' });
  const progress = el('div', { class: 'hud', style: 'top:auto;bottom:12px;display:none;' }, '重建中…');
  const setHud = (html: string) => { hud.innerHTML = html; };

  const btnRebuild = el('button', {}, '重新重建');
  const btnWire = el('button', { class: 'ghost' }, '中心线');
  const btnWalk = el('button', { class: 'ghost' }, '手电漫游:关');
  const btnFit = el('button', { class: 'ghost' }, '全景视角');
  const roughnessInput = el('input', { type: 'range', min: '0', max: '0.3', step: '0.01', value: String(roughness) }) as HTMLInputElement;

  const view = el('div', { class: 'view3d' },
    canvas,
    hud,
    progress,
    el('div', { class: 'view-controls' },
      btnRebuild,
      el('label', { class: 'field', style: 'color:#88a2b3;' }, '岩壁粗糙度', roughnessInput),
      btnWire,
      btnWalk,
      btnFit,
    ),
  );

  container.replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {},
        el('h2', {}, '三维通道重建'),
        el('div', { class: 'sub' }, '平差坐标 + 每站 LRUD 断面 → 平行传输帧椭圆环扫描,网格在 Web Worker 内生成并零拷贝回传')),
    ),
    view,
  );

  bundle = buildThreeScene(canvas);

  const addOverlays = (shots: Shot[]) => {
    if (!bundle) return;
    const adj = state.adjustment!;
    // 测站标记
    const pos = new Float32Array(adj.stations.length * 3);
    adj.stations.forEach((s, i) => {
      pos[i * 3] = s.x;
      pos[i * 3 + 1] = s.y;
      pos[i * 3 + 2] = s.z;
    });
    const ptsGeo = new THREE.BufferGeometry();
    ptsGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const markers = new THREE.Points(ptsGeo, new THREE.PointsMaterial({ color: 0xffd27a, size: 0.35, sizeAttenuation: true }));
    bundle.scene.add(markers);
    bundle.stationMarkers = markers;

    // 中心线
    const linePos: number[] = [];
    const byId = new Map(shots.map((s) => [s.id, s]));
    const coordOf = new Map(adj.stations.map((s) => [s.name, s]));
    for (const shot of shots) {
      const a = coordOf.get(shot.from);
      const b = coordOf.get(shot.to);
      if (!a || !b) continue;
      linePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
    const line = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x38b6c9, transparent: true, opacity: 0.55 }));
    line.visible = false;
    bundle.scene.add(line);
    bundle.centerLine = line;
    void byId;
  };

  const runBuild = () => {
    if (!bundle) return;
    progress.style.display = 'block';
    progress.textContent = 'Worker 重建中…';
    setHud('<b>重建进行中</b><br>Web Worker 正在生成断面环与三角面');

    worker?.terminate();
    worker = new Worker(new URL('../workers/passage.worker.ts', import.meta.url), { type: 'module' });
    const req: BuildRequest = {
      type: 'build',
      shots: state.shots,
      stations: state.adjustment!.stations,
      roughness,
    };
    const t0 = performance.now();
    worker.postMessage(req);
    worker.onmessage = (ev: MessageEvent<BuildResponse>) => {
      if (!bundle || bundle.disposed) return;
      const g = ev.data.geometry;
      if (bundle.passageMesh) {
        bundle.scene.remove(bundle.passageMesh);
        bundle.passageMesh.geometry.dispose();
        (bundle.passageMesh.material as THREE.Material).dispose();
      }
      const mesh = new THREE.Mesh(
        geometryToBuffer(g),
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.92,
          metalness: 0.05,
          side: THREE.DoubleSide,
          flatShading: false,
        }),
      );
      bundle.scene.add(mesh);
      bundle.passageMesh = mesh;
      if (!bundle.stationMarkers) addOverlays(state.shots);
      fitView();

      const total = performance.now() - t0;
      progress.style.display = 'none';
      setHud(
        `<b>重建完成</b><br>` +
        `顶点 ${g.vertexCount.toLocaleString()} · 三角面 ${g.triangleCount.toLocaleString()}<br>` +
        `Worker 计算 ${fmt(g.elapsedMs, 0)} ms · 含传输总计 ${fmt(total, 0)} ms<br>` +
        `粗糙度 ${fmt(roughness, 2)} · 深度色阶已烘焙到顶点色`,
      );
      toast(`300 段通道重建耗时 ${total.toFixed(0)} ms(目标 < 5000 ms)`, total < 5000 ? 'ok' : 'error');
      worker?.terminate();
      worker = null;
    };
    worker.onerror = () => {
      progress.style.display = 'none';
      toast('Worker 重建失败', 'error');
    };
  };

  const fitView = () => {
    if (!bundle?.passageMesh) return;
    const box = new THREE.Box3().setFromObject(bundle.passageMesh);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    bundle.controls.target.copy(center);
    bundle.camera.position.copy(center).add(new THREE.Vector3(size * 0.35, size * 0.45, size * 0.6));
    bundle.controls.update();
  };

  // ---- 手电漫游:WASD + 鼠标拖拽朝向,聚光灯跟随相机 --------------------
  const keys = new Set<string>();
  const enterWalk = () => {
    if (!bundle) return;
    walkMode = true;
    btnWalk.textContent = '手电漫游:开(ESC 退出)';
    bundle.controls.enabled = false;
    bundle.flashlight.angle = Math.PI / 8;
    toast('WASD 移动 · 鼠标拖动转向 · 上下箭头升降 · ESC 退出', 'info');
  };
  const exitWalk = () => {
    if (!bundle) return;
    walkMode = false;
    btnWalk.textContent = '手电漫游:关';
    bundle.controls.enabled = true;
    keys.clear();
  };

  keyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') exitWalk();
    if (!walkMode || !bundle) return;
    keys.add(e.key.toLowerCase());
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown'].includes(e.key.toLowerCase())) e.preventDefault();
  };
  const keyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
  window.addEventListener('keydown', keyHandler);
  window.addEventListener('keyup', keyUp);

  let yaw = 0;
  let pitch = 0;
  let dragging = false;
  canvas.addEventListener('pointerdown', () => {
    if (walkMode) dragging = true;
  });
  window.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('pointermove', (e) => {
    if (!walkMode || !dragging || !bundle) return;
    yaw -= e.movementX * 0.003;
    pitch = Math.max(-1.4, Math.min(1.4, pitch - e.movementY * 0.003));
    const dir = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    );
    bundle.camera.lookAt(bundle.camera.position.clone().add(dir));
  });

  const walkTick = () => {
    if (!bundle) return;
    if (walkMode) {
      const speed = keys.has('shift') ? 6 : 2.4;
      const forward = new THREE.Vector3();
      bundle.camera.getWorldDirection(forward);
      const right = new THREE.Vector3().crossVectors(forward, bundle.camera.up).normalize();
      const move = new THREE.Vector3();
      if (keys.has('w')) move.add(forward);
      if (keys.has('s')) move.sub(forward);
      if (keys.has('d')) move.add(right);
      if (keys.has('a')) move.sub(right);
      if (keys.has('arrowup')) move.y += 1;
      if (keys.has('arrowdown')) move.y -= 1;
      if (move.lengthSq() > 0) bundle.camera.position.add(move.normalize().multiplyScalar(speed * 0.05));
    }
    requestAnimationFrame(walkTick);
  };
  walkTick();

  btnRebuild.onclick = runBuild;
  btnFit.onclick = fitView;
  btnWalk.onclick = () => (walkMode ? exitWalk() : enterWalk());
  btnWire.onclick = () => {
    if (!bundle?.centerLine) return;
    bundle.centerLine.visible = !bundle.centerLine.visible;
    btnWire.textContent = bundle.centerLine.visible ? '隐藏中心线' : '中心线';
  };
  roughnessInput.addEventListener('input', () => {
    roughness = Number(roughnessInput.value);
  });
  roughnessInput.addEventListener('change', runBuild);

  // 页面清理
  const observer = new MutationObserver(() => {
    if (!document.body.contains(container) && bundle) {
      bundle.disposed = true;
      cancelAnimationFrame(bundle.raf);
      worker?.terminate();
      window.removeEventListener('keydown', keyHandler!);
      window.removeEventListener('keyup', keyUp);
      bundle.renderer.dispose();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // 首次自动重建
  runBuild();
  void toStationPoints;
}
