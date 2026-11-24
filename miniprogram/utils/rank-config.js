// 段位映射配置（F1）
//
// ⚠️ 切点「待验证」：本表区间来自 docs/数值成长表.md 表1，是按评分结构推算的初版，
//    还没有用真实会员的综合分分布校准过。M1 上线后先跑两周（Q2 埋点），
//    拿到分布再回调下面的 min 值——回调时只改这张表，不要动下面的任何函数。
//
// 改切点 = 改 RANK_STEPS 里的 min/max，其余逻辑零改动；改完需要重新发版
// （方案 A：M1 保持纯前端，不做后端下发切点，见 docs/交接说明.md 缺口 2）。
//
// 段位纯粹是展示层：score 由后端 scoreBody 算好，这里只做「分数 → 段位」的查表，
// 不参与任何评分计算，也不改 scoreBody。

// lv 从 1 到 10，min/max 是闭区间，单位与综合分一致（0–100 整数）。
// 相邻两段必须无缝：本段 max + 1 === 下一段 min。
const RANK_STEPS = [
  { lv: 1, min: 0, max: 19, title: '迷雾行者' },
  { lv: 2, min: 20, max: 34, title: '见习者' },
  { lv: 3, min: 35, max: 49, title: '锻炼者' },
  { lv: 4, min: 50, max: 59, title: '训练者' },
  { lv: 5, min: 60, max: 69, title: '强者' },
  { lv: 6, min: 70, max: 74, title: '精英' },
  { lv: 7, min: 75, max: 79, title: '大师' },
  { lv: 8, min: 80, max: 84, title: '宗师' },
  { lv: 9, min: 85, max: 89, title: '传奇' },
  { lv: 10, min: 90, max: 100, title: '满分试炼' }
]

const MAX_LV = RANK_STEPS[RANK_STEPS.length - 1].lv

/** 分数夹到 0–100，非数字一律当无效 */
function clampScore(score) {
  const n = Number(score)
  if (score == null || score === '' || !isFinite(n)) return null
  return Math.max(0, Math.min(100, n))
}

/**
 * 分数 → 段位对象。无效分数返回 null（调用方据此不渲染段位）。
 * 从高往低找，保证 100 分落在最高段、边界分不落到下一段。
 */
function levelOf(score) {
  const s = clampScore(score)
  if (s == null) return null
  for (let i = RANK_STEPS.length - 1; i >= 0; i--) {
    if (s >= RANK_STEPS[i].min) return RANK_STEPS[i]
  }
  return RANK_STEPS[0]
}

/**
 * 段位进度：给段位卡用。
 * 返回 { cur, next, pct, gap, foot, isTop }
 *   pct  —— 本段内走了多少（0–100），用来画进度条
 *   gap  —— 距下一段还差几分（整数）
 *   foot —— 条下那句文案，最高段单独措辞
 * 无效分数返回 null。
 */
function progressOf(score) {
  const s = clampScore(score)
  const cur = levelOf(s)
  if (!cur) return null

  const next = RANK_STEPS.find(x => x.lv === cur.lv + 1) || null
  if (!next) {
    return {
      cur,
      next: null,
      pct: 100,
      gap: 0,
      isTop: true,
      foot: '已是最高段位，向满分试炼'
    }
  }

  const span = next.min - cur.min
  const pct = span > 0 ? Math.round(((s - cur.min) / span) * 100) : 0
  // 分数是整数，直接相减就是还差几分；上限给 0，避免边界出现负数
  const gap = Math.max(0, next.min - s)

  return {
    cur,
    next,
    pct: Math.max(0, Math.min(100, pct)),
    gap,
    isTop: false,
    foot: '距' + next.title + '还差 ' + gap + ' 分，下次体测刷新'
  }
}

/** 只取 LV 数字，给排行榜徽标用（拿不到分数就返回 null，不猜） */
function lvOf(score) {
  const lv = levelOf(score)
  return lv ? lv.lv : null
}

module.exports = { RANK_STEPS, MAX_LV, levelOf, progressOf, lvOf }
