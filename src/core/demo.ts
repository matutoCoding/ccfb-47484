// 演示洞穴生成:确定性随机,约 300 段导线、3 个重叠测量批次、含闭合环与人为粗差
import type { Cave, LRUD, Shot, ShotKind, SurveyBatch } from '../types';
import { uid } from '../db';
import { DEG, clinoFromDepths, normAzimuth, toRad } from './geometry';

// 确定性 PRNG(mulberry32)
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface TrueNode {
  name: string;
  x: number;
  y: number;
  z: number;
  lrud: LRUD;
}
interface TrueEdge {
  a: string;
  b: string;
  length: number;
  azimuth: number;
  clino: number;
}

const STATION_COUNT = 142;
const LOOP_EXTRA = 28; // 生成树之外的回路边数
export const DEMO_SHOT_TARGET = 300;

export interface DemoDataset {
  cave: Cave;
  batches: SurveyBatch[];
  shots: Shot[];
  grossErrorShotIds: string[];
  truth: { nodes: TrueNode[]; edges: TrueEdge[] };
}

export function generateDemoCave(): DemoDataset {
  const random = rng(20261206);
  const gauss = () => (random() + random() + random() + random() - 2) / 2; // 近似 N(0, ~0.29)
  const caveId = uid('cave');
  const now = Date.now();

  // ---- 1. 真值拓扑:先生成树,再补回路边 --------------------------------
  const nodes: TrueNode[] = [];
  const nodeByName = new Map<string, TrueNode>();
  const edges: TrueEdge[] = [];
  const edgeKey = (a: string, b: string) => [a, b].sort().join('|');
  const edgeSet = new Set<string>();

  const makeLrud = (): LRUD => ({
    left: 1.2 + random() * 1.8,
    right: 1.2 + random() * 1.8,
    up: 0.8 + random() * 1.4,
    down: 0.6 + random() * 1.0,
  });

  // 入口
  const entry: TrueNode = { name: 'T001', x: 0, y: 0, z: 3, lrud: makeLrud() };
  nodes.push(entry);
  nodeByName.set(entry.name, entry);

  let heading = 20 + random() * 30; // 主通道总体走向
  for (let i = 2; i <= STATION_COUNT; i++) {
    const parentIdx = (() => {
      // 70% 接在最近的几个站之一,形成主通道;30% 回接较早站,形成侧支
      if (random() < 0.7) return Math.max(0, nodes.length - 1 - Math.floor(random() * 3));
      return Math.floor(random() * Math.max(1, nodes.length - 6));
    })();
    const parent = nodes[parentIdx];
    const name = `T${String(i).padStart(3, '0')}`;

    heading += gauss() * 22;
    const az = toRad(normAzimuth(heading + (random() < 0.25 ? (random() - 0.5) * 150 : 0)));
    const length = 4 + random() * 7;
    const clinoDeg = (random() - 0.38) * 14; // 整体略向下
    const cl = toRad(clinoDeg);
    const horiz = length * Math.cos(cl);
    const node: TrueNode = {
      name,
      x: parent.x + horiz * Math.sin(az),
      y: parent.y + horiz * Math.cos(az),
      z: Math.max(2, parent.z + length * Math.sin(cl)),
      lrud: makeLrud(),
    };
    nodes.push(node);
    nodeByName.set(name, node);
    edges.push({
      a: parent.name,
      b: name,
      length,
      azimuth: normAzimuth((az / DEG + 360) % 360),
      clino: clinoDeg,
    });
    edgeSet.add(edgeKey(parent.name, name));
  }

  // 回路边:在空间上邻近但无连接的站之间补边,制造闭合环
  let loopsAdded = 0;
  for (let guard = 0; guard < 5000 && loopsAdded < LOOP_EXTRA; guard++) {
    const i = Math.floor(random() * nodes.length);
    const j = Math.floor(random() * nodes.length);
    if (Math.abs(i - j) < 4) continue;
    const a = nodes[i];
    const b = nodes[j];
    const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    if (d < 5 || d > 16) continue;
    const key = edgeKey(a.name, b.name);
    if (edgeSet.has(key)) continue;
    edgeSet.add(key);
    const az = normAzimuth((Math.atan2(b.x - a.x, b.y - a.y) / DEG + 360) % 360);
    edges.push({
      a: a.name,
      b: b.name,
      length: d,
      azimuth: az,
      clino: clinoFromDepths(d, a.z, b.z),
    });
    loopsAdded++;
  }

  // ---- 2. 派生三次测量(重叠批次)---------------------------------------
  const batches: SurveyBatch[] = [
    {
      id: uid('batch'),
      caveId,
      name: '第 1 潜 · 主线初探',
      diveDate: '2026-11-08',
      team: '周潜 / 林索',
      instrument: 'Suunto SK-8 罗盘 + Ratio iX3M 深度表',
      note: '入口至 T060 主干,部分侧支',
      createdAt: now,
    },
    {
      id: uid('batch'),
      caveId,
      name: '第 2 潜 · 复测与延伸',
      diveDate: '2026-11-22',
      team: '林索 / 陈瓶',
      instrument: 'Suunto SK-8 罗盘 + Ratio iX3M 深度表',
      note: '复测 T040 之后段,继续向深处推进',
      createdAt: now + 1000,
    },
    {
      id: uid('batch'),
      caveId,
      name: '第 3 潜 · 侧支与环路闭合',
      diveDate: '2026-12-01',
      team: '周潜 / 陈瓶',
      instrument: 'DGX 手持罗盘 + Shearwater Perdix',
      note: '补测侧支,闭合若干环路',
      createdAt: now + 2000,
    },
  ];

  const assignBatch = (index: number): number => {
    const t = index / edges.length;
    if (t < 0.42) return 0;
    if (t < 0.78) return random() < 0.55 ? 1 : 0;
    return random() < 0.5 ? 2 : 1;
  };

  const shots: Shot[] = [];
  const grossErrorShotIds: string[] = [];
  // 固定选 4 段注入粗差(位置分散,Set 去重保证恰好 4 个槽位)
  // 只在生成树边(索引 < STATION_COUNT-1)上注入:回路边有冗余观测会把粗差吸收掉,
  // 真实外业中粗差也几乎都出现在单连接的推进段
  const treeEdgeCount = STATION_COUNT - 1;
  const grossSlots = new Set<number>();
  for (const n of [37, 74, 111, 136]) {
    let slot = Math.min(n, treeEdgeCount - 1);
    while (grossSlots.has(slot)) slot = (slot + 1) % treeEdgeCount;
    grossSlots.add(slot);
  }

  edges.forEach((e, idx) => {
    const a = nodeByName.get(e.a)!;
    const b = nodeByName.get(e.b)!;
    const batchIdx = assignBatch(idx);
    const batchId = batches[batchIdx].id;

    // 测量噪声:长度 ±6cm,方位 ±1.4°,深度 ±0.25m
    const noisyLength = Math.max(1, e.length + gauss() * 0.12);
    const noisyAz = normAzimuth(e.azimuth + gauss() * 1.4);
    const noisyDepthFrom = Math.max(0.5, a.z + gauss() * 0.25);
    const noisyDepthTo = Math.max(0.5, b.z + gauss() * 0.25);

    let length = noisyLength;
    let azimuth = noisyAz;
    let depthTo = noisyDepthTo;
    let note: string | undefined;
    let kind: ShotKind = 'normal';

    if (grossSlots.has(idx)) {
      // 粗差类型轮换:长度拉偏 / 方位错读 / 深度记错(4 段:长度×2、方位、深度各一)
      const order = [...grossSlots];
      const mode = order.indexOf(idx) % 3;
      if (mode === 0) {
        length = noisyLength * 1.18;
        note = '【模拟粗差】线轮读数疑似多记一圈';
      } else if (mode === 1) {
        azimuth = normAzimuth(noisyAz + 14);
        note = '【模拟粗差】罗盘方位错读约 14°';
      } else {
        depthTo = noisyDepthTo + 4.5;
        note = '【模拟粗差】深度表读数错记 4.5m';
      }
      kind = 'normal';
    } else if (batchIdx === 1 && idx < edges.length * 0.6 && random() < 0.35) {
      kind = 'recheck';
      note = '同段复测';
    }

    const shot: Shot = {
      id: uid('shot'),
      batchId,
      from: e.a,
      to: e.b,
      length: Number(length.toFixed(3)),
      azimuth: Number(azimuth.toFixed(2)),
      depthFrom: Number(noisyDepthFrom.toFixed(2)),
      depthTo: Number(depthTo.toFixed(2)),
      lrud: { ...a.lrud },
      kind,
      note,
    };
    shots.push(shot);
    if (grossSlots.has(idx)) grossErrorShotIds.push(shot.id);
  });

  // 若不足目标数,在已有测站间补充 splay 支导线观测
  let guard = 0;
  while (shots.length < DEMO_SHOT_TARGET && guard++ < 2000) {
    const base = nodes[Math.floor(random() * nodes.length)];
    const az = normAzimuth(random() * 360);
    const length = 3 + random() * 5;
    const cl = toRad((random() - 0.4) * 12);
    const end: TrueNode = {
      name: `S${String(guard).padStart(3, '0')}`,
      x: base.x + length * Math.cos(cl) * Math.sin(toRad(az)),
      y: base.y + length * Math.cos(cl) * Math.cos(toRad(az)),
      z: Math.max(2, base.z + length * Math.sin(cl)),
      lrud: makeLrud(),
    };
    const batchId = batches[2].id;
    shots.push({
      id: uid('shot'),
      batchId,
      from: base.name,
      to: end.name,
      length: Number(length.toFixed(3)),
      azimuth: Number(az.toFixed(2)),
      depthFrom: Number((base.z + gauss() * 0.2).toFixed(2)),
      depthTo: Number((end.z + gauss() * 0.2).toFixed(2)),
      lrud: { ...base.lrud },
      kind: 'splay',
      note: '支导线探点',
    });
    nodes.push(end);
    nodeByName.set(end.name, end);
  }

  const cave: Cave = {
    id: caveId,
    name: '示例 · 青螺洞水下系统',
    location: '中国西南 · 青螺河谷(虚构)',
    description:
      '内置演示洞穴:142 个主测站、28 条回路边构成多个闭合环,分 3 个重叠批次测量共 300 段导线,数据中预置 4 处粗差用于检验平差识别。',
    createdAt: now,
  };

  return { cave, batches, shots, grossErrorShotIds, truth: { nodes, edges } };
}
