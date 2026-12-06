import './styles.css';
import { initStore, getState, subscribe, loadCaveData } from './state/state';
import { navigate, onRouteChange, parseRoute, type Route } from './state/router';
import { renderCavesPage } from './ui/pages/caves';
import { renderBatchesPage } from './ui/pages/batches';
import { renderSurveyPage } from './ui/pages/survey';
import { renderTunnelPage } from './ui/pages/tunnel';
import { renderPlanPage } from './ui/pages/plan';
import { renderDrawingsPage } from './ui/pages/drawings';
import { unmountTunnelPage } from './ui/pages/tunnel';

const NAV: { page: Route['page']; label: string; icon: string }[] = [
  { page: 'caves', label: '洞穴', icon: '🕳' },
  { page: 'batches', label: '测量批次', icon: '📋' },
  { page: 'survey', label: '导线', icon: '🧭' },
  { page: 'tunnel', label: '三维通道', icon: '🧊' },
  { page: 'plan', label: '潜水计划', icon: '🫧' },
  { page: 'drawings', label: '图纸', icon: '📐' },
];

function shell(route: Route): string {
  const s = getState();
  const caveName = s.caves.find((c) => c.id === s.currentCaveId)?.name ?? '未选择洞穴';
  return `
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-mark">深</div>
      <div>
        <div class="brand-title">深渊测绘</div>
        <div class="brand-sub">洞穴导线 · 三维重建</div>
      </div>
    </div>
    <nav class="nav">
      ${NAV.map((n) => `
        <a class="nav-item ${route.page === n.page ? 'active' : ''}" href="#/${n.page}">
          <span class="nav-icon">${n.icon}</span>${n.label}
        </a>`).join('')}
    </nav>
    <div class="sidebar-foot">
      <div class="cave-switch-label">当前洞穴</div>
      <select id="caveSelect" class="cave-select">
        ${s.caves.map((c) => `<option value="${c.id}" ${c.id === s.currentCaveId ? 'selected' : ''}>${c.name}</option>`).join('')}
      </select>
      <div class="hint">${caveName}</div>
    </div>
  </aside>
  <main class="content" id="pageRoot"></main>`;
}

function renderPage(route: Route): void {
  const root = document.getElementById('pageRoot');
  if (!root) return;
  const renderers: Record<Route['page'], () => void> = {
    caves: renderCavesPage,
    batches: renderBatchesPage,
    survey: renderSurveyPage,
    tunnel: renderTunnelPage,
    plan: renderPlanPage,
    drawings: renderDrawingsPage,
  };
  renderers[route.page]();
}

async function boot(): Promise<void> {
  await initStore();
  const app = document.getElementById('app')!;
  let currentRoute = parseRoute(location.hash || '#/caves');

  const draw = (): void => {
    app.innerHTML = shell(currentRoute);
    renderPage(currentRoute);
    const sel = document.getElementById('caveSelect') as HTMLSelectElement | null;
    sel?.addEventListener('change', () => {
      void loadCaveData(sel.value);
    });
  };

  subscribe(() => {
    // 隧道页自行订阅增量更新，全局重绘会销毁 three.js 画布，跳过
    if (currentRoute.page === 'tunnel') return;
    renderPage(currentRoute);
  });
  onRouteChange((r) => {
    if (currentRoute.page === 'tunnel' && r.page !== 'tunnel') unmountTunnelPage();
    currentRoute = r;
    draw();
  });
  if (!location.hash) navigate('caves');
  draw();
}

boot().catch((err) => {
  document.getElementById('app')!.innerHTML =
    `<div class="fatal">启动失败：${err instanceof Error ? err.message : String(err)}</div>`;
});
