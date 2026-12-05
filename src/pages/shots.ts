import type { LRUD, Shot, ShotKind } from '../types';
import { STORES, idb, uid } from '../db';
import { getState, reloadCaveData, setAdjustment } from '../store';
import { adjustNetwork } from '../core/adjustment';
import { clinoFromDepths } from '../core/geometry';
import { confirmDialog, el, fmt, fmtRatio, toast } from '../ui/dom';
import type { Route } from '../router';

const KIND_LABEL: Record<ShotKind, string> = { normal: '正常', recheck: '复测', splay: '支导线' };

function shotEditor(existing: Shot | null, batchId: string, onSaved: (s: Shot) => void): void {
  const s = existing ?? {
    id: uid('shot'),
    batchId,
    from: '',
    to: '',
    length: 10,
    azimuth: 0,
    depthFrom: 0,
    depthTo: 0,
    lrud: { left: 1.5, right: 1.5, up: 1.2, down: 1 } as LRUD,
    kind: 'normal' as ShotKind,
  };
  const from = el('input', { value: s.from }) as HTMLInputElement;
  const to = el('input', { value: s.to }) as HTMLInputElement;
  const length = el('input', { type: 'number', step: '0.01', value: s.length }) as HTMLInputElement;
  const azimuth = el('input', { type: 'number', step: '0.1', value: s.azimuth }) as HTMLInputElement;
  const depthFrom = el('input', { type: 'number', step: '0.1', value: s.depthFrom }) as HTMLInputElement;
  const depthTo = el('input', { type: 'number', step: '0.1', value: s.depthTo }) as HTMLInputElement;
  const left = el('input', { type: 'number', step: '0.1', value: s.lrud.left }) as HTMLInputElement;
  const right = el('input', { type: 'number', step: '0.1', value: s.lrud.right }) as HTMLInputElement;
  const up = el('input', { type: 'number', step: '0.1', value: s.lrud.up }) as HTMLInputElement;
  const down = el('input', { type: 'number', step: '0.1', value: s.lrud.down }) as HTMLInputElement;
  const kind = el('select', {}, ...(['normal', 'recheck', 'splay'] as ShotKind[]).map((k) =>
    el('option', { value: k, selected: k === s.kind }, KIND_LABEL[k]))) as HTMLSelectElement;
  const note = el('input', { value: s.note ?? '' }) as HTMLInputElement;
  const batchSelect = el('select', {}, ...getState().batches.map((b) =>
    el('option', { value: b.id, selected: b.id === s.batchId }, b.name))) as HTMLSelectElement;

  const clinoPreview = el('span', { class: 'mono muted' }, '');
  const refreshClino = () => {
    const L = Number(length.value);
    const dF = Number(depthFrom.value);
    const dT = Number(depthTo.value);
    clinoPreview.textContent = L > 0 ? `反算倾角:${clinoFromDepths(L, dF, dT).toFixed(2)}°` : '';
  };
  length.addEventListener('input', refreshClino);
  depthFrom.addEventListener('input', refreshClino);
  depthTo.addEventListener('input', refreshClino);
  refreshClino();

  const backdrop = el('div', { class: 'modal-backdrop' });
  const ok = el('button', {}, existing ? '保存修改' : '添加导线段');
  const cancel = el('button', { class: 'ghost' }, '取消');
  backdrop.append(
    el('div', { class: 'modal' },
      el('h3', {}, existing ? '编辑导线段' : '新增导线段'),
      el('div', { class: 'grid' },
        el('label', { class: 'field' }, '所属批次', batchSelect),
        el('div', { class: 'form-row' },
          el('label', { class: 'field' }, '起点测站', from),
          el('label', { class: 'field' }, '终点测站', to),
        ),
        el('div', { class: 'form-row' },
          el('label', { class: 'field' }, '斜距 (m)', length),
          el('label', { class: 'field' }, '方位角 (°)', azimuth),
        ),
        el('div', { class: 'form-row' },
          el('label', { class: 'field' }, '起点深度 (m)', depthFrom),
          el('label', { class: 'field' }, '终点深度 (m)', depthTo),
        ),
        clinoPreview,
        el('div', { class: 'form-row' },
          el('label', { class: 'field' }, '左宽 (m)', left),
          el('label', { class: 'field' }, '右宽 (m)', right),
          el('label', { class: 'field' }, '顶高 (m)', up),
          el('label', { class: 'field' }, '底深 (m)', down),
        ),
        el('div', { class: 'form-row' },
          el('label', { class: 'field' }, '类型', kind),
          el('label', { class: 'field' }, '备注', note),
        ),
      ),
      el('div', { class: 'modal-actions' }, cancel, ok),
    ),
  );
  document.body.append(backdrop);
  const close = () => backdrop.remove();
  cancel.onclick = close;
  backdrop.addEventListener('click', (e) => e.target === backdrop && close());
  ok.onclick = () => {
    if (!from.value.trim() || !to.value.trim()) {
      toast('起终点测站编号必填', 'error');
      return;
    }
    const saved: Shot = {
      ...s,
      batchId: batchSelect.value,
      from: from.value.trim().toUpperCase(),
      to: to.value.trim().toUpperCase(),
      length: Number(length.value),
      azimuth: Number(azimuth.value),
      depthFrom: Number(depthFrom.value),
      depthTo: Number(depthTo.value),
      lrud: { left: Number(left.value), right: Number(right.value), up: Number(up.value), down: Number(down.value) },
      kind: kind.value as ShotKind,
      note: note.value.trim() || undefined,
    };
    onSaved(saved);
    close();
  };
}

