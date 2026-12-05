// 全局应用状态:当前洞穴 + 发布订阅,数据持久化全部走 IndexedDB
import type { Cave, DivePlan, Drawing, Shot, SurveyBatch, AdjustmentResult } from './types';
import { STORES, idb } from './db';

export interface AppState {
  currentCaveId: string | null;
  caves: Cave[];
  batches: SurveyBatch[];
  shots: Shot[];
  adjustment: AdjustmentResult | null;
  plans: DivePlan[];
  drawings: Drawing[];
}

type Listener = (state: AppState) => void;

const LS_KEY = 'cave-survey-current-cave';

const state: AppState = {
  currentCaveId: localStorage.getItem(LS_KEY),
  caves: [],
  batches: [],
  shots: [],
  adjustment: null,
  plans: [],
  drawings: [],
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

export async function loadCaves(): Promise<void> {
  state.caves = await idb.getAll<Cave>(STORES.caves);
  if (!state.currentCaveId || !state.caves.some((c) => c.id === state.currentCaveId)) {
    state.currentCaveId = state.caves[0]?.id ?? null;
    if (state.currentCaveId) localStorage.setItem(LS_KEY, state.currentCaveId);
  }
  emit();
}

export async function selectCave(caveId: string): Promise<void> {
  state.currentCaveId = caveId;
  localStorage.setItem(LS_KEY, caveId);
  await reloadCaveData();
}

export async function reloadCaveData(): Promise<void> {
  const caveId = state.currentCaveId;
  if (!caveId) {
    state.batches = [];
    state.shots = [];
    state.adjustment = null;
    state.plans = [];
    state.drawings = [];
    emit();
    return;
  }
  const [batches, shots, adjustment, plans, drawings] = await Promise.all([
    idb.getAllByIndex<SurveyBatch>(STORES.batches, 'caveId', caveId),
    idb.getAllByIndex<Shot>(STORES.shots, 'caveId', caveId),
    idb.get<AdjustmentResult>(STORES.adjustments, caveId),
    idb.getAllByIndex<DivePlan>(STORES.plans, 'caveId', caveId),
    idb.getAllByIndex<Drawing>(STORES.drawings, 'caveId', caveId),
  ]);
  state.batches = batches.sort((a, b) => a.diveDate.localeCompare(b.diveDate));
  state.shots = shots;
  state.adjustment = adjustment ?? null;
  state.plans = plans;
  state.drawings = drawings;
  emit();
}

export function setAdjustment(result: AdjustmentResult): void {
  state.adjustment = result;
  emit();
}

export function notifyChange(): void {
  emit();
}
