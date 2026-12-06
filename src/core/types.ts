// 核心数据模型

/** 一条导线观测记录（一次潜水中 A→B 的一段测量） */
export interface SurveyLeg {
  id: string;
  batchId: string;
  fromStation: string;
  toStation: string;
  /** 导线长度 m */
  length: number;
  /** 方位角 0–360 度，0=北 顺时针 */
  azimuth: number;
  /** 倾角，度，负值向下（俯角） */
  inclination: number;
  /** 起点深度 m（水下深度表读数） */
  depthFrom: number;
  /** 终点深度 m */
  depthTo: number;
  /** 左右上下通道半宽 m */
  left: number;
  right: number;
  up: number;
  down: number;
  /** 录入时间戳 ms */
  createdAt: number;
}

/** 测量批次 = 一次潜水 */
export interface SurveyBatch {
  id: string;
  caveId: string;
  name: string;
  diveDate: string; // ISO yyyy-mm-dd
  team: string;
  note: string;
  createdAt: number;
}

export interface Cave {
  id: string;
  name: string;
  location: string;
  description: string;
  createdAt: number;
}

/** 平差后的站点坐标（局部坐标系：X=东 Y=北 Z=深度，Z 向下为正） */
export interface StationCoord {
  name: string;
  x: number;
  y: number;
  z: number;
}

/** 单段平差结果与改动量 */
export interface AdjustedLeg {
  legId: string;
  batchId: string;
  fromStation: string;
  toStation: string;
  // 原始观测
  rawLength: number;
  rawAzimuth: number;
  rawInclination: number;
  // 平差后等效观测（由坐标反算）
  adjLength: number;
  adjAzimuth: number;
  adjInclination: number;
  // 改动量（物理单位，便于核查"改得是否合理"）
  dLength: number;          // m
  dAzimuth: number;         // 度，归一到 [-180,180]
  dInclination: number;     // 度
  /** 标准化残差（无量纲），>2.5 标记为可疑段 */
  normalizedResidual: number;
  /** 该段在迭代平差中被降权的倍数，1=正常，越小越可疑 */
  weightFactor: number;
  flagged: boolean;
}

export interface LoopReport {
  stationPath: string[];
  /** 平差前闭合差 m（Δx,Δy,Δz） */
  rawMisclosure: Vec3;
  rawMisclosureMagnitude: number;
  /** 环线总长 m */
  loopLength: number;
  /** 相对闭合差 1/N */
  ratio: number;
  /** 平差后闭合差 m */
  adjustedMisclosure: number;
}

export interface AdjustmentResult {
  caveId: string;
  stations: StationCoord[];
  legs: AdjustedLeg[];
  loops: LoopReport[];
  /** 全局相对闭合差 1/N（按最差环线） */
  worstRatio: number;
  iterations: number;
  computedAt: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 三维通道网格（可 Transfer 的纯数值，主线程再包成 THREE.BufferGeometry） */
export interface TunnelGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** 每顶点深度，用于颜色渐变 */
  depths: Float32Array;
  /** 每顶点对应的站点索引（拾取/调试用） */
  stationRefs: Uint16Array;
  vertexCount: number;
  indexCount: number;
  /** 重建耗时 ms（worker 内计时） */
  buildMs: number;
}

/** 潜水计划节点 */
export interface PlanNode {
  station: string;
  /** 距入口路程 m */
  distance: number;
  depth: number;
  /** 到达该点累计耗气 L（按计划速率） */
  gasUsed: number;
  /** 回程点标记：返回此处后剩余气量恰好满足安全规则 */
  turnPoint: boolean;
  note: string;
}

export interface DivePlan {
  id: string;
  caveId: string;
  name: string;
  targetStation: string;
  tankVolume: number;       // L
  startPressure: number;    // bar
  reservePressure: number;  // bar 残压底线
  sacRate: number;          // L/min 水面耗气
  buddyFactor: number;      // 潜伴冗余系数
  depthAvgFactor: number;   // 平均深度折算系数
  nodes: PlanNode[];
  maxDistance: number;
  maxDepth: number;
  usableGas: number;        // L 可用气量
  turnDistance: number;     // m 回程点路程
  turnStation: string;
  createdAt: number;
}

export interface DrawingMeta {
  id: string;
  caveId: string;
  name: string;
  kind: 'plan' | 'profile';
  createdAt: number;
}
