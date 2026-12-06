// 测站图：连通分量、BFS、独立闭合环（迭代 DFS + 三色标记，正确处理回连边）
import type { SurveyLeg } from './types';

export interface GraphEdge {
  legIndex: number;
  a: number;
  b: number;
}

export interface SurveyGraph {
  stations: string[];
  index: Map<string, number>;
  edges: GraphEdge[];
  adjacency: Map<number, { to: number; edgeIndex: number }[]>;
  components: number[][];
  /** 生成树之外的回连边（每条对应一个独立环） */
  backEdges: number[];
  /** 独立环：边索引序列 + 每条边沿环方向的符号 */
  cycles: { edges: number[]; pathSigns: (1 | -1)[]; stations: string[] }[];
}

export function buildGraph(legs: SurveyLeg[]): SurveyGraph {
  const index = new Map<string, number>();
  const stations: string[] = [];
  const intern = (name: string): number => {
    let i = index.get(name);
    if (i === undefined) {
      i = stations.length;
      stations.push(name);
      index.set(name, i);
    }
    return i;
  };

  const edges: GraphEdge[] = [];
  const adjacency = new Map<number, { to: number; edgeIndex: number }[]>();
  legs.forEach((leg, legIndex) => {
    const a = intern(leg.fromStation);
    const b = intern(leg.toStation);
    edges.push({ legIndex, a, b });
    if (!adjacency.has(a)) adjacency.set(a, []);
    if (!adjacency.has(b)) adjacency.set(b, []);
    adjacency.get(a)!.push({ to: b, edgeIndex: legIndex });
    adjacency.get(b)!.push({ to: a, edgeIndex: legIndex });
  });

  // 连通分量（BFS）
  const discovered = new Array(stations.length).fill(false);
  const components: number[][] = [];
  for (let s = 0; s < stations.length; s++) {
    if (discovered[s]) continue;
    const comp: number[] = [];
    const queue = [s];
    discovered[s] = true;
    while (queue.length) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const { to } of adjacency.get(cur) ?? []) {
        if (!discovered[to]) { discovered[to] = true; queue.push(to); }
      }
    }
    components.push(comp);
  }

  // 迭代 DFS 找生成树与回连边
  const color = new Array(stations.length).fill(0); // 0=白 1=灰(在栈中) 2=黑
  const parent = new Array(stations.length).fill(-1);
  const parentEdge = new Array(stations.length).fill(-1);
  const backEdges: number[] = [];
  const cycles: SurveyGraph['cycles'] = [];

  for (const comp of components) {
    const root = comp[0];
    // 栈帧：[站, 邻接游标]
    const stack: [number, number][] = [[root, 0]];
    color[root] = 1;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const cur = frame[0];
      const neigh = adjacency.get(cur) ?? [];
      if (frame[1] >= neigh.length) {
        color[cur] = 2;
        stack.pop();
        continue;
      }
      const { to, edgeIndex } = neigh[frame[1]++];
      if (edgeIndex === parentEdge[cur]) continue;
      if (color[to] === 0) {
        color[to] = 1;
        parent[to] = cur;
        parentEdge[to] = edgeIndex;
        stack.push([to, 0]);
      } else if (color[to] === 1) {
        // 回连边 cur→to（to 是当前 DFS 栈上的祖先）
        if (!backEdges.includes(edgeIndex)) {
          backEdges.push(edgeIndex);
          // 沿 parent 链从 cur 回溯到 to
          const pathIdx: number[] = [];
          let n = cur;
          while (n !== to && n !== -1) { pathIdx.push(n); n = parent[n]; }
          pathIdx.push(to); // 祖先在末尾
          const cycEdges: number[] = [];
          const signs: (1 | -1)[] = [];
          for (let k = 0; k < pathIdx.length - 1; k++) {
            const u = pathIdx[k];
            const w = pathIdx[k + 1];
            const conn = (adjacency.get(u) ?? []).find((e) => e.edgeIndex === parentEdge[u]);
            if (!conn) continue;
            const e = edges[conn.edgeIndex];
            cycEdges.push(conn.edgeIndex);
            // 环走向 u→w，与观测 a→b 同向取 +1
            signs.push(e.a === u && e.b === w ? 1 : -1);
          }
          // 闭合边：祖先 to → 后代 cur
          const e = edges[edgeIndex];
          cycEdges.push(edgeIndex);
          signs.push(e.a === to && e.b === cur ? 1 : -1);
          cycles.push({
            edges: cycEdges,
            pathSigns: signs,
            stations: pathIdx.map((i) => stations[i]),
          });
        }
      }
      // color===2：已完成分支的前向/交叉边，跳过
    }
  }

  return { stations, index, edges, adjacency, components, backEdges, cycles };
}

/** BFS 最短路（按边数），返回站点索引序列；不可达返回 null */
export function bfsPath(graph: SurveyGraph, fromIdx: number, toIdx: number): number[] | null {
  if (fromIdx === toIdx) return [fromIdx];
  const prev = new Array(graph.stations.length).fill(-2);
  prev[fromIdx] = -1;
  const queue = [fromIdx];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const { to } of graph.adjacency.get(cur) ?? []) {
      if (prev[to] !== -2) continue;
      prev[to] = cur;
      if (to === toIdx) {
        const path = [to];
        let n = to;
        while (prev[n] !== -1) { n = prev[n]; path.unshift(n); }
        return path;
      }
      queue.push(to);
    }
  }
  return null;
}
