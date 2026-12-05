import type { Drawing, DrawingType, Shot } from '../types';
import { STORES, idb, uid } from '../db';
import { getState, reloadCaveData } from '../store';
import { chainBatch } from '../core/geometry';
import { confirmDialog, downloadDataUrl, el, fmt, toast } from '../ui/dom';
import type { Route } from '../router';

interface Pt {
  x: number;
  y: number;
  z: number;
}

const BATCH_COLORS = ['#2e7db8', '#c97b2e', '#58a04f', '#9a4fb8', '#b8404f'];

/** 把测站坐标按剖面方位投影:横轴=沿方位水平距离,纵轴=深度 */
function projectPlan(stations: Map<string, Pt>) {
  return [...stations.entries()].map(([name, p]) => ({ name, u: p.x, v: -p.y }));
}
function projectProfile(stations: Map<string, Pt>, bearingDeg: number) {
  const b = (bearingDeg * Math.PI) / 180;
  // 方位 bearing 方向的水平分量:北 cos、东 sin
  const sx = Math.sin(b);
  const sy = Math.cos(b);
  return [...stations.entries()].map(([name, p]) => ({
    name,
    u: p.x * sx + p.y * sy,
    v: p.z, // 深度向下为正,绘制时翻转
  }));
}

function drawNetwork(
  canvas: HTMLCanvasElement,
  series: { label: string; color: string; stations: Map<string, Pt>; shots: Shot[] }[],
  type: DrawingType,
  bearing: number,
  title: string,
): void {
  const W = 1400;
  const H = 900;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f4f1e8';
  ctx.fillRect(0, 0, W, H);

  const projected = series.map((s) => ({
    ...s,
    pts: (type === 'plan' ? projectPlan(s.stations) : projectProfile(s.stations, bearing)) as { name: string; u: number; v: number }[],
  }));
  const allPts = projected.flatMap((s) => s.pts);
  if (allPts.length === 0) return;
  const minU = Math.min(...allPts.map((p) => p.u));
  const maxU = Math.max(...allPts.map((p) => p.u));
  const minV = Math.min(...allPts.map((p) => p.v));
  const maxV = Math.max(...allPts.map((p) => p.v));
  const pad = 80;
  const scale = Math.min((W - pad * 2) / Math.max(1e-6, maxU - minU), (H - pad * 2 - 60) / Math.max(1e-6, maxV - minV));
  const offU = (W - (maxU - minU) * scale) / 2;
  const offV = (H - 60 - (maxV - minV) * scale) / 2 + 30;
  const tx = (u: number) => offU + (u - minU) * scale;
  const ty = (v: number) => offV + (v - minV) * scale;

  // 网格 + 比例尺
  ctx.strokeStyle = '#d9d3c2';
  ctx.lineWidth = 1;
  const gridStep = 10 * scale;
  if (gridStep > 24) {
    for (let x = pad; x < W - pad; x += gridStep) {
      ctx.beginPath(); ctx.moveTo(x, 40); ctx.lineTo(x, H - pad + 20); ctx.stroke();
    }
    for (let y = 40; y < H - pad + 20; y += gridStep) {
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(W - pad, y); ctx.stroke();
    }
  }

  // 标题与图例
  ctx.fillStyle = '#24323d';
  ctx.font = 'bold 22px "Microsoft YaHei", sans-serif';
  ctx.fillText(title, pad, 34);
  ctx.font = '13px sans-serif';
  projected.forEach((s, i) => {
    ctx.fillStyle = s.color;
    ctx.fillRect(W - pad - 220, 24 + i * 22, 26, 12);
    ctx.fillStyle = '#24323d';
    ctx.fillText(`${s.label}(${s.shots.length} 段)`, W - pad - 186, 35 + i * 22);
  });

  // 导线
  for (const s of projected) {
    const ptOf = new Map(s.pts.map((p) => [p.name, p]));
    ctx.strokeStyle = s.color;
    ctx.lineWidth = type === 'plan' ? 2 : 2.2;
    ctx.globalAlpha = 0.9;
    for (const shot of s.shots) {
      const a = ptOf.get(shot.from);
      const b = ptOf.get(shot.to);
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(tx(a.u), ty(a.v));
      ctx.lineTo(tx(b.u), ty(b.v));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // 测站点 + 编号(只标前若干,避免拥挤)
    ctx.fillStyle = s.color;
    ctx.font = '9px monospace';
    s.pts.forEach((p, idx) => {
      ctx.beginPath();
      ctx.arc(tx(p.u), ty(p.v), 2.2, 0, Math.PI * 2);
      ctx.fill();
      if (idx % 8 === 0) ctx.fillText(p.name, tx(p.u) + 4, ty(p.v) - 4);
    });
  }

  // 指北针(平面图)
  if (type === 'plan') {
    ctx.save();
    ctx.translate(W - 70, H - 90);
    ctx.strokeStyle = '#24323d';
    ctx.fillStyle = '#24323d';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 26); ctx.lineTo(0, -26); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(-6, -12); ctx.lineTo(6, -12); ctx.closePath(); ctx.fill();
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('N', -5, -32);
    ctx.restore();
  }

  // 比例尺
  const barM = 20;
  const barPx = barM * scale;
  ctx.strokeStyle = '#24323d';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pad, H - 40);
  ctx.lineTo(pad + barPx, H - 40);
  ctx.stroke();
  ctx.fillStyle = '#24323d';
  ctx.font = '13px sans-serif';
  ctx.fillText(`0      ${barM} m(比例 1:${Math.round(1 / scale * 100) / 100})`, pad, H - 18);
  ctx.fillText(type === 'plan' ? '平面图 · 北向上' : `剖面图 · 方位 ${bearing}°`, pad, H - 2);
}

