// 领域模型 —— 水下洞穴导线测量系统全部实体定义

export type ID = string;

/** 导线类型:正常 / 复测(重复测量的同一段) / 支导线(末端只有一个方向) */
export type ShotKind = 'normal' | 'recheck' | 'splay';

/** 左右上下宽,单位米;记录于测站处,描述该测站朝向下一测站的断面 */
export interface LRUD {
  left: number;
  right: number;
  up: number;
  down: number;
}

/** 单段导线观测记录 */
export interface Shot {
  id: ID;
  batchId: ID;
  from: string;        // 起点测站编号
  to: string;          // 终点测站编号
  length: number;      // 斜距 m
  azimuth: number;     // 方位角 度,0=北 顺时针
  depthFrom: number;   // 起点深度 m
  depthTo: number;     // 终点深度 m
  lrud: LRUD;
  kind: ShotKind;
  note?: string;
}

/** 测量批次(一次潜水/一次进洞) */
export interface SurveyBatch {
  id: ID;
  caveId: ID;
  name: string;
  diveDate: string;    // ISO 日期
  team: string;
  instrument: string;  // 罗盘/深度表型号
  note?: string;
  createdAt: number;
}

/** 洞穴 */
export interface Cave {
  id: ID;
  name: string;
  location: string;
  description?: string;
  createdAt: number;
}

/** 平差后单段改正信息 */
export interface ShotAdjustment {
  shotId: ID;
  batchId: ID;
  from: string;
  to: string;
  /** 原始斜距 -> 改正后斜距 */
  lengthRaw: number;
  lengthAdj: number;
  dLength: number;
  /** 原始方位 -> 改正后方位(度) */
  azimuthRaw: number;
  azimuthAdj: number;
  dAzimuth: number;
  /** 原始倾角 -> 改正后倾角(度,正=向下) */
  clinoRaw: number;
  clinoAdj: number;
  dClino: number;
  /** 标准化残差(带权),绝对值大说明该段可疑 */
  stdResidual: number;
  /** 是否判定为粗差段 */
  outlier: boolean;
}

/** 单个闭合环的误差信息 */
export interface LoopMisclosure {
  stationIds: string[];
  shotIds: ID[];
  /** 环总长 m */
  perimeter: number;
  /** 三维闭合差 m */
  error3d: number;
  /** 平面闭合差 m */
  errorHorizontal: number;
  /** 垂直闭合差 m */
  errorVertical: number;
  /** 相对闭合差 1/N */
  ratio: number;
}

export interface AdjustedStation {
  name: string;
  x: number;
  y: number;
  z: number; // 深度(向下为正)
}

export interface AdjustmentResult {
  caveId: ID;
  stations: AdjustedStation[];
  shots: ShotAdjustment[];
  loops: LoopMisclosure[];
  /** 全局单位权中误差 */
  sigma0: number;
  /** 迭代次数 */
  iterations: number;
  /** 平差时刻 */
  computedAt: number;
  /** 参与平差的观测数 / 必要观测数 / 多余观测数 */
  obsCount: number;
  necessaryCount: number;
  redundancy: number;
}

/** 三维通道重建产物(可 Transfer 的平摊数组) */
export interface PassageGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  uvs: Float32Array;
  /** 深度烘焙的顶点色 RGB(每顶点 3 个 float) */
  colors: Float32Array;
  /** 每个测站一个断面环的起始顶点下标 */
  ringStarts: number[];
  vertexCount: number;
  triangleCount: number;
  /** 重建耗时 ms(worker 内计时) */
  elapsedMs: number;
}

/** 潜水计划:单个回程点 */
export interface GasWaypoint {
  station: string;
  /** 距入口累计距离 m(沿导线) */
  distance: number;
  depth: number;
  /** 该点环境压力 bar */
  pressure: number;
  /** 到达该点预计耗气 L(常压升) */
  gasUsed: number;
  /** 回程所需气量 L(三分之二法则中的预留) */
  gasReturn: number;
}

export interface DivePlan {
  id: ID;
  caveId: ID;
  name: string;
  targetStation: string;
  turnPressure: number;     // 回程压 bar
  sacRate: number;          // 常压耗气 L/min
  depthMultiplier: number;  // 深度难度系数
  buddyFactor: number;      // 双人安全系数
  tankVolume: number;       // 气瓶容积 L
  tankPressure: number;     // 充装压力 bar
  waypoints: GasWaypoint[];
  totalDistance: number;
  maxDepth: number;
  estimatedRuntimeMin: number;
  gasRequired: number;      // 总需气量 L
  gasAvailable: number;     // 可用气量 L
  feasible: boolean;
  createdAt: number;
}

/** 图纸类型 */
export type DrawingType = 'plan' | 'profile';

export interface Drawing {
  id: ID;
  caveId: ID;
  title: string;
  type: DrawingType;
  /** PNG 数据 URL */
  dataUrl: string;
  /** 剖面方向角(度),平面图忽略 */
  bearing?: number;
  createdAt: number;
}
