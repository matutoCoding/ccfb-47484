import type { Cave } from '../types';
import { STORES, idb, uid } from '../db';
import { getState, reloadCaveData, selectCave } from '../store';
import { confirmDialog, el, fmt, toast } from '../ui/dom';
import { generateDemoCave } from '../core/demo';
import type { Route } from '../router';

function modal(title: string, body: HTMLElement, onOk: () => void): void {
  const backdrop = el('div', { class: 'modal-backdrop' });
  const ok = el('button', {}, '保存');
  const cancel = el('button', { class: 'ghost' }, '取消');
  const modalEl = el('div', { class: 'modal' }, el('h3', {}, title), body, el('div', { class: 'modal-actions' }, cancel, ok));
  backdrop.append(modalEl);
  document.body.append(backdrop);
  cancel.onclick = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  ok.onclick = () => {
    onOk();
    backdrop.remove();
  };
}

export function renderCavesPage(container: HTMLElement, _route: Route): void {
  const state = getState();

  const createCave = (): void => {
    const name = el('input', { value: '新洞穴' }) as HTMLInputElement;
    const location = el('input', { value: '' }) as HTMLInputElement;
    const description = el('textarea', { rows: 3 }) as HTMLTextAreaElement;
    modal(
      '新建洞穴',
      el('div', { class: 'grid' },
        el('label', { class: 'field' }, '名称', name),
        el('label', { class: 'field' }, '位置', location),
        el('label', { class: 'field' }, '描述', description),
      ),
      async () => {
        const cave: Cave = {
          id: uid('cave'),
          name: name.value.trim() || '未命名洞穴',
          location: location.value.trim(),
          description: description.value.trim(),
          createdAt: Date.now(),
        };
        await idb.put(STORES.caves, cave);
        await reloadCaveData();
        toast('洞穴已创建', 'ok');
      },
    );
  };

  const loadDemo = async (): Promise<void> => {
    const demo = generateDemoCave();
    await idb.put(STORES.caves, demo.cave);
    await idb.bulkPut(STORES.batches, demo.batches);
    // 给 shot 补 caveId 索引字段
    const shots = demo.shots.map((s) => ({ ...s, caveId: demo.cave.id }));
    await idb.bulkPut(STORES.shots, shots);
    await selectCave(demo.cave.id);
    toast(`演示数据已生成:${shots.length} 段导线,4 处预置粗差待识别`, 'ok');
  };

  const removeCave = async (cave: Cave): Promise<void> => {
    if (!(await confirmDialog(`确定删除「${cave.name}」及其全部测量数据?此操作不可恢复。`))) return;
    const batches = await idb.getAllByIndex<{ id: string }>(STORES.batches, 'caveId', cave.id);
    const shots = await idb.getAllByIndex<{ id: string }>(STORES.shots, 'caveId', cave.id);
    const plans = await idb.getAllByIndex<{ id: string }>(STORES.plans, 'caveId', cave.id);
    const drawings = await idb.getAllByIndex<{ id: string }>(STORES.drawings, 'caveId', cave.id);
    await idb.bulkDelete(STORES.batches, batches.map((b) => b.id));
    await idb.bulkDelete(STORES.shots, shots.map((s) => s.id));
    await idb.bulkDelete(STORES.plans, plans.map((p) => p.id));
    await idb.bulkDelete(STORES.drawings, drawings.map((d) => d.id));
    await idb.delete(STORES.adjustments, cave.id);
    await idb.delete(STORES.caves, cave.id);
    if (state.currentCaveId === cave.id) {
      localStorage.removeItem('cave-survey-current-cave');
    }
    await reloadCaveData();
    toast('洞穴已删除', 'ok');
  };

  const cards = state.caves.map((cave) => {
    const shotCount = state.currentCaveId === cave.id ? state.shots.length : 0;
    return el('div', { class: 'card' },
      el('h3', {}, cave.name),
      el('dl', { class: 'kv' },
        el('dt', {}, '位置'), el('dd', {}, cave.location || '—'),
        el('dt', {}, '描述'), el('dd', {}, cave.description || '—'),
        el('dt', {}, '建立时间'), el('dd', {}, new Date(cave.createdAt).toLocaleString()),
      ),
      el('div', { style: 'display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;' },
        el('button', {
          onclick: () => selectCave(cave.id),
        }, '进入洞穴'),
        el('button', { class: 'ghost danger', onclick: () => removeCave(cave) }, '删除'),
        shotCount ? el('span', { class: 'muted', style: 'align-self:center;' }, `当前库内 ${shotCount} 段导线`) : null,
      ),
    );
  });

  container.replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {},
        el('h2', {}, '洞穴档案'),
        el('div', { class: 'sub' }, '管理水下洞穴项目,每个洞穴独立保存测量批次、平差结果、潜水计划与图纸')),
      el('div', { style: 'display:flex;gap:10px;' },
        el('button', { onclick: createCave }, '＋ 新建洞穴'),
        el('button', { class: 'ghost', onclick: loadDemo }, '载入 300 段演示洞穴'),
      ),
    ),
    state.caves.length
      ? el('div', { class: 'grid cols-2' }, ...cards)
      : el('div', { class: 'empty' },
        el('div', { style: 'font-size:16px;margin-bottom:8px;' }, '还没有洞穴数据'),
        el('div', {}, '点击右上角「载入 300 段演示洞穴」生成含闭合环与粗差的测试工程,或手动新建。'),
      ),
  );

  void fmt;
}
