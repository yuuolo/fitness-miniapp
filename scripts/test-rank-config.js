// 段位切点自检（F1 验收用）
// 跑法：node scripts/test-rank-config.js
// 只验「分数的查表结果」和「进度百分比」，不涉及任何评分计算。

const path = require('path')
const R = require(path.join(__dirname, '..', 'miniprogram', 'utils', 'rank-config.js'))

let pass = 0
let fail = 0

function eq(actual, expect, label) {
  const ok = actual === expect
  if (ok) pass++
  else {
    fail++
    console.log('  ✗ ' + label + '：期望 ' + JSON.stringify(expect) + '，实际 ' + JSON.stringify(actual))
  }
}

console.log('RANK_STEPS 结构')
eq(R.RANK_STEPS.length, 10, '段位数量 = 10')
eq(R.RANK_STEPS[0].lv, 1, '第一段 lv = 1')
eq(R.MAX_LV, 10, '最高段位 = 10')

// 相邻段必须无缝：本段 max + 1 === 下一段 min
for (let i = 0; i < R.RANK_STEPS.length - 1; i++) {
  const a = R.RANK_STEPS[i]
  const b = R.RANK_STEPS[i + 1]
  eq(b.min, a.max + 1, 'LV' + a.lv + '→LV' + b.lv + ' 无缝衔接')
  eq(b.lv, a.lv + 1, 'LV' + a.lv + ' 之后是 LV' + b.lv)
}

// 首尾覆盖 0–100
eq(R.RANK_STEPS[0].min, 0, '最低分 0 落在最低段')
eq(R.RANK_STEPS[R.RANK_STEPS.length - 1].max, 100, '满分 100 落在最高段')

console.log('边界分数（每段的 min 与 max 各测一次）')
for (const s of R.RANK_STEPS) {
  eq(R.levelOf(s.min).lv, s.lv, 'min ' + s.min + ' → LV' + s.lv)
  eq(R.levelOf(s.max).lv, s.lv, 'max ' + s.max + ' → LV' + s.lv)
}

console.log('越界与脏值兜底')
eq(R.levelOf(-5).lv, 1, '负分按 0 处理 → LV1')
eq(R.levelOf(120).lv, 10, '超过 100 按 100 处理 → LV10')
eq(R.levelOf(null), null, 'null → null')
eq(R.levelOf(''), null, '空串 → null')
eq(R.levelOf('abc'), null, '非数字 → null')
eq(R.levelOf(undefined), null, 'undefined → null')
eq(R.lvOf(null), null, 'lvOf(null) → null（徽标不显示）')
eq(R.lvOf(88), 9, 'lvOf(88) → 9')

console.log('进度与文案')
const p19 = R.progressOf(19)
eq(p19.cur.lv, 1, '19 分在 LV1')
eq(p19.next.lv, 2, '19 分的下一段是 LV2')
eq(p19.gap, 1, '19 分距 LV2 还差 1 分')
eq(p19.pct, 95, '19 分在 LV1 内的进度 = 95%（19/20）')
eq(p19.isTop, false, '19 分不是最高段')

const p0 = R.progressOf(0)
eq(p0.pct, 0, '0 分进度 = 0%')
eq(p0.gap, 20, '0 分距 LV2 差 20 分')

const p60 = R.progressOf(60)
eq(p60.cur.lv, 5, '60 分在 LV5')
eq(p60.pct, 0, '段位起点进度 = 0%')
eq(p60.gap, 10, '60 分距 LV6 差 10 分')

const pTop = R.progressOf(100)
eq(pTop.isTop, true, '100 分是最高段')
eq(pTop.next, null, '最高段没有下一段')
eq(pTop.pct, 100, '最高段进度满格')
eq(pTop.foot, '已是最高段位，向满分试炼', '最高段文案')

// LV10 是最高段：按原型状态表「进度条满格」，不再显示 90→100 的差额，
// 避免已到顶的会员看到一条不满的进度条、以为还差一截。
const p90 = R.progressOf(90)
eq(p90.cur.lv, 10, '90 分进 LV10')
eq(p90.pct, 100, '最高段进度条满格（原型规定）')
eq(p90.gap, 0, '最高段没有「距下一段」，gap = 0')
eq(p90.next, null, '最高段 next = null')

console.log('进度百分比恒在 0–100')
for (let s = 0; s <= 100; s++) {
  const p = R.progressOf(s)
  if (p.pct < 0 || p.pct > 100) {
    fail++
    console.log('  ✗ ' + s + ' 分进度越界：' + p.pct)
  } else pass++
}
eq(R.progressOf(null), null, '无效分数 progressOf → null')

console.log('')
console.log(fail === 0 ? '全部通过：' + pass + ' 项' : '失败 ' + fail + ' 项 / 共 ' + (pass + fail) + ' 项')
process.exit(fail === 0 ? 0 : 1)
