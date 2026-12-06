// 闭合环自动平差（观测方程模型）
// 未知参数：各测站坐标 P_i=(x,y,z)，每个连通分量固定最浅站消除平移自由度
// 观测：
//   ① 每条导线给出带权 3D 向量约束  P_b - P_a = v_i
//   ② 深度表读数给出独立 z 观测      P_i.z = depth_i（即使在生成树上的粗差也会在深度残差暴露）
// 稳健估计：Huber 权迭代，标准化残差 > 2.5 的段标红
// 求解：加权拉普拉斯稀疏正定方程，手写共轭梯度（CG）三分量同时解
import { angleDiff, norm360, sub } from './vector';
import { buildGraph } from './graph';
import { inverseObservation, legVector } from './survey';
import type {
  AdjustedLeg,
  AdjustmentResult,
  LoopReport,
  StationCoord,
  SurveyLeg,
  Vec3,
} from './types';

const SIGMA_L0 = 0.01;
const SIGMA_LK = 0.004;
const SIGMA_AZ = (1.2 * Math.PI) / 180;
const SIGMA_INC = (1.0 * Math.PI) / 180;
const SIGMA_DEPTH = 0.35;        // 深度表先验 σ（m），与合成数据噪声匹配
const HUBER_K = 2.0;
const FLAG_THRESHOLD = 2.5;
const MAX_ITER = 5;
const CG_TOL = 1e-12;
const CG_MAX_ITER = 2000;

interface ObsRow {
  leg: SurveyLeg;
  ai: number;
  bi: number;
  v: Vec3;
  sigma: Vec3;
  w: Vec3;
  depthSigma: number;
  weightFactor: number;
  normalized: number;
}

function obsSigma(leg: SurveyLeg): Vec3 {
  const L = leg.length;
  const az = (leg.azimuth * Math.PI) / 180;
  const inc = (leg.inclination * Math.PI) / 180;
  const sL = SIGMA_L0 + SIGMA_LK * L;
  const sAng = L * Math.cos(inc) * SIGMA_AZ;
  const sInc = L * SIGMA_INC;
  const sX = Math.abs(Math.sin(az)) * sL + Math.abs(Math.cos(az)) * sAng + sInc * 0.5;
  const sY = Math.abs(Math.cos(az)) * sL + Math.abs(Math.sin(az)) * sAng + sInc * 0.5;
  const sZ = sL + sInc;
  return { x: Math.max(sX, 1e-4), y: Math.max(sY, 1e-4), z: Math.max(sZ, 1e-4) };
}

/** 深度观测：每站取关联深度读数的中位数（抗粗差） */
function stationDepthObservations(legs: SurveyLeg[], n: number, graph: ReturnType<typeof buildGraph>): (number | null)[] {
  const readings: number[][] = Array.from({ length: n }, () => []);
  for (const leg of legs) {
    readings[graph.index.get(leg.fromStation)!].push(leg.depthFrom);
    readings[graph.index.get(leg.toStation)!].push(leg.depthTo);
  }
  return readings.map((arr) => {
    if (!arr.length) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  });
}

