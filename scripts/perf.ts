/**
 * 核心指标验证（Node 直接运行，不依赖浏览器）：
 * 1. 合成洞穴 ≈ 300 段导线
 * 2. 平差后每段改动量合理（长度改动 < 1%L，角度改动 < 3°，粗差段除外）
 * 3. 粗差段被正确识别
 * 4. 300 段通道重建 < 5 秒
 * 5. 闭合环平差后闭合差显著收敛
 */
import { generateDemoCave } from '../src/core/demoData';
import { adjustNetwork } from '../src/core/adjustment';
import { buildTunnelGeometry } from '../src/core/tunnel';
import { computeDivePlan } from '../src/core/divePlan';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ 断言失败: ${msg}`);
    process.exitCode = 1;
  } else {
    console.log(`✅ ${msg}`);
  }
}

const demo = generateDemoCave();
console.log(`\n=== 合成洞穴 ===`);
console.log(`导线段数: ${demo.legs.length}`);
console.log(`批次数: ${demo.batches.length}`);
const stationNames = new Set<string>();
demo.legs.forEach((l) => { stationNames.add(l.fromStation); stationNames.add(l.toStation); });
console.log(`测站数: ${stationNames.size}`);
assert(demo.legs.length >= 295 && demo.legs.length <= 305, `导线数 ${demo.legs.length} 在 300±5 范围内`);

console.log(`\n=== 闭合平差 ===`);
const tAdj0 = performance.now();
const adj = adjustNetwork(demo.legs, demo.cave.id);
const adjMs = performance.now() - tAdj0;
console.log(`平差耗时: ${adjMs.toFixed(0)} ms，迭代 ${adj.iterations} 次`);
console.log(`独立闭合环: ${adj.loops.length} 个`);
adj.loops.slice(0, 6).forEach((lp, i) => {
  console.log(`  环#${i + 1}: 环长 ${lp.loopLength.toFixed(1)}m 平差前闭合差 ${lp.rawMisclosureMagnitude.toFixed(3)}m (1/${Math.round(lp.ratio)}) → 平差后 ${lp.adjustedMisclosure.toFixed(4)}m`);
});
assert(adj.loops.length >= 3, '至少识别出 3 个独立闭合环');

const converge = adj.loops.every((lp) => lp.adjustedMisclosure < lp.rawMisclosureMagnitude);
assert(converge, '所有环线平差后闭合差均小于平差前');

// 改动合理性（非粗差段）
const normal = adj.legs.filter((l) => !l.flagged);
const badLen = normal.filter((l) => Math.abs(l.dLength) > Math.max(0.05, l.rawLength * 0.01));
const badAz = normal.filter((l) => Math.abs(l.dAzimuth) > 3);
const badInc = normal.filter((l) => Math.abs(l.dInclination) > 3);
console.log(`\n非可疑段 ${normal.length} 段中：`);
console.log(`  长度改动超 1%L 的: ${badLen.length}，方位改动超 3° 的: ${badAz.length}，倾角改动超 3° 的: ${badInc.length}`);
normal.slice(0, 5).forEach((l) => {
  console.log(`  ${l.legId}: ΔL=${l.dLength.toFixed(3)}m ΔA=${l.dAzimuth.toFixed(2)}° ΔI=${l.dInclination.toFixed(2)}° σ=${l.normalizedResidual.toFixed(2)} w=${l.weightFactor.toFixed(2)}`);
});
assert(badLen.length <= normal.length * 0.02, '正常段长度改动几乎全部 < 1%L（允许 2% 例外）');
assert(badAz.length === 0, '正常段方位角改动全部 < 3°');
assert(badInc.length === 0, '正常段倾角改动全部 < 3°');

// 粗差识别
const flagged = adj.legs.filter((l) => l.flagged);
const blunderIds = new Set(demo.blunderIndices.map((i) => demo.legs[i].id));
console.log(`\n植入粗差段: ${[...blunderIds].join(', ')}`);
console.log(`可疑段: ${flagged.map((l) => `${l.legId}(σ=${l.normalizedResidual.toFixed(1)})`).join(', ')}`);
const foundBlunders = flagged.filter((l) => blunderIds.has(l.legId));
assert(foundBlunders.length >= 2, `3 处植入粗差至少识别出 2 处（实际 ${foundBlunders.length} 处）`);
assert(flagged.every((l) => l.weightFactor < 1), '可疑段全部被稳健降权');

console.log(`\n=== 三维通道重建 ===`);
const tBuild0 = performance.now();
const geo = buildTunnelGeometry(adj.stations, demo.legs);
const buildMs = performance.now() - tBuild0;
console.log(`网格构建耗时: ${buildMs.toFixed(0)} ms（库内计时 ${geo.buildMs.toFixed(0)} ms）`);
console.log(`顶点: ${geo.vertexCount}，三角形索引: ${geo.indexCount / 3}`);
assert(buildMs < 5000, `300 段重建耗时 ${buildMs.toFixed(0)}ms < 5000ms`);
assert(geo.vertexCount === adj.stations.length * 8, '每站 8 个截面顶点');
assert(geo.positions.length === geo.vertexCount * 3, '位置缓冲尺寸正确');
assert(geo.indices.length === geo.indexCount, '索引缓冲尺寸正确');
// 法线非零检查
let zeroNormal = 0;
for (let i = 0; i < geo.vertexCount; i++) {
  const n = Math.hypot(geo.normals[i * 3], geo.normals[i * 3 + 1], geo.normals[i * 3 + 2]);
  if (n < 1e-6) zeroNormal++;
}
assert(zeroNormal === 0, `无零法线顶点（异常 ${zeroNormal} 个）`);

console.log(`\n=== 潜水计划 ===`);
const plan = computeDivePlan({
  caveId: demo.cave.id,
  name: '测试计划',
  targetStation: adj.stations[Math.min(120, adj.stations.length - 1)].name,
  entryStation: adj.stations[0].name,
  tankVolume: 12,
  startPressure: 220,
  reservePressure: 50,
  sacRate: 18,
  buddyFactor: 1.5,
  swimSpeed: 12,
}, adj.stations, demo.legs);
console.log(`路径节点: ${plan.nodes.length}，回程点: ${plan.turnStation} @ ${plan.turnDistance.toFixed(1)}m`);
const tpIdx = plan.nodes.findIndex((n) => n.turnPoint);
assert(tpIdx > 0 && tpIdx < plan.nodes.length - 1, '回程点位于路径中间而非起点/终点');
assert(plan.nodes[tpIdx].gasUsed <= plan.usableGas, '回程点往返耗气不超过可用气量');
assert(plan.nodes[tpIdx + 1]?.gasUsed > plan.usableGas || tpIdx === plan.nodes.length - 1, '回程点后一站即超气量（或目标本身即回程点）');

console.log(`\n=== 汇总 ===`);
const totalMs = adjMs + buildMs;
console.log(`平差+建模总耗时 ${totalMs.toFixed(0)} ms（5 秒预算占用 ${(totalMs / 5000 * 100).toFixed(1)}%）`);
if (process.exitCode) console.log('\n⚠ 存在失败断言');
else console.log('\n🎉 全部断言通过');
