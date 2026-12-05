// 通道重建 Web Worker:接收平差坐标与导线,后台生成网格,Transferable 零拷贝回传
/// <reference lib="webworker" />
import type { PassageGeometry, Shot } from '../types';
import { buildPassageGeometry, toStationPoints, type StationPoint } from '../core/passage';

export interface BuildRequest {
  type: 'build';
  shots: Shot[];
  stations: { name: string; x: number; y: number; z: number }[];
  roughness: number;
}

export interface BuildResponse {
  type: 'built';
  geometry: PassageGeometry;
}

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = (ev: MessageEvent<BuildRequest>) => {
  const msg = ev.data;
  if (msg.type !== 'build') return;
  const t0 = workerScope.performance.now();
  const pointMap: Map<string, StationPoint> = toStationPoints(msg.stations, msg.shots);
  const result = buildPassageGeometry(msg.shots, pointMap, { roughness: msg.roughness });
  const t1 = workerScope.performance.now();

  const response: BuildResponse = {
    type: 'built',
    geometry: {
      ...result,
      elapsedMs: t1 - t0,
    },
  };
  workerScope.postMessage(
    response,
    [
      result.positions.buffer,
      result.normals.buffer,
      result.indices.buffer,
      result.uvs.buffer,
      result.colors.buffer,
    ],
  );
};
