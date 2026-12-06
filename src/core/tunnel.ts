// 三维通道建模（纯数值、无 DOM 依赖，可在 Worker 运行）
// 每个测站一个八边形截面（左右上下不对称），旋转最小标架（RMF）沿导线传播
import { normalize, sub, v3 } from './vector';
import type { StationCoord, SurveyLeg, TunnelGeometry, Vec3 } from './types';

interface RingData {
  center: Vec3;
  tangent: Vec3;
  normal: Vec3; // 截面"水平"方向
  binormal: Vec3; // 截面"竖直"方向
  lrud: { l: number; r: number; u: number; d: number };
}

const RING_POINTS = 8;

function stationLrud(legs: SurveyLeg[], station: string) {
  // 多条导线交汇时取平均，并做下限保护
  let l = 0, r = 0, u = 0, d = 0, c = 0;
  for (const leg of legs) {
    if (leg.fromStation === station || leg.toStation === station) {
      l += leg.left; r += leg.right; u += leg.up; d += leg.down; c++;
    }
  }
  const floor = 0.15;
  return {
    l: Math.max(c ? l / c : floor, floor),
    r: Math.max(c ? r / c : floor, floor),
    u: Math.max(c ? u / c : floor, floor),
    d: Math.max(c ? d / c : floor, floor),
  };
}

