// 段位切点自检（F1 验收用）
// 跑法：node scripts/test-rank-config.js
// 只验「分数的查表结果」「进度百分比」「后端下发切点的校验」，不涉及任何评分计算。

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

console.log('默认切点结构（后端不可用时的兜底表）')
const D = R.DEFAULT_STEPS
eq(D.length, 10, '段位数量 = 10')
eq(D[0].lv, 1, '第一段 lv = 1')
eq(R.MAX_LV, 10, '最高段位 = 10')
eq(R.steps().length, 10, '初始生效表 = 默认表')

// 相邻段必须无缝：本段 max + 1 === 下一段 min
for (let i = 0; i < D.length - 1; i++) {
  const a = D[i]
  const b = D[i + 1]
  eq(b.min, a.max + 1, 'LV' + a.lv + '→LV' + b.lv + ' 无缝衔接')
  eq(b.lv, a.lv + 1, 'LV' + a.lv + ' 之后是 LV' + b.lv)
}

// 首尾覆盖 0–100
eq(D[0].min, 0, '最低分 0 落在最低段')
eq(D[D.length - 1].max, 100, '满分 100 落在最高段')

console.log('边界分数（每段的 min 与 max 各测一次）')
for (const s of D) {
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

console.log('管理页下发切点后立即生效')
// LV2 起点 20 → 25：19/24 分仍在 LV1，25 分才进 LV2
eq(R.setSteps([0, 25, 40, 52, 62, 72, 77, 82, 87, 92]), true, '合法切点被接受')
eq(R.steps()[1].min, 25, 'LV2 起点变成 25')
eq(R.steps()[0].max, 24, 'LV1 上限跟着变成 24（max 由下一段推出）')
eq(R.steps()[9].max, 100, '最高段上限恒为 100')
eq(R.levelOf(24).lv, 1, '24 分仍在 LV1')
eq(R.levelOf(25).lv, 2, '25 分进 LV2')
eq(R.progressOf(24).gap, 1, '24 分距 LV2 差 1 分')
eq(R.lvOf(24), 1, '徽标 lvOf(24) = 1')

// 只传 min，不传 max/title：后端若漏了字段前端也要能用
eq(R.setSteps([{ min: 0 }, { min: 22 }, { min: 38 }, { min: 50 }, { min: 60 }, { min: 70 }, { min: 75 }, { min: 80 }, { min: 85 }, { min: 90 }]), true, '只给 min 也接受')
eq(R.steps()[1].title, '见习者', '缺称号时回落到默认称号')
eq(R.steps()[2].max, 49, '缺 max 时按下一段推出 49')

console.log('脏数据整表拒绝，且不破坏当前值')
const before = JSON.stringify(R.steps())
const bad = [
  [[0, 25, 40], '段数不足'],
  [[5, 25, 40, 52, 62, 72, 77, 82, 87, 92], '首段不是 0'],
  [[0, 25, 25, 52, 62, 72, 77, 82, 87, 92], '起始分重复'],
  [[0, 30, 25, 52, 62, 72, 77, 82, 87, 92], '顺序倒退'],
  [[0, 25.5, 40, 52, 62, 72, 77, 82, 87, 92], '非整数'],
  [[0, 25, 40, 52, 62, 72, 77, 82, 87, 101], '超过 100'],
  [[0, -5, 40, 52, 62, 72, 77, 82, 87, 92], '负数'],
  [null, 'null'],
  ['abc', '字符串'],
  [{}, '空对象']
]
for (const [input, label] of bad) {
  eq(R.setSteps(input), false, '拒绝：' + label)
}
eq(JSON.stringify(R.steps()), before, '拒绝后仍是上一次的合法切点')

console.log('reset 回到内置默认表')
R.reset()
eq(JSON.stringify(R.steps()), JSON.stringify(D), 'reset 后等于默认表')
eq(R.levelOf(19).lv, 1, 'reset 后 19 分回到 LV1')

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
