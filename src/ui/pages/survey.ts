import { getState, newId, runReconstruction, saveLeg, deleteLeg } from '../../state/state';
import { el, field, fmt, numInput, openModal, textInput, toast } from '../components/modal';
import type { SurveyLeg } from '../../core/types';

export function renderSurveyPage(): void {
  const root = document.getElementById('pageRoot')!;
  const s = getState();
  root.innerHTML = '';

  const adj = s.adjustment;
  const flaggedCount = adj?.legs.filter((l) => l.flagged).length ?? 0;
  const loopCount = adj?.loops.length ?? 0;

  const stats = el('div', { class: 'grid grid-3', style: 'margin-bottom:18px' },
    statCard('导线总数', String(s.legs.length), 'accent'),
    statCard('独立闭合环', String(loopCount), adj && adj.worstRatio > 0 ? 'ok' : ''),
    statCard('可疑粗差段', String(flaggedCount), flaggedCount ? 'warn' : 'ok'),
  );

  const head = el('div', { class: 'page-head' },
    el('div', {},
      el('h1', { class: 'page-title' }, '导线测量与闭合平差'),
      el('div', { class: 'page-desc' }, '录入长度/方位/倾角/深度/LRUD；平差采用稳健加权最小二乘，粗差段自动降权并标红。'),
    ),
  );

  const batchFilter = el('select', {},
    el('option', { value: '' }, '全部批次'),
    ...s.batches.map((b) => el('option', { value: b.id }, b.name)),
  ) as HTMLSelectElement;
  const onlyFlagged = el('input', { type: 'checkbox' }) as HTMLInputElement;

  const toolbar = el('div', { class: 'toolbar' },
    el('button', { onClick: () => legEditor(null) }, '＋ 录入导线'),
    el('button', {
      class: s.reconstructing ? '' : 'ghost',
      onClick: () => runReconstruction().then(() => toast('平差与重建完成')).catch((e) => toast(e.message, 'err')),
      ...(s.reconstructing ? { disabled: 'true' } : {}),
    }, s.reconstructing ? '平差中…' : '⟳ 执行闭合平差'),
    el('label', { class: 'muted', style: 'display:flex;align-items:center;gap:6px;font-size:12px' }, '批次', batchFilter),
    el('label', { class: 'muted', style: 'display:flex;align-items:center;gap:6px;font-size:12px' }, '只看可疑段', onlyFlagged),
    el('div', { class: 'spacer' }),
    adj ? el('span', { class: 'badge info' }, `最差环线相对闭合差 1/${Math.round(adj.worstRatio)} · 迭代 ${adj.iterations} 次`) : el('span', { class: 'muted' }, '尚未平差'),
  );

  const tableWrap = el('div', { class: 'table-wrap scroll-y' });

  function drawTable(): void {
    const adjMap = new Map((adj?.legs ?? []).map((l) => [l.legId, l]));
    const filtered = s.legs.filter((l) => {
      if (batchFilter.value && l.batchId !== batchFilter.value) return false;
      if (onlyFlagged.checked && !adjMap.get(l.id)?.flagged) return false;
      return true;
    });
    const rows = filtered.map((leg) => {
      const a = adjMap.get(leg.id);
      const tr = el('tr', {},
        el('td', { class: 'mono' }, leg.id),
        el('td', {}, s.batches.find((b) => b.id === leg.batchId)?.name ?? leg.batchId),
        el('td', { class: 'mono' }, `${leg.fromStation}→${leg.toStation}`),
        el('td', { class: 'num' }, fmt(leg.length, 2)),
        el('td', { class: 'num' }, fmt(leg.azimuth, 1)),
        el('td', { class: 'num' }, fmt(leg.inclination, 1)),
        el('td', { class: 'num' }, `${fmt(leg.depthFrom, 1)}/${fmt(leg.depthTo, 1)}`),
        el('td', { class: 'num muted' }, `L${fmt(leg.left, 1)} R${fmt(leg.right, 1)} U${fmt(leg.up, 1)} D${fmt(leg.down, 1)}`),
        el('td', {}, a
          ? el('div', { style: 'display:flex;gap:4px;flex-wrap:wrap' },
            a.flagged ? el('span', { class: 'badge danger' }, `粗差 ${fmt(a.normalizedResidual, 1)}σ`) : el('span', { class: 'badge ok' }, `${fmt(a.normalizedResidual, 1)}σ`),
            el('span', { class: 'muted mono', style: 'font-size:11px' },
              `ΔL${fmt(a.dLength, 3)}m ΔA${fmt(a.dAzimuth, 2)}° ΔI${fmt(a.dInclination, 2)}°`),
          )
          : el('span', { class: 'muted' }, '—')),
        el('td', {}, el('div', { style: 'display:flex;gap:6px' },
          el('button', { class: 'small ghost', onClick: () => legEditor(leg) }, '编辑'),
          el('button', { class: 'small danger', onClick: async () => { await deleteLeg(leg.id); toast('已删除'); } }, '删'),
        )),
      );
      if (a?.flagged) tr.style.background = 'rgba(248,113,113,0.08)';
      return tr;
    });
    tableWrap.innerHTML = '';
    tableWrap.append(el('table', {},
      el('thead', {}, el('tr', {},
        ...['ID', '批次', '测站', '长度m', '方位°', '倾角°', '深度 起/止', 'LRUD', '平差改动', '操作'].map((h) => el('th', {}, h)),
      )),
      el('tbody', {}, ...(rows.length ? rows : [el('tr', {}, el('td', { colspan: '10', class: 'muted' }, '无匹配导线'))])),
    ));
  }
  batchFilter.addEventListener('change', drawTable);
  onlyFlagged.addEventListener('change', drawTable);
  drawTable();

  // 环线闭合差面板
  const loopPanel = el('div', { class: 'card', style: 'margin-top:18px' });
  if (adj && adj.loops.length) {
    const loopRows = adj.loops.map((lp) => el('tr', {},
      el('td', { class: 'mono' }, lp.stationPath.slice(0, 6).join('→') + (lp.stationPath.length > 6 ? '…' : '')),
      el('td', { class: 'num' }, fmt(lp.loopLength, 1)),
      el('td', { class: 'num' }, fmt(lp.rawMisclosureMagnitude, 3)),
      el('td', { class: 'num' }, `1/${Math.round(lp.ratio)}`),
      el('td', { class: 'num' }, fmt(lp.adjustedMisclosure, 4)),
      el('td', {}, lp.ratio < 500 ? el('span', { class: 'badge warn' }, '精度偏低') : el('span', { class: 'badge ok' }, '合格')),
    ));
    loopPanel.append(
      el('h3', { class: 'section-title' }, '闭合环报告（平差前/后闭合差）'),
      el('div', { class: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['环线路径', '环长m', '平差前闭合差m', '相对闭合差', '平差后闭合差m', '评价'].map((h) => el('th', {}, h)))),
        el('tbody', {}, ...loopRows),
      )),
    );
  } else {
    loopPanel.append(el('p', { class: 'muted' }, '执行平差后在此展示各闭合环的闭合差与精度评价。'));
  }

  root.append(stats, head, toolbar, tableWrap, loopPanel);
}

