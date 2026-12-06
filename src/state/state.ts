// 全局内存状态 + 订阅，IndexedDB 为持久层
import { db } from '../core/db';
import { generateDemoCave } from '../core/demoData';
import { reconstruct } from '../workers/client';
import type {
  AdjustmentResult,
  Cave,
  DivePlan,
  DrawingMeta,
  SurveyBatch,
  SurveyLeg,
  TunnelGeometry,
} from '../core/types';

export interface AppState {
  caves: Cave[];
  currentCaveId: string | null;
  batches: SurveyBatch[];
  legs: SurveyLeg[];
  adjustment: AdjustmentResult | null;
  geometry: TunnelGeometry | null;
  plans: DivePlan[];
  drawings: DrawingMeta[];
  reconstructing: boolean;
  lastBuildMs: number | null;
}

type Listener = (state: AppState) => void;

const state: AppState = {
  caves: [],
  currentCaveId: null,
  batches: [],
  legs: [],
  adjustment: null,
  geometry: null,
  plans: [],
  drawings: [],
  reconstructing: false,
  lastBuildMs: null,
};

const listeners = new Set<Listener>();

export function getState(): AppState {
  return state;
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(): void {
  for (const fn of listeners) fn(state);
}

export async function initStore(): Promise<void> {
  state.caves = await db.all<Cave>('caves');
  if (state.caves.length === 0) {
    // 首次启动：写入 300 段合成测试洞穴
    const demo = generateDemoCave();
    await db.put('caves', demo.cave);
    await db.bulkPut('batches', demo.batches);
    await db.bulkPut('legs', demo.legs);
    state.caves = [demo.cave];
  }
  state.currentCaveId = state.caves[0]?.id ?? null;
  await loadCaveData(state.currentCaveId);
  emit();
}

export async function loadCaveData(caveId: string | null): Promise<void> {
  state.currentCaveId = caveId;
  if (!caveId) {
    state.batches = [];
    state.legs = [];
    state.adjustment = null;
    state.geometry = null;
    state.plans = [];
    state.drawings = [];
    emit();
    return;
  }
  state.batches = await db.byIndex<SurveyBatch>('batches', 'caveId', caveId);
  state.legs = await db.byIndex<SurveyLeg>('legs', 'caveId', caveId);
  state.plans = await db.byIndex<DivePlan>('plans', 'caveId', caveId);
  state.drawings = await db.byIndex<DrawingMeta>('drawings', 'caveId', caveId);
  state.adjustment = (await db.all<AdjustmentResult>('adjustments')).find((a) => a.caveId === caveId) ?? null;
  state.geometry = null; // 几何不持久化，按需在 Worker 重建
  state.lastBuildMs = null;
  emit();
}

/** 触发 Worker 重建（平差 + 通道），结果写回状态并缓存平差结果 */
export async function runReconstruction(): Promise<void> {
  if (!state.currentCaveId || state.legs.length === 0) return;
  state.reconstructing = true;
  emit();
  try {
    const res = await reconstruct(state.currentCaveId, state.legs);
    if (!res.ok || !res.geometry || !res.adjustment) {
      throw new Error(res.error ?? '重建失败');
    }
    state.geometry = res.geometry;
    state.adjustment = res.adjustment;
    state.lastBuildMs = res.totalMs;
    await db.put('adjustments', { id: `adj-${res.adjustment.caveId}`, ...res.adjustment });
  } finally {
    state.reconstructing = false;
    emit();
  }
}

export async function saveLeg(leg: SurveyLeg): Promise<void> {
  await db.put('legs', leg);
  const i = state.legs.findIndex((l) => l.id === leg.id);
  if (i >= 0) state.legs[i] = leg;
  else state.legs.push(leg);
  emit();
}

export async function deleteLeg(id: string): Promise<void> {
  await db.remove('legs', id);
  state.legs = state.legs.filter((l) => l.id !== id);
  emit();
}

export async function saveBatch(batch: SurveyBatch): Promise<void> {
  await db.put('batches', batch);
  const i = state.batches.findIndex((b) => b.id === batch.id);
  if (i >= 0) state.batches[i] = batch;
  else state.batches.push(batch);
  emit();
}

export async function saveCave(cave: Cave): Promise<void> {
  await db.put('caves', cave);
  const i = state.caves.findIndex((c) => c.id === cave.id);
  if (i >= 0) state.caves[i] = cave;
  else state.caves.push(cave);
  emit();
}

export async function savePlan(plan: DivePlan): Promise<void> {
  await db.put('plans', plan);
  const i = state.plans.findIndex((p) => p.id === plan.id);
  if (i >= 0) state.plans[i] = plan;
  else state.plans.push(plan);
  emit();
}

export async function deletePlan(id: string): Promise<void> {
  await db.remove('plans', id);
  state.plans = state.plans.filter((p) => p.id !== id);
  emit();
}

export async function saveDrawing(meta: DrawingMeta): Promise<void> {
  await db.put('drawings', meta);
  state.drawings.push(meta);
  emit();
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}