export function buildTunnelGeometry(
  stations: StationCoord[],
  legs: SurveyLeg[],
): TunnelGeometry {
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const coordMap = new Map(stations.map((s) => [s.name, s]));
  const idx = new Map(stations.map((s, i) => [s.name, i]));

  // 邻接（无向，带方向）
  const adj = new Map<string, { other: string; dir: 1 | -1 }[]>();
  for (const leg of legs) {
    if (!adj.has(leg.fromStation)) adj.set(leg.fromStation, []);
    if (!adj.has(leg.toStation)) adj.set(leg.toStation, []);
    adj.get(leg.fromStation)!.push({ other: leg.toStation, dir: 1 });
    adj.get(leg.toStation)!.push({ other: leg.fromStation, dir: -1 });
  }

  // BFS 序，保证 RMF 从入口向外传播
  const order: number[] = [];
  const seen = new Set<number>();
  const root = stations[0] ? idx.get(stations[0].name)! : 0;
  const queue = [root];
  seen.add(root);
  while (queue.length) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const e of adj.get(stations[cur].name) ?? []) {
      const oi = idx.get(e.other)!;
      if (!seen.has(oi)) { seen.add(oi); queue.push(oi); }
    }
  }
  // 孤立站保护
  stations.forEach((_, i) => { if (!seen.has(i)) order.push(i); seen.add(i); });

  // 每站切线：入边/出边向量平均
  const tangents = new Map<string, Vec3>();
  for (const s of stations) {
    const acc = v3();
    let c = 0;
    for (const e of adj.get(s.name) ?? []) {
      const o = coordMap.get(e.other)!;
      const d = sub(o, s);
      acc.x += e.dir === 1 ? d.x : -d.x;
      acc.y += e.dir === 1 ? d.y : -d.y;
      acc.z += e.dir === 1 ? d.z : -d.z;
      c++;
    }
    tangents.set(s.name, c ? normalize(acc) : { x: 1, y: 0, z: 0 });
  }

  // RMF 传播
  const rings = new Map<string, RingData>();
  const upRef: Vec3 = { x: 0, y: 0, z: -1 }; // 世界"向上"（z 向上为负深度方向）
  for (const si of order) {
    const s = stations[si];
    const tangent = tangents.get(s.name)!;
    let normal: Vec3;
    let binormal: Vec3;
    if (rings.size === 0) {
      // 初始标架：世界 up 与切线叉乘得截面水平轴
      normal = normalize(crossSafe(upRef, tangent));
      if (normal.x === 0 && normal.y === 0 && normal.z === 0) normal = { x: 1, y: 0, z: 0 };
      binormal = normalize(crossSafe(tangent, normal));
    } else {
      // 找一个已建环的邻居做平行搬运
      const parent = (adj.get(s.name) ?? []).find((e) => rings.has(e.other));
      const prev = parent ? rings.get(parent.other)! : rings.get(stations[order[0]].name)!;
      normal = parallelTransport(prev.normal, prev.tangent, tangent);
      binormal = normalize(crossSafe(tangent, normal));
      normal = normalize(crossSafe(binormal, tangent)); // 重新正交化
    }
    rings.set(s.name, {
      center: { x: s.x, y: s.y, z: s.z },
      tangent, normal, binormal,
      lrud: stationLrud(legs, s.name),
    });
  }

  // 顶点缓冲：每站 8 顶点
  const vertexCount = stations.length * RING_POINTS;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const depths = new Float32Array(vertexCount);
  const stationRefs = new Uint16Array(vertexCount);

  // 八边形角度（截面平面内，从 normal 轴起），顺序保证外法线朝外
  for (const s of stations) {
    const ring = rings.get(s.name)!;
    const base = idx.get(s.name)! * RING_POINTS;
    const { l, r, u, d } = ring.lrud;
    // 8 个控制点：右、右上、上、左上、左、左下、下、右下
    const controls: [number, number][] = [
      [r, 0], [r * 0.707, -u * 0.707], [0, -u], [-l * 0.707, -u * 0.707],
      [-l, 0], [-l * 0.707, d * 0.707], [0, d], [r * 0.707, d * 0.707],
    ];
    for (let k = 0; k < RING_POINTS; k++) {
      const [hn, vb] = controls[k];
      const vi = base + k;
      const px = ring.center.x + ring.normal.x * hn + ring.binormal.x * vb;
      const py = ring.center.y + ring.normal.y * hn + ring.binormal.y * vb;
      const pz = ring.center.z + ring.normal.z * hn + ring.binormal.z * vb;
      positions[vi * 3] = px;
      positions[vi * 3 + 1] = py;
      positions[vi * 3 + 2] = pz;
      // 截面外法线方向（先占位，后面由面累加平滑）
      const nn = normalize({
        x: ring.normal.x * (hn >= 0 ? 1 : -1) + ring.binormal.x * (vb >= 0 ? 1 : -1) * 0.6,
        y: ring.normal.y * (hn >= 0 ? 1 : -1) + ring.binormal.y * (vb >= 0 ? 1 : -1) * 0.6,
        z: ring.normal.z * (hn >= 0 ? 1 : -1) + ring.binormal.z * (vb >= 0 ? 1 : -1) * 0.6,
      });
      normals[vi * 3] = nn.x;
      normals[vi * 3 + 1] = nn.y;
      normals[vi * 3 + 2] = nn.z;
      depths[vi] = s.z;
      stationRefs[vi] = idx.get(s.name)!;
    }
  }

  // 索引：每段导线两环之间 8 个四边形
  const indices: number[] = [];
  const edgeSeen = new Set<string>();
  for (const leg of legs) {
    const ai = idx.get(leg.fromStation);
    const bi = idx.get(leg.toStation);
    if (ai === undefined || bi === undefined) continue;
    const key = ai < bi ? `${ai}-${bi}` : `${bi}-${ai}`;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    for (let k = 0; k < RING_POINTS; k++) {
      const k2 = (k + 1) % RING_POINTS;
      const a0 = ai * RING_POINTS + k;
      const a1 = ai * RING_POINTS + k2;
      const b0 = bi * RING_POINTS + k;
      const b1 = bi * RING_POINTS + k2;
      indices.push(a0, b0, a1, a1, b0, b1);
    }
  }
  // 端点封口（度为 1 的站）：以环上 0 号点为扇心的退化三角形扇，避免额外扩容顶点
  for (const s of stations) {
    const edges = adj.get(s.name) ?? [];
    if (edges.length !== 1) continue;
    const si = idx.get(s.name)!;
    const fan = si * RING_POINTS;
    for (let k = 1; k < RING_POINTS - 1; k++) {
      indices.push(fan, fan + k, fan + k + 1);
    }
  }

  const buildMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return {
    positions,
    normals,
    indices: Uint32Array.from(indices),
    depths,
    stationRefs,
    vertexCount,
    indexCount: indices.length,
    buildMs,
  };
}

function crossSafe(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/** RMF 平行搬运：把旧 normal 从旧切线旋转到新切线 */
function parallelTransport(oldNormal: Vec3, oldTangent: Vec3, newTangent: Vec3): Vec3 {
  const axis = crossSafe(oldTangent, newTangent);
  const axisLen = Math.sqrt(axis.x ** 2 + axis.y ** 2 + axis.z ** 2);
  if (axisLen < 1e-9) return oldNormal;
  const angle = Math.acos(Math.max(-1, Math.min(1, oldTangent.x * newTangent.x + oldTangent.y * newTangent.y + oldTangent.z * newTangent.z)));
  const ax = normalize(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dotNO = oldNormal.x * ax.x + oldNormal.y * ax.y + oldNormal.z * ax.z;
  // Rodrigues 旋转
  return normalize({
    x: oldNormal.x * c + crossSafe(ax, oldNormal).x * s + ax.x * dotNO * (1 - c),
    y: oldNormal.y * c + crossSafe(ax, oldNormal).y * s + ax.y * dotNO * (1 - c),
    z: oldNormal.z * c + crossSafe(ax, oldNormal).z * s + ax.z * dotNO * (1 - c),
  });
}