function conjugateGradient(
  n: number,
  rows: ObsRow[],
  fixed: Set<number>,
  fixedZ: Map<number, number>,
  depthObs: (number | null)[],
  depthWeight: Float64Array,
  b: { x: Float64Array; y: Float64Array; z: Float64Array },
): Vec3[] {
  const diagX = new Float64Array(n);
  const diagY = new Float64Array(n);
  const diagZ = new Float64Array(n);
  for (const r of rows) {
    diagX[r.ai] += r.w.x; diagX[r.bi] += r.w.x;
    diagY[r.ai] += r.w.y; diagY[r.bi] += r.w.y;
    diagZ[r.ai] += r.w.z; diagZ[r.bi] += r.w.z;
  }
  for (let i = 0; i < n; i++) {
    if (depthObs[i] !== null) diagZ[i] += depthWeight[i];
  }
  // 固定站只钉 x/y 消除水平平移；z 自由度由深度观测网约束（含根站自身）
  for (const f of fixed) { diagX[f] = 1; diagY[f] = 1; }

  const matVec = (q: Float64Array, comp: 'x' | 'y' | 'z'): Float64Array => {
    const out = new Float64Array(n);
    const d = comp === 'x' ? diagX : comp === 'y' ? diagY : diagZ;
    for (let i = 0; i < n; i++) out[i] = d[i] * q[i];
    for (const r of rows) {
      const w = r.w[comp];
      out[r.ai] -= w * q[r.bi];
      out[r.bi] -= w * q[r.ai];
    }
    if (comp !== 'z') for (const f of fixed) out[f] = q[f];
    return out;
  };

  const solve = (rhs: Float64Array, comp: 'x' | 'y' | 'z'): Float64Array => {
    const x = new Float64Array(n);
    let r = Float64Array.from(rhs);
    if (comp !== 'z') for (const f of fixed) r[f] = 0;
    let p = Float64Array.from(r);
    const rr0 = Math.max(r.reduce((s, v) => s + v * v, 0), 1e-30);
    let rr = rr0;
    for (let it = 0; it < CG_MAX_ITER; it++) {
      if (rr / rr0 < CG_TOL && it > 8) break;
      const Ap = matVec(p, comp);
      let pAp = 0;
      for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
      if (pAp < 1e-18) break;
      const alpha = rr / pAp;
      for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; }
      const rrNew = r.reduce((s, v) => s + v * v, 0);
      const beta = rrNew / rr;
      const pNew = new Float64Array(n);
      for (let i = 0; i < n; i++) pNew[i] = r[i] + beta * p[i];
      p = pNew;
      rr = rrNew;
    }
    return x;
  };

  const xs = solve(b.x, 'x');
  const ys = solve(b.y, 'y');
  const zs = solve(b.z, 'z');
  // 固定点：仅水平坐标钉原点，深度由深度观测决定
  for (const f of fixed) {
    xs[f] = 0; ys[f] = 0;
  }
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) out.push({ x: xs[i], y: ys[i], z: zs[i] });
  return out;
}