export function renderDrawingsPage(container: HTMLElement, _route: Route): void {
  const state = getState();
  if (!state.currentCaveId || state.shots.length === 0) {
    container.replaceChildren(el('div', { class: 'empty' }, '请先选择包含导线数据的洞穴。'));
    return;
  }

  const canvas = el('canvas', { class: 'drawing' }) as HTMLCanvasElement;
  const typeSelect = el('select', {},
    el('option', { value: 'plan' }, '平面图'),
    el('option', { value: 'profile' }, '剖面图')) as HTMLSelectElement;
  const bearingInput = el('input', { type: 'number', min: '0', max: '359', value: '0', style: 'width:110px;' }) as HTMLInputElement;
  const compareToggle = el('select', {},
    el('option', { value: 'merged' }, '平差后总图'),
    el('option', { value: 'compare' }, '历次测量对比(按批次原始坐标)')) as HTMLSelectElement;

  const shotsByBatch = new Map<string, Shot[]>();
  for (const s of state.shots) {
    const arr = shotsByBatch.get(s.batchId) ?? [];
    arr.push(s);
    shotsByBatch.set(s.batchId, arr);
  }

  const render = () => {
    const type = typeSelect.value as DrawingType;
    const bearing = Number(bearingInput.value) || 0;
    const caveName = state.caves.find((c) => c.id === state.currentCaveId)?.name ?? '洞穴';
    if (compareToggle.value === 'compare') {
      const series = state.batches.map((b, i) => {
        const shots = shotsByBatch.get(b.id) ?? [];
        return { label: b.name, color: BATCH_COLORS[i % BATCH_COLORS.length], stations: chainBatch(shots), shots };
      }).filter((s) => s.shots.length > 0);
      drawNetwork(canvas, series, type, bearing, `${caveName} · 历次测量对比 · ${type === 'plan' ? '平面' : '剖面'}图`);
    } else {
      if (!state.adjustment) {
        drawNetwork(canvas, [], type, bearing, caveName);
        toast('尚无平差结果,对比模式可查看批次原始轨迹', 'info');
        return;
      }
      const stations = new Map(state.adjustment.stations.map((s) => [s.name, { x: s.x, y: s.y, z: s.z }]));
      drawNetwork(canvas, [{ label: '平差后导线', color: BATCH_COLORS[0], stations, shots: state.shots }],
        type, bearing, `${caveName} · 平差后${type === 'plan' ? '平面' : '剖面'}图(σ₀=${fmt(state.adjustment.sigma0, 3)})`);
    }
  };

  typeSelect.addEventListener('change', render);
  bearingInput.addEventListener('input', render);
  compareToggle.addEventListener('change', render);

  const saveDrawing = async () => {
    const type = typeSelect.value as DrawingType;
    const dataUrl = canvas.toDataURL('image/png');
    const drawing: Drawing = {
      id: uid('drawing'),
      caveId: state.currentCaveId!,
      title: `${state.caves.find((c) => c.id === state.currentCaveId)?.name ?? '洞穴'} ${type === 'plan' ? '平面' : '剖面'}图 ${new Date().toLocaleString()}`,
      type,
      dataUrl,
      bearing: type === 'profile' ? Number(bearingInput.value) : undefined,
      createdAt: Date.now(),
    };
    await idb.put(STORES.drawings, drawing);
    await reloadCaveData();
    toast('图纸已保存到 IndexedDB', 'ok');
  };

  const exportPng = () => {
    downloadDataUrl(`cave-drawing-${typeSelect.value}-${Date.now()}.png`, canvas.toDataURL('image/png'));
  };

  const removeDrawing = async (drawing: Drawing) => {
    if (!(await confirmDialog('删除该图纸?'))) return;
    await idb.delete(STORES.drawings, drawing.id);
    await reloadCaveData();
  };

  const savedList = el('div', { class: 'grid cols-3', style: 'margin-top:16px;' },
    ...state.drawings.map((d) =>
      el('div', { class: 'card' },
        el('h3', { style: 'font-size:13px;' }, d.title),
        el('img', { src: d.dataUrl, style: 'width:100%;border-radius:8px;' }),
        el('div', { style: 'display:flex;gap:8px;margin-top:8px;' },
          el('button', { class: 'small ghost', onclick: () => downloadDataUrl(`${d.id}.png`, d.dataUrl) }, '下载 PNG'),
          el('button', { class: 'small danger ghost', onclick: () => removeDrawing(d) }, '删除'),
        ),
      )),
  );

  container.replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {},
        el('h2', {}, '平面图与剖面图'),
        el('div', { class: 'sub' }, 'Canvas 2D 出图:平差总图或历次批次叠加对比,可存档到 IndexedDB 并导出 PNG')),
    ),
    el('div', { class: 'card' },
      el('div', { class: 'drawing-toolbar' },
        el('label', { class: 'field', style: 'min-width:140px;' }, '图类型', typeSelect),
        el('label', { class: 'field', style: 'min-width:130px;' }, '剖面方位(°)', bearingInput),
        el('label', { class: 'field', style: 'min-width:220px;' }, '数据源', compareToggle),
        el('span', { class: 'spacer' }),
        el('button', { onclick: saveDrawing }, '💾 保存图纸'),
        el('button', { class: 'ghost', onclick: exportPng }, '⬇ 导出 PNG'),
      ),
      canvas,
    ),
    el('h3', { class: 'section-title' }, `已存档图纸(${state.drawings.length})`),
    state.drawings.length ? savedList : el('div', { class: 'muted' }, '暂无存档。'),
  );

  render();
}
