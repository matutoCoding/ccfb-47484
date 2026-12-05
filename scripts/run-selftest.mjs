// 核心算法自测(纯 Node,无 DOM):验证平差、粗差识别与通道重建性能
// 运行:npm run selftest
import { generateDemoCave } from '../src/core/demo.ts';
import { adjustNetwork } from '../src/core/adjustment.ts';
import { buildPassageGeometry, toStationPoints } from '../src/core/passage.ts';
import { chainBatch } from '../src/core/geometry.ts';

let failures = 0;
function check(name, cond, detail = '') {
  if (cond) {
    console.log(`  ✅ ${name} ${detail}`);
  } else {
    failures++;
    console.error(`  ❌ ${name} ${detail}`);
  }
}

console.log('--- 1. 演示数据生成 ---');
const demo = generateDemoCave();
check('导线段数 = 300', demo.shots.length === 300, `实际 ${demo.shots.length}`);
check('3 个测量批次', demo.batches.length === 3);
const stations = new Set();
demo.shots.forEach((s) => { stations.add(s.from); stations.add(s.to); });
console.log(`     测站数 ${stations.size},总长度 ${demo.shots.reduce((a, s) => a + s.length, 0).toFixed(1)} m`);
check('预置 4 处粗差', demo.grossErrorShotIds.length === 4);

console.log('--- 2. 批次独立推算(历次测量对比基础)---');
for (const batch of demo.batches) {
  const shots = demo.shots.filter((s) => s.batchId === batch.id);
  const coords = chainBatch(shots);
  check(`批次「${batch.name}」可推算 ${shots.length} 段`, coords.size > 0 && shots.length > 0,
    `得到 ${coords.size} 站坐标`);
}

console.log('--- 3. 闭合环最小二乘平差 ---');
const t0 = performance.now();
const result = adjustNetwork({ caveId: demo.cave.id, shots: demo.shots });
const adjMs = performance.now() - t0;
check('平差返回结果', result !== null);
check('平差耗时 < 500 ms', adjMs < 500, `${adjMs.toFixed(1)} ms`);
check('存在闭合环(多余观测 > 0)', result.redundancy > 0, `多余观测 ${result.redundancy}`);
check('输出改正段数 = 输入段数', result.shots.length === demo.shots.length);
check('σ₀ 为有限正数', Number.isFinite(result.sigma0) && result.sigma0 > 0, `σ₀=${result.sigma0.toFixed(3)}`);
console.log(`     闭合环 ${result.loops.length} 个,迭代 ${result.iterations} 次,最差环相对精度 1/${Math.round(result.loops[0]?.ratio ?? 0)}`);

console.log('--- 4. 误差分配合理性(每段改正应小而分散,粗差段承担更大改正)---');
const normalShots = result.shots.filter((a) => !demo.grossErrorShotIds.includes(a.shotId));
const grossShots = result.shots.filter((a) => demo.grossErrorShotIds.includes(a.shotId));
const normalLenCorr = normalShots.map((a) => Math.abs(a.dLength));
const grossLenCorr = grossShots.map((a) => Math.abs(a.dLength));
const meanNormal = normalLenCorr.reduce((a, b) => a + b, 0) / normalLenCorr.length;
const meanGross = grossLenCorr.reduce((a, b) => a + b, 0) / grossLenCorr.length;
check('普通段长度改正均值 < 0.15 m(厘米级)', meanNormal < 0.15, `均值 ${meanNormal.toFixed(4)} m`);
check('粗差段平均改正显著大于普通段(>2 倍)', meanGross > meanNormal * 2,
  `粗差段 ${meanGross.toFixed(3)} m vs 普通段 ${meanNormal.toFixed(3)} m`);
const maxNormalCorr = Math.max(...normalLenCorr);
check('普通段单点长度改正 < 0.6 m(无异常大跳变)', maxNormalCorr < 0.6, `最大 ${maxNormalCorr.toFixed(3)} m`);

console.log('--- 5. 粗差识别 ---');
const flagged = new Set(result.shots.filter((a) => a.outlier).map((a) => a.shotId));
const hit = demo.grossErrorShotIds.filter((id) => flagged.has(id)).length;
check(`预置粗差召回 ≥ 3/4`, hit >= 3, `命中 ${hit}/4,共标记 ${flagged.size} 段`);
check('粗差标记误报率 < 5%', flagged.size <= demo.shots.length * 0.05 + 4,
  `标记 ${flagged.size}/${demo.shots.length}`);

console.log('--- 6. 三维通道重建(性能目标 < 5 s)---');
const pointMap = toStationPoints(result.stations, demo.shots);
const t1 = performance.now();
const geom = buildPassageGeometry(demo.shots, pointMap, { roughness: 0.08 });
const buildMs = performance.now() - t1;
check('300 段重建 < 5000 ms', buildMs < 5000, `${buildMs.toFixed(1)} ms`);
check('重建 < 1000 ms(性能余量)', buildMs < 1000, `${buildMs.toFixed(1)} ms`);
check('顶点数 > 3000', geom.vertexCount > 3000, `${geom.vertexCount} 顶点`);
check('三角面数 > 4000', geom.triangleCount > 4000, `${geom.triangleCount} 面`);
check('索引缓冲长度 = 3 × 三角面', geom.indices.length === geom.triangleCount * 3);
check('位置/法线缓冲长度匹配', geom.positions.length === geom.normals.length);
check('所有顶点有限', geom.positions.every((v) => Number.isFinite(v)));
check('顶点色已生成', (geom.colors?.length ?? 0) === geom.vertexCount * 3);

console.log('');
if (failures === 0) {
  console.log(`🎉 全部自测通过(平差 ${adjMs.toFixed(0)} ms / 重建 ${buildMs.toFixed(0)} ms)`);
} else {
  console.error(`💥 ${failures} 项检查失败`);
  process.exit(1);
}