export function renderShotsPage(container: HTMLElement, _route: Route): void {
  const state = getState();
  if (!state.currentCaveId || state.batches.length === 0) {
    container.replaceChildren(el('div', { class: 'empty' }, '请先选择洞穴并创建测量批次。'));
    return;
  }

  let filterBatch = 'all';
  let filterKind = 'all';
  let showAdjusted = false;

  const draw = (): void => {
    const shots = state.shots.filter(
      (s) =>
        (filterBatch === 'all' || s.batchId === filterBatch) &&
        (filterKind === 'all' || s.kind === filterKind),
    );
    const batchName = new Map(state.batches.map((b) => [b.id, b.name]));
    const adjMap = new Map(state.adjustment?.shots.map((a) => [a.shotId, a]) ?? []);

    const totalLen = state.shots.reduce((sum, s) => sum + s.length, 0);
    const stationSet = new Set<string>();
    state.shots.forEach((s) => {
      stationSet.add(s.from);
      stationSet.add(s.to);
    });
    const outlierCount = state.adjustment?.shots.filter((a) => a.outlier).length ?? 0;

    const head = el('div', { class: 'page-head' },
      el('div', {},
        el('h2', {}, '导线测量与闭合平差'),
        el('div', { class: 'sub' },
          `共 ${state.shots.length} 段 · ${stationSet.size} 个测站 · 总长 ${totalLen.toFixed(1)} m`,
          state.adjustment
            ? ` · 单位权中误差 σ₀=${fmt(state.adjustment.sigma0, 3)} · 多余观测 ${state.adjustment.redundancy} · 粗差段 ${outlierCount}`
            : ' · 尚未平差',
        ),
      ),
      el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;' },
        el('button', {
          onclick: () => shotEditor(null, state.batches[0].id, async (shot) => {
            await idb.put(STORES.shots, { ...shot, caveId: state.currentCaveId! });
            await idb.delete(STORES.adjustments, state.currentCaveId!);
            await reloadCaveData();
            toast('导线段已添加,平差结果已标记失效', 'ok');
          }),
        }, '＋ 录入导线段'),
        el('button', {
          class: showAdjusted ? '' : 'ghost',
          onclick: () => {
            showAdjusted = !showAdjusted;
            draw();
          },
        }, showAdjusted ? '查看:平差后' : '查看:原始观测'),
        el('button', {
          onclick: async () => {
            const t0 = performance.now();
            const result = adjustNetwork({ caveId: state.currentCaveId!, shots: state.shots });
            const ms = performance.now() - t0;
            if (!result) {
              toast('平差失败:数据不足', 'error');
              return;
            }
            await idb.put(STORES.adjustments, result);
            setAdjustment(result);
            toast(`平差完成,耗时 ${ms.toFixed(0)} ms,σ₀=${fmt(result.sigma0, 3)},识别 ${result.shots.filter((s) => s.outlier).length} 段粗差`, 'ok');
            draw();
          },
        }, '⚙ 执行闭合平差'),
      ),
    );

    // 概览统计卡
    const stats = el('div', { class: 'grid cols-3', style: 'margin-bottom:16px;' },
      statCard('导线段数', String(state.shots.length)),
      statCard('测站数', String(stationSet.size)),
      statCard('累计长度', `${totalLen.toFixed(1)} m`),
      statCard('闭合环数', String(state.adjustment?.loops.length ?? '—'), state.adjustment ? (state.adjustment.loops.some((l) => l.ratio < 500) ? 'warn' : 'ok') : undefined),
      statCard('单位权中误差 σ₀', state.adjustment ? fmt(state.adjustment.sigma0, 3) : '—'),
      statCard('粗差嫌疑段', String(outlierCount), outlierCount ? 'danger' : 'ok'),
    );

    // 闭合环表
    const loopCard = state.adjustment
      ? el('div', { class: 'card', style: 'margin-bottom:16px;' },
        el('h3', {}, `闭合环误差(平差前原始观测,共 ${state.adjustment.loops.length} 个独立环)`),
        el('div', { class: 'table-wrap scroll-x' },
          el('table', {},
            el('thead', {}, el('tr', {},
              el('th', {}, '环内测站'), el('th', { class: 'num' }, '周长 (m)'),
              el('th', { class: 'num' }, '三维闭合差 (m)'), el('th', { class: 'num' }, '平面 (m)'),
              el('th', { class: 'num' }, '垂直 (m)'), el('th', { class: 'num' }, '相对精度'))),
            el('tbody', {}, ...state.adjustment.loops.slice(0, 12).map((loop) =>
              el('tr', { class: loop.ratio < 500 ? 'outlier' : '' },
                el('td', {}, loop.stationIds.slice(0, 6).join(' → ') + (loop.stationIds.length > 6 ? ' …' : '')),
                el('td', { class: 'num' }, fmt(loop.perimeter, 1)),
                el('td', { class: 'num' }, fmt(loop.error3d, 3)),
                el('td', { class: 'num' }, fmt(loop.errorHorizontal, 3)),
                el('td', { class: 'num' }, fmt(loop.errorVertical, 3)),
                el('td', { class: 'num' }, fmtRatio(loop.ratio)),
              ))),
          ),
        ),
      )
      : null;

    // 筛选器
    const filters = el('div', { class: 'drawing-toolbar' },
      el('select', {
        onchange: (e: Event) => {
          filterBatch = (e.target as HTMLSelectElement).value;
          draw();
        },
      },
        el('option', { value: 'all', selected: filterBatch === 'all' }, '全部批次'),
        ...state.batches.map((b) => el('option', { value: b.id, selected: filterBatch === b.id }, b.name))),
      el('select', {
        onchange: (e: Event) => {
          filterKind = (e.target as HTMLSelectElement).value;
          draw();
        },
      },
        el('option', { value: 'all', selected: filterKind === 'all' }, '全部类型'),
        ...(['normal', 'recheck', 'splay'] as ShotKind[]).map((k) =>
          el('option', { value: k, selected: filterKind === k }, KIND_LABEL[k]))),
      el('span', { class: 'muted' }, `显示 ${shots.length} / ${state.shots.length} 段`),
    );

    // 导线主表
    const rows = shots.map((shot) => {
      const adj = adjMap.get(shot.id);
      const isOutlier = adj?.outlier;
      const baseCells = showAdjusted && adj
        ? [
          el('td', { class: 'num' }, fmt(adj.lengthAdj, 3), el('div', { class: adj.dLength > 0.05 ? 'warn-text' : 'muted', style: 'font-size:11px;' }, `Δ ${fmt(adj.dLength, 3)}`)),
          el('td', { class: 'num' }, fmt(adj.azimuthAdj, 2), el('div', { class: 'muted', style: 'font-size:11px;' }, `Δ ${fmt(adj.dAzimuth, 2)}°`)),
          el('td', { class: 'num' }, fmt(adj.clinoAdj, 2), el('div', { class: 'muted', style: 'font-size:11px;' }, `Δ ${fmt(adj.dClino, 2)}°`)),
        ]
        : [
          el('td', { class: 'num' }, fmt(shot.length, 3)),
          el('td', { class: 'num' }, fmt(shot.azimuth, 2)),
          el('td', { class: 'num' }, fmt(clinoFromDepths(shot.length, shot.depthFrom, shot.depthTo), 2)),
        ];
      return el('tr', { class: `${isOutlier ? 'outlier ' : ''}${shot.kind}` },
        el('td', {}, `${shot.from}→${shot.to}`),
        el('td', {}, batchName.get(shot.batchId) ?? '?'),
        ...baseCells,
        el('td', { class: 'num' }, fmt(shot.depthFrom, 1)),
        el('td', { class: 'num' }, fmt(shot.depthTo, 1)),
        el('td', { class: 'num' }, `${fmt(shot.lrud.left, 1)}/${fmt(shot.lrud.right, 1)}/${fmt(shot.lrud.up, 1)}/${fmt(shot.lrud.down, 1)}`),
        el('td', {}, el('span', { class: `badge ${shot.kind === 'recheck' ? 'info' : shot.kind === 'splay' ? 'warn' : 'ok'}` }, KIND_LABEL[shot.kind])),
        el('td', { class: 'num' }, adj
          ? el('span', { class: isOutlier ? 'danger-text' : 'muted' }, fmt(adj.stdResidual, 2))
          : el('span', { class: 'muted' }, '—')),
        el('td', { style: 'display:flex;gap:6px;' },
          el('button', {
            class: 'small ghost',
            onclick: () => shotEditor(shot, shot.batchId, async (saved) => {
              await idb.put(STORES.shots, saved);
              await idb.delete(STORES.adjustments, state.currentCaveId!);
              await reloadCaveData();
              toast('修改已保存', 'ok');
            }),
          }, '编辑'),
          el('button', {
            class: 'small danger ghost',
            onclick: async () => {
              if (!(await confirmDialog('删除该导线段?'))) return;
              await idb.delete(STORES.shots, shot.id);
              await idb.delete(STORES.adjustments, state.currentCaveId!);
              await reloadCaveData();
              draw();
            },
          }, '删除'),
        ),
      );
    });

    const table = el('div', { class: 'table-wrap' },
      el('table', {},
        el('thead', {}, el('tr', {},
          el('th', {}, '测站'), el('th', {}, '批次'),
          el('th', { class: 'num' }, showAdjusted ? '平差斜距(m)' : '斜距(m)'),
          el('th', { class: 'num' }, showAdjusted ? '平差方位' : '方位(°)'),
          el('th', { class: 'num' }, showAdjusted ? '平差倾角' : '倾角(°)'),
          el('th', { class: 'num' }, '深起'), el('th', { class: 'num' }, '深终'),
          el('th', { class: 'num' }, 'L/R/U/D'), el('th', {}, '类型'),
          el('th', { class: 'num' }, '带权残差'), el('th', {}, '操作'))),
        el('tbody', {}, ...rows),
      ),
    );

    container.replaceChildren(head, stats, ...(loopCard ? [loopCard] : []), filters, table);
  };

  draw();
}

function statCard(label: string, value: string, tone?: 'warn' | 'danger' | 'ok'): HTMLElement {
  return el('div', { class: `card stat ${tone ?? ''}` },
    el('span', { class: 'num' }, value),
    el('span', { class: 'lbl' }, label),
  );
}
