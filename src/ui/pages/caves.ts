import { getState, loadCaveData, newId, saveCave } from '../../state/state';
import { el, field, openModal, textInput, toast } from '../components/modal';
import type { Cave } from '../../core/types';

export function renderCavesPage(): void {
  const root = document.getElementById('pageRoot')!;
  const s = getState();
  root.innerHTML = '';

  const head = el('div', { class: 'page-head' },
    el('div', {},
      el('h1', { class: 'page-title' }, '洞穴档案'),
      el('div', { class: 'page-desc' }, '管理洞穴基础信息；首次启动已自动生成 300 段导线的测试洞穴。'),
    ),
    el('button', {
      onClick: () => caveEditor(null),
    }, '＋ 新建洞穴'),
  );

  const cards = el('div', { class: 'grid grid-3' });
  for (const cave of s.caves) {
    const legCount = cave.id === s.currentCaveId ? s.legs.length : 0;
    const card = el('div', { class: 'card stat' },
      el('div', { class: 'stat-label' }, cave.location),
      el('div', { style: 'font-size:17px;font-weight:700' }, cave.name),
      el('div', { class: 'muted', style: 'font-size:12px;min-height:34px' }, cave.description),
      el('div', { class: 'pill-row', style: 'margin-top:8px' },
        el('span', { class: 'badge info' }, cave.id === s.currentCaveId ? '当前洞穴' : '点击切换'),
        legCount ? el('span', { class: 'badge ok' }, `${legCount} 段导线`) : el('span', {}, ''),
      ),
      el('div', { style: 'display:flex;gap:8px;margin-top:12px' },
        el('button', {
          class: 'small',
          onClick: () => loadCaveData(cave.id),
        }, '切换'),
        el('button', {
          class: 'small ghost',
          onClick: () => caveEditor(cave),
        }, '编辑'),
      ),
    );
    cards.append(card);
  }

  root.append(head, cards);
}

function caveEditor(cave: Cave | null): void {
  const name = textInput(cave?.name ?? '');
  const location = textInput(cave?.location ?? '');
  const desc = el('input', { type: 'text', value: cave?.description ?? '' }) as HTMLInputElement;
  const form = el('div', { class: 'form-grid' },
    field('洞穴名称', name),
    field('位置', location),
    el('div', { class: 'wide' }, field('描述', desc)),
  );
  openModal(cave ? '编辑洞穴' : '新建洞穴', form, (modal) => {
    const actions = el('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:18px' },
      el('button', {
        onClick: async () => {
          if (!name.value.trim()) return toast('名称不能为空', 'warn');
          const next: Cave = {
            id: cave?.id ?? newId('cave'),
            name: name.value.trim(),
            location: location.value.trim(),
            description: desc.value.trim(),
            createdAt: cave?.createdAt ?? Date.now(),
          };
          await saveCave(next);
          if (!cave) await loadCaveData(next.id);
          modal.querySelector('.modal-mask, .modal')?.closest('body');
          (modal.parentElement as HTMLElement)?.remove();
          toast('洞穴已保存');
        },
      }, '保存'),
    );
    modal.append(actions);
  });
}
