/**
 * 小程序版模拟轨迹生成（走廊式 · 弧长连续推进）
 *
 * 与旧版 `utils/generateRoute.ts` 的关键差别：
 *   旧版是「在路线上随机取点 + 抖动 + 累加到目标公里数」，点序可能跳变；
 *   小程序服务端会算**拟合度**（采样点到官方折线 ≤25 米才命中），所以这里改为
 *   **沿官方折线按弧长顺序前进、在走廊内做高斯抖动、走满目标公里数**，
 *   保证 `fitDegree` 天然接近 1，同时保留真实 GPS 的抖动观感。
 *
 * 实现要点（踩坑）：
 *   必须用**全局弧长**做插值推进，不能用「每段内部从段首按步长走」——
 *   后者在闭合路线跑第二圈时会从段首重启，产生 m 级跳变，拟合度直接掉到 0.45。
 *
 * 逆向依据：`_mp-analyze/小程序逆向分析.md` 第 5.3 节（算法参数 5m/25m）
 */

import { distanceMeters, calculateRouteSimilarity, pointToSegmentDistance, type LatLng } from './routeSimilarity'
// 🆕 2026-11-03（1.3.6 需求②）「每轮换圈」：剖面求值/道次→ratio 都在纯模块里（有单测）
import { laneAtU, laneRatioExact } from './laneProfile'
import {
  DEFAULT_PACE_CURVE,
  PACE_CURVE_DEPTH_DEFAULT,
  SPEED_JITTER_DEFAULT,
  SPEED_RHO_DEFAULT,
  envelopeMean,
  normalizedSpeedEnvelope,
  type PaceCurveId,
} from './paceCurve'

export interface CorridorOptions {
  /** 目标里程（公里） */
  targetKm: number
  /** 抖动标准差（米），默认 2.2（与旧版一致） */
  jitterSigmaM?: number
  /** 抖动时间相关系数 ρ ∈ [0,1)，默认 0.92（模拟真实 GPS 漂移，避免锯齿） */
  jitterRho?: number
  /** 采样步长（米），默认 2（≈ 真实 GPS 上报间隔） */
  stepM?: number
  /** 路线走完后是否循环（默认 true，支持跑多圈） */
  loop?: boolean
  /** 随机种子（便于测试复现） */
  seed?: number
  /**
   * 真实感：叠加**GPS 精度下降期**（树下 / 楼旁 / 拐角贴墙），让拟合度自然落到 0.9x
   * 而不是满分 1.00（默认 false，保持既有测试口径）。
   * ⚠️ 偏移用"缓慢随机游走"实现（每点位移 ≤ ~6m），**不会制造飞点**（逐点速度远低于 12 m/s）。
   */
  drift?: boolean
  /** 漂移期参数（给测试用；默认 2~4 次、每次 24~44 点、峰值偏移 14~30 米） */
  driftOptions?: { minCount?: number; maxCount?: number; minLen?: number; maxLen?: number; minM?: number; maxM?: number }
  /**
   * 🆕 2026-10-30（1.3.3）**进场段（只走一次的前缀）**：
   * 真人绕圈前会先从跑道外侧走到跑道上 —— 那一段**只走一次**，走完到达几何第 0 点（起跑点）后
   * 才开始沿跑道循环。**绝不能把它拼进几何数组**：拼进去它就变成"跑道的一部分"，
   * 跑完一圈会回到进场点（用户 2026-10-30 实测反馈："现在并不是这个样子的"）。
   *
   * 给 `[进场点]`（1 个点即可）：生成器先沿"前缀 → 几何第 0 点"走完，再进入正常循环推进。
   * 缺省/空数组 ⇒ 行为与旧版**逐点一致**（回归保证）。
   */
  leadIn?: { latitude: number; longitude: number }[]
  /**
   * 单点相对路线的**最大允许偏离（米）**，默认 `MAX_OFF_ROUTE_M`（6）。
   * 2026-09-17 新增：无论漂移档位怎么加码，都会把偏移向量**按上限截断** ⇒ 轨迹不会甩出跑道。
   */
  maxOffRouteM?: number
  /**
   * 生成前对官方路线做几轮 **Chaikin 圆角**（默认 2，0 = 不平滑）。
   * 官方模板是 **7~24 个点的粗多边形**（实测），照它走会出现"带尖角的折线"——
   * 真跑是一条圆滑的线。圆角后观感接近真跑；拟合度仍按**原始路线**计算（截角本身会产生自然的小偏差）。
   */
  smoothRoute?: number
  /**
   * 抖动是否**按弧长锁定**（默认 true）：同一弧长位置每圈偏移一致 ⇒ 多圈几乎重合（真跑就是这样）。
   * 旧实现用"按点序号"的 AR(1)，每圈噪声独立 ⇒ 几圈错开成"绳带状"（实测逐圈离散 30~86 m）。
   * ⚠️ 2026-09-18：**"完全一致"是过头的** —— 用户看到 8 圈叠成同一个圈，要求"每圈在模板线附近小幅波动"。
   *    现在弧长锁定只负责**圈内**形状，**圈间差异由 `lapDrift` 单独负责**（见下）。
   */
  arcLockedJitter?: boolean
  /**
   * 🆕 **每圈漂移**（2026-09-18 用户要求）：让轨迹**以官方模板线为中心、逐圈小幅波动** ——
   * 第 1 圈比模板稍大一点、第 2 圈稍小一点……整体是几个"同心但略有间隔"的圈，
   * 而不是 8 圈完全重合（更不是旧版那种"左右剧烈晃动"）。
   *
   * 语义（默认 true）：
   *   · **圈内恒定** ⇒ 直道仍然笔直（不会重新引入"波浪/左右抖"）；
   *   · **圈间均值回复**（OU 过程）⇒ 大小交替波动，不会越跑越偏；
   *   · 幅度受 `lapDriftRatio` × `maxOffRouteM` 与 `lapDriftMaxM` 双重限制 ⇒ 始终在跑道宽度内。
   */
  lapDrift?: boolean
  /** 每圈漂移的标准差（米，默认 1.5——按"1 m ≈ 预览图 1.67 px"标定，见下） */
  lapDriftRatio?: number
  /** 每圈漂移的**硬上限**（米，默认 2.2）—— 防极端取样把某圈顶到跑道边 */
  lapDriftMaxM?: number
  /**
   * 🆕 2026-11-03（1.3.6 需求②）**每轮换圈剖面**：按圈号决定"这一圈横向在哪条道"。
   *
   * 用户口径（原话要点）：先算圈数 n（向上取整）、每圈平均用时 T，画一张"时间 t × 道次"的图，
   * 图里斜率小于 `1/T`；用户可以拖动控制点；流程是 **原胚跑道 → 模拟跑道 → 最终路径 → 提交**。
   *
   * 给了它之后本函数的横向行为**整体换成换圈剖面**：
   *   · **不再**用 `laneTable`（按段的恒定车道偏移）；
   *   · **不再**叠加 `lapDrift`（每圈 ±2.2 m 的随机漂移 —— 用户明确说"并不是左右抖动"，
   *     2026-11-03 选择"换圈开启时关掉它"）；
   *   · **不再**有 `bursts`（精度下降小凸起；那也是"左右抖"，一并交给换圈接管）；
   *   · 仍保留 `jitterSigmaM` 的**逐点细颗粒**（那是 GPS 本身的高频噪声，不是车道变化）。
   *
   * 换算：第 u 圈的道次 → `ratio` → 相对**基准道**的横向米数
   * `(ratio(lane(u)) - ratio(baseLane)) * ringWidthM`，方向取路线法向（与既有车道偏移同一套几何）。
   */
  lanePlan?: {
    /** 这个预设一共几道（`laneCount`） */
    laneCount: number
    /** 基准道次 = 预设里选的道次（生成几何就是按它建的），剖面相对它偏移 */
    baseLane: number
    /** 控制点（u = 圈坐标 0..laps；lane = 道次 1..laneCount，可小数） */
    points: { u: number; lane: number }[]
    /** 内外圈之间的实际宽度（米）—— 调用方用 `ringWidthM(rings)` 算好传进来 */
    ringWidthM: number
    /**
     * 换道**横向平滑窗口**（米，默认 18）：把剖面里的陡变摊成一段斜线（用户选"15~20 m 平滑过渡"）。
     * ⚠️ 按斜率上限（≤1 道/圈）画出来的图本身是缓慢漂移，本窗口主要兜住**导入/坏数据**里的阶跃。
     */
    transitionM?: number
    /**
     * **右法向朝外还是朝内**（`+1` / `-1`，默认 `+1`）。
     * 由调用方用 `trackEditor.outwardNormalSign(laneLine, rings)` 从几何算出来 ——
     * 它取决于用户描圈的方向（顺/逆时针），**不许靠约定猜**（猜错的症状：道次 3→2→1 却越跑越外）。
     */
    normalSign?: number
  }
  /**
   * 🆕 2026-11-30（issue #21 第 3 项）：**纵向速度（步长）正态波动**的相对标准差。
   *
   * 为什么需要：本生成器原先**每步固定 `stepM`**（`p += stepM`），配合"时间轴按索引均分"
   * ⇒ 相邻点之间的瞬时速度**逐点完全相同、零方差**。真机 GPS + 真人步频的瞬时配速一定有起伏
   * （十几秒尺度的慢漂 + 每步的小抖动），"每秒都精确等于名义配速"是最容易被统计出来的机器特征。
   *
   * 口径：慢成分用 **AR(1)**（≈ Ornstein–Uhlenbeck 的离散形式，`speedRho` 步间自相关），
   * 叠一层**独立**的步间小噪声；两路都走**独立随机源**（`seed ^ 0x85ebca6b`），
   * 因此**不扰动**既有横向抖动 / 车道偏移 / 逐圈漂移的取样序列（同 seed 的横向形状逐点不变）。
   * 传 `0` 退回等步长（旧行为）。
   */
  speedJitterRatio?: number
  /** 纵向速度扰动的**步间自相关** ρ ∈ [0, 1)，默认 0.88（≈ 相关系数 0.88/步，慢漂约 8 步一周期） */
  speedRho?: number
  /**
   * 🆕 2026-11-30（用户口径「配速曲线」）：**全程速度轮廓预设**（低频趋势）。
   *
   * 随机抖动只造"高频起伏"，曲线负责"热身慢 / 后程快 / 后程掉速 / 中段加速"这类低频形状。
   * 口径见 `utils/mp/paceCurve.ts`：**乘性 + 零均值 + 有界** —— 只改点怎么分布，
   * 平均配速 / 总时长 / 拟合度一个字都不变。缺省 `flat`（= 旧行为逐字不变）。
   */
  paceCurve?: PaceCurveId
  /** 曲线幅度（0~0.15，默认 0.06）；`paceCurve: 'flat'` 时无意义 */
  paceCurveDepth?: number
}

