// 导线观测 → 三维位移向量
import { deg2rad } from './vector';
import type { SurveyLeg, Vec3 } from './types';

/**
 * 方位角 az（0=北,顺时针）+ 倾角 inc（负=向下）+ 长度 L
 * 局部坐标：X=东 Y=北 Z=深度（向下正）
 */
export function legVector(length: number, azimuthDeg: number, inclinationDeg: number): Vec3 {
  const az = deg2rad(azimuthDeg);
  const inc = deg2rad(inclinationDeg);
  const horiz = length * Math.cos(inc);
  return {
    x: horiz * Math.sin(az),
    y: horiz * Math.cos(az),
    z: -length * Math.sin(inc), // 俯角 inc<0 → z 增加（更深）
  };
}

/** 由两站坐标反算等效观测：长度、方位、倾角 */
export function inverseObservation(delta: Vec3): { length: number; azimuth: number; inclination: number } {
  const l = Math.sqrt(delta.x * delta.x + delta.y * delta.y + delta.z * delta.z);
  const horiz = Math.sqrt(delta.x * delta.x + delta.y * delta.y);
  const azimuth = (Math.atan2(delta.x, delta.y) * 180) / Math.PI; // 北起顺时针
  const inclination = (-Math.atan2(delta.z, horiz) * 180) / Math.PI;
  return {
    length: l,
    azimuth: (azimuth + 360) % 360,
    inclination,
  };
}

/** 仅用原始观测、从指定根站出发做自由坐标推算（用于平差前闭合差与批次对比） */
export function deadReckon(
  legs: SurveyLeg[],
  rootStation: string,
  root: Vec3 = { x: 0, y: 0, z: 0 },
): Map<string, Vec3> {
  const coords = new Map<string, Vec3>();
  coords.set(rootStation, root);
  // 邻接表（无向）
  const adj = new Map<string, { other: string; leg: SurveyLeg; sign: 1 | -1 }[]>();
  for (const leg of legs) {
    if (!adj.has(leg.fromStation)) adj.set(leg.fromStation, []);
    if (!adj.has(leg.toStation)) adj.set(leg.toStation, []);
    adj.get(leg.fromStation)!.push({ other: leg.toStation, leg, sign: 1 });
    adj.get(leg.toStation)!.push({ other: leg.fromStation, leg, sign: -1 });
  }
  const queue = [rootStation];
  while (queue.length) {
    const cur = queue.shift()!;
    const curPos = coords.get(cur)!;
    for (const edge of adj.get(cur) ?? []) {
      if (coords.has(edge.other)) continue;
      const v = legVector(edge.leg.length, edge.leg.azimuth, edge.leg.inclination);
      const delta = edge.sign === 1 ? v : { x: -v.x, y: -v.y, z: -v.z };
      coords.set(edge.other, {
        x: curPos.x + delta.x,
        y: curPos.y + delta.y,
        z: curPos.z + delta.z,
      });
      queue.push(edge.other);
    }
  }
  return coords;
}
