import { getState, runReconstruction, subscribe } from '../../state/state';
import { el, fmt, toast } from '../components/modal';
import { createViewer, type ViewerHandle } from '../three/viewer';

let handle: ViewerHandle | null = null;
let mounted = false;
let boundBox: HTMLElement | null = null;

export function renderTunnelPage(): void {
  const root = document.getElementById('pageRoot')!;
  const s = getState();
  root.innerHTML = '';
  mounted = true;
  handle?.dispose();
  handle = null;

  const head = el('div', { class: 'page-head' },
    el('div', {},
      el('h1', { class: 'page-title' }, '三维通道重建'),
      el('div', { class: 'page-desc' }, '按 LRUD 宽度生成非对称八边形截面，旋转最小标架沿导线传播；重建在 Web Worker 完成，主线程零阻塞。'),
    ),
  );

  const viewerBox = el('div', { class: 'viewer-box' });
  boundBox = viewerBox;
  const overlay = el('div', { class: 'viewer-overlay' },
    el('div', {}, `测站数：<b>${s.adjustment?.stations.length ?? 0}</b>`),
    el('div', {}, `导线段：<b>${s.legs.length}</b>`),
    el('div', { id: 'buildTime' }, s.lastBuildMs !== null
      ? `重建耗时：<b style="color:var(--accent)">${fmt(s.lastBuildMs / 1000, 2)} s</b>（Worker 计时）`
      : '尚未重建'),
    el('div', { class: 'muted' }, '颜色：青蓝=浅水区，靛蓝=深水区'),
  );
  const crosshair = el('div', { class: 'crosshair', hidden: 'true' });
  const fpvHint = el('div', { class: 'fpv-hint', hidden: 'true' }, 'WASD 移动 · 鼠标视角 · Shift 加速 · Esc 退出');
  const rebuildBtn = el('button', {
    onClick: () => runReconstruction().catch((e) => toast(e.message, 'err')),
  }, s.geometry ? '⟳ 重新重建' : '▶ 开始重建（平差+建模）');
  const fpvBtn = el('button', { class: 'ghost' }, '🔦 水下手电漫游');
  const actions = el('div', { class: 'viewer-actions' }, rebuildBtn, fpvBtn);
  const tipLayer = el('div', {
    style: 'position:absolute;inset:0;display:grid;place-items:center;color:var(--text-dim);pointer-events:none;font-size:14px;',
  });
  viewerBox.append(overlay, actions, crosshair, fpvHint, tipLayer);
  root.append(head, viewerBox);

  function refreshTips(): void {
    const st = getState();
    tipLayer.innerHTML = '';
    if (st.reconstructing) {
      tipLayer.append(el('div', { class: 'progress-line' }, el('div', { class: 'spinner' }), 'Worker 平差与网格生成中…'));
      rebuildBtn.disabled = true;
      rebuildBtn.textContent = '重建中…';
    } else {
      rebuildBtn.disabled = false;
      rebuildBtn.textContent = st.geometry ? '⟳ 重新重建' : '▶ 开始重建（平差+建模）';
      if (!st.geometry) {
        tipLayer.append(el('div', {}, '点击右上角「开始重建」生成三维通道（300 段目标 5 秒内）'));
      }
    }
    const time = document.getElementById('buildTime');
    if (time && st.lastBuildMs !== null) {
      time.innerHTML = `重建耗时：<b style="color:var(--accent)">${fmt(st.lastBuildMs / 1000, 2)} s</b>（Worker 计时）`;
    }
  }

  function mountViewer(): void {
    const st = getState();
    if (!st.geometry || !st.adjustment || !boundBox || handle) return;
    tipLayer.innerHTML = '';
    handle = createViewer(boundBox, st.geometry, st.adjustment.stations, st.legs);
  }

  fpvBtn.addEventListener('click', () => {
    if (!handle) return toast('请先完成重建', 'warn');
    const next = !handle.isFpv();
    handle.setFpv(next);
    crosshair.hidden = !next;
    fpvHint.hidden = !next;
    fpvBtn.textContent = next ? '退出漫游' : '🔦 水下手电漫游';
  });

  // 状态变化时增量更新，不销毁画布
  const unsub = subscribe(() => {
    if (!mounted) { unsub(); return; }
    const st = getState();
    if (!st.geometry && handle) {
      // 切换洞穴等场景：几何失效，释放旧画布回到提示态
      handle.dispose();
      handle = null;
    }
    refreshTips();
    if (st.geometry && st.adjustment && !handle) {
      mountViewer();
    } else if (handle && st.geometry && st.adjustment) {
      handle.rebuild(st.geometry, st.adjustment.stations, st.legs);
    }
  });

  refreshTips();
  mountViewer();
}

export function unmountTunnelPage(): void {
  mounted = false;
  handle?.dispose();
  handle = null;
  boundBox = null;
}