export interface GeneratedRoute {
  /** 轨迹点（字符串化后 6 位小数，符合接口习惯） */
  points: { latitude: string; longitude: string }[]
  /** 实际累计里程（公里，两位小数） */
  km: string
  /** 自算拟合度（0~1，两位小数），可直接作为 fitDegree 提交 */
  fitDegree: string
  /** 漂移期次数（0 = 未开启/未命中） */
  driftEpisodes: number
  /**
   * 🆕 **逐圈漂移量（米）**：第 1 圈、第 2 圈……相对模板线的横向偏移（正 = 偏法向一侧）。
   * 用途：① 单测/诊断可断言"各圈真的不同了"；② 排查时一眼看出"是不是某圈偏太多"。
   */
  lapDriftM: number[]
  /**
   * 🆕 **一圈的弧长（米，= 生成几何的周长）**：给"按圈着色"的可视化用 ——
   * 调用方把累积弧长除以它，就能知道每个点属于第几圈（与内部切圈规则完全一致）。
   */
  lapLengthM: number
  /**
   * 🆕 2026-11-03（用户要求"轨迹第 1 圈必须从起跑点开始"）：
   * **第 1 圈从第几个点开始**（= 进场段的点数）。`0` = 没有进场段（旧口径）。
   * 调用方切圈时从这个下标开始 ⇒ 进场段不计入第 1 圈，且 `points[loopStartIndex]` 与起跑点重合。
   */
  loopStartIndex: number
}

/**
 * 拟合度控幅目标区间（**2026-09-17 用户要求改为 0.97~1.00**）。
 *
 * 为什么又改了（这条是"看图说话"改的，详见 `_mp-analyze/scratch/viz_map.mjs` 与 `memory/10` §6/§7）：
 *   - 手机上看 9-17 那笔（区间 0.70~0.85，实测 0.83）：**轨迹甩出跑道、几圈互相错开** ⇒ 一眼假；
 *     而 9-16 真跑那条（0.75）**紧紧贴在跑道上**，是一条干净的椭圆。
 *   - 根因：**拟合度的容差是 25 m**（5 m 采样 / 25 m 命中）。想把拟合度压到 0.8x，就必须让轨迹
 *     偏离路线 25~44 m —— 那就必然离开跑道。**"在跑道上"与"低拟合度"在数学上互斥。**
 *   - 用户拍板：**接受更高的拟合度**，优先"看起来在跑道上"。
 *   - 旁证：该账号 2025 学年的真跑记录大多就是 **1.00 / 0.99** ⇒ 高分本身并不异常。
 */
/* ⚠️ 2026-09-19 删除**零引用**的 `FIT_TARGET_MIN/MAX` 常量：拟合度目标值没有以常量形式被消费
   （生成器直接按任务窗口与随机抖动算，界面只做展示）。留着容易被误当成"可调参数"。 */

/** 单点相对路线的**最大允许偏离（米）**：5 m ≈ 跑到宽度量级 ⇒ 保证"还在跑道上" */
export const MAX_OFF_ROUTE_M = 5

/**
 * 圆角（Chaikin）允许造成的**最大偏离（米）**。
 * 为什么要有这个上限：圆角会削掉尖角，段越长削得越多 —— 实测 100 m 的直角会被削掉约 14 m
 * （真模板段长只有 ~27 m，只削 ~4 m）。所以**自适应**：从最大轮数往下试，取第一个不超上限的；
 * 都超就**完全不圆角**（宁可保留尖角，也不能跑到路线外）。
 */
export const SMOOTH_MAX_DEV_M = 5

