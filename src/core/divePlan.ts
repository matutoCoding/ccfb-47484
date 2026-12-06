// 潜水计划：沿最短路推进，按深度压力算气量，自动确定回程点
import { bfsPath, buildGraph } from './graph';
import type { DivePlan, PlanNode, StationCoord, SurveyLeg } from './types';

export interface PlanInput {
  caveId: string;
  name: string;
  targetStation: string;
  entryStation: string;
  tankVolume: number;
  startPressure: number;
  reservePressure: number;
  sacRate: number;
  buddyFactor: number;
  /** 计划航速 m/min */
  swimSpeed: number;
}

/** 每米路程的平均深度（沿路径加权） */
function pathStats(
  path: number[],
  stations: StationCoord[],
  legs: SurveyLeg[],
  graph: ReturnType<typeof buildGraph>,
): { cumulative: number[]; segLengths: number[]; depths: number[] } {
  const cumulative = [0];
  const segLengths: number[] = [];
  const depths: number[] = [];
  for (let k = 0; k < path.length - 1; k++) {
    const conn = (graph.adjacency.get(path[k]) ?? []).find((e) => e.to === path[k + 1]);
    const leg = conn ? legs[conn.edgeIndex] : undefined;
    const a = stations[path[k]];
    const b = stations[path[k + 1]];
    const segLen = leg?.length ?? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    segLengths.push(segLen);
    depths.push((a.z + b.z) / 2);
    cumulative.push(cumulative[k] + segLen);
  }
  return { cumulative, segLengths, depths };
}

export function computeDivePlan(
  input: PlanInput,
  stations: StationCoord[],
  legs: SurveyLeg[],
): DivePlan {
  const graph = buildGraph(legs);
  const entryIdx = graph.index.get(input.entryStation);
  const targetIdx = graph.index.get(input.targetStation);
  if (entryIdx === undefined || targetIdx === undefined) {
    throw new Error('入口或目标测站不存在');
  }
  const path = bfsPath(graph, entryIdx, targetIdx);
  if (!path) throw new Error('目标测站与入口不连通');

  const { cumulative, segLengths, depths } = pathStats(path, stations, legs, graph);
  const usableGas = input.tankVolume * (input.startPressure - input.reservePressure);

  // 往返每段耗气：去程+回程都要算，压力 = 平均深度/10 + 1，含潜伴系数
  const gasPerMeter = (depth: number): number => {
    const pressure = depth / 10 + 1;
    return (pressure * input.sacRate * input.buddyFactor) / input.swimSpeed; // L/m
  };

  // 单程累计耗气
  const outboundGas = [0];
  for (let k = 0; k < segLengths.length; k++) {
    outboundGas.push(outboundGas[k] + segLengths[k] * gasPerMeter(depths[k]));
  }
  // 往返总耗气（回程沿原路，各段深度相同）
  const roundTripAt = (i: number): number => outboundGas[i] * 2;

  // 回程点：往返耗气不超过可用气量的最远站
  let turnIdx = 0;
  for (let i = 0; i < path.length; i++) {
    if (roundTripAt(i) <= usableGas) turnIdx = i;
    else break;
  }

  const nodes: PlanNode[] = path.map((si, i) => ({
    station: stations[si].name,
    distance: Math.round(cumulative[i] * 10) / 10,
    depth: Math.round(stations[si].z * 10) / 10,
    gasUsed: Math.round(roundTripAt(i)),
    turnPoint: i === turnIdx,
    note: i === turnIdx
      ? '回程点：至此往返耗气恰在安全气量内'
      : roundTripAt(i) > usableGas
        ? '超出安全气量，禁止越过'
        : '',
  }));

  const maxDepth = Math.max(...stations.map((s) => s.z));
  return {
    id: `plan-${Date.now()}`,
    caveId: input.caveId,
    name: input.name,
    targetStation: input.targetStation,
    tankVolume: input.tankVolume,
    startPressure: input.startPressure,
    reservePressure: input.reservePressure,
    sacRate: input.sacRate,
    buddyFactor: input.buddyFactor,
    depthAvgFactor: 1,
    nodes,
    maxDistance: cumulative[cumulative.length - 1],
    maxDepth,
    usableGas,
    turnDistance: cumulative[turnIdx],
    turnStation: stations[path[turnIdx]].name,
    createdAt: Date.now(),
  };
}
