// 纯函数几何:角度换算、导线向量、批次坐标推算(无 DOM 依赖,Worker/Node 均可运行)
import type { Shot } from '../types';

export const DEG = Math.PI / 180;

export function toRad(deg: number): number {
  return deg * DEG;
}

/** 归一化到 [0, 360) */
export function normAzimuth(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** 两个方位角之差,结果落在 (-180, 180] */
export function angleDelta(a: number, b: number): number {
  let d = normAzimuth(b) - normAzimuth(a);
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** 由斜距和两端深度反算倾角(度,正=向下) */
export function clinoFromDepths(length: number, depthFrom: number, depthTo: number): number {
  const dz = Math.max(-length + 1e-6, Math.min(length - 1e-6, depthTo - depthFrom));
  return Math.asin(dz / length) / DEG;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * 导线段向量。坐标约定:x=东 y=北 z=深度(向下为正)
 * 方位角自北顺时针;倾角正向下。
 */
export function shotVector(length: number, azimuthDeg: number, clinoDeg: number): Vec3 {
  const az = toRad(azimuthDeg);
  const cl = toRad(clinoDeg);
  const horiz = length * Math.cos(cl);
  return {
    x: horiz * Math.sin(az),
    y: horiz * Math.cos(az),
    z: length * Math.sin(cl),
  };
}

export function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vecScale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vecDist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** 段的观测端点(原始未平差),统一方向 from->to;反向段做坐标取反、方位加 180 */
export function shotObservation(shot: Shot): { from: string; to: string; vec: Vec3; clino: number } {
  const clino = clinoFromDepths(shot.length, shot.depthFrom, shot.depthTo);
  const fwd = shotVector(shot.length, shot.azimuth, clino);
  return { from: shot.from, to: shot.to, vec: fwd, clino };
}

/**
 * 单个批次内的独立坐标推算(批次自己的原始坐标,用于历次测量对比)。
 * 以批次内第一次出现的测站为原点,深度直接用深度表读数。
 */
export function chainBatch(shots: Shot[]): Map<string, Vec3> {
  const coords = new Map<string, Vec3>();
  const remaining = [...shots];
  if (remaining.length === 0) return coords;

  // 以第一段起点为 (0,0,深度0 基准面)
  const first = remaining[0];
  coords.set(first.from, { x: 0, y: 0, z: first.depthFrom });
  let guard = 0;
  while (remaining.length && guard++ < shots.length + 5) {
    const idx = remaining.findIndex((s) => coords.has(s.from) || coords.has(s.to));
    if (idx < 0) break;
    const s = remaining.splice(idx, 1)[0];
    const obs = shotObservation(s);
    const known = coords.get(s.from);
    if (known) {
      if (!coords.has(s.to)) coords.set(s.to, vecAdd(known, obs.vec));
    } else {
      // 已知终点,反推起点
      const knownTo = coords.get(s.to)!;
      coords.set(s.from, { x: knownTo.x - obs.vec.x, y: knownTo.y - obs.vec.y, z: knownTo.z - obs.vec.z });
    }
  }
  return coords;
}
