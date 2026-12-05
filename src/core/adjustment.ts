// 闭合导线加权最小二乘平差(三维,极坐标观测模型)
//
// 观测模型(每段导线 3 个观测 + 测站深度观测):
//   斜距 L、方位角 A、倾角 C,均为测站坐标的非线性函数
//   深度表读数 z 直接约束测站 z 坐标
// 基准(最小约束,只消秩亏、不引入变形):
//   首测站 x/y 固定、首段方位与倾角固定(强权重软约束)
// 求解:高斯-牛顿线性化 + 矩阵无关预条件共轭梯度(PCG),避免稠密矩阵 O(n^2) 内存
import type { AdjustedStation, AdjustmentResult, LoopMisclosure, Shot, ShotAdjustment } from '../types';
import { DEG, angleDelta, clinoFromDepths, normAzimuth, shotVector, toRad, vecAdd, type Vec3 } from './geometry';
import { buildGraph, findFundamentalLoops, otherEnd } from './graph';

// ---- 观测精度模型(标准差)-------------------------------------------------
const SIGMA_LENGTH = 0.15;        // m,卷尺/潜水线轮
const SIGMA_AZIMUTH = 2.0 * DEG; // rad,水下罗盘
const SIGMA_CLINO = 1.5 * DEG;   // rad,由深度反算的倾角
const SIGMA_DEPTH = 0.3;         // m,深度表
const SIGMA_DATUM = 1e-4;        // 基准约束视为超高精度观测
const OUTLIER_T = 3.0;           // 标准化残差阈值
const GN_ITERATIONS = 3;
const PCG_MAX_ITER = 600;
const PCG_TOL = 1e-11;

interface JacRow {
  /** (参数下标, 导数) 对;角度观测的导数单位为 rad^-1 体系 */
  cols: number[];
  vals: number[];
  /** 观测权重 = 1/sigma^2 */
  w: number;
  /** 残差(观测 - 计算),角度为 rad */
  residual: number;
  kind: 'L' | 'A' | 'C' | 'Z' | 'D';
  shotId?: string;
}

function polarFuncs(p: Vec3, q: Vec3) {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const dz = q.z - p.z;
  const horiz = Math.hypot(dx, dy);
  const L = Math.hypot(horiz, dz);
  const safeL = Math.max(L, 1e-9);
  const safeH = Math.max(horiz, 1e-9);
  const A = Math.atan2(dx, dy); // 自北顺时针
  const C = Math.asin(Math.max(-1, Math.min(1, dz / safeL)));
  return { dx, dy, dz, horiz, L, A, C, safeL, safeH };
}

/** 单段的三个极坐标观测残差行与雅可比 */
function shotRows(
  shot: Shot,
  p: Vec3,
  q: Vec3,
  iP: number,
  iQ: number,
): JacRow[] {
  const f = polarFuncs(p, q);
  const clinoObs = clinoFromDepths(shot.length, shot.depthFrom, shot.depthTo);
  const { dx, dy, dz, L, A, C, safeL, safeH } = f;

  // 斜距: dL/dp = -(q-p)/L
  const lenRow: JacRow = {
    cols: [iP, iP + 1, iP + 2, iQ, iQ + 1, iQ + 2],
    vals: [-dx / safeL, -dy / safeL, -dz / safeL, dx / safeL, dy / safeL, dz / safeL],
    w: 1 / (SIGMA_LENGTH * SIGMA_LENGTH),
    residual: shot.length - L,
    kind: 'L',
    shotId: shot.id,
  };

  // 方位角 A=atan2(dx,dy): dA/dx = dy/h^2, dA/dy = -dx/h^2, dz 无关
  const h2 = safeH * safeH;
  const azRow: JacRow = {
    cols: [iP, iP + 1, iQ, iQ + 1],
    vals: [-dy / h2, dx / h2, dy / h2, -dx / h2],
    w: 1 / (SIGMA_AZIMUTH * SIGMA_AZIMUTH),
    residual: toRad(angleDelta((A / DEG + 360) % 360, shot.azimuth)),
    kind: 'A',
    shotId: shot.id,
  };

  // 倾角 C=asin(dz/L)
  const clRow: JacRow = {
    cols: [iP, iP + 1, iP + 2, iQ, iQ + 1, iQ + 2],
    vals: [
      (dz * dx) / (safeL * safeL * safeH),
      (dz * dy) / (safeL * safeL * safeH),
      -safeH / (safeL * safeL),
      (-dz * dx) / (safeL * safeL * safeH),
      (-dz * dy) / (safeL * safeL * safeH),
      safeH / (safeL * safeL),
    ],
    w: 1 / (SIGMA_CLINO * SIGMA_CLINO),
    residual: toRad(angleDelta(C / DEG, clinoObs)),
    kind: 'C',
    shotId: shot.id,
  };

  return [lenRow, azRow, clRow];
}

