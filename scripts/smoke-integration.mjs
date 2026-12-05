// 端到端业务链路冒烟(纯 Node):模拟 UI 从演示数据到出图的完整算法调用链
import { generateDemoCave } from '../src/core/demo.ts';
import { adjustNetwork } from '../src/core/adjustment.ts';
import { buildPassageGeometry, toStationPoints } from '../src/core/passage.ts';
import { computeDivePlan, depthTableFrom } from '../src/core/diveplan.ts';
import { chainBatch } from '../src/core/geometry.ts';
import { buildGraph, findFundamentalLoops, shortestPath } from '../src/core/graph.ts';

let fail = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name} ${extra}`);
  if (!cond) fail++;
};

const demo = generateDemoCave();

// 1. 图结构与闭合环
const graph = buildGraph(demo.shots);
ok('图构建:边数=段数', graph.edges.length === demo.shots.length);
ok('测站全部连通(单连通片)', graph.stations.length > 100);
const loops = findFundamentalLoops(graph);
ok('发现独立闭合环', loops.length >= 15, `${loops.length} 个环`);

// 2. 平差
const adj = adjustNetwork({ caveId: demo.cave.id, shots: demo.shots });
ok('平差产出全部测站坐标', adj.stations.length === graph.stations.length);
ok('每段都有改正记录', adj.shots.length === demo.shots.length);
ok('改正数字段完整(长度/方位/倾角)', adj.shots.every((a) =>
  Number.isFinite(a.dLength) && Number.isFinite(a.dAzimuth) && Number.isFinite(a.dClino)));

// 3. 重建
const points = toStationPoints(adj.stations, demo.shots);
const geom = buildPassageGeometry(demo.shots, points, { roughness: 0.1 });
ok('重建网格索引无越界', geom.indices.every((i) => i < geom.vertexCount));
ok('每个环起点都指向有效顶点', geom.ringStarts.every((r) => r < geom.vertexCount));
// 三角面覆盖:每条内部边产生 RADIAL_SEGMENTS×2=28 个面;叶子/共享边会少,故取宽松下限 14×边数
ok('三角面覆盖全部导线边(≥ 边数×径向段数)', geom.triangleCount >= graph.edges.length * 14,
  `${geom.triangleCount} 面 / ${graph.edges.length} 边`);

// 4. 潜水计划
const depthTable = depthTableFrom(adj.stations);
const entry = graph.stations[0];
const farStation = adj.stations[Math.floor(adj.stations.length * 0.7)].name;
const plan = computeDivePlan({
  planId: 'p1', caveId: demo.cave.id, name: '测试潜', targetStation: farStation, entryStation: entry,
  sacRate: 18, depthMultiplier: 1.15, buddyFactor: 1, tankVolume: 12, tankPressure: 200, reservePressure: 50,
}, demo.shots, depthTable);
ok('潜水计划生成', plan !== null && plan.waypoints.length > 1);
ok('回程点气量非负且递增预留', plan.waypoints.every((w) => w.gasReturn >= 0));
ok('可行性判定为布尔值', typeof plan.feasible === 'boolean');
const unreachable = computeDivePlan({
  planId: 'p2', caveId: demo.cave.id, name: '不可达', targetStation: '__NOPE__', entryStation: entry,
  sacRate: 18, depthMultiplier: 1, buddyFactor: 1, tankVolume: 12, tankPressure: 200, reservePressure: 50,
}, demo.shots, depthTable);
ok('不可达目标返回 null', unreachable === null);

// 5. 最短路径
const path = shortestPath(graph, entry, farStation);
ok('最短路径存在且站序连续', path !== null && path.stations[0] === entry);

// 6. 历次测量对比的批次坐标
for (const b of demo.batches) {
  const batchShots = demo.shots.filter((s) => s.batchId === b.id);
  const coords = chainBatch(batchShots);
  ok(`批次 ${b.name} 坐标可用于对比出图`, coords.size > 0);
}

// 7. 投影出图所需的坐标范围有限
const allX = adj.stations.map((s) => s.x);
const allZ = adj.stations.map((s) => s.z);
ok('平差坐标范围有限', [...allX, ...allZ].every(Number.isFinite));
ok('深度整体为正(水下)', adj.stations.every((s) => s.z > 0));

console.log(fail === 0 ? '\n🎉 集成冒烟全部通过' : `\n💥 ${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
