// 测站图:无向图构建、遍历、独立闭合环(环空间基)搜索
import type { Shot } from '../types';

export interface GraphEdge {
  shotId: string;
  batchId: string;
  a: string;
  b: string;
  kind: Shot['kind'];
}

export interface StationGraph {
  /** 测站名 -> 邻接边下标 */
  adjacency: Map<string, number[]>;
  edges: GraphEdge[];
  stations: string[];
}

export function buildGraph(shots: Shot[]): StationGraph {
  const adjacency = new Map<string, number[]>();
  const edges: GraphEdge[] = [];
  const stationSet = new Set<string>();

  shots.forEach((s, i) => {
    edges.push({ shotId: s.id, batchId: s.batchId, a: s.from, b: s.to, kind: s.kind });
    stationSet.add(s.from);
    stationSet.add(s.to);
    if (!adjacency.has(s.from)) adjacency.set(s.from, []);
    if (!adjacency.has(s.to)) adjacency.set(s.to, []);
    adjacency.get(s.from)!.push(i);
    adjacency.get(s.to)!.push(i);
  });

  return { adjacency, edges, stations: [...stationSet].sort() };
}

/** 边在某一端点下的"另一端" */
export function otherEnd(edge: GraphEdge, station: string): string {
  return edge.a === station ? edge.b : edge.a;
}

/**
 * 求环空间基:对每条非树边,沿生成树找到两端路径,合成一个独立环。
 * 返回若干组边下标(每个环)。只在最大连通片内搜索。
 */
export function findFundamentalLoops(graph: StationGraph): string[][] {
  const { adjacency, edges, stations } = graph;
  if (stations.length === 0) return [];

  // BFS 生成树(取最大连通片的根)
  const parent = new Map<string, { station: string | null; edge: number | null }>();
  const visited = new Set<string>();
  const root = stations[0];
  parent.set(root, { station: null, edge: null });
  const queue = [root];
  visited.add(root);
  while (queue.length) {
    const cur = queue.shift()!;
    for (const ei of adjacency.get(cur) ?? []) {
      const edge = edges[ei];
      const next = otherEnd(edge, cur);
      if (!visited.has(next)) {
        visited.add(next);
        parent.set(next, { station: cur, edge: ei });
        queue.push(next);
      }
    }
  }

  const treePath = (from: string, to: string): number[] => {
    // 从 from 向上走到 LCA 再向下到 to
    const ancestors = new Map<string, number | null>();
    let curUp: string | undefined = from;
    while (curUp) {
      ancestors.set(curUp, parent.get(curUp)?.edge ?? null);
      curUp = parent.get(curUp)?.station ?? undefined;
    }
    const path: number[] = [];
    let curDown: string | undefined = to;
    while (curDown && !ancestors.has(curDown)) {
      const p: { station: string | null; edge: number | null } = parent.get(curDown)!;
      if (p.edge !== null) path.push(p.edge);
      curDown = p.station ?? undefined;
    }
    const lca = curDown;
    let curBack: string | undefined = from;
    while (curBack !== lca) {
      const p: { station: string | null; edge: number | null } = parent.get(curBack!)!;
      if (p.edge !== null) path.push(p.edge);
      curBack = p.station ?? undefined;
    }
    return path;
  };

  const loops: string[][] = [];
  const treeEdges = new Set<number>();
  parent.forEach((p) => {
    if (p.edge !== null) treeEdges.add(p.edge);
  });

  for (let ei = 0; ei < edges.length; ei++) {
    if (treeEdges.has(ei)) continue;
    const edge = edges[ei];
    if (!visited.has(edge.a) || !visited.has(edge.b)) continue; // 孤立片跳过
    const pathEdges = treePath(edge.a, edge.b);
    const loopIds = [edge.shotId, ...pathEdges.map((i) => edges[i].shotId)];
    loops.push(loopIds);
  }
  return loops;
}

/** 从入口测站出发的最短路径(边数最少),返回有序测站名及对应边下标 */
export function shortestPath(
  graph: StationGraph,
  start: string,
  goal: string,
): { stations: string[]; edgeIndices: number[] } | null {
  if (!graph.adjacency.has(start) || !graph.adjacency.has(goal)) return null;
  const prev = new Map<string, { station: string | null; edge: number | null }>();
  prev.set(start, { station: null, edge: null });
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === goal) break;
    for (const ei of graph.adjacency.get(cur) ?? []) {
      const next = otherEnd(graph.edges[ei], cur);
      if (!prev.has(next)) {
        prev.set(next, { station: cur, edge: ei });
        queue.push(next);
      }
    }
  }
  if (!prev.has(goal)) return null;
  const stations: string[] = [];
  const edgeIndices: number[] = [];
  let walkCur: string | undefined = goal;
  while (walkCur) {
    stations.unshift(walkCur);
    const p: { station: string | null; edge: number | null } = prev.get(walkCur)!;
    if (p.edge !== null) edgeIndices.unshift(p.edge);
    walkCur = p.station ?? undefined;
  }
  return { stations, edgeIndices };
}