/** 矩阵无关 PCG:输入全部残差行,解 (JᵀWJ + λI) δ = JᵀWr */
function pcgSolve(rows: JacRow[], n: number, rhs: Float64Array): Float64Array {
  const diag = new Float64Array(n);
  for (const r of rows) {
    for (let k = 0; k < r.cols.length; k++) {
      const c = r.cols[k];
      diag[c] += r.w * r.vals[k] * r.vals[k];
    }
  }
  // Jacobi 预条件子(加地板防零)
  const minDiag = 1e-12;
  const Minv = Float64Array.from(diag, (d) => 1 / Math.max(d, minDiag));

  const matVec = (v: Float64Array): Float64Array => {
    const out = new Float64Array(n);
    for (const r of rows) {
      let dot = 0;
      for (let k = 0; k < r.cols.length; k++) dot += r.vals[k] * v[r.cols[k]];
      const wr = r.w * dot;
      for (let k = 0; k < r.cols.length; k++) out[r.cols[k]] += wr * r.vals[k];
    }
    return out;
  };

  const x = new Float64Array(n);
  const Ax = matVec(x);
  let r = Float64Array.from(rhs, (b, i) => b - Ax[i]);
  let z = Float64Array.from(r, (ri, i) => ri * Minv[i]);
  const p = z.slice();
  let rz = r.reduce((s, ri, i) => s + ri * z[i], 0);
  const r0 = Math.sqrt(r.reduce((s, ri) => s + ri * ri, 0));

  for (let it = 0; it < PCG_MAX_ITER; it++) {
    const Ap = matVec(p);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    if (pAp <= 1e-18) break;
    const alpha = rz / pAp;
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i];
      r[i] -= alpha * Ap[i];
    }
    z = Float64Array.from(r, (ri, i) => ri * Minv[i]);
    const rzNew = r.reduce((s, ri, i) => s + ri * z[i], 0);
    if (Math.sqrt(r.reduce((s, ri) => s + ri * ri, 0)) < PCG_TOL * Math.max(r0, 1)) break;
    const beta = rzNew / Math.max(rz, 1e-18);
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
    rz = rzNew;
  }
  return x;
}

/** BFS 初始化坐标:按观测向量逐站推算 */
function initCoordinates(shots: Shot[], stations: string[], graph: ReturnType<typeof buildGraph>): Map<string, Vec3> {
  const coords = new Map<string, Vec3>();
  const root = stations[0];
  coords.set(root, { x: 0, y: 0, z: shots[0]?.depthFrom ?? 0 });
  const queue = [root];
  const shotById = new Map(shots.map((s) => [s.id, s]));
  while (queue.length) {
    const cur = queue.shift()!;
    for (const ei of graph.adjacency.get(cur) ?? []) {
      const edge = graph.edges[ei];
      const next = otherEnd(edge, cur);
      if (coords.has(next)) continue;
      const shot = shotById.get(edge.shotId)!;
      const clino = clinoFromDepths(shot.length, shot.depthFrom, shot.depthTo);
      const v = shotVector(shot.length, shot.azimuth, clino);
      const base = coords.get(cur)!;
      coords.set(next, edge.a === cur ? vecAdd(base, v) : { x: base.x - v.x, y: base.y - v.y, z: base.z - v.z });
      queue.push(next);
    }
  }
  return coords;
}

