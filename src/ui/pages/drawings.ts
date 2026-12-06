import { getState, runReconstruction, saveDrawing } from '../../state/state';
import { deadReckon } from '../../core/survey';
import { el, fmt, toast } from '../components/modal';
import { canvasToBlob, drawPlanView, drawProfileView } from '../drawings/projection';
import type { DrawingMeta, StationCoord } from '../../core/types';

type Tab = 'plan' | 'profile' | 'compare';

export function renderDrawingsPage(): void {
  const root = document.getElementById('pageRoot')!;
  const s = getState();
  root.innerHTML = '';
  let tab: Tab = 'plan';

  const head = el('div', { class: 'page-head' },
    el('div', {},
      el('h1', { class: 'page-title' }, '图纸输出与历次测量对比'),
      el('div', { class: 'page-desc' }, '平面图 / 深度剖面图由平差坐标实时渲染，可导出 PNG；对比页按批次展示历次测量的位置漂移。'),
    ),
    el('button', {
      onClick: () => exportPng(),
    }, '⬇ 导出 PNG'),
  );

  const tabs = el('div', { class: 'tabs' },
    tabBtn('plan', '平面图'),
    tabBtn('profile', '剖面图'),
    tabBtn('compare', '历次测量对比'),
  );
  const canvas = el('canvas', { class: 'drawing-canvas' }) as HTMLCanvasElement;
  const compareLayer = el('div', { hidden: 'true', style: 'display:grid;gap:16px' });
  const box = el('div', { class: 'card' }, canvas, compareLayer);
  root.append(head, tabs, box);

  function tabBtn(id: Tab, label: string): HTMLElement {
    return el('button', {
      class: `tab ${id === tab ? 'active' : ''}`,
      onClick: () => { tab = id; render(); },
    }, label);
  }

  function render(): void {
    tabs.querySelectorAll('.tab').forEach((n, i) => {
      n.classList.toggle('active', (['plan', 'profile', 'compare'] as Tab[])[i] === tab);
    });
    canvas.hidden = tab === 'compare';
    compareLayer.hidden = tab !== 'compare';
    if (!s.adjustment) {
      const c = canvas.getContext('2d');
      c?.clearRect(0, 0, canvas.width, canvas.height);
      compareLayer.innerHTML = '';
      compareLayer.append(el('div', { class: 'muted' }, '请先执行闭合平差。'));
      return;
    }
    const w = Math.min(1080, box.clientWidth - 40);
    const h = 620;
    const flagged = new Set(s.adjustment.legs.filter((l) => l.flagged).map((l) => l.legId));
    if (tab === 'plan') {
      drawPlanView(canvas, s.adjustment.stations, s.legs, { width: w, height: h, highlightLegs: flagged });
    } else if (tab === 'profile') {
      drawProfileView(canvas, s.adjustment.stations, s.legs, { width: w, height: h, highlightLegs: flagged });
    } else {
      renderCompare(compareLayer, w);
    }
  }

  function renderCompare(layer: HTMLElement, w: number): void {
    layer.innerHTML = '';
    const adjustedMap = new Map(s.adjustment!.stations.map((st) => [st.name, st]));
    const summary = el('div', { class: 'grid grid-3' });
    layer.append(summary);

    for (const batch of s.batches) {
      const batchLegs = s.legs.filter((l) => l.batchId === batch.id);
      if (!batchLegs.length) continue;
      // 该批次独立 dead reckon，再与平差坐标对齐比较
      const rootName = batchLegs[0].fromStation;
      const raw = deadReckon(batchLegs, rootName);
      const anchor = adjustedMap.get(rootName);
      let driftSum = 0;
      let driftMax = 0;
      let count = 0;
      const drifted: StationCoord[] = [];
      for (const [name, p] of raw) {
        const ref = adjustedMap.get(name);
        if (!ref || !anchor) continue;
        const aligned = { name, x: p.x + anchor.x, y: p.y + anchor.y, z: p.z + anchor.z };
        drifted.push(aligned);
        const d = Math.hypot(aligned.x - ref.x, aligned.y - ref.y, aligned.z - ref.z);
        driftSum += d;
        driftMax = Math.max(driftMax, d);
        count++;
      }
      const avg = count ? driftSum / count : 0;
      const card = el('div', { class: 'card' },
        el('h3', { style: 'margin:0 0 8px;font-size:14px' }, batch.name),
        el('dl', { class: 'kv' },
          el('dt', {}, '潜水日期'), el('dd', {}, batch.diveDate),
          el('dt', {}, '导线段数'), el('dd', {}, String(batchLegs.length)),
          el('dt', {}, '平均位置漂移'), el('dd', {}, `${fmt(avg, 2)} m`),
          el('dt', {}, '最大漂移'), el('dd', { style: driftMax > 2 ? 'color:var(--warn)' : '' }, `${fmt(driftMax, 2)} m`),
        ),
      );
      summary.append(card);

      // 叠加图：灰=本批次原始推算，青=平差后网络
      const c = el('canvas', { class: 'drawing-canvas' }) as HTMLCanvasElement;
      const cw = Math.min(w, 720);
      drawPlanView(c, s.adjustment!.stations, s.legs, { width: cw, height: 360, color: '#2dd4bf', stationLabelEvery: 20 });
      const ctx = c.getContext('2d')!;
      const map = new Map(drifted.map((d) => [d.name, d]));
      ctx.strokeStyle = 'rgba(245,158,11,0.85)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      for (const leg of batchLegs) {
        const a = map.get(leg.fromStation);
        const b = map.get(leg.toStation);
        if (!a || !b) continue;
        // 复用同样的投影：直接用世界坐标比例近似（drawPlanView 内部变换不可见，这里独立做一次归一化绘制）
        const xs = s.adjustment!.stations.map((t) => t.x);
        const ys = s.adjustment!.stations.map((t) => t.y);
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        const pad = 50;
        const scale = Math.min((cw - pad * 2) / Math.max(maxX - minX, 1), (360 - pad * 2) / Math.max(maxY - minY, 1));
        const ox = pad - minX * scale + ((cw - pad * 2) - (maxX - minX) * scale) / 2;
        const oy = pad - minY * scale + ((360 - pad * 2) - (maxY - minY) * scale) / 2;
        ctx.beginPath();
        ctx.moveTo(ox + a.x * scale, 360 - (oy + a.y * scale));
        ctx.lineTo(ox + b.x * scale, 360 - (oy + b.y * scale));
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#f59e0b';
      ctx.font = '11px sans-serif';
      ctx.fillText('橙虚线=本批次原始推算  青线=平差后统一网络', 16, 348);
      layer.append(card, c);
    }
  }

  async function exportPng(): Promise<void> {
    if (tab === 'compare') return toast('对比页不支持整页导出，请切换到平面图/剖面图', 'warn');
    if (!s.adjustment) return toast('请先执行平差', 'warn');
    const blob = await canvasToBlob(canvas);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.currentCaveId}-${tab}.png`;
    a.click();
    URL.revokeObjectURL(url);
    const meta: DrawingMeta = {
      id: `dwg-${Date.now()}`,
      caveId: s.currentCaveId!,
      name: `${tab === 'plan' ? '平面图' : '剖面图'} ${new Date().toLocaleString('zh-CN')}`,
      kind: tab,
      createdAt: Date.now(),
    };
    await saveDrawing(meta);
    toast('图纸已导出并登记');
  }

  if (!s.adjustment) {
    root.append(el('div', { class: 'card', style: 'margin-top:12px' }),
    );
    const card = root.lastElementChild!;
    card.append(
      el('div', { class: 'muted', style: 'margin-bottom:10px' }, '尚无平差结果。'),
      el('button', { onClick: () => runReconstruction().catch((e) => toast(e.message, 'err')) }, '立即执行平差与重建'),
    );
  }
  render();
}
