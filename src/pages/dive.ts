import type { DivePlan } from '../types';
import { STORES, idb, uid } from '../db';
import { getState, reloadCaveData } from '../store';
import { computeDivePlan, depthTableFrom } from '../core/diveplan';
import { buildGraph, shortestPath } from '../core/graph';
import { confirmDialog, el, fmt, toast } from '../ui/dom';
import type { Route } from '../router';

export function renderDivePage(container: HTMLElement, _route: Route): void {
  const state = getState();
  if (!state.currentCaveId || !state.adjustment) {
    container.replaceChildren(el('div', { class: 'empty' }, '需要先完成导线平差,才能基于平差坐标规划潜水。'));
    return;
  }

  const graph = buildGraph(state.shots);
  const entry = graph.stations[0];
  const depthTable = depthTableFrom(state.adjustment.stations);

  const createPlan = (): void => {
    const name = el('input', { value: `潜水计划 ${state.plans.length + 1}` }) as HTMLInputElement;
    const target = el('select', {}, ...graph.stations.map((s) =>
      el('option', { value: s, selected: s === graph.stations[graph.stations.length - 1] }, s))) as HTMLSelectElement;
    const sac = el('input', { type: 'number', step: '0.5', value: '18' }) as HTMLInputElement;
    const depthMul = el('input', { type: 'number', step: '0.1', value: '1.15' }) as HTMLInputElement;
    const buddy = el('input', { type: 'number', step: '0.1', value: '1.0' }) as HTMLInputElement;
    const tankVol = el('input', { type: 'number', step: '1', value: '12' }) as HTMLInputElement;
    const tankP = el('input', { type: 'number', step: '10', value: '200' }) as HTMLInputElement;
    const reserve = el('input', { type: 'number', step: '5', value: '50' }) as HTMLInputElement;

    const backdrop = el('div', { class: 'modal-backdrop' });
    const ok = el('button', {}, '计算计划');
    const cancel = el('button', { class: 'ghost' }, '取消');
    backdrop.append(
      el('div', { class: 'modal' },
        el('h3', {}, '新建潜水计划'),
        el('p', { class: 'muted', style: 'margin-top:0;' },
          `入口测站 ${entry};游动速度按 10 m/min 估算;回程气量按三分之二法则预留(去程 × 双人系数)。`),
        el('div', { class: 'grid' },
          el('label', { class: 'field' }, '计划名称', name),
          el('label', { class: 'field' }, '目标测站', target),
          el('div', { class: 'form-row' },
            el('label', { class: 'field' }, 'SAC 常压耗气 (L/min)', sac),
            el('label', { class: 'field' }, '深度难度系数', depthMul),
            el('label', { class: 'field' }, '双人安全系数', buddy),
          ),
          el('div', { class: 'form-row' },
            el('label', { class: 'field' }, '气瓶容积 (L)', tankVol),
            el('label', { class: 'field' }, '充装压力 (bar)', tankP),
            el('label', { class: 'field' }, '余压储备 (bar)', reserve),
          ),
        ),
        el('div', { class: 'modal-actions' }, cancel, ok),
      ),
    );
    document.body.append(backdrop);
    const close = () => backdrop.remove();
    cancel.onclick = close;
    backdrop.addEventListener('click', (e) => e.target === backdrop && close());
    ok.onclick = async () => {
      const plan = computeDivePlan(
        {
          planId: uid('plan'),
          caveId: state.currentCaveId!,
          name: name.value.trim() || '潜水计划',
          targetStation: target.value,
          entryStation: entry,
          sacRate: Number(sac.value),
          depthMultiplier: Number(depthMul.value),
          buddyFactor: Number(buddy.value),
          tankVolume: Number(tankVol.value),
          tankPressure: Number(tankP.value),
          reservePressure: Number(reserve.value),
        },
        state.shots,
        depthTable,
      );
      if (!plan) {
        toast('目标测站不可达(与入口不在同一连通片)', 'error');
        return;
      }
      await idb.put(STORES.plans, plan);
      await reloadCaveData();
      close();
      toast(plan.feasible ? '计划可行,已保存' : '气量不足,计划不可行!', plan.feasible ? 'ok' : 'error');
    };
  };

  const removePlan = async (plan: DivePlan) => {
    if (!(await confirmDialog(`删除计划「${plan.name}」?`))) return;
    await idb.delete(STORES.plans, plan.id);
    await reloadCaveData();
  };

  const planCard = (plan: DivePlan) => {
    const path = shortestPath(graph, entry, plan.targetStation);
    return el('div', { class: 'card' },
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;' },
        el('h3', { style: 'margin:0;' }, plan.name),
        el('span', { class: `badge ${plan.feasible ? 'ok' : 'danger'}` }, plan.feasible ? '气量可行' : '气量不足'),
      ),
      el('dl', { class: 'kv', style: 'margin:12px 0;' },
        el('dt', {}, '路线'), el('dd', {}, `${entry} → ${plan.targetStation}(${path?.stations.length ?? 0} 站)`),
        el('dt', {}, '单程距离 / 往返'), el('dd', {}, `${fmt(plan.totalDistance, 1)} m / ${fmt(plan.totalDistance * 2, 1)} m`),
        el('dt', {}, '最大深度'), el('dd', {}, `${fmt(plan.maxDepth, 1)} m`),
        el('dt', {}, '预计往返时间'), el('dd', {}, `${fmt(plan.estimatedRuntimeMin, 0)} min`),
        el('dt', {}, '回程表压(转折点)'), el('dd', { class: 'warn-text' }, `≥ ${fmt(plan.turnPressure, 1)} bar 必须返程`),
        el('dt', {}, '总需气量 / 可用气量'), el('dd', {},
          `${fmt(plan.gasRequired, 0)} L / ${fmt(plan.gasAvailable, 0)} L`),
      ),
      el('div', { class: 'table-wrap', style: 'max-height:280px;' },
        el('table', {},
          el('thead', {}, el('tr', {},
            el('th', {}, '测站'), el('th', { class: 'num' }, '累计距离(m)'),
            el('th', { class: 'num' }, '深度(m)'), el('th', { class: 'num' }, '压力(bar)'),
            el('th', { class: 'num' }, '已耗气(L)'), el('th', { class: 'num' }, '回程预留(L)'))),
          el('tbody', {}, ...plan.waypoints.map((wp) =>
            el('tr', {},
              el('td', {}, wp.station),
              el('td', { class: 'num' }, fmt(wp.distance, 1)),
              el('td', { class: 'num' }, fmt(wp.depth, 1)),
              el('td', { class: 'num' }, fmt(wp.pressure, 2)),
              el('td', { class: 'num' }, fmt(wp.gasUsed, 0)),
              el('td', { class: 'num warn-text' }, fmt(wp.gasReturn, 0)),
            ))),
        ),
      ),
      el('div', { style: 'margin-top:10px;' },
        el('button', { class: 'small danger ghost', onclick: () => removePlan(plan) }, '删除计划')),
    );
  };

  container.replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {},
        el('h2', {}, '潜水计划'),
        el('div', { class: 'sub' }, '沿最短导线路径逐站计算环境压力与耗气,按三分之二法则给出每个回程点的预留气量和转折表压')),
      el('button', { onclick: createPlan }, '＋ 新建潜水计划'),
    ),
    state.plans.length
      ? el('div', { class: 'grid cols-2' }, ...state.plans.map(planCard))
      : el('div', { class: 'empty' }, '还没有潜水计划。'),
  );
}