/** 计算一个闭合环的原始闭合差 */
function loopMisclosure(loopShotIds: string[], shotById: Map<string, Shot>): LoopMisclosure | null {
  let acc: Vec3 = { x: 0, y: 0, z: 0 };
  let perimeter = 0;
  const stationIds: string[] = [];
  for (const id of loopShotIds) {
    const s = shotById.get(id);
    if (!s) return null;
    const clino = clinoFromDepths(s.length, s.depthFrom, s.depthTo);
    acc = vecAdd(acc, shotVector(s.length, s.azimuth, clino));
    perimeter += s.length;
    stationIds.push(s.from);
  }
  const error3d = Math.hypot(acc.x, acc.y, acc.z);
  const errorHorizontal = Math.hypot(acc.x, acc.y);
  return {
    stationIds: [...new Set(stationIds)],
    shotIds: [...loopShotIds],
    perimeter,
    error3d,
    errorHorizontal,
    errorVertical: Math.abs(acc.z),
    ratio: error3d > 1e-9 ? perimeter / error3d : Infinity,
  };
}

export interface AdjustInput {
  caveId: string;
  shots: Shot[];
}

/**
 * 平差前原始观测一致性筛查(不依赖网络冗余,叶子支路上的粗差也能抓到)。
 * 深度表反算的垂直分量 dz = L·sin(C) 必须满足 |dz| ≤ L;
 * 深度错记会制造几何上不可能的倾角,或与段两端深度的正常变化量严重背离。
 * 返回可疑段 id 集合及其异常方向。
 */
function rawObservationScreening(shots: Shot[]): Set<string> {
  const suspects = new Set<string>();
  for (const s of shots) {
    const dz = s.depthTo - s.depthFrom;
    // 1) 几何可行性:深度差不能超过斜距(超出即深度或长度至少一个记错)
    if (Math.abs(dz) > s.length * 0.999) {
      suspects.add(s.id);
      continue;
    }
    // 2) 倾角异常:由深度反算的倾角超过 35°,在近水平的洞穴导线中罕见,标记复核
    const clino = clinoFromDepths(s.length, s.depthFrom, s.depthTo);
    if (Math.abs(clino) > 35) {
      suspects.add(s.id);
    }
  }

  // 3) 测站深度表读数互检:同一测站在多段里的深度读数应一致(差 > 1.5m 即异常)
  const readings = new Map<string, number[]>();
  for (const s of shots) {
    readings.set(s.from, [...(readings.get(s.from) ?? []), s.depthFrom]);
    readings.set(s.to, [...(readings.get(s.to) ?? []), s.depthTo]);
  }
  for (const s of shots) {
    const check = (station: string, value: number) => {
      const vals = readings.get(station) ?? [];
      if (vals.length < 2) return;
      const median = [...vals].sort((a, b) => a - b)[Math.floor(vals.length / 2)];
      if (Math.abs(value - median) > 1.5) suspects.add(s.id);
    };
    check(s.from, s.depthFrom);
    check(s.to, s.depthTo);
  }
  return suspects;
}

