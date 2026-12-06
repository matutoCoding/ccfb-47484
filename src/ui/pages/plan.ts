import { getState, newId, runReconstruction, savePlan, deletePlan } from '../../state/state';
import { computeDivePlan, type PlanInput } from '../../core/divePlan';
import { el, field, fmt, numInput, openModal, textInput, toast } from '../components/modal';

export function renderPlanPage(): void {
  const root = document.getElementById('pageRoot')!;
  const s = getState();
  root.innerHTML = '';

  const head = el('div', { class: 'page-head' },
    el('div', {},
      el('h1', { class: 'page-title' }, '潜水计划 · 气量与回程点'),
      el('div', { class: 'page-desc' }, '沿最短路推进，按各段深度压力逐段累计往返耗气，自动给出不可越过的回程点。'),
    ),
    el('button', {
      onClick: () => {
        if (!s.adjustment) {
          runReconstruction().then(() => toast('平差完成，可创建计划')).catch((e) => toast(e.message, 'err'));
        } else {
          planEditor();
        }
      },
    }, '＋ 制定潜水计划'),
  );

  if (!s.adjustment) {
    root.append(head, el('div', { class: 'card muted' }, '需要先在「导线」或「三维通道」页执行一次平差，获得测站坐标后才能制定计划。'));
    return;
  }

  const latest = s.plans[0];
  const cards = el('div', { class: 'grid grid-3', style: 'margin-bottom:18px' },
    stat('测站网络', `${s.adjustment.stations.length} 站`, 'accent'),
    stat('计划数量', String(s.plans.length), ''),
    latest ? stat('最近计划回程点', `${latest.turnStation} · ${fmt(latest.turnDistance, 0)}m`, 'warn') : stat('回程点', '未制定', ''),
  );

  const planList = el('div', { class: 'grid' });
  for (const plan of s.plans) {
    const rows = plan.nodes.map((n) => el('tr', { ...(n.turnPoint ? { style: 'background:rgba(245,158,11,0.10)' } : {}) },
      el('td', { class: 'mono' }, n.station),
      el('td', { class: 'num' }, fmt(n.distance, 1)),
      el('td', { class: 'num' }, fmt(n.depth, 1)),
      el('td', { class: 'num' }, `${n.gasUsed} L`),
      el('td', {}, n.turnPoint ? el('span', { class: 'badge warn' }, '回程点') : n.note ? el('span', { class: 'badge danger' }, '禁越') : el('span', { class: 'badge ok' }, '可达')),
    ));
    const card = el('div', { class: 'card' },
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px' },
        el('div', {},
          el('h3', { style: 'margin:0 0 4px' }, plan.name),
          el('div', { class: 'muted', style: 'font-size:12px' },
            `气瓶 ${plan.tankVolume}L · ${plan.startPressure}bar · SAC ${plan.sacRate}L/min · 潜伴系数 ${plan.buddyFactor} · 可用气 ${plan.usableGas}L`),
        ),
        el('button', { class: 'small danger', onClick: () => deletePlan(plan.id) }, '删除'),
      ),
      el('div', { class: 'table-wrap scroll-y', style: 'max-height:340px' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['测站', '路程m', '深度m', '往返累计耗气', '判定'].map((h) => el('th', {}, h)))),
        el('tbody', {}, ...rows),
      )),
    );
    planList.append(card);
  }

  root.append(head, cards, planList);
}

function stat(label: string, value: string, cls: string): HTMLElement {
  return el('div', { class: 'card stat' },
    el('div', { class: 'stat-label' }, label),
    el('div', { class: `stat-value ${cls}` }, value),
  );
}

function planEditor(): void {
  const s = getState();
  const stations = s.adjustment!.stations;
  const name = textInput(`渗透计划 ${s.plans.length + 1}`);
  const target = el('select', {}, ...stations.filter((_, i) => i % 3 === 0).map((st) =>
    el('option', { value: st.name }, `${st.name}（深 ${fmt(st.z, 1)}m）`))) as HTMLSelectElement;
  const tank = numInput(12, 1);
  const startP = numInput(220, 5);
  const reserveP = numInput(50, 5);
  const sac = numInput(18, 1);
  const buddy = numInput(1.5, 0.1);
  const speed = numInput(12, 1);

  const form = el('div', { class: 'form-grid' },
    el('div', { class: 'wide' }, field('计划名称', name)),
    field('目标测站', target),
    field('气瓶容积 L', tank),
    field('起始压力 bar', startP),
    field('残压底线 bar', reserveP),
    field('SAC 水面耗气 L/min', sac),
    field('潜伴冗余系数', buddy),
    field('航速 m/min', speed),
  );
  openModal('制定潜水计划', form, (modal) => {
    modal.append(el('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:18px' },
      el('button', {
        onClick: () => {
          const input: PlanInput = {
            caveId: s.currentCaveId!,
            name: name.value,
            targetStation: target.value,
            entryStation: stations[0].name,
            tankVolume: Number(tank.value),
            startPressure: Number(startP.value),
            reservePressure: Number(reserveP.value),
            sacRate: Number(sac.value),
            buddyFactor: Number(buddy.value),
            swimSpeed: Number(speed.value),
          };
          try {
            const plan = computeDivePlan(input, stations, s.legs);
            plan.id = newId('plan');
            void savePlan(plan);
            (modal.parentElement as HTMLElement)?.remove();
            toast(`回程点：${plan.turnStation}（${fmt(plan.turnDistance, 0)}m）`);
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), 'err');
          }
        },
      }, '生成计划'),
    ));
  });
}
