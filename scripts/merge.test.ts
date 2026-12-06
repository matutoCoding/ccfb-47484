/**
 * 多次测量自动合并验证：
 * - 同一站名跨批次/跨观测出现时，平差网络中只对应一个节点
 * - 对同一段导线的重复观测（复测）被联合平差，而不是产生重复站点
 * - 新批次追加后网络仍连通，坐标唯一
 */
import { generateDemoCave } from '../src/core/demoData';
import { adjustNetwork } from '../src/core/adjustment';
import { buildGraph } from '../src/core/graph';
import type { SurveyLeg } from '../src/core/types';

function assert(cond: boolean, msg: string): void {
  if (!cond) { console.error(`❌ ${msg}`); process.exitCode = 1; }
  else console.log(`✅ ${msg}`);
}

const demo = generateDemoCave();

// 1. 原始网络基线
const g0 = buildGraph(demo.legs);
assert(g0.stations.length === new Set(g0.stations).size, '站名唯一，无重复节点');
assert(g0.components.length === 1, `整网连通（${g0.components.length} 个分量）`);

// 2. 模拟"第 7 潜"复测：对已有 20 段导线重新观测（新 ID、同名测站）
const reSurveyed: SurveyLeg[] = demo.legs.slice(0, 20).map((leg, i) => ({
  ...leg,
  id: `leg-resurvey-${i}`,
  batchId: 'batch-7',
  length: leg.length * (1 + (Math.sin(i * 1.7) * 0.004)),
  azimuth: (leg.azimuth + Math.cos(i * 2.3) * 1.2 + 360) % 360,
}));
const merged = [...demo.legs, ...reSurveyed];
const g1 = buildGraph(merged);
assert(g1.stations.length === g0.stations.length, `复测未产生新站（${g0.stations.length} → ${g1.stations.length}）`);
assert(g1.edges.length === demo.legs.length + 20, `边数增加 20（实际 ${g1.edges.length}）`);
assert(g1.components.length === 1, '合并后仍整网连通');

// 3. 合并后平差可解、坐标唯一、复测段得到与原测接近的结果
const adj = adjustNetwork(merged, demo.cave.id);
const names = new Set(adj.stations.map((s) => s.name));
assert(names.size === adj.stations.length, '平差输出坐标每站唯一');
const pairs = adj.legs.filter((l) => l.legId.startsWith('leg-resurvey-'));
assert(pairs.length === 20, '20 条复测段全部进入平差结果');
const sane = pairs.every((p) => Math.abs(p.dLength) < p.rawLength * 0.02 && Math.abs(p.dAzimuth) < 4);
assert(sane, '复测段平差改动均在合理范围（<2%L、<4°）');

// 4. 环数满足图论 E - V + 1
const expectCycles = g1.edges.length - g1.stations.length + g1.components.length;
assert(g1.cycles.length === expectCycles, `独立环数 = E-V+C = ${expectCycles}（实际 ${g1.cycles.length}）`);

console.log(`\n合并后：${g1.stations.length} 站 / ${g1.edges.length} 段 / ${g1.cycles.length} 独立环`);
console.log(process.exitCode ? '\n⚠ 存在失败断言' : '\n🎉 合并测试全部通过');