export function adjustNetwork(legs: SurveyLeg[], caveId: string): AdjustmentResult {
  const graph = buildGraph(legs);
  const n = graph.stations.length;

  const rows: ObsRow[] = legs.map((leg) => {
    const ai = graph.index.get(leg.fromStation)!;
    const bi = graph.index.get(leg.toStation)!;
    const sigma = obsSigma(leg);
    return {
      leg, ai, bi,
      v: legVector(leg.length, leg.azimuth, leg.inclination),
      sigma,
      w: { x: 1 / sigma.x ** 2, y: 1 / sigma.y ** 2, z: 1 / sigma.z ** 2 },
      depthSigma: SIGMA_DEPTH,
      weightFactor: 1,
      normalized: 0,
    };
  });

  // 固定每个连通分量最浅站
  const fixed = new Set<number>();
  const fixedZ = new Map<number, number>();
  const depthObs = stationDepthObservations(legs, n, graph);
  for (const comp of graph.components) {
    let rootIdx = comp[0];
    let rootVal = Infinity;
    for (const si of comp) {
      const d = depthObs[si];
      if (d !== null && d < rootVal) { rootVal = d; rootIdx = si; }
    }
    fixed.add(rootIdx);
    fixedZ.set(rootIdx, isFinite(rootVal) ? rootVal : 0);
  }
  const depthWeight = new Float64Array(n);
  for (let i = 0; i < n; i++) depthWeight[i] = 1 / SIGMA_DEPTH ** 2;

  let coords: Vec3[] = [];
  let iterations = 0;
  for (let iter = 0; iter < MAX_ITER; iter++) {
    iterations = iter + 1;
    const bx = new Float64Array(n);
    const by = new Float64Array(n);
    const bz = new Float64Array(n);
    for (const r of rows) {
      bx[r.ai] -= r.w.x * r.v.x; bx[r.bi] += r.w.x * r.v.x;
      by[r.ai] -= r.w.y * r.v.y; by[r.bi] += r.w.y * r.v.y;
      bz[r.ai] -= r.w.z * r.v.z; bz[r.bi] += r.w.z * r.v.z;
    }
    // 深度观测 RHS（根站同样参与，仪表零偏由整网深度网共同吸收）
    for (let i = 0; i < n; i++) {
      if (depthObs[i] !== null) bz[i] += depthWeight[i] * depthObs[i]!;
    }
    coords = conjugateGradient(n, rows, fixed, fixedZ, depthObs, depthWeight, { x: bx, y: by, z: bz });

    // 残差：向量残差 + 深度残差联合标准化
    let maxNorm = 0;
    for (const r of rows) {
      const delta = sub(coords[r.bi], coords[r.ai]);
      const e = sub(delta, r.v);
      const nx = e.x / r.sigma.x;
      const ny = e.y / r.sigma.y;
      const nzV = e.z / r.sigma.z;
      // 两端深度残差（该段观测对深度表的偏离）
      // 固定站坐标被钉死，其深度残差不参与该段的标准化（否则恒为假阳性）
      const dzA = !fixed.has(r.ai) && depthObs[r.ai] !== null ? (coords[r.ai].z - depthObs[r.ai]!) / SIGMA_DEPTH : 0;
      const dzB = !fixed.has(r.bi) && depthObs[r.bi] !== null ? (coords[r.bi].z - depthObs[r.bi]!) / SIGMA_DEPTH : 0;
      // 取各分量标准化残差的最大值：单方向粗差（如方位错 10°）不会被其他分量稀释
      const norm = Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nzV), Math.abs(dzA), Math.abs(dzB));
      r.normalized = norm;
      maxNorm = Math.max(maxNorm, norm);
      const factor = norm <= HUBER_K ? 1 : HUBER_K / norm;
      r.weightFactor = factor;
      r.w = {
        x: factor / r.sigma.x ** 2,
        y: factor / r.sigma.y ** 2,
        z: factor / r.sigma.z ** 2,
      };
    }
    if (maxNorm < 0.25 && iter >= 1) break;
  }

  const adjustedLegs: AdjustedLeg[] = rows.map((r) => {
    const delta = sub(coords[r.bi], coords[r.ai]);
    const inv = inverseObservation(delta);
    return {
      legId: r.leg.id,
      batchId: r.leg.batchId,
      fromStation: r.leg.fromStation,
      toStation: r.leg.toStation,
      rawLength: r.leg.length,
      rawAzimuth: r.leg.azimuth,
      rawInclination: r.leg.inclination,
      adjLength: inv.length,
      adjAzimuth: norm360(inv.azimuth),
      adjInclination: inv.inclination,
      dLength: inv.length - r.leg.length,
      dAzimuth: angleDiff(inv.azimuth, r.leg.azimuth),
      dInclination: inv.inclination - r.leg.inclination,
      normalizedResidual: r.normalized,
      weightFactor: r.weightFactor,
      flagged: r.normalized > FLAG_THRESHOLD,
    };
  });

  // 环线报告
  const loops: LoopReport[] = graph.cycles.map((cyc) => {
    let raw = { x: 0, y: 0, z: 0 };
    let adj = { x: 0, y: 0, z: 0 };
    let loopLen = 0;
    cyc.edges.forEach((edgeIdx, k) => {
      const sign = cyc.pathSigns[k];
      const leg = legs[edgeIdx];
      const v = legVector(leg.length, leg.azimuth, leg.inclination);
      raw = { x: raw.x + sign * v.x, y: raw.y + sign * v.y, z: raw.z + sign * v.z };
      const a = coords[graph.index.get(leg.fromStation)!];
      const b = coords[graph.index.get(leg.toStation)!];
      const d = sub(b, a);
      adj = { x: adj.x + sign * d.x, y: adj.y + sign * d.y, z: adj.z + sign * d.z };
      loopLen += leg.length;
    });
    const rawMag = Math.sqrt(raw.x ** 2 + raw.y ** 2 + raw.z ** 2);
    const adjMag = Math.sqrt(adj.x ** 2 + adj.y ** 2 + adj.z ** 2);
    return {
      stationPath: cyc.stations,
      rawMisclosure: raw,
      rawMisclosureMagnitude: rawMag,
      loopLength: loopLen,
      ratio: rawMag > 0 ? loopLen / rawMag : Infinity,
      adjustedMisclosure: adjMag,
    };
  });

  const finiteRatios = loops.map((l) => l.ratio).filter(isFinite);
  const worstRatio = finiteRatios.length ? Math.min(...finiteRatios) : 0;
  const stations: StationCoord[] = graph.stations.map((name, i) => ({
    name, x: coords[i].x, y: coords[i].y, z: coords[i].z,
  }));

  return {
    caveId,
    stations,
    legs: adjustedLegs,
    loops,
    worstRatio,
    iterations,
    computedAt: Date.now(),
  };
}
