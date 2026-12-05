// 潜水计划:沿最短导线路径计算气量、回程点(三分之二法则)
import type { DivePlan, GasWaypoint, Shot } from '../types';
import { buildGraph, shortestPath } from './graph';
import { clinoFromDepths, shotVector } from './geometry';

export interface PlanInput {
  planId: string;
  caveId: string;
  name: string;
  targetStation: string;
  entryStation: string;
  sacRate: number;         // L/min 常压
  depthMultiplier: number; // 深度难度系数
  buddyFactor: number;     // 双人系数
  tankVolume: number;      // L
  tankPressure: number;    // bar
  reservePressure: number; // 余压 bar
}

const WATER_BAR_PER_M = 0.1;
const ATMOSPHERE = 1;

export function pressureAt(depth: number): number {
  return ATMOSPHERE + depth * WATER_BAR_PER_M;
}

export function computeDivePlan(input: PlanInput, shots: Shot[], stationDepth: Map<string, number>): DivePlan | null {
  const graph = buildGraph(shots);
  const path = shortestPath(graph, input.entryStation, input.targetStation);
  if (!path) return null;

  const shotById = new Map(shots.map((s) => [s.id, s]));
  const waypoints: GasWaypoint[] = [];
  let distance = 0;
  let runtimeMin = 0;
  let maxDepth = 0;

  // 逐站累计:用每段长度与平均压力估算耗气
  for (let i = 0; i < path.stations.length; i++) {
    const station = path.stations[i];
    const depth = stationDepth.get(station) ?? 0;
    maxDepth = Math.max(maxDepth, depth);
    const pressure = pressureAt(depth);

    if (i > 0) {
      const edge = graph.edges[path.edgeIndices[i - 1]];
      const shot = shotById.get(edge.shotId)!;
      const prevStation = path.stations[i - 1];
      const prevDepth = stationDepth.get(prevStation) ?? 0;
      const avgPressure = pressureAt((prevDepth + depth) / 2);
      distance += shot.length;
      // 游动速度按 10 m/min 估算
      runtimeMin += shot.length / 10;
      const gas = waypoints[i - 1].gasUsed;
      const segmentGas = (shot.length / 10) * input.sacRate * avgPressure * input.depthMultiplier;
      waypoints.push({
        station,
        distance,
        depth,
        pressure,
        gasUsed: gas + segmentGas,
        gasReturn: 0,
      });
    } else {
      waypoints.push({ station, distance: 0, depth, pressure, gasUsed: 0, gasReturn: 0 });
    }
  }

  // 回程气量:去程耗气 × 双人系数(返程同样路径,保守取 1:1 再乘 buddy)
  const totalOutGas = waypoints[waypoints.length - 1].gasUsed;
  for (const wp of waypoints) {
    wp.gasReturn = (totalOutGas - wp.gasUsed) * input.buddyFactor;
  }

  // 回程压:在最深处压力下,预留回程气量折算的表压
  const deepest = waypoints.reduce((m, w) => Math.max(m, w.depth), 0);
  const turnPressure =
    (totalOutGas * input.buddyFactor) / Math.max(input.tankVolume, 1) / pressureAt(deepest) + input.reservePressure;

  const gasAvailable = (input.tankPressure - input.reservePressure) * input.tankVolume;
  const gasRequired = totalOutGas * (1 + input.buddyFactor);
  const totalRuntime = runtimeMin * 2;

  return {
    id: input.planId,
    caveId: input.caveId,
    name: input.name,
    targetStation: input.targetStation,
    turnPressure,
    sacRate: input.sacRate,
    depthMultiplier: input.depthMultiplier,
    buddyFactor: input.buddyFactor,
    tankVolume: input.tankVolume,
    tankPressure: input.tankPressure,
    waypoints,
    totalDistance: distance,
    maxDepth: deepest,
    estimatedRuntimeMin: totalRuntime,
    gasRequired,
    gasAvailable,
    feasible: gasAvailable >= gasRequired,
    createdAt: Date.now(),
  };
}

/** 由平差结果提供测站深度查表 */
export function depthTableFrom(stations: { name: string; z: number }[]): Map<string, number> {
  return new Map(stations.map((s) => [s.name, Math.max(0, s.z)]));
}

// 供 UI 静态展示用:倾角工具
export { clinoFromDepths, shotVector };