/** 可复现随机数（mulberry32） */
function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Chaikin 圆角（闭合折线）：每轮把每条线段按 1/4、3/4 处切成两点，折角被"削平"。
 * 用途：官方路线模板实测只有 **7~24 个点**（粗多边形），直接沿它走会出现明显尖角；
 * 圆角后观感接近真跑的平滑路径（2026-09-17 用户"一眼假"反馈后新增）。
 */
function chaikinClosed<T extends { latitude: number; longitude: number }>(points: T[], iterations: number): T[] {
  let out: T[] = points
  for (let it = 0; it < iterations; it++) {
    const next: T[] = []
    for (let i = 0; i < out.length; i++) {
      const a = out[i]!
      const b = out[(i + 1) % out.length]!
      next.push({ ...a, latitude: a.latitude * 0.75 + b.latitude * 0.25, longitude: a.longitude * 0.75 + b.longitude * 0.25 })
      next.push({ ...a, latitude: a.latitude * 0.25 + b.latitude * 0.75, longitude: a.longitude * 0.25 + b.longitude * 0.75 })
    }
    out = next
  }
  return out
}

/** 一条折线到另一条折线的**最大偏离（米）**（逐段用中点加密，够精确且便宜） */
function maxDeviationM(
  candidate: { latitude: number; longitude: number }[],
  route: { latitude: number; longitude: number }[],
): number {
  let worst = 0
  for (let i = 0; i < candidate.length; i++) {
    const p = candidate[i]!
    const q = candidate[(i + 1) % candidate.length]!
    for (const t of [0, 0.5]) {
      const lat = p.latitude + (q.latitude - p.latitude) * t
      const lng = p.longitude + (q.longitude - p.longitude) * t
      let best = Number.POSITIVE_INFINITY
      for (let k = 1; k < route.length; k++) {
        const a = route[k - 1]!
        const b = route[k]!
        best = Math.min(best, pointToSegmentDistance(lat, lng, a.latitude, a.longitude, b.latitude, b.longitude))
      }
      if (best > worst) worst = best
    }
  }
  return worst
}

/**
 * 自适应圆角：从 `iterations` 轮往下试，取**第一个**偏离原路线不超过 `SMOOTH_MAX_DEV_M` 的候选；
 * 都不满足就返回原路线（不圆角）。⇒ 既拿到"圆滑"的观感，又保证不因为圆角而离开路线。
 */
function smoothRouteWithinBound<T extends { latitude: number; longitude: number }>(route: T[], iterations: number): T[] {
  if (iterations <= 0) return route
  for (let it = iterations; it >= 1; it--) {
    const cand = chaikinClosed(route, it)
    if (maxDeviationM(cand, route) <= SMOOTH_MAX_DEV_M) return cand
  }
  return route
}

/** 高斯随机（Box-Muller），sigma 为标准差 */
function gauss(rng: () => number, mean: number, sigma: number): number {
  let u = 0
  let v = 0
  while (u === 0) u = rng()
  while (v === 0) v = rng()
  return mean + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/** 米 → 纬度增量（度） */
const M_PER_DEG_LAT = 111320
/** 米 → 经度增量（度），随纬度收缩 */
const degLngPerMeter = (lat: number) => 1 / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180))

/**
 * 沿官方路线生成走廊内轨迹
 * @param officialRoute 官方路线点列（pointList）
 */
