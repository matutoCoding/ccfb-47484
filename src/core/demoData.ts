// 合成测试洞穴：确定性生成 300 段左右、带真实噪声与闭合环的导线数据
import { Rng } from './rng';
import { deg2rad } from './vector';
import { buildGraph } from './graph';
import type { Cave, SurveyBatch, SurveyLeg } from './types';

export interface GeneratedCave {
  cave: Cave;
  batches: SurveyBatch[];
  legs: SurveyLeg[];
  /** 植入粗差的导线全局索引（对应 legs[i]） */
  blunderIndices: number[];
}

const TARGET_LEGS = 300;
const BATCH_COUNT = 6;

interface TrueStation {
  name: string;
  x: number;
  y: number;
  z: number;
  l: number; r: number; u: number; d: number;
}

export function generateDemoCave(seed = 20261207): GeneratedCave {
  const rng = new Rng(seed);
  const cave: Cave = {
    id: 'cave-demo',
    name: '试炼深渊 · 测试洞穴',
    location: '模拟喀斯特含水层',
    description: '合成数据：主干通道 + 两条支洞 + 多闭合环，含观测噪声与 3 处粗差，共 300 段导线。',
    createdAt: Date.now(),
  };

  // ---- 1. 生成"真实"通道骨架（站点坐标真值）----
  const stations: TrueStation[] = [];
  const mkStation = (x: number, y: number, z: number): TrueStation => {
    const width = rng.range(0.8, 3.2);
    const height = rng.range(0.6, 2.4);
    const s: TrueStation = {
      name: `S${String(stations.length).padStart(3, '0')}`,
      x, y, z,
      l: width * rng.range(0.7, 1.3),
      r: width * rng.range(0.7, 1.3),
      u: height * rng.range(0.7, 1.3),
      d: height * rng.range(0.7, 1.3),
    };
    stations.push(s);
    return s;
  };

  mkStation(0, 0, 4); // 入口 S000，水下 4m
  // 主干：约 180 站，蜿蜒向下
  let head = stations[0];
  let az = rng.range(20, 60);
  const trunkEnd = 180;
  for (let i = 1; i <= trunkEnd; i++) {
    az += rng.gaussian(14);
    const inc = rng.range(-12, 6);
    const L = rng.range(6, 14);
    const horiz = L * Math.cos(deg2rad(inc));
    const prev = head;
    const next = mkStation(
      prev.x + horiz * Math.sin(deg2rad(az)),
      prev.y + horiz * Math.cos(deg2rad(az)),
      Math.max(3, prev.z - L * Math.sin(deg2rad(inc))),
    );
    head = next;
  }

  // 支洞 A：从主干 60 号站分叉，约 60 站
  const branchARoot = stations[60];
  head = branchARoot;
  az = rng.range(120, 170);
  for (let i = 0; i < 58; i++) {
    az += rng.gaussian(18);
    const inc = rng.range(-18, 10);
    const L = rng.range(5, 12);
    const horiz = L * Math.cos(deg2rad(inc));
    const next = mkStation(
      head.x + horiz * Math.sin(deg2rad(az)),
      head.y + horiz * Math.cos(deg2rad(az)),
      Math.max(2.5, head.z - L * Math.sin(deg2rad(inc))),
    );
    head = next;
  }

  // 支洞 B：从主干 120 号站分叉，约 45 站，并回连主干形成大环
  const branchBRoot = stations[120];
  head = branchBRoot;
  az = rng.range(240, 300);
  const bNodes: TrueStation[] = [];
  for (let i = 0; i < 44; i++) {
    az += rng.gaussian(16);
    const inc = rng.range(-15, 12);
    const L = rng.range(5, 11);
    const horiz = L * Math.cos(deg2rad(inc));
    const next = mkStation(
      head.x + horiz * Math.sin(deg2rad(az)),
      head.y + horiz * Math.cos(deg2rad(az)),
      Math.max(2.5, head.z - L * Math.sin(deg2rad(inc))),
    );
    bNodes.push(next);
    head = next;
  }

  // ---- 2. 边集合：主链 + 支链 + 回连闭合边 ----
  type TrueEdge = { a: TrueStation; b: TrueStation };
  const edges: TrueEdge[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    // 支洞 B 的最后一站不直接顺接（它是独立追加在数组尾部的）
    edges.push({ a: stations[i], b: stations[i + 1] });
  }
  // 支洞 B 末端回连主干 170 号站 → 大闭合环
  edges.push({ a: bNodes[bNodes.length - 1], b: stations[170] });
  // 额外跨接闭合环 4 个（模拟重复测量/绕行回路）
  const loops: [number, number][] = [[30, 42], [80, 95], [140, 158], [200, 215]];
  for (const [i, j] of loops) {
    if (stations[i] && stations[j]) edges.push({ a: stations[i], b: stations[j] });
  }
  // 支洞 A 回连主干一小环
  edges.push({ a: stations[181 + 20], b: stations[85] });

  // 截断/补足到 300 段
  while (edges.length > TARGET_LEGS) edges.pop();
  // 若不足，在随机相邻站间补测边
  let guard = 0;
  while (edges.length < TARGET_LEGS && guard < 500) {
    guard++;
    const i = rng.int(1, stations.length - 2);
    const j = Math.max(0, i - rng.int(2, 5));
    if (!edges.some((e) => (e.a === stations[i] && e.b === stations[j]) || (e.b === stations[i] && e.a === stations[j]))) {
      edges.push({ a: stations[i], b: stations[j] });
    }
  }

  // ---- 3. 真值反算观测 + 加噪声 ----
  // 先确定哪些边属于闭合环（回连边），粗差只植在环路上才可被闭合差检测
  const tmpLegs = edges.map((e, i) => ({
    id: `tmp-${i}`,
    batchId: '',
    fromStation: e.a.name,
    toStation: e.b.name,
    length: 1, azimuth: 0, inclination: 0, depthFrom: 0, depthTo: 0,
    left: 1, right: 1, up: 1, down: 1, createdAt: 0,
  }));
  const backEdgeSet = new Set(buildGraph(tmpLegs).backEdges);
  const backIndices = edges.map((_, i) => i).filter((i) => backEdgeSet.has(i));
  // 选 3 条间隔尽量远的环边植粗差；环边不足时退化为任意边
  const pickBlunders = (): number[] => {
    if (backIndices.length >= 3) {
      // 均匀分散到回连边序列的不同位置，尽量落在不同环路上
      const picks: number[] = [];
      const span = backIndices.length / 3;
      picks.push(backIndices[Math.floor(span * 0.4)]);
      picks.push(backIndices[Math.floor(span * 1.5)]);
      picks.push(backIndices[Math.floor(span * 2.5)]);
      return [...new Set(picks)];
    }
    return [47, 132, 241];
  };
  const blunderIdx = new Set(pickBlunders());

  const batches: SurveyBatch[] = [];
  const legs: SurveyLeg[] = [];
  const batchSize = Math.ceil(edges.length / BATCH_COUNT);

  for (let b = 0; b < BATCH_COUNT; b++) {
    const batchId = `batch-${b + 1}`;
    batches.push({
      id: batchId,
      caveId: cave.id,
      name: `第 ${b + 1} 潜 · ${['入口勘线', '主干深推', '支洞A布线', '支洞B布线', '回路复测', '补测与质检'][b]}`,
      diveDate: `2026-${String(10 + Math.floor(b / 2)).padStart(2, '0')}-${String(3 + b * 4).padStart(2, '0')}`,
      team: '洞潜队',
      note: b === 4 ? '本批次重点复测闭合环' : '',
      createdAt: Date.now() + b,
    });

    const slice = edges.slice(b * batchSize, (b + 1) * batchSize);
    slice.forEach((edge, k) => {
      const globalIdx = b * batchSize + k;
      const dx = edge.b.x - edge.a.x;
      const dy = edge.b.y - edge.a.y;
      const dz = edge.b.z - edge.a.z;
      const trueLen = Math.hypot(dx, dy, dz);
      const horiz = Math.hypot(dx, dy);
      const trueAz = (Math.atan2(dx, dy) * 180) / Math.PI;
      const trueInc = (-Math.atan2(dz, horiz) * 180) / Math.PI;

      const blunderKind = [...blunderIdx].indexOf(globalIdx) % 3;
      const isBlunder = blunderIdx.has(globalIdx);
      // 长度粗差按相对误差植入（6%–9%），避免在长边上被摊薄
      const length = Math.max(0.5, trueLen + rng.gaussian(0.02 + trueLen * 0.003) + (isBlunder && blunderKind === 0 ? trueLen * rng.range(0.06, 0.09) : 0));
      const azimuth = ((trueAz + 360 + rng.gaussian(0.9) + (isBlunder && blunderKind === 1 ? rng.range(10, 14) : 0)) % 360);
      const inclination = trueInc + rng.gaussian(0.7) + (isBlunder && blunderKind === 2 ? rng.range(-12, -9) : 0);
      // 深度读数：共享零偏（模拟深度表系统误差，平差中表现为整体平移）+ 随机噪声
      const gaugeBias = 0.4;

      legs.push({
        id: `leg-${String(globalIdx).padStart(3, '0')}`,
        batchId,
        fromStation: edge.a.name,
        toStation: edge.b.name,
        length: Math.round(length * 100) / 100,
        azimuth: Math.round(azimuth * 10) / 10,
        inclination: Math.round(inclination * 10) / 10,
        // 深度读数 = 真值 + 仪表零偏 + 随机噪声
        depthFrom: Math.round((edge.a.z + gaugeBias + rng.gaussian(0.22)) * 10) / 10,
        depthTo: Math.round((edge.b.z + gaugeBias + rng.gaussian(0.22)) * 10) / 10,
        left: Math.round(edge.a.l * 10) / 10,
        right: Math.round(edge.a.r * 10) / 10,
        up: Math.round(edge.a.u * 10) / 10,
        down: Math.round(edge.a.d * 10) / 10,
        createdAt: Date.now() + globalIdx,
      });
    });
  }

  return { cave, batches, legs, blunderIndices: [...blunderIdx] };
}
