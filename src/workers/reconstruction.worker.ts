// 三维通道重建 Worker：平差 + 网格生成全部移出主线程
import { adjustNetwork } from '../core/adjustment';
import { buildTunnelGeometry } from '../core/tunnel';
import type { SurveyLeg, TunnelGeometry } from '../core/types';

export interface ReconstructRequest {
  caveId: string;
  legs: SurveyLeg[];
}

export interface ReconstructResponse {
  caveId: string;
  ok: boolean;
  error?: string;
  geometry?: TunnelGeometry;
  adjustment?: ReturnType<typeof adjustNetwork>;
  totalMs: number;
}

const t0 = Date.now();

self.onmessage = (ev: MessageEvent<ReconstructRequest>) => {
  const { caveId, legs } = ev.data;
  try {
    const adjustment = adjustNetwork(legs, caveId);
    const geometry = buildTunnelGeometry(adjustment.stations, legs);
    const response: ReconstructResponse = {
      caveId,
      ok: true,
      geometry,
      adjustment,
      totalMs: Date.now() - t0,
    };
    // 转移大缓冲，零拷贝交回主线程
    const transfers: Transferable[] = [
      geometry.positions.buffer,
      geometry.normals.buffer,
      geometry.indices.buffer,
      geometry.depths.buffer,
      geometry.stationRefs.buffer,
    ];
    (self as unknown as Worker).postMessage(response, transfers);
  } catch (err) {
    const response: ReconstructResponse = {
      caveId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      totalMs: Date.now() - t0,
    };
    (self as unknown as Worker).postMessage(response);
  }
};