function statCard(label: string, value: string, cls: string): HTMLElement {
  return el('div', { class: 'card stat' },
    el('div', { class: 'stat-label' }, label),
    el('div', { class: `stat-value ${cls}` }, value),
  );
}

function legEditor(leg: SurveyLeg | null): void {
  const s = getState();
  if (!s.batches.length) { toast('请先创建测量批次', 'warn'); return; }
  const from = textInput(leg?.fromStation ?? '');
  const to = textInput(leg?.toStation ?? '');
  const batch = el('select', {}, ...s.batches.map((b) =>
    el('option', { value: b.id, ...(b.id === (leg?.batchId ?? s.batches[0].id) ? { selected: 'true' } : {}) }, b.name))) as HTMLSelectElement;
  const length = numInput(leg?.length ?? 10, 0.01);
  const azimuth = numInput(leg?.azimuth ?? 0, 0.1);
  const inclination = numInput(leg?.inclination ?? 0, 0.1);
  const depthFrom = numInput(leg?.depthFrom ?? 4, 0.1);
  const depthTo = numInput(leg?.depthTo ?? 5, 0.1);
  const left = numInput(leg?.left ?? 1.5, 0.1);
  const right = numInput(leg?.right ?? 1.5, 0.1);
  const up = numInput(leg?.up ?? 1, 0.1);
  const down = numInput(leg?.down ?? 1, 0.1);

  const form = el('div', { class: 'form-grid' },
    field('批次', batch),
    field('起点测站', from),
    field('终点测站', to),
    field('长度 (m)', length),
    field('方位角 (°)', azimuth),
    field('倾角 (°，负=向下)', inclination),
    field('起点深度 (m)', depthFrom),
    field('终点深度 (m)', depthTo),
    field('左宽 (m)', left),
    field('右宽 (m)', right),
    field('上高 (m)', up),
    field('下高 (m)', down),
  );
  openModal(leg ? `编辑导线 ${leg.id}` : '录入导线', form, (modal) => {
    modal.append(el('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:18px' },
      el('button', {
        onClick: async () => {
          if (!from.value.trim() || !to.value.trim()) return toast('测站名不能为空', 'warn');
          const next: SurveyLeg = {
            id: leg?.id ?? newId('leg'),
            batchId: batch.value,
            fromStation: from.value.trim(),
            toStation: to.value.trim(),
            length: Number(length.value),
            azimuth: Number(azimuth.value),
            inclination: Number(inclination.value),
            depthFrom: Number(depthFrom.value),
            depthTo: Number(depthTo.value),
            left: Number(left.value),
            right: Number(right.value),
            up: Number(up.value),
            down: Number(down.value),
            createdAt: leg?.createdAt ?? Date.now(),
          };
          await saveLeg(next);
          (modal.parentElement as HTMLElement)?.remove();
          toast('导线已保存');
        },
      }, '保存'),
    ));
  });
}
