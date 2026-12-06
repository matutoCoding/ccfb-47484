import { getState, newId, saveBatch } from '../../state/state';
import { el, field, openModal, textInput, toast } from '../components/modal';
import type { SurveyBatch } from '../../core/types';

export function renderBatchesPage(): void {
  const root = document.getElementById('pageRoot')!;
  const s = getState();
  root.innerHTML = '';

  const head = el('div', { class: 'page-head' },
    el('div', {},
      el('h1', { class: 'page-title' }, '测量批次（潜水记录）'),
      el('div', { class: 'page-desc' }, '一次潜水 = 一个批次；同站名导线在平差时自动合并为同一测站网络。'),
    ),
    el('button', { onClick: () => batchEditor(null) }, '＋ 新建批次'),
  );

  const rows = s.batches.map((b) => {
    const count = s.legs.filter((l) => l.batchId === b.id).length;
    return el('tr', {},
      el('td', {}, b.name),
      el('td', { class: 'num' }, b.diveDate),
      el('td', {}, b.team),
      el('td', { class: 'num' }, el('span', { class: 'badge info' }, `${count} 段`)),
      el('td', { class: 'muted' }, b.note || '—'),
      el('td', {}, el('button', { class: 'small ghost', onClick: () => batchEditor(b) }, '编辑')),
    );
  });

  const table = el('div', { class: 'table-wrap' },
    el('table', {},
      el('thead', {}, el('tr', {},
        el('th', {}, '批次名称'), el('th', {}, '潜水日期'), el('th', {}, '队员'),
        el('th', {}, '导线数'), el('th', {}, '备注'), el('th', {}, '操作'),
      )),
      el('tbody', {}, ...(rows.length ? rows : [el('tr', {}, el('td', { colspan: '6', class: 'muted' }, '暂无批次'))])),
    ),
  );

  root.append(head, table);
}

function batchEditor(batch: SurveyBatch | null): void {
  const s = getState();
  const name = textInput(batch?.name ?? '');
  const date = el('input', { type: 'date', value: batch?.diveDate ?? new Date().toISOString().slice(0, 10) }) as HTMLInputElement;
  const team = textInput(batch?.team ?? '洞潜队');
  const note = el('input', { type: 'text', value: batch?.note ?? '' }) as HTMLInputElement;
  const form = el('div', { class: 'form-grid' },
    field('批次名称', name),
    field('潜水日期', date),
    field('队员', team),
    el('div', { class: 'wide' }, field('备注', note)),
  );
  openModal(batch ? '编辑批次' : '新建批次', form, (modal) => {
    modal.append(el('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:18px' },
      el('button', {
        onClick: async () => {
          if (!s.currentCaveId) return toast('请先选择洞穴', 'warn');
          if (!name.value.trim()) return toast('名称不能为空', 'warn');
          const next: SurveyBatch = {
            id: batch?.id ?? newId('batch'),
            caveId: s.currentCaveId,
            name: name.value.trim(),
            diveDate: date.value,
            team: team.value,
            note: note.value,
            createdAt: batch?.createdAt ?? Date.now(),
          };
          await saveBatch(next);
          (modal.parentElement as HTMLElement)?.remove();
          toast('批次已保存');
        },
      }, '保存'),
    ));
  });
}
