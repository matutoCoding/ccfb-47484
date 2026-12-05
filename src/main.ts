import './styles.css';
import { getState, loadCaves, selectCave, subscribe } from './store';
import { onRouteChange, parseHash, navigate, type RouteName } from './router';
import { el } from './ui/dom';
import { renderCavesPage } from './pages/caves';
import { renderBatchesPage } from './pages/batches';
import { renderShotsPage } from './pages/shots';
import { renderPassagePage } from './pages/passage';
import { renderDivePage } from './pages/dive';
import { renderDrawingsPage } from './pages/drawings';

const TABS: { name: RouteName; label: string }[] = [
  { name: 'caves', label: '洞穴' },
  { name: 'batches', label: '测量批次' },
  { name: 'shots', label: '导线' },
  { name: 'passage', label: '三维通道' },
  { name: 'dive', label: '潜水计划' },
  { name: 'drawings', label: '图纸' },
];

const main = document.getElementById('main')!;
const header = document.getElementById('topbar')!;

function renderChrome(): void {
  const state = getState();
  const select = el('select', {
    onchange: (e: Event) => selectCave((e.target as HTMLSelectElement).value),
  },
    ...state.caves.map((c) =>
      el('option', { value: c.id, selected: c.id === state.currentCaveId }, c.name))) as HTMLSelectElement;

  const current = parseHash().name;
  header.replaceChildren(
    el('div', { class: 'logo' }, '洞潜导线台', el('small', {}, '水下洞穴测量 · 平差 · 三维重建')),
    el('nav', { class: 'tabs' },
      ...TABS.map((t) =>
        el('a', {
          href: `#/${t.name}`,
          class: current === t.name ? 'active' : '',
        }, t.label))),
    el('div', { class: 'cave-select' }, '当前洞穴', select),
  );
}

function renderRoute(route: ReturnType<typeof parseHash>): void {
  renderChrome();
  switch (route.name) {
    case 'caves':
      renderCavesPage(main, route);
      break;
    case 'batches':
      renderBatchesPage(main, route);
      break;
    case 'shots':
      renderShotsPage(main, route);
      break;
    case 'passage':
      renderPassagePage(main, route);
      break;
    case 'dive':
      renderDivePage(main, route);
      break;
    case 'drawings':
      renderDrawingsPage(main, route);
      break;
  }
}

subscribe(() => {
  renderChrome();
  renderRoute(parseHash());
});

onRouteChange((r) => renderRoute(r));

async function bootstrap(): Promise<void> {
  await loadCaves();
  if (!location.hash) navigate('caves');
  renderRoute(parseHash());
}

bootstrap();
