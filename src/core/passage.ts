// 三维通道重建(纯函数,无 DOM/three 依赖,可在 Web Worker 与 Node 中运行)
// 思路:
//  1. 以入口测站为根做 DFS,把测站图分解为"主干 + 侧支"折线,避免环处重复生成
//  2. 每条折线沿切向做平行传输帧(parallel transport frame),无扭折
//  3. 每站按 LRUD 构造椭圆断面环,半径沿段插值,加固定种子的细微粗糙感
//  4. 全部折线写入同一份平摊缓冲,主线程零拷贝(Transferable)上传 GPU
import type { LRUD, PassageGeometry, Shot } from '../types';
import { buildGraph, otherEnd } from './graph';

export const RADIAL_SEGMENTS = 14;

export interface StationPoint {
  name: string;
  x: number;
  y: number;
  z: number;
  lrud: LRUD;
}

function hash01(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

interface Polyline {
  points: StationPoint[];
}

/** DFS 分解:每条边只走一次,产生覆盖全图的折线集合 */
function decompose(root: string, graph: ReturnType<typeof buildGraph>, pointOf: Map<string, StationPoint>): Polyline[] {
  const usedEdges = new Set<number>();
  const lines: Polyline[] = [];

  // 沿一条边开启新折线;调用方负责该边尚未使用
  const walk = (start: string, incoming: number | null): Polyline => {
    const points: StationPoint[] = [pointOf.get(start)!];
    let cur = start;
    let inEdge = incoming;
    if (inEdge !== null) usedEdges.add(inEdge);
    for (;;) {
      const candidates = (graph.adjacency.get(cur) ?? []).filter((ei) => ei !== inEdge && !usedEdges.has(ei));
      if (candidates.length === 0) break;
      const ei = candidates[0];
      usedEdges.add(ei);
      const next = otherEnd(graph.edges[ei], cur);
      points.push(pointOf.get(next)!);
      // 其余候选边各自派生为侧支折线(不在此预标记,交给递归 walk 标记)
      for (const side of candidates.slice(1)) {
        lines.push(walk(cur, side));
      }
      inEdge = ei;
      cur = next;
    }
    return { points };
  };

  lines.push(walk(root, null));
  // 保险:未连通的残片
  for (let ei = 0; ei < graph.edges.length; ei++) {
    if (!usedEdges.has(ei)) {
      const e = graph.edges[ei];
      lines.push(walk(e.a, ei));
    }
  }
  return lines;
}

export interface BuildOptions {
  roughness?: number; // 0..1,断面随机起伏幅度
}

/**
 * 生成通道网格。
 * @param shots  原始导线(提供图结构与每段 LRUD)
 * @param coords 平差后的测站坐标
 */
export function buildPassageGeometry(
  shots: Shot[],
  coords: Map<string, StationPoint>,
  opts: BuildOptions = {},
): PassageGeometry {
  const perf = typeof self !== 'undefined'
    ? (self as unknown as { performance: Performance }).performance
    : (typeof performance !== 'undefined' ? performance : undefined);
  const started = perf?.now?.() ?? Date.now();
  const roughness = opts.roughness ?? 0.08;
  const graph = buildGraph(shots);
  const root = graph.stations[0];
  const lines = decompose(root, graph, coords);

  // 预估缓冲大小(上限),最后裁切
  const totalRings = lines.reduce((s, l) => s + l.points.length, 0);
  const maxVerts = totalRings * RADIAL_SEGMENTS;
  const positions = new Float32Array(maxVerts * 3);
  const normals = new Float32Array(maxVerts * 3);
  const uvs = new Float32Array(maxVerts * 2);
  const colors = new Float32Array(maxVerts * 3);
  const indices = new Uint32Array((totalRings - lines.length) * RADIAL_SEGMENTS * 6);
  const ringStarts: number[] = [];

  let vCursor = 0;
  let iCursor = 0;
  const R = RADIAL_SEGMENTS;

  for (const line of lines) {
    const pts = line.points;
    if (pts.length < 2) continue;

    // 平行传输帧
    const tangents: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b.x - a.x;
      let ty = b.y - a.y;
      let tz = b.z - a.z;
      const len = Math.hypot(tx, ty, tz) || 1;
      tangents.push({ x: tx / len, y: ty / len, z: tz / len });
    }

    // 初始法线:水平面内垂直于首切向;副法线 = 切向 × 法线
    let n = { x: -tangents[0].y, y: tangents[0].x, z: 0 };
    const nl = Math.hypot(n.x, n.y, n.z) || 1;
    n = { x: n.x / nl, y: n.y / nl, z: n.z / nl };
    let bino = {
      x: tangents[0].y * n.z - tangents[0].z * n.y,
      y: tangents[0].z * n.x - tangents[0].x * n.z,
      z: tangents[0].x * n.y - tangents[0].y * n.x,
    };

    for (let i = 0; i < pts.length; i++) {
      if (i > 0) {
        // 将上一帧的法线投影到新切向的法平面,保持最小旋转
        const t0 = tangents[i - 1];
        const t1 = tangents[i];
        const dot = t0.x * t1.x + t0.y * t1.y + t0.z * t1.z;
        const axis = {
          x: t0.y * t1.z - t0.z * t1.y,
          y: t0.z * t1.x - t0.x * t1.z,
          z: t0.x * t1.y - t0.y * t1.x,
        };
        const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        // Rodrigues 旋转 n
        const axDotN = axis.x * n.x + axis.y * n.y + axis.z * n.z;
        const rot = (v: { x: number; y: number; z: number }) => ({
          x: v.x * ca + (axis.y * v.z - axis.z * v.y) * sa + axis.x * axDotN * (1 - ca),
          y: v.y * ca + (axis.z * v.x - axis.x * v.z) * sa + axis.y * axDotN * (1 - ca),
          z: v.z * ca + (axis.x * v.y - axis.y * v.x) * sa + axis.z * axDotN * (1 - ca),
        });
        n = rot(n);
        const nn = Math.hypot(n.x, n.y, n.z) || 1;
        n = { x: n.x / nn, y: n.y / nn, z: n.z / nn };
        bino = {
          x: t1.y * n.z - t1.z * n.y,
          y: t1.z * n.x - t1.x * n.z,
          z: t1.x * n.y - t1.y * n.x,
        };
      }

      const p = pts[i];
      // 当前断面 LRUD:段间取前后两站插值(中间环用本站)
      const lrud = p.lrud;
      ringStarts.push(vCursor);

      for (let k = 0; k < R; k++) {
        const theta = (k / R) * Math.PI * 2;
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        // 水平半径按左右宽,垂直半径按上下宽;theta=0 朝右(+n 方向)
        const horizR = c >= 0 ? lrud.right : lrud.left;
        const vertR = s >= 0 ? lrud.down : lrud.up;
        const noise = 1 + roughness * (hash01(`${p.name}_${k}`) - 0.5) * 2;
        const rh = horizR * noise;
        const rv = vertR * noise;

        // 顶点位置 = 中心 + n*(cos*rh) + bino*(sin*rv)
        const ox = n.x * (c * rh) + bino.x * (s * rv);
        const oy = n.y * (c * rh) + bino.y * (s * rv);
        const oz = n.z * (c * rh) + bino.z * (s * rv);

        const vi = vCursor + k;
        positions[vi * 3] = p.x + ox;
        positions[vi * 3 + 1] = p.y + oy;
        positions[vi * 3 + 2] = p.z + oz;

        // 近似法线(椭圆径向):归一化的 (n*c/rh + bino*s/rv)
        let nx = n.x * (c / Math.max(rh, 0.05)) + bino.x * (s / Math.max(rv, 0.05));
        let ny = n.y * (c / Math.max(rh, 0.05)) + bino.y * (s / Math.max(rv, 0.05));
        let nz = n.z * (c / Math.max(rh, 0.05)) + bino.z * (s / Math.max(rv, 0.05));
        const nlen = Math.hypot(nx, ny, nz) || 1;
        normals[vi * 3] = nx / nlen;
        normals[vi * 3 + 1] = ny / nlen;
        normals[vi * 3 + 2] = nz / nlen;

        uvs[vi * 2] = k / R;
        uvs[vi * 2 + 1] = i / Math.max(1, pts.length - 1);

        // 深度着色:浅蓝 -> 深蓝灰,直接烘焙进顶点色
        const depthT = Math.max(0, Math.min(1, p.z / 40));
        colors[vi * 3] = 0.35 - 0.22 * depthT;
        colors[vi * 3 + 1] = 0.55 - 0.28 * depthT;
        colors[vi * 3 + 2] = 0.62 - 0.2 * depthT;
      }
      vCursor += R;

      // 与上一环连面
      if (i > 0) {
        const prev = vCursor - 2 * R;
        const cur = vCursor - R;
        for (let k = 0; k < R; k++) {
          const k2 = (k + 1) % R;
          const a = prev + k;
          const b = prev + k2;
          const c = cur + k;
          const d = cur + k2;
          indices[iCursor++] = a;
          indices[iCursor++] = c;
          indices[iCursor++] = b;
          indices[iCursor++] = b;
          indices[iCursor++] = c;
          indices[iCursor++] = d;
        }
      }
    }
  }

  const ended = perf?.now?.() ?? Date.now();
  const result: PassageGeometry = {
    positions: positions.slice(0, vCursor * 3),
    normals: normals.slice(0, vCursor * 3),
    uvs: uvs.slice(0, vCursor * 2),
    colors: colors.slice(0, vCursor * 3),
    indices: indices.slice(0, iCursor),
    ringStarts,
    vertexCount: vCursor,
    triangleCount: iCursor / 3,
    elapsedMs: ended - started,
  };
  return result;
}

/** 把平差坐标 + 每段 LRUD 组装成重建输入点 */
export function toStationPoints(
  stations: { name: string; x: number; y: number; z: number }[],
  shots: Shot[],
): Map<string, StationPoint> {
  // 每站 LRUD 取所有以该站为 from 的导线均值,缺省 1m
  const acc = new Map<string, { sum: LRUD; n: number }>();
  for (const s of shots) {
    const cur = acc.get(s.from) ?? { sum: { left: 0, right: 0, up: 0, down: 0 }, n: 0 };
    cur.sum.left += s.lrud.left;
    cur.sum.right += s.lrud.right;
    cur.sum.up += s.lrud.up;
    cur.sum.down += s.lrud.down;
    cur.n += 1;
    acc.set(s.from, cur);
  }
  const points = new Map<string, StationPoint>();
  for (const st of stations) {
    const a = acc.get(st.name);
    points.set(st.name, {
      name: st.name,
      x: st.x,
      y: st.y,
      z: st.z,
      lrud: a
        ? { left: a.sum.left / a.n, right: a.sum.right / a.n, up: a.sum.up / a.n, down: a.sum.down / a.n }
        : { left: 1, right: 1, up: 1, down: 1 },
    });
  }
  return points;
}
