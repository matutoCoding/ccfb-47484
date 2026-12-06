// Canvas 2D 工程图：平面图（X-Y 俯视）与剖面图（路程-深度）
import type { StationCoord, SurveyLeg } from '../../core/types';

interface DrawOptions {
  width: number;
  height: number;
  highlightLegs?: Set<string>;
  stationLabelEvery?: number;
  color?: string;
}

function setup(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const dpr = Math.min(devicePixelRatio, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#07101d';
  ctx.fillRect(0, 0, w, h);
  return ctx;
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, step: number, ox: number, oy: number, scale: number): void {
  ctx.strokeStyle = 'rgba(56,189,248,0.08)';
  ctx.lineWidth = 1;
  const gx = step * scale;
  for (let x = ox % gx; x < w; x += gx) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = oy % gx; y < h; y += gx) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
}

/** 平面图：俯视 X(东)-Y(北) */
export function drawPlanView(
  canvas: HTMLCanvasElement,
  stations: StationCoord[],
  legs: SurveyLeg[],
  opts: DrawOptions,
): void {
  const { width: w, height: h } = opts;
  const ctx = setup(canvas, w, h);
  if (!stations.length) return;
  const xs = stations.map((s) => s.x);
  const ys = stations.map((s) => s.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 50;
  const scale = Math.min((w - pad * 2) / Math.max(maxX - minX, 1), (h - pad * 2) / Math.max(maxY - minY, 1));
  const ox = pad - minX * scale + ((w - pad * 2) - (maxX - minX) * scale) / 2;
  const oy = pad - minY * scale + ((h - pad * 2) - (maxY - minY) * scale) / 2;
  const px = (x: number): number => ox + x * scale;
  // Y 北向上 → 屏幕 y 翻转
  const py = (y: number): number => h - (oy + y * scale);

  drawGrid(ctx, w, h, 10, ox, oy, scale);
  const map = new Map(stations.map((s) => [s.name, s]));

  ctx.lineWidth = 2;
  for (const leg of legs) {
    const a = map.get(leg.fromStation);
    const b = map.get(leg.toStation);
    if (!a || !b) continue;
    const hot = opts.highlightLegs?.has(leg.id);
    ctx.strokeStyle = hot ? '#f87171' : opts.color ?? '#38bdf8';
    ctx.lineWidth = hot ? 3 : 1.6;
    ctx.beginPath();
    ctx.moveTo(px(a.x), py(a.y));
    ctx.lineTo(px(b.x), py(b.y));
    ctx.stroke();
  }

  // 站点与标签
  const labelEvery = opts.stationLabelEvery ?? 10;
  ctx.fillStyle = '#2dd4bf';
  ctx.font = '10px Consolas, monospace';
  stations.forEach((st, i) => {
    ctx.beginPath();
    ctx.arc(px(st.x), py(st.y), i % labelEvery === 0 ? 3 : 1.6, 0, Math.PI * 2);
    ctx.fill();
    if (i % labelEvery === 0) {
      ctx.fillStyle = '#8aa0bd';
      ctx.fillText(st.name, px(st.x) + 5, py(st.y) - 5);
      ctx.fillStyle = '#2dd4bf';
    }
  });

  // 指北针与比例尺
  ctx.fillStyle = '#dbe6f5';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('N ↑', w - 42, 30);
  ctx.font = '11px sans-serif';
  ctx.fillStyle = '#8aa0bd';
  ctx.fillText(`比例尺 1:${Math.round(1 / scale * 10) / 10}（图上 1px ≈ ${(1 / scale).toFixed(2)}m）`, 16, h - 16);
  ctx.fillText('平面图 · 俯视（东 X / 北 Y）', 16, 24);
}

/** 剖面图：沿最短路的 路程-深度 展布 */
export function drawProfileView(
  canvas: HTMLCanvasElement,
  stations: StationCoord[],
  legs: SurveyLeg[],
  opts: DrawOptions,
): void {
  const { width: w, height: h } = opts;
  const ctx = setup(canvas, w, h);
  if (!stations.length || !legs.length) return;

  // BFS 顺序累计路程
  const idx = new Map(stations.map((s, i) => [s.name, i]));
  const adj = new Map<string, { o: string; L: number }[]>();
  for (const leg of legs) {
    if (!adj.has(leg.fromStation)) adj.set(leg.fromStation, []);
    if (!adj.has(leg.toStation)) adj.set(leg.toStation, []);
    adj.get(leg.fromStation)!.push({ o: leg.toStation, L: leg.length });
    adj.get(leg.toStation)!.push({ o: leg.fromStation, L: leg.length });
  }
  const dist = new Map<string, number>([[stations[0].name, 0]]);
  const queue = [stations[0].name];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const e of adj.get(cur) ?? []) {
      if (!dist.has(e.o)) {
        dist.set(e.o, dist.get(cur)! + e.L);
        queue.push(e.o);
      }
    }
  }
  const pad = 54;
  const maxDist = Math.max(...dist.values(), 1);
  const maxDepth = Math.max(...stations.map((s) => s.z), 1);
  const sx = (w - pad * 2) / maxDist;
  const sy = (h - pad * 2) / maxDepth;
  const X = (name: string): number => pad + (dist.get(name) ?? 0) * sx;
  const Y = (z: number): number => pad + z * sy;

  drawGrid(ctx, w, h, 50, pad, pad, 1);

  // 深度填充（每段梯形近似通道包络）
  ctx.strokeStyle = opts.color ?? '#2dd4bf';
  ctx.lineWidth = 1.8;
  const hot = opts.highlightLegs;
  for (const leg of legs) {
    if (!idx.has(leg.fromStation) || !idx.has(leg.toStation)) continue;
    const a = stations[idx.get(leg.fromStation)!];
    const b = stations[idx.get(leg.toStation)!];
    const isHot = hot?.has(leg.id);
    ctx.strokeStyle = isHot ? '#f87171' : opts.color ?? '#2dd4bf';
    ctx.lineWidth = isHot ? 3 : 1.6;
    ctx.beginPath();
    ctx.moveTo(X(a.name), Y(a.z));
    ctx.lineTo(X(b.name), Y(b.z));
    ctx.stroke();
  }

  // 深度轴标注
  ctx.fillStyle = '#8aa0bd';
  ctx.font = '10px Consolas, monospace';
  for (let d = 0; d <= maxDepth; d += Math.ceil(maxDepth / 8)) {
    ctx.fillText(`${d}m`, 14, Y(d) + 3);
    ctx.strokeStyle = 'rgba(56,189,248,0.15)';
    ctx.beginPath(); ctx.moveTo(pad, Y(d)); ctx.lineTo(w - pad, Y(d)); ctx.stroke();
  }
  ctx.fillStyle = '#dbe6f5';
  ctx.font = '11px sans-serif';
  ctx.fillText('剖面图 · 路程-深度展布（深度向下）', 16, 24);
  ctx.fillStyle = '#8aa0bd';
  ctx.fillText(`最大渗透距离 ${maxDist.toFixed(0)}m · 最大深度 ${maxDepth.toFixed(1)}m`, 16, h - 16);
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出失败'))), 'image/png');
  });
}
