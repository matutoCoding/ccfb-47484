import type { SurveyBatch, Shot } from '../types';
import { STORES, idb, uid } from '../db';
import { getState, reloadCaveData } from '../store';
import { chainBatch } from '../core/geometry';
import { confirmDialog, el, toast } from '../ui/dom';
import type { Route } from '../router';

function batchStats(shots: Shot[]): { count: number; length: number; stations: number; splay: number } {
  const stations = new Set<string>();
  let length = 0;
  let splay = 0;
  for (const s of shots) {
    length += s.length;
    stations.add(s.from);
    stations.add(s.to);
    if (s.kind === 'splay') splay++;
  }
  return { count: shots.length, length, stations: stations.size, splay };
}

/** 批次原始轨迹缩略 SVG(平面,未平差坐标) */
function traceSvg(shots: Shot[]): string {
  const coords = chainBatch(shots);
  const pts = [...coords.values()];
  if (pts.length < 2) return '';
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const w = 260;
  const h = 130;
  const pad = 10;
  const sx = (w - pad * 2) / Math.max(1e-6, maxX - minX);
  const sy = (h - pad * 2) / Math.max(1e-6, maxY - minY);
  const s = Math.min(sx, sy);
  const px = (x: number) => pad + (x - minX) * s;
  const py = (y: number) => h - pad - (y - minY) * s;
  const lines = shots
    .filter((sh) => coords.has(sh.from) && coords.has(sh.to))
    .map((sh) => {
      const a = coords.get(sh.from)!;
      const b = coords.get(sh.to)!;
      return `<line x1="${px(a.x).toFixed(1)}" y1="${py(a.y).toFixed(1)}" x2="${px(b.x).toFixed(1)}" y2="${py(b.y).toFixed(1)}" stroke="#38b6c9" stroke-width="1.4" opacity="0.85"/>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${lines}</svg>`;
}

export function renderBatchesPage(container: HTMLElement, _route: Route): void {
  const state = getState();
  if (!state.currentCaveId) {
    container.replaceChildren(el('div', { class: 'empty' }, '请先在「洞穴」页选择或创建一个洞穴。'));
    return;
  }

  const shotsByBatch = new Map<string, Shot[]>();
  for (const s of state.shots) {
    const arr = shotsByBatch.get(s.batchId) ?? [];
    arr.push(s);
    shotsByBatch.set(s.batchId, arr);
  }

  const createBatch = (): void => {
    const name = el('input', {}) as HTMLInputElement;
    const diveDate = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10) }) as HTMLInputElement;
    const team = el('input', {}) as HTMLInputElement;
    const instrument = el('input', { value: '罗盘 + 深度表' }) as HTMLInputElement;
    const note = el('textarea', { rows: 2 }) as HTMLTextAreaElement;
    const backdrop = el('div', { class: 'modal-backdrop' });
    const ok = el('button', {}, '保存');
    const cancel = el('button', { class: 'ghost' }, '取消');
    backdrop.append(
      el('div', { class: 'modal' },
        el('h3', {}, '新建测量批次'),
        el('div', { class: 'grid' },
          el('label', { class: 'field' }, '批次名称', name),
          el('label', { class: 'field' }, '潜水日期', diveDate),
          el('label', { class: 'field' }, '潜伴 / 记录员', team),
          el('label', { class: 'field' }, '仪器', instrument),
          el('label', { class: 'field' }, '备注', note),
        ),
        el('div', { class: 'modal-actions' }, cancel, ok),
      ),
    );
    document.body.append(backdrop);
    const close = () => backdrop.remove();
    cancel.onclick = close;
    backdrop.addEventListener('click', (e) => e.target === backdrop && close());
    ok.onclick = async () => {
      const batch: SurveyBatch = {
        id: uid('batch'),
        caveId: state.currentCaveId!,
        name: name.value.trim() || '未命名批次',
        diveDate: diveDate.value,
        team: team.value.trim(),
        instrument: instrument.value.trim(),
        note: note.value.trim(),
        createdAt: Date.now(),
      };
      await idb.put(STORES.batches, batch);
      await reloadCaveData();
      close();
      toast('批次已创建,可在「导线」页录入段数据', 'ok');
    };
  };

  const removeBatch = async (batch: SurveyBatch): Promise<void> => {
    if (!(await confirmDialog(`删除批次「${batch.name}」及其 ${shotsByBatch.get(batch.id)?.length ?? 0} 段导线?`))) return;
    const ids = (shotsByBatch.get(batch.id) ?? []).map((s) => s.id);
    await idb.bulkDelete(STORES.shots, ids);
    await idb.delete(STORES.batches, batch.id);
    await idb.delete(STORES.adjustments, state.currentCaveId!);
    await reloadCaveData();
    toast('批次已删除,平差结果已作废需重算', 'ok');
  };

  const cards = state.batches.map((batch, idx) => {
    const shots = shotsByBatch.get(batch.id) ?? [];
    const st = batchStats(shots);
    return el('div', { class: 'card' },
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;' },
        el('h3', { style: 'margin:0;' }, `${idx + 1}. ${batch.name}`),
        el('span', { class: 'badge info' }, batch.diveDate),
      ),
      el('dl', { class: 'kv', style: 'margin:' + '12px 0;' },
        el('dt', {}, '潜伴'), el('dd', {}, batch.team || '—'),
        el('dt', {}, '仪器'), el('dd', {}, batch.instrument || '—'),
        el('dt', {}, '段数 / 测站'), el('dd', {}, `${st.count} 段 / ${st.stations} 站${st.splay ? `(含 ${st.splay} 支导线)` : ''}`),
        el('dt', {}, '累计长度'), el('dd', {}, `${st.length.toFixed(1)} m`),
        el('dt', {}, '备注'), el('dd', {}, batch.note || '—'),
      ),
      el('div', { innerHTML: traceSvg(shots) }),
      el('div', { style: 'display:flex;gap:8px;margin-top:10px;' },
        el('button', { class: 'small danger ghost', onclick: () => removeBatch(batch) }, '删除批次'),
      ),
    );
  });

  container.replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {},
        el('h2', {}, '测量批次'),
        el('div', { class: 'sub' }, '一次进洞/潜水为一个批次;各批次独立推算坐标,合并后统一平差。下方缩略图为该批次原始(未平差)轨迹')),
      el('button', { onclick: createBatch }, '＋ 新建批次'),
    ),
    state.batches.length
      ? el('div', { class: 'grid cols-2' }, ...cards)
      : el('div', { class: 'empty' }, '当前洞穴还没有测量批次。'),
  );
}