export function generateCorridorRoute(officialRoute: LatLng[], options: CorridorOptions): GeneratedRoute {
  const {
    targetKm,
    jitterSigmaM = 0.2,
    jitterRho = 0.92,
    stepM = 2,
    loop = true,
    seed = 20260914,
    maxOffRouteM = MAX_OFF_ROUTE_M,
    smoothRoute = 2,
    arcLockedJitter = true,
    leadIn,
    speedJitterRatio = SPEED_JITTER_DEFAULT,
    speedRho = SPEED_RHO_DEFAULT,
    paceCurve = DEFAULT_PACE_CURVE,
    paceCurveDepth = PACE_CURVE_DEPTH_DEFAULT,
  } = options

  if (!officialRoute || officialRoute.length < 2) {
    throw new Error('官方路线点列不足（至少需要 2 个点）')
  }
  if (!(targetKm > 0)) {
    throw new Error('目标里程必须大于 0')
  }

  const rng = createRng(seed)
  const targetM = targetKm * 1000
  /**
   * 🆕 issue #21 第 3 项：纵向速度扰动的幅度与自相关（非法/负数一律当 0 ⇒ 旧行为）。
   * 慢/快两成分的方差按 0.8 / 0.2 分配 ⇒ 总标准差 ≈ `speedSigma`。
   */
  const speedSigma = Math.max(0, Number.isFinite(speedJitterRatio) ? speedJitterRatio : SPEED_JITTER_DEFAULT)
  const clampedSpeedRho = Math.min(0.99, Math.max(0, Number.isFinite(speedRho) ? speedRho : SPEED_RHO_DEFAULT))
  /**
   * 🆕 2026-11-30：**配速曲线的归一化分母**（`mean(f) = 1`）。
   * 在 `buildTrajectory` 外算一次（重试档位共用同一形状；不用每个候选重复积分）。
   */
  const curveMean = envelopeMean(paceCurve, paceCurveDepth)

  const route = officialRoute.map((p) => ({
    latitude: Number(p.latitude),
    longitude: Number(p.longitude),
  }))

  /**
   * ⚠️ 生成用的路径（可圆角）与**计算拟合度用的路线**（始终是原始模板）**是两条**：
   *    圆角会削掉尖角 ⇒ 轨迹相对原始多边形自然产生几米的偏差（这正是真跑"抄近道"的样子），
   *    所以拟合度仍按**原始** `route` 计算，不会因为圆角而被"算虚高"。
   */
  const genRoute = smoothRoute > 0 ? smoothRouteWithinBound(route, smoothRoute) : route

  // 闭合路线：把首点接到末尾，保证最后一圈也能走满
  const closed = distanceMeters(
    genRoute[0]!.latitude,
    genRoute[0]!.longitude,
    genRoute[genRoute.length - 1]!.latitude,
    genRoute[genRoute.length - 1]!.longitude,
  ) < 30
  const path = closed ? [...genRoute, genRoute[0]!] : genRoute

  // 预计算每段长度与累计弧长
  const segLen: number[] = []
  const cum: number[] = [0]
  for (let i = 0; i < path.length - 1; i++) {
    const d = distanceMeters(path[i]!.latitude, path[i]!.longitude, path[i + 1]!.latitude, path[i + 1]!.longitude)
    segLen.push(d)
    cum.push(cum[i]! + d)
  }
  const pathTotal = cum[cum.length - 1]!
  if (!(pathTotal > 0)) throw new Error('官方路线长度为 0（点列退化）')

  /**
   * **"一圈"的弧长**（= 预览切圈与漂移编号共用的基准）：
   *   · 闭合路线：一圈 = 走完整条路径 = `pathTotal`；
   *   · **未闭合路线**：`locate()` 是**折返（ping-pong）**——一趟去+一趟回才等于真人跑的一个来回 = **2×pathTotal**。
   * ⚠️ 2026-09-18 修（审计 F1）：此前漂移圈号用 `Math.floor(p / pathTotal)`，
   *    未闭合路线下**一次往返会被当成两圈**，折返点两侧漂移符号相反 ⇒ 单步横向阶跃 ≈ 2×车道偏移
   *    （实测 300 m 直线：p=297 → +3.08 m，p=300 → 0，p=303 → −3.08 m，即 6.16 m 的飞线）。
   */
  const lapLengthM = closed ? pathTotal : pathTotal * 2

  /**
   * **`loop: false` 的前置语义检查**（审计 F3，2026-09-18）：
   * `loop: false` = 只走一遍。若**一遍的全长 < 目标里程**，就不存在合法轨迹：
   *   · 修之前的行为：`locate()` 把位置**夹在终点**，轨迹"在原地抖动"直到里程凑够
   *     （`acc` 是**真实折线长度**，端点原地抖动也会累加 ⇒ 事后检查拦不住，实测 50 m 路线能"跑出" 3.2 km）；
   *   · 现在的行为：**显式抛错**，让调用方知道路线不够长。
   * 真实调用方（`composables/demo/runner.ts`）都用默认 `loop: true`，所以只影响显式传参的用法。
   *
   * ⚠️ 2026-09-18 发布前审计 L3：判据必须用**一遍的长度** `pathTotal`，
   *    **不能**用 `lapLengthM` —— 后者对未闭合路线是"往返全长"（2×pathTotal），
   *    拿它当"一遍能走多长"会把守卫放宽一倍（实测 300 m 未闭合直线 + 0.5 km 目标：
   *    修复前不抛错、返回 km=0.50，后 746 个点是终点原地抖动）。
   */
  if (!loop && pathTotal < targetM * 0.999) {
    throw new Error(
      `路线太短：loop=false 时一遍只能走 ${(pathTotal / 1000).toFixed(2)} km，达不到目标 ${targetKm} km`,
    )
  }

  /** 由累积推进量 `p` 得到"第几圈"（0 基）：闭合取商；未闭合每两趟（一去一回）算一圈 */
  const lapIndexAt = (p: number): number => Math.floor(p / lapLengthM)

  /**
   * 按弧长取路径上的基准点，并**同时返回"该处对应的路线弧长位置"**。
   *
   * ⚠️ 接圈规则（2026-09-14 修）：**闭合路线**直接取模绕圈；
   *    **未闭合路线**必须用**折返（ping-pong）**而不是取模 ——
   *    取模会让轨迹从路线终点"瞬移"回起点（实测出现 35m 的逐点跳变，等于飞点）。
   *    折返既符合真实跑法（折返跑），也彻底消除瞬移。
   */
  const locate = (position: number): { lat: number; lng: number; arc: number } => {
    let p = position
    if (p <= 0) p = 0
    if (p >= pathTotal) {
      if (!loop) p = pathTotal
      else if (closed) p = p % pathTotal
      else {
        // 折返：0 → pathTotal → 0 → pathTotal …
        const period = pathTotal * 2
        const q = p % period
        p = q <= pathTotal ? q : period - q
      }
    }
    // 二分找所在段
    let lo = 0
    let hi = segLen.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cum[mid + 1]! < p) lo = mid + 1
      else hi = mid
    }
    const segIndex = lo
    const segStart = cum[segIndex]!
    const len = segLen[segIndex]!
    const t = len > 0 ? (p - segStart) / len : 0
    const a = path[segIndex]!
    const b = path[segIndex + 1]!
    return {
      lat: a.latitude + (b.latitude - a.latitude) * t,
      lng: a.longitude + (b.longitude - a.longitude) * t,
      arc: p,
    }
  }
  /**
   * ⚠️ 循环**只由 `acc < targetM` 收尾**（曾经还有个 `p < maxPosition` 的提前截断，但 `acc` 按真实距离累积、
   * 真实距离 ≥ 弧长增量 ⇒ 正常几何下 `acc` 必先到目标，那个上界从未生效 —— 已删除，避免"看起来有保护其实没有"）。
   * 兜底改成**显式失败**：万一真的没走满，宁可抛错，也不要**静默返回一条没跑够里程的轨迹**
   * （调用方会拿 `generated.km` 当实际里程，进而给出"没跑够却判通过"的错结果 —— 审计 F3）。
   */

  // 时间相关抖动（OU/AR(1) 过程）：
  //   白噪声（ρ=0）会让 2m 步长配 σ=2.2m 的轨迹变成锯齿，实际长度翻倍（踩坑）；
  //   ρ=0.92 时相邻点误差高度相关，轨迹平滑漂移，仍保持真实 GPS 观感。
  const rho = Math.min(0.999, Math.max(0, jitterRho))
  const innovScale = Math.sqrt(Math.max(0, 1 - rho * rho))

  // ---- 真实感：**车道模型**（2026-09-17 彻底重写；依据"真跑 vs 官方"实测：ERROR E43 / memory/10 §9）----
  // 真跑 9-16 实测（1121 点，`_mp-analyze/scratch/analyze_real_run.mjs`）：
  //   · 横向抖动（相对自身平滑中心线）：中位 **1.46 m**、P90 4.24、P99 7.34；
  //   · **逐点横向变化只有 0.175 m/点** ⇒ 真跑的线是**光滑的**，不是波浪（旧算法 2~3 m 波浪 = "一眼假"）；
  //   · 每 ~90 m 的横向均值在 0.9~4.0 m 之间缓慢摆动 ⇒ 人是在**一条跑道里跑、缓慢小漂移**。
  // 结论：偏移 = **车道偏移**（按弧长、缓慢、圈间一致） + **极小高频颗粒**（≈0.2 m） + 偶发"精度下降"小凸起（几米）。
  // ⚠️ 关键："直道肯定要跑直" ⇒ **偏移只在弯道变化、直道段内恒定**，直道与官方直道**严格平行**。
  const driftOn = options.drift === true
  /** 取某弧长所在**线段**的单位切向（用折线本身，绕开 locate 的折返/夹紧） */
  const segmentTangentAt = (arc: number): { lat: number; lng: number } => {
    const p = Math.min(Math.max(arc, 0), pathTotal - 1e-6)
    let lo = 0
    let hi = segLen.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cum[mid + 1]! < p) lo = mid + 1
      else hi = mid
    }
    const a = path[lo]!
    const b = path[lo + 1]!
    const dNorth = (b.latitude - a.latitude) * M_PER_DEG_LAT
    const dEast = (b.longitude - a.longitude) / degLngPerMeter(a.latitude)
    const len = Math.hypot(dNorth, dEast)
    if (!(len > 1e-6)) return { lat: 0, lng: 1 } // 退化线段：给个稳定方向
    return { lat: dNorth / len, lng: dEast / len }
  }

  /**
   * 车道偏移表：把路线按**转角**切成"段"（直道 / 弯道），**每段一个恒定偏移**（相邻段之间缓慢随机游走），
   * 再按弧长取用并做 ±2 m 轻微平滑（过渡落在段边界＝弯道附近，直道内部仍近似恒定 ⇒ **直道笔直**）。
   */
  const LANE_HALF_WIDTH_M = Math.min(maxOffRouteM, 3.5) // 车道偏移上限（≈ 两条跑道宽）
  const laneTable: number[] = (() => {
    const turnDegAt = (i: number) => {
      const a = path[(i - 1 + path.length) % path.length]!
      const b = path[i % path.length]!
      const c = path[(i + 1) % path.length]!
      const v1 = Math.atan2(
        (b.latitude - a.latitude) * M_PER_DEG_LAT,
        (b.longitude - a.longitude) / degLngPerMeter(b.latitude),
      )
      const v2 = Math.atan2(
        (c.latitude - b.latitude) * M_PER_DEG_LAT,
        (c.longitude - b.longitude) / degLngPerMeter(c.latitude),
      )
      const d = ((v2 - v1 + Math.PI * 3) % (Math.PI * 2)) - Math.PI
      return Math.abs((d * 180) / Math.PI)
    }
    const bounds: number[] = [0]
    for (let i = 1; i < path.length - 1; i++) if (turnDegAt(i) >= 8) bounds.push(cum[i]!)
    bounds.push(pathTotal)

    const perLeg: { startM: number; endM: number; v: number }[] = []
    let v = 1.2 // 起始约"第 2 道"
    for (let i = 1; i < bounds.length; i++) {
      perLeg.push({ startM: bounds[i - 1]!, endM: bounds[i]!, v })
      v = Math.max(-LANE_HALF_WIDTH_M, Math.min(LANE_HALF_WIDTH_M, v + gauss(rng, 0, 0.6)))
    }
    const bins = Math.max(8, Math.round(pathTotal)) // 1 m 一格
    const raw: number[] = []
    for (let i = 0; i < bins; i++) {
      const s = (i * pathTotal) / bins
      const leg = perLeg.find((l) => s >= l.startM && s < l.endM) ?? perLeg[perLeg.length - 1]
      raw.push(leg ? leg.v : 0)
    }
    const w = 2 // ±2 m 平滑
    return raw.map((_, i) => {
      let sum = 0
      for (let k = i - w; k <= i + w; k++) sum += raw[(k + bins) % bins]!
      return sum / (2 * w + 1)
    })
  })()
  const laneAt = (arcPos: number): number => {
    const bins = laneTable.length
    const s = ((((arcPos % pathTotal) + pathTotal) % pathTotal) / pathTotal) * bins
    const i = Math.floor(s) % bins
    const f = s - Math.floor(s)
    return laneTable[i]! * (1 - f) + laneTable[(i + 1) % bins]! * f
  }

  /**
   * 🆕 **逐圈漂移**（2026-09-18 用户要求）：让各圈"以模板线为中心、大小交替小幅波动"。
   *
   * 为什么必须有它：上面的 `laneAt` / `burstAt` / 颗粒**全都只按 `arcPos % pathTotal` 取值** ——
   * 弧长每绕一圈就回到同一位置，**没有任何"第几圈"的信息** ⇒ 8 圈在数学上**完全重合**（用户看到的
   * "八圈都落在同一个圈上"）。若改成"每圈独立随机"又会退回旧版的"左右剧烈晃动"。
   *
   * 做法（三条约束一次满足）：
   *   ① **圈内恒定**：同一圈内所有点的漂移相同 ⇒ 直道依旧笔直，不会引入波浪；
   *   ② **圈间均值回复**（OU/AR(1)：`v ← 0.7v + 0.55·gauss(0,1)·σ`）⇒ 大小交替波动，不越跑越偏；
   *   ③ **幅度双重封顶**（σ = ratio×maxOffRouteM，再夹到 ±lapDriftMaxM）⇒ 始终留在跑道宽度内。
   */
  const lapDriftOn = options.lapDrift !== false
  /**
   * ⚠️ **必须用独立的 RNG**：`laneTable` / `bursts` 都取自 `rng`（同一个种子序列），
   * 若每圈漂移也去消耗它，就会**挪动后续所有取样** ⇒ 同一个 seed 的既有轨迹全变
   * （实测：加进来后老测试"直道必须是直的"从 1.4 m 变 1.98 m，直接判失败）。
   * 用 `seed ^ 0x9e3779b9` 派生一个独立序列 ⇒ 漂移是**叠加**在既有轨迹上的正交维度。
   */
  const lapRng = createRng((seed ^ 0x9e3779b9) >>> 0)
  /**
   * 幅度按**"看得见"**标定（2026-09-18 实测，`_mp-analyze/scratch/diag_lap_spread.mjs`）：
   * 轨迹预览把整条轨迹（含 300 m 级跑道圈）缩到约 500 px ⇒ **1 m ≈ 1.67 px**。
   *   · σ=0.5 m ⇒ 圈间散布仅 1.1 m ⇒ 图上 1.8 px ⇒ **看起来仍是一圈**（用户反馈的就是这个）；
   *   · σ=1.5 m / 上限 2.2 m ⇒ 圈间散布 2.6 m ⇒ 图上约 4.3 px ⇒ 能看出"几条并排的线"。
   * 物理上也说得通：一个人跑 3 km 本来就会在 2~3 条道之间缓慢挪动（跑道整宽约 8~10 m）。
   */
  const lapDriftSigma = Math.max(0, options.lapDriftRatio ?? 1.5) // 稳态标准差（米）
  const lapDriftCap = Math.max(0, options.lapDriftMaxM ?? 2.2)
  const lapDriftValues: number[] = (() => {
    if (!lapDriftOn || lapDriftSigma <= 0) return []
    // 先按时长估计圈数（够用即可；真实圈数由下面按累计里程推算，超出时续算）
    const estLaps = Math.max(2, Math.ceil(targetM / pathTotal) + 2)
    const out: number[] = []
    let v = 0
    // OU/AR(1)：稳态标准差 = σ（下面的 0.55 与 0.7 满足 0.55/√(1−0.7²) ≈ 0.77，再按需缩放）
    const step = lapDriftSigma * 0.77
    for (let i = 0; i < estLaps; i++) {
      v = 0.7 * v + step * gauss(lapRng, 0, 1)
      out.push(Math.max(-lapDriftCap, Math.min(lapDriftCap, v)))
    }
    return out
  })()
  /** 取第 n 圈（0 基）的漂移；超出预估圈数时现场续算，保证长跑也连续 */
  const lapDriftAt = (lap: number): number => {
    if (!lapDriftValues.length) return 0
    let i = Math.max(0, Math.floor(lap))
    while (lapDriftValues.length <= i) {
      const prev = lapDriftValues[lapDriftValues.length - 1]!
      const step = lapDriftSigma * 0.77
      const next = Math.max(-lapDriftCap, Math.min(lapDriftCap, 0.7 * prev + step * gauss(lapRng, 0, 1)))
      lapDriftValues.push(next)
    }
    i = Math.min(i, lapDriftValues.length - 1)
    return lapDriftValues[i]!
  }

  /**
   * 偶发"GPS 精度下降"小凸起：真跑实测 P99 = 7.3 m ⇒ 是**几米级、几个点**的凸起（旧算法 26~44 m 是错的）。
   * 弧长锁定（每圈位置一致，与真跑"同一个人同一条道"一致）。
   */
  const bursts = driftOn
    ? Array.from({ length: 2 }, () => ({
        startM: rng() * pathTotal,
        lenM: 20 + rng() * 20, // 7~13 个点（3 m 步长）
        // ⚠️ 幅度必须小（0.3~0.6 m）：**直道必须是直的**（用户要求）——旧算法 26~44 m 那种凸起
        //    压在直道上就是"左右抖动太假"。真正的车道变化放在**弯道**（见上面按段恒定的车道偏移）。
        ampM: (rng() < 0.5 ? -1 : 1) * (0.3 + rng() * 0.3),
      }))
    : []
  const burstAt = (arcPos: number): number => {
    let sum = 0
    for (const b of bursts) {
      const d = (((arcPos - b.startM) % pathTotal) + pathTotal) % pathTotal
      if (d <= b.lenM) sum += b.ampM * Math.sin(Math.PI * (d / b.lenM))
    }
    return sum
  }

  /**
   * 偏移（米，north/east 分量）= 车道偏移 + 小凸起 + **逐圈漂移**，方向取路线**法向**（垂直）。
   * ⚠️ `arcPos` 是**累积**弧长（跨圈累计），所以 `floor(arcPos / pathTotal)` 就是"第几圈"；
   *    圈内它恒定 ⇒ 直道仍然笔直。后三个参数保留只为兼容闭环扫描的调用签名。
   */
  const offsetAt = (
    arcPos: number,
    _zoneCount = 1,
    _ampScale = 1,
    _lenScale = 1,
    lapDrift = 0,
  ): { lat: number; lng: number } => {
    const lane = laneAt(arcPos) + burstAt(arcPos) + lapDrift
    const t = segmentTangentAt(arcPos)
    return { lat: lane * t.lng, lng: -lane * t.lat }
  }

  // ---- 🆕 2026-11-03（1.3.6 需求②）：**每轮换圈剖面** ----
  /**
   * 换圈模式下的**横向米数**（正 = 偏法向一侧），是 `lanePlan` 的唯一消费者。
   *
   * 为什么用"相对基准道的差"而不是"直接取车道线"：
   *   生成器的几何（`genRoute`）已经是**基准道**那条车道线（调用方用 `laneLoop(rings, ratio(baseLane))` 建的），
   *   所以要换到第 k 道，只需沿法向挪 `(ratio(k) - ratio(base)) * 环宽` —— 与既有 `laneAt` 的
   *   "横向米数"是同一套几何，且**不必重建整条几何**（重建会把 `lapLengthM`/弧长基准一起挪掉，
   *   圈号与预览着色全部跟着漂）。
   */
  const plan = options.lanePlan
  /** 换圈模式是否启用（给了且几何可用） */
  const planOn = Boolean(plan) && Number(plan?.ringWidthM) > 0 && Array.isArray(plan?.points) && plan!.points.length >= 2
  /** 基准道 ratio（剖面 offset = 0 的那条道） */
  const planBaseRatio = planOn ? laneRatioExact(Number(plan!.baseLane), Number(plan!.laneCount)) : 0
  /**
   * **右法向的朝外符号**（`+1` 朝外 / `-1` 朝内）——由调用方从几何算好传来。
   * ⚠️ 这是本功能唯一"看方向"的地方：漏了它，描圈方向一反，换圈就会**朝反方向**跑
   * （2026-11-03 单测实测：道次 3→2→1 却在半径 94.5→97.4 上越跑越外）。
   */
  const planNormalSign = Number(plan?.normalSign) === -1 ? -1 : 1
  /**
   * 剖面在"圈坐标 u"处的**朝外米数**（正 = 偏外圈那侧，负 = 偏内圈那侧）。
   * ⚠️ 这里**不带法向朝向**（`normalSign` 只在转成向量时乘）—— 这样 `lapDriftM` 报出来的是
   *    人话"偏内 2.1 m / 偏外 1.2 m"，而不是"某个坐标系下的正负"（预览图例直接读它）。
   */
  const planOffsetAtU = (u: number): number => {
    if (!planOn) return 0
    const lane = laneAtU(plan!.points, u)
    /** ratio 越大 = 越靠外 ⇒ (目标 - 基准) × 环宽 就是"朝外多少米" */
    return (laneRatioExact(lane, Number(plan!.laneCount)) - planBaseRatio) * Number(plan!.ringWidthM)
  }
  /**
   * 换圈模式下的横向米数（带**横向平滑**）。
   * ⚠️ 入参必须是**累积推进量**（跨圈单调递增），**不是** `locate()` 返回的 `arc`
   *    —— 后者对闭合路线是**取模后的圈内弧长**（每圈回到 0），拿它算圈号会永远停在第 1 圈
   *    （2026-11-03 单测先红才发现的：实测第 3 圈仍停在基准道，半径差 2 m）。
   *    这正是本文件开头那条"必须用全局弧长做插值推进"的同一个坑。
   * ⚠️ 平滑只沿"弧长"做（窗口 `transitionM` 米），因此：
   *    · 缓慢漂移（≤1 道/圈 ⇒ 一圈 400 m 才挪 1 道）**几乎不受影响**（这正是用户设计的观感）；
   *    · 万一剖面里有阶跃（导入/坏数据），会被摊成约 `transitionM` 米的一段斜线，**不会瞬移**。
   */
  const PLAN_TRANSITION_M = Math.max(0, Number(plan?.transitionM ?? 18))
  const planOffsetAt = (travelM: number): number => {
    if (!planOn) return 0
    if (!(PLAN_TRANSITION_M > 0)) return planOffsetAtU(travelM / lapLengthM)
    const half = PLAN_TRANSITION_M / 2
    const SAMPLES = 6
    let sum = 0
    for (let i = 0; i <= SAMPLES; i++) {
      sum += planOffsetAtU((travelM - half + (PLAN_TRANSITION_M * i) / SAMPLES) / lapLengthM)
    }
    return sum / (SAMPLES + 1)
  }
  /** 换圈模式下的横向偏移向量（法向；按 `planClampM` 兜底截断，防坏 `ringWidthM`） */
  const planVectorAt = (travelM: number): { lat: number; lng: number } => {
    /** 朝外米数 × 法向朝向 = 在"生成器法向"坐标里的米数 */
    const raw = planOffsetAt(travelM) * planNormalSign
    const m = Math.max(-planClampM, Math.min(planClampM, raw))
    /** 法向方向取**该弧长处**的线段切向（用圈内弧长定位线段没问题 —— 切向是周期性的） */
    const t = segmentTangentAt(((travelM % pathTotal) + pathTotal) % pathTotal)
    return { lat: m * t.lng, lng: -m * t.lat }
  }
  /**
   * 换圈模式下**允许的最大横向偏离**（米）：剖面本身可以横跨整条跑道（最多约一个环宽），
   * 所以不能再用 `MAX_OFF_ROUTE_M`（5 m）去截断，否则"换到最外道"会被悄悄剪掉。
   */
  const planClampM = planOn ? Math.max(maxOffRouteM, Number(plan!.ringWidthM) + 0.5) : maxOffRouteM
  /** 旧"按弧长的噪声波"已废弃（就是"左右抖动太假"的来源）；逐点颗粒改由 `jitterFor` 独立叠加 */
  const noiseAt = (_arcPos: number): { lat: number; lng: number } => ({ lat: 0, lng: 0 })
  /** 偏移向量按**上限截断**：无论怎么叠加，单点偏离不超过 maxOffRouteM ⇒ 不会甩出跑道 */
  const clampOffset = (off: { lat: number; lng: number }): { lat: number; lng: number } => {
    const mag = Math.hypot(off.lat, off.lng)
    if (!(mag > maxOffRouteM) || mag === 0) return off
    const k = maxOffRouteM / mag
    return { lat: off.lat * k, lng: off.lng * k }
  }
  /**
   * 🆕 2026-10-30（1.3.3）**进场段**：`leadIn` 最后一个点 → 几何第 0 点（起跑点）的一条直线，
   * **只走一次**，之后进入正常循环推进。`leadM` = 这段的长度（0 = 没有进场段，走旧路径）。
   * ⚠️ 只用**最后一个点**：多点时把它们视作折线太复杂，而本项目进场点本来就只有一个点。
   */
  const leadFrom =
    Array.isArray(leadIn) && leadIn.length > 0
      ? {
          latitude: Number(leadIn[leadIn.length - 1]!.latitude),
          longitude: Number(leadIn[leadIn.length - 1]!.longitude),
        }
      : null
  const leadM =
    leadFrom && Number.isFinite(leadFrom.latitude) && Number.isFinite(leadFrom.longitude)
      ? distanceMeters(leadFrom.latitude, leadFrom.longitude, path[0]!.latitude, path[0]!.longitude)
      : 0

  /**
   * 🆕 2026-11-03（用户口径"基于预设，先出第一圈，然后生成后续的圈数"）**第 1 圈贴预设车道线**：
   * 关掉换圈时，**第 1 圈不再叠**"车道偏移表 / 精度下降凸起 / 逐圈漂移"（那些是第 2 圈起的事），
   * 只保留 GPS 细颗粒（`jitterFor`）⇒ 模拟出的第 1 圈与用户在预设编辑里看到的圈一致
   * （起跑点 = 几何第 0 点 = 用户设的起跑点，形状 = 车道线本身）。
   * 开启换圈（【测试】）时剖面优先 —— 第 1 圈的道次由剖面控制点决定（剖面第 0 点就是预设道次）。
   * 第 2 圈开头 `LAP1_BLEND_M` 米内把横向偏移从 0 **线性升到**偏移表，避免圈交界处出现横向跳变。
   */
  const LAP1_BLEND_M = 18
  const offsetWithLap1Exact = (p: number, tableOff: { lat: number; lng: number }): { lat: number; lng: number } => {
    if (planOn || !driftOn) return tableOff
    if (!(lapLengthM > 0) || p >= lapLengthM + LAP1_BLEND_M) return tableOff
    if (p < lapLengthM) return { lat: 0, lng: 0 }
    const k = (p - lapLengthM) / LAP1_BLEND_M
    return { lat: tableOff.lat * k, lng: tableOff.lng * k }
  }

  /** 构建一条轨迹（**同一 seed** → 每次尝试的抖动完全一致，只有偏移档位不同） */
  const buildTrajectory = (zoneCount: number, ampScale: number, lenScale = 1) => {
    const r = createRng(seed)
    /**
     * 🆕 issue #21 第 3 项：**纵向速度扰动**（独立随机源，见 `CorridorOptions.speedJitterRatio`）。
     * `slowInnov` / `fastSigma` 把总方差按 0.8 / 0.2 分给慢漂与快抖；系数夹在 `[0.72, 1.32]`
     * （约 ±3σ）—— 既保留肉眼可见的配速起伏，又不会出现"瞬移"（>12 m/s 飞点判据见 `runData.ts`）。
     */
    const speedRng = createRng((seed ^ 0x85ebca6b) >>> 0)
    let speedDev = 0
    const slowInnov = speedSigma * Math.sqrt(0.8 * Math.max(0, 1 - clampedSpeedRho * clampedSpeedRho))
    const fastSigma = speedSigma * Math.sqrt(0.2)
    const nextSpeedFactor = (): number => {
      if (!(speedSigma > 0)) return 1
      speedDev = clampedSpeedRho * speedDev + slowInnov * gauss(speedRng, 0, 1)
      const factor = 1 + speedDev + fastSigma * gauss(speedRng, 0, 1)
      return Math.max(0.72, Math.min(1.32, factor))
    }
    const pts: { latitude: number; longitude: number }[] = []
    /**
     * 🆕 2026-11-03（用户要求"轨迹第 1 圈必须从起跑点开始"）：
     * 记下**跑道本体**从第几个点开始（= 进场段占的点数）。
     * 循环段第一个点就是**起跑点**，预览据此从该下标切圈 ⇒ 第 1 圈不再包含进场段。
     */
    let loopStartIndex: number | null = null
    let eLat = 0
    let eLng = 0
    let acc = 0
    /**
     * 🆕 2026-11-04（E99，探针 verify_lead_in_start 抓到的死分支）：有进场段时 `p` 必须从
     * **`-leadM` 起步** —— "p 为负 = 还在进场段上走"，走完（p ≥ 0）才进入跑道循环。
     * 旧代码 `p = 0` 起步且只增不减 ⇒ 负区间分支永不可达 ⇒ 进场段只产出 1 个点（进场点本身），
     * 下一个点直接跳到起跑点（一次 `leadM` 米的瞬移），预览里"进场段灰线"也永远画不出来（≥2 点才画）。
     */
    let p = leadM > 0 && leadFrom ? -leadM : 0
    /** 取当前点的抖动（米）：弧长锁定 + 细颗粒；关掉锁定时退回旧的"按序号 AR(1)" */
    const jitterFor = (arc: number): { lat: number; lng: number } => {
      if (arcLockedJitter) {
        const n = noiseAt(arc)
        return { lat: n.lat + gauss(r, 0, jitterSigmaM * 0.25), lng: n.lng + gauss(r, 0, jitterSigmaM * 0.25) }
      }
      eLat = rho * eLat + innovScale * gauss(r, 0, jitterSigmaM)
      eLng = rho * eLng + innovScale * gauss(r, 0, jitterSigmaM)
      return { lat: eLat, lng: eLng }
    }
    // ⚠️ 首点也必须走同一套"抖动 + 偏移"（否则首点与第二点之间会凭空出现一次 15~22m 跳变 —— 实测抓到的）
    // 🆕 1.3.3：有进场段时，**首点就是进场点本身**（人从这里开始跑），不要套跑道偏移
    if (leadM > 0 && leadFrom) {
      pts.push({ latitude: leadFrom.latitude, longitude: leadFrom.longitude })
    } else {
      const first = locate(0)
      const j0 = jitterFor(first.arc)
      // 🆕 2026-11-03：换圈模式首点按剖面（第 0 圈那一刻的道次）；
      // 没开换圈时首点在**第 1 圈** ⇒ 偏移为 0（第 1 圈贴预设车道线，见 offsetWithLap1Exact），只留抖动
      const off0 = planOn
        ? planVectorAt(0)
        : offsetWithLap1Exact(
            0,
            clampOffset(driftOn ? offsetAt(first.arc, zoneCount, ampScale, lenScale, lapDriftAt(0)) : { lat: 0, lng: 0 }),
          )
      pts.push({
        latitude: first.lat + (j0.lat + off0.lat) / M_PER_DEG_LAT,
        longitude: first.lng + (j0.lng + off0.lng) * degLngPerMeter(first.lat),
      })
    }
    while (acc < targetM) {
      /**
       * 🆕 2026-11-30：步长 = `stepM` × **配速曲线**（低频形状，归一化到均值 1）
       * × **随机抖动**（高频）。两者都只改"点怎么分布"：`acc` 仍按真实几何累计，
       * 循环仍在 `acc >= targetM` 时停 ⇒ 总里程 / 平均配速 / 拟合度不受影响。
       * 曲线按**已走完的比例**取（`acc/targetM`），与模拟跑表 tick 里用 `elapsed/duration` 同源。
       */
      const progress = targetM > 0 ? Math.min(1, Math.max(0, acc / targetM)) : 0
      p += stepM * normalizedSpeedEnvelope(progress, paceCurve, paceCurveDepth, curveMean) * nextSpeedFactor()

      /**
       * 🆕 2026-10-30（1.3.3）**进场段只走一次**：
       * `p` 为负区间表示"还在进场段上"——从进场点直线走到几何第 0 点（起跑点），
       * 走完（`p >= 0`）才开始沿跑道循环。这样"从进场点跑到起跑点、再沿跑道跑"才成立，
       * 而不是把进场点当成跑道上的普通一点反复绕（用户实测反馈的错法）。
       *
       * ⚠️ 抖动与车道偏移**只在跑道上施加**：进场段是空地/草地，没有"车道"可言；
       *    给直线加横向偏移反而会让它看起来像在飘。只保留极小的高频颗粒（GPS 本身的噪声感）。
       */
      if (p < 0 && leadM > 0 && leadFrom) {
        const a = leadFrom
        const b = path[0]!
        const total = distanceMeters(a.latitude, a.longitude, b.latitude, b.longitude)
        /** 已经走过的比例（0 = 进场点，1 = 起跑点） */
        const k = total > 0 ? Math.min(1, Math.max(0, 1 + p / total)) : 1
        const g = gauss(r, 0, jitterSigmaM * 0.25)
        const lat = a.latitude + (b.latitude - a.latitude) * k + g / M_PER_DEG_LAT
        const lng = a.longitude + (b.longitude - a.longitude) * k + g * degLngPerMeter(a.latitude)
        const prev0 = pts[pts.length - 1]!
        acc += distanceMeters(prev0.latitude, prev0.longitude, lat, lng)
        pts.push({ latitude: lat, longitude: lng })
        continue
      }
      /**
       * 🆕 2026-11-03（用户要求"轨迹第 1 圈必须从起跑点开始"）：
       * 走到跑道上的**第一刻**，先把**起跑点本身**补成一个点（`path[0]`），再照常推进。
       * 这样 `pts[loopStartIndex]` 与"你设的起跑点"**完全重合**，第 1 圈就是从起跑点开始画/开始数的。
       * ⚠️ 不能只靠"第一个 locate(stepM) 的点"顶替 —— 那会落在起跑点前方约一个步长（3 m）处。
       */
      if (leadM > 0 && leadFrom && loopStartIndex === null) {
        const prev0 = pts[pts.length - 1]!
        acc += distanceMeters(prev0.latitude, prev0.longitude, path[0]!.latitude, path[0]!.longitude)
        pts.push({ latitude: path[0]!.latitude, longitude: path[0]!.longitude })
        loopStartIndex = pts.length - 1
      }

      const here = locate(p)
      const j = jitterFor(here.arc)
      // 第几圈由**累积推进量**决定（闭合=取商；未闭合=每两趟算一圈，见 lapIndexAt）
      // 🆕 2026-11-03（1.3.6 需求②）：换圈模式下横向由**剖面**决定（不再叠车道表/逐圈漂移/凸起）
      //    ⚠️ 传的是**累积推进量 `p`**（不是 `here.arc` —— 那是取模后的圈内弧长，会让圈号永远停在第 1 圈）
      // 🆕 2026-11-03（需求⑤"第 1 圈与预设一致"）：没开换圈时**第 1 圈偏移为 0**（贴预设车道线），
      //    第 2 圈开头 18 m 内线性升到偏移表（offsetWithLap1Exact）
      const off = planOn
        ? planVectorAt(p)
        : clampOffset(
            driftOn
              ? offsetWithLap1Exact(p, offsetAt(here.arc, zoneCount, ampScale, lenScale, lapDriftAt(lapIndexAt(p))))
              : { lat: 0, lng: 0 },
          )
      const lat = here.lat + (j.lat + off.lat) / M_PER_DEG_LAT
      const lng = here.lng + (j.lng + off.lng) * degLngPerMeter(here.lat)
      const prev = pts[pts.length - 1]!
      acc += distanceMeters(prev.latitude, prev.longitude, lat, lng)
      pts.push({ latitude: lat, longitude: lng })
    }
    return { pts, accumulated: acc, loopStartIndex: loopStartIndex ?? 0 }
  }

  // 车道模型是**确定性**的（偏移由弧长与随机种子决定，不再有"加码档位"）⇒ 直接构建一次即可。
  const built = buildTrajectory(1, 1)
  const fit = calculateRouteSimilarity(route, built.pts)

  // 实际用到的圈数（诊断/测试用）：按**真实走过的里程**除以"一圈长度"推
  const lapsUsed = Math.max(1, Math.ceil(built.accumulated / lapLengthM))

  return {
    points: built.pts.map((p) => ({
      latitude: p.latitude.toFixed(6),
      longitude: p.longitude.toFixed(6),
    })),
    km: (built.accumulated / 1000).toFixed(2),
    fitDegree: Number(fit).toFixed(2),
    driftEpisodes: planOn ? 0 : driftOn ? bursts.length : 0,
    /**
     * 🆕 2026-11-03（1.3.6 需求②）：换圈模式下这一栏改报**每圈的实际横向偏移（米）**
     * （= 该圈中点的道次相对基准道挪了多少）—— 预览图例"第 N 圈偏了多少"直接可读；
     * 非换圈模式**逐字保持旧口径**（逐圈随机漂移量）。
     */
    lapDriftM: planOn
      ? Array.from({ length: lapsUsed }, (_, i) => Number(planOffsetAtU(i + 0.5).toFixed(2)))
      : Array.from({ length: lapsUsed }, (_, i) => Number(lapDriftAt(i).toFixed(2))),
    lapLengthM: Number(lapLengthM.toFixed(1)),
    /**
     * 🆕 2026-11-03（用户要求"轨迹第 1 圈必须从起跑点开始"）：
     * 第 1 圈从第几个点开始（= 进场段点数）。没有进场段时是 0。
     * ⚠️ 只有**设了进场点**时它才 > 0；旧数据/没设进场点的轨迹一律 0 ⇒ 切圈行为逐字不变。
     */
    loopStartIndex: built.loopStartIndex,
  }
}

/**
 * 由轨迹生成等间隔时间戳（毫秒），用于构造 startTime/endTime 与配速一致性检查
 * @param count 轨迹点数
 * @param totalSeconds 总时长（秒）
 */
export function buildTimeline(count: number, totalSeconds: number): number[] {
  if (count <= 0) return []
  if (count === 1) return [0]
  const stepMs = (totalSeconds * 1000) / (count - 1)
  return Array.from({ length: count }, (_, i) => Math.round(i * stepMs))
}