export function adjustNetwork(input: AdjustInput): AdjustmentResult | null {
  const { shots, caveId } = input;
  if (shots.length < 1) return null;

  const graph = buildGraph(shots);
  const stations = graph.stations;
  const n = stations.length * 3;
  const indexOf = new Map(stations.map((name, i) => [name, i * 3]));
  const coords = initCoordinates(shots, stations, graph);

  // 基准:首段(用于固定方位/倾角,消水平旋转秩亏)
  const datumShot = shots[0];
  // 基准方向只在初始坐标上取一次并固定,后续迭代不再贴合首段观测——
  // 否则首段若含粗差会被基准约束吸收而无法识别。基准权重取 0.25° 精度(软但足以定方向)
  const SIGMA_DATUM_ANGLE = 0.25 * DEG;
  const datumRef = polarFuncs(coords.get(datumShot.from)!, coords.get(datumShot.to)!);
  const datumAzRef = datumRef.A;
  const datumClRef = datumRef.C;

  // ---- 两阶段平差 ---------------------------------------------------------
  // 阶段一:等权普通最小二乘(OLS),专门用于数据探测——此时粗差残差不会被降权掩盖
  // 阶段二:用阶段一识别的 IGG 稳健权重新平差,粗差段降权,保护其余段的改正合理
  let sigma0 = 0;
  let iterations = 0;

  const buildRows = (weightOf: Map<string, number> | null): JacRow[] => {
    const rows: JacRow[] = [];
    for (const s of shots) {
      const iP = indexOf.get(s.from)!;
      const iQ = indexOf.get(s.to)!;
      const rw = weightOf?.get(s.id) ?? 1;
      const sr = shotRows(s, coords.get(s.from)!, coords.get(s.to)!, iP, iQ);
      for (const r of sr) r.w *= rw;
      rows.push(...sr);
      rows.push({
        cols: [iP + 2], vals: [1],
        w: (1 / (SIGMA_DEPTH * SIGMA_DEPTH)) * rw,
        residual: s.depthFrom - coords.get(s.from)!.z, kind: 'Z',
      });
      rows.push({
        cols: [iQ + 2], vals: [1],
        w: (1 / (SIGMA_DEPTH * SIGMA_DEPTH)) * rw,
        residual: s.depthTo - coords.get(s.to)!.z, kind: 'Z',
      });
    }
    const rootIdx = indexOf.get(stations[0])!;
    rows.push({ cols: [rootIdx], vals: [1], w: 1 / (SIGMA_DATUM * SIGMA_DATUM), residual: -coords.get(stations[0])!.x, kind: 'D' });
    rows.push({ cols: [rootIdx + 1], vals: [1], w: 1 / (SIGMA_DATUM * SIGMA_DATUM), residual: -coords.get(stations[0])!.y, kind: 'D' });
    {
      const iP = indexOf.get(datumShot.from)!;
      const iQ = indexOf.get(datumShot.to)!;
      const f = polarFuncs(coords.get(datumShot.from)!, coords.get(datumShot.to)!);
      const wrap = (d: number) => {
        let v = d;
        while (v > Math.PI) v -= Math.PI * 2;
        while (v < -Math.PI) v += Math.PI * 2;
        return v;
      };
      rows.push({
        cols: [iP, iP + 1, iQ, iQ + 1],
        vals: [-f.dy / (f.safeH * f.safeH), f.dx / (f.safeH * f.safeH), f.dy / (f.safeH * f.safeH), -f.dx / (f.safeH * f.safeH)],
        w: 1 / (SIGMA_DATUM_ANGLE * SIGMA_DATUM_ANGLE),
        residual: wrap(f.A - datumAzRef), kind: 'D',
      });
      rows.push({
        cols: [iP, iP + 1, iP + 2, iQ, iQ + 1, iQ + 2],
        vals: [
          (f.dz * f.dx) / (f.safeL * f.safeL * f.safeH),
          (f.dz * f.dy) / (f.safeL * f.safeL * f.safeH),
          -f.safeH / (f.safeL * f.safeL),
          (-f.dz * f.dx) / (f.safeL * f.safeL * f.safeH),
          (-f.dz * f.dy) / (f.safeL * f.safeL * f.safeH),
          f.safeH / (f.safeL * f.safeL),
        ],
        w: 1 / (SIGMA_DATUM_ANGLE * SIGMA_DATUM_ANGLE),
        residual: wrap(f.C - datumClRef), kind: 'D',
      });
    }
    return rows;
  };

  const solveOnce = (weightOf: Map<string, number> | null): void => {
    const rows = buildRows(weightOf);
    const rhs = new Float64Array(n);
    let weightedSsr = 0;
    for (const r of rows) {
      weightedSsr += r.w * r.residual * r.residual;
      for (let k = 0; k < r.cols.length; k++) rhs[r.cols[k]] += r.vals[k] * r.w * r.residual;
    }
    const redundancy = Math.max(1, rows.length - n + 3);
    sigma0 = Math.sqrt(weightedSsr / redundancy);
    const delta = pcgSolve(rows, n, rhs);
    const maxStep = 5;
    for (let i = 0; i < n; i++) delta[i] = Math.max(-maxStep, Math.min(maxStep, delta[i]));
    for (const name of stations) {
      const i = indexOf.get(name)!;
      const c = coords.get(name)!;
      c.x += delta[i];
      c.y += delta[i + 1];
      c.z += delta[i + 2];
    }
  };

  // 阶段一:等权 OLS 两次 GN 迭代,获得无偏的粗差探测残差
  for (let gn = 0; gn < 2; gn++) {
    iterations++;
    solveOnce(null);
  }
  // 冻结等权平差坐标:所有粗差探测结论都基于它,不受阶段二降权影响
  const probeCoords = new Map([...coords.entries()].map(([name, c]) => [name, { ...c }]));

  // 数据探测:基于阶段一等权残差计算 IGG 稳健权(只用于阶段二,不影响探测结论)
  const probe: { id: string; t: number }[] = shots.map((s) => {
    const pc = probeCoords.get(s.from)!;
    const qc = probeCoords.get(s.to)!;
    const f = polarFuncs(pc, qc);
    const rL = (s.length - f.L) / SIGMA_LENGTH;
    const rA = toRad(angleDelta(f.A / DEG, s.azimuth)) / SIGMA_AZIMUTH;
    const clinoObs = clinoFromDepths(s.length, s.depthFrom, s.depthTo);
    const rC = toRad(angleDelta(f.C / DEG, clinoObs)) / SIGMA_CLINO;
    const rZ = Math.max(Math.abs(s.depthFrom - pc.z), Math.abs(s.depthTo - qc.z)) / SIGMA_DEPTH;
    return { id: s.id, t: Math.max(Math.hypot(rL, rA, rC) / Math.sqrt(3), rZ) };
  });
  const med = [...probe].sort((a, b) => a.t - b.t)[Math.floor(probe.length / 2)].t;
  const madV = [...probe].map((x) => Math.abs(x.t - med)).sort((a, b) => a - b)[Math.floor(probe.length / 2)] || 1e-6;
  const scale = Math.max(1.4826 * madV, 0.35);
  const robustWeight = new Map<string, number>();
  for (const x of probe) {
    const u = Math.abs(x.t - med) / scale;
    const K0 = 2.0;
    const K1 = 4.5;
    let w = 1;
    if (u > K1) w = 0.04;
    else if (u > K0) w = (K0 / u) * ((K1 - u) / (K1 - K0));
    robustWeight.set(x.id, w);
  }

  // 阶段二:稳健加权重新平差,得到最终坐标(粗差段被压制,普通段改正保持毫米级)
  for (let gn = 0; gn < GN_ITERATIONS; gn++) {
    iterations++;
    solveOnce(robustWeight);
  }

  // ---- 输出:每段改正数与标准化残差 --------------------------------------
  const shotById = new Map(shots.map((s) => [s.id, s]));
  const shotAdjustments: ShotAdjustment[] = [];
  // 收集每段的标准化残差;深度表是独立仪器,深度残差同时纳入统计
  const tValues: { id: string; t: number }[] = [];

  for (const s of shots) {
    const p = coords.get(s.from)!;
    const q = coords.get(s.to)!;
    const f = polarFuncs(p, q);
    const adjLength = f.L;
    const adjAzimuth = normAzimuth(f.A / DEG);
    const adjClino = f.C / DEG;
    const rawClino = clinoFromDepths(s.length, s.depthFrom, s.depthTo);

    // 标准化残差取自阶段一等权探测(probe),保证粗差证据不被阶段二降权掩盖
    const t = probe.find((x) => x.id === s.id)!.t;
    tValues.push({ id: s.id, t });

    shotAdjustments.push({
      shotId: s.id,
      batchId: s.batchId,
      from: s.from,
      to: s.to,
      lengthRaw: s.length,
      lengthAdj: adjLength,
      dLength: adjLength - s.length,
      azimuthRaw: s.azimuth,
      azimuthAdj: adjAzimuth,
      dAzimuth: angleDelta(s.azimuth, adjAzimuth),
      clinoRaw: rawClino,
      clinoAdj: adjClino,
      dClino: angleDelta(rawClino, adjClino),
      stdResidual: t,
      outlier: false,
    });
  }

  // 粗差判定:MAD 稳健尺度(大粗差不会把尺度整体抬高),配合绝对阈值
  // 理论依据:正常观测的标准化残差近似 N(0,1),MAD×1.4826 是其标准差的稳健估计
  const sortedT = [...tValues].sort((a, b) => a.t - b.t);
  const medianT = sortedT[Math.floor(sortedT.length / 2)].t;
  const mad = [...tValues].map((x) => Math.abs(x.t - medianT)).sort((a, b) => a - b)[Math.floor(tValues.length / 2)] || 1e-6;
  const robustSigma = 1.4826 * mad;
  const outlierIds = new Set(
    tValues
      .filter((x) => x.t > OUTLIER_T || (x.t - medianT) / Math.max(robustSigma, 0.35) > OUTLIER_T)
      .map((x) => x.id),
  );

  // 深度数据探测:在阶段一等权坐标上做测站级检验(data snooping)。
  // 同一测站可能被多段导线的深度表读数覆盖,单段差值会被冗余观测稀释;
  // 汇总该站全部深度读数与等权平差深度的标准化偏差,才能让 4.5m 级记错显形。
  const stationDepthHits = new Map<string, number>(); // 站 -> 最大标准化深度残差
  for (const s of shots) {
    const p = probeCoords.get(s.from)!;
    const q = probeCoords.get(s.to)!;
    stationDepthHits.set(s.from, Math.max(stationDepthHits.get(s.from) ?? 0, Math.abs(s.depthFrom - p.z) / SIGMA_DEPTH));
    stationDepthHits.set(s.to, Math.max(stationDepthHits.get(s.to) ?? 0, Math.abs(s.depthTo - q.z) / SIGMA_DEPTH));
  }
  const badDepthStations = new Set<string>();
  for (const [name, tz] of stationDepthHits) {
    if (tz > OUTLIER_T) badDepthStations.add(name);
  }
  // 任一端点深度异常的段都标记,供外业复核该段仪器读数
  for (const a of shotAdjustments) {
    if (badDepthStations.has(a.from) || badDepthStations.has(a.to)) outlierIds.add(a.shotId);
  }
  // 合并平差前原始观测筛查(捕捉叶子支路等无冗余网络无法发现的粗差)
  for (const id of rawObservationScreening(shots)) outlierIds.add(id);
  for (const a of shotAdjustments) a.outlier = outlierIds.has(a.shotId);

  // ---- 闭合环(原始观测下的闭合差,平差前误差证据)----------------------
  const loops: LoopMisclosure[] = [];
  for (const loopIds of findFundamentalLoops(graph)) {
    const m = loopMisclosure(loopIds, shotById);
    if (m) loops.push(m);
  }
  loops.sort((a, b) => a.ratio - b.ratio);

  const adjustedStations: AdjustedStation[] = stations.map((name) => {
    const c = coords.get(name)!;
    return { name, x: c.x, y: c.y, z: c.z };
  });

  return {
    caveId,
    stations: adjustedStations,
    shots: shotAdjustments,
    loops,
    sigma0,
    iterations,
    computedAt: Date.now(),
    obsCount: shots.length * 5,
    necessaryCount: n - 3,
    redundancy: shots.length * 5 - (n - 3),
  };
}
