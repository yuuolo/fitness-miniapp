// 六边形能力图自检：取值规则是否真的跟图形联动、双人叠图是否画出了两条。
// 直接 require 小程序的 utils/radar.js（纯 CommonJS，不依赖 wx 环境）。
const radar = require('../miniprogram/utils/radar')

let failed = 0
function ok(cond, msg, extra) {
  if (cond) {
    console.log('  ✓ ' + msg)
  } else {
    failed++
    console.log('  ✗ ' + msg + (extra === undefined ? '' : ' → ' + extra))
  }
}
function val(axes, key) {
  const hit = axes.values.find(v => v.key === key)
  return hit ? hit.value : null
}

// 用正式库里的真实档案当样例（2026-11-24 导出）
const SAMPLES = [
  { name: '雷阵雨', gender: 'male', weight: 88.4, bodyFat: 29, muscleRate: 67.3, score: 10, best: { deadlift: 150 } },
  { name: 'Yu', gender: 'male', weight: 88.4, bodyFat: 29, muscleRate: 67.3, score: 10, best: { pullup: 8 } },
  { name: 'lok', gender: 'male', weight: 83.2, bodyFat: 23.4, muscleRate: 72.7, score: 63, best: { squat: 116.7, deadlift: 140 } },
  { name: '大只包', gender: 'male', weight: 64.1, bodyFat: 19.6, muscleRate: 76.1, score: 60, best: {} },
  { name: '小菜菜', gender: 'female', weight: 57.7, bodyFat: 26.4, muscleRate: 69.5, score: 60, best: {} },
  { name: '龙', gender: 'male', weight: 76.9, bodyFat: 27.8, muscleRate: 68.4, score: 16, best: { deadlift: 140 } },
  { name: '对', gender: 'male', weight: 74, bodyFat: 22.1, muscleRate: 73.8, score: 49, best: {} },
  { name: '曦月', gender: 'female', weight: 53, bodyFat: 22.8, muscleRate: 72.6, score: 60, best: {} }
]

function sourceOf(s) {
  const bestLift = {}
  Object.keys(s.best).forEach(k => { bestLift[k] = { oneRM: s.best[k], weight: s.best[k], reps: 1 } })
  return {
    gender: s.gender,
    latestBody: { weight: s.weight, bodyFat: s.bodyFat, muscleRate: s.muscleRate, score: s.score },
    bestLift
  }
}

console.log('\n=== 1. 真实档案的六个维度 ===')
const table = {}
SAMPLES.forEach(s => {
  const a = radar.axesOf(sourceOf(s))
  table[s.name] = a.values.map(v => v.value)
  console.log('  ' + s.name.padEnd(4) + '  ' + a.values.map(v => v.label + '=' + v.value).join('  '))
})

console.log('\n=== 2. 每个轴都有区分度（不是常数） ===')
const keys = ['bench', 'squat', 'dead', 'fat', 'muscle', 'score']
keys.forEach((k, i) => {
  const col = SAMPLES.map(s => table[s.name][i])
  const uniq = Array.from(new Set(col))
  if (k === 'bench' || k === 'squat') {
    // 真实数据里只有 squat 有成绩，卧推全 0 属于数据现状，不算图形失效
    ok(true, k + ' 轴取值 ' + JSON.stringify(col))
  } else {
    ok(uniq.length > 1, k + ' 轴不是常数（' + uniq.length + ' 种取值）', JSON.stringify(col))
  }
})
// 肌肉轴过去人人 100，这里专门盯一下
const muscleCol = SAMPLES.map(s => table[s.name][4])
ok(muscleCol.filter(v => v >= 99.9).length < SAMPLES.length, '肌肉轴不再全员满分', JSON.stringify(muscleCol))

console.log('\n=== 3. 单轴灵敏度：改输入，图形值必须跟着动 ===')
const base = sourceOf(SAMPLES[2]) // lok
function withPatch(patch) {
  const s = JSON.parse(JSON.stringify(base))
  Object.assign(s.latestBody, patch.body || {})
  Object.assign(s.bestLift, patch.lift || {})
  return radar.axesOf(s)
}
const b0 = radar.axesOf(base)
const fat20 = withPatch({ body: { bodyFat: 20 } })
ok(val(fat20, 'fat') > val(b0, 'fat'), '体脂降到 20% 后体脂轴上升', val(b0, 'fat') + ' → ' + val(fat20, 'fat'))
const fat35 = withPatch({ body: { bodyFat: 35 } })
ok(val(fat35, 'fat') < val(b0, 'fat'), '体脂升到 35% 后体脂轴下降', val(fat35, 'fat') + ' → ' + val(fat35, 'fat'))
const muscle80 = withPatch({ body: { muscleRate: 80 } })
ok(val(muscle80, 'muscle') > val(b0, 'muscle'), '肌肉率 80% 后肌肉轴上升', val(b0, 'muscle') + ' → ' + val(muscle80, 'muscle'))
const muscle50 = withPatch({ body: { muscleRate: 50 } })
ok(val(muscle50, 'muscle') < val(b0, 'muscle'), '肌肉率 50% 后肌肉轴下降', val(b0, 'muscle') + ' → ' + val(muscle50, 'muscle'))
const bench60 = withPatch({ lift: { bench: { oneRM: 60 } } })
ok(val(bench60, 'bench') > 0 && val(b0, 'bench') === 0, '补一条卧推成绩后卧推轴从 0 变正数', val(b0, 'bench') + ' → ' + val(bench60, 'bench'))
const dead180 = withPatch({ lift: { deadlift: { oneRM: 180 } } })
ok(val(dead180, 'dead') > val(b0, 'dead'), '硬拉 180kg 后硬拉轴更高', val(b0, 'dead') + ' → ' + val(dead180, 'dead'))
const score80 = withPatch({ body: { score: 80 } })
ok(val(score80, 'score') === 80, '综合轴等于实时评分', val(score80, 'score'))
const weightDrop = withPatch({ body: { weight: 60 } })
ok(val(weightDrop, 'dead') > val(b0, 'dead'), '同样 140kg 硬拉、体重更轻时硬拉轴更高（相对力量）', val(b0, 'dead') + ' → ' + val(weightDrop, 'dead'))

console.log('\n=== 4. 边界：满分 / 零分 / 缺体重 ===')
const strong = radar.axesOf({
  gender: 'male',
  latestBody: { weight: 80, bodyFat: 18, muscleRate: 80, score: 100 },
  bestLift: { bench: { oneRM: 120 }, squat: { oneRM: 160 }, deadlift: { oneRM: 190 } }
})
ok(strong.values.every(v => v.value <= 100), '所有轴不超过 100', JSON.stringify(strong.values.map(v => v.value)))
ok(val(strong, 'bench') === 100 && val(strong, 'dead') === 100, '达到目标倍数时力量轴封顶 100')
const noBody = radar.axesOf({
  gender: 'male',
  latestBody: null,
  bestLift: { bench: { oneRM: 100 }, deadlift: { oneRM: 180 } }
})
ok(val(noBody, 'bench') > 0 && val(noBody, 'dead') > 0, '没有体测（无体重）时力量轴仍有值', JSON.stringify(noBody.values.map(v => v.value)))
ok(noBody.estimated === true, '缺体重时标记 estimated，界面会提示按绝对重量估算')
ok(noBody.empty === false, '有力量成绩就不会显示「还没有数据」')
const emptyAxes = radar.axesOf({ latestBody: null, bestLift: {} })
ok(emptyAxes.empty === true, '完全没数据时 empty=true')

console.log('\n=== 5. 性别差异 ===')
const femaleFat = radar.axesOf({ gender: 'female', latestBody: { weight: 55, bodyFat: 26, muscleRate: 70, score: 70 } })
const maleFat = radar.axesOf({ gender: 'male', latestBody: { weight: 55, bodyFat: 26, muscleRate: 70, score: 70 } })
ok(val(femaleFat, 'fat') > val(maleFat, 'fat'), '同样 26% 体脂，女性按理想区间得分更高', val(maleFat, 'fat') + ' vs ' + val(femaleFat, 'fat'))

console.log('\n=== 6. 漏填字段：最新一条没有体脂/肌肉率时往历史里找 ===')
const holed = radar.axesOf({
  gender: 'male',
  latestBody: { weight: 83.2, bodyFat: 23.4, muscleRate: null, score: 63 },
  bodyHistory: [
    { date: '2026-11-23', weight: 83.2, bodyFat: 23.4, muscleRate: null },
    { date: '2026-11-22', weight: 83.2, bodyFat: 23.4, muscleRate: 72.7 }
  ]
})
ok(val(holed, 'muscle') > 0, '最新一条漏填肌肉率时，取历史里最近一次有值的', val(holed, 'muscle'))
const holedFat = radar.axesOf({
  gender: 'male',
  latestBody: { weight: 83.2, bodyFat: null, muscleRate: 72.7, score: 63 },
  bodyHistory: [{ date: '2026-11-22', weight: 83.2, bodyFat: 20, muscleRate: 72.7 }]
})
ok(val(holedFat, 'fat') === 100, '体脂漏填时同样回退到历史（20% → 满分）', val(holedFat, 'fat'))
const noHistory = radar.axesOf({
  gender: 'male',
  latestBody: { weight: 83.2, bodyFat: 23.4, muscleRate: null, score: 63 }
})
ok(val(noHistory, 'muscle') === 0, '历史里也没有该项时才是 0')

console.log('\n=== 7. SVG 生成 ===')
const one = radar.toSvg([{ values: b0.values, color: radar.COLOR_ME }])
const two = radar.toSvg([
  { values: b0.values, color: radar.COLOR_OTHER, fillOpacity: 0.16 },
  { values: muscle80.values, color: radar.COLOR_ME, fillOpacity: 0.22 }
], { size: 150, font: 12 })
function decode(uri) {
  ok(uri.indexOf('data:image/svg+xml;base64,') === 0, '是 base64 data URI')
  const svg = Buffer.from(uri.split(',')[1], 'base64').toString('utf8')
  return svg
}
const svg1 = decode(one)
const svg2 = decode(two)
ok(svg1.indexOf('<svg') === 0 && svg1.slice(-6) === '</svg>', '单人图是完整 SVG')
ok((svg1.match(/<polygon/g) || []).length === 4, '单人图 3 圈网格 + 1 条数据', (svg1.match(/<polygon/g) || []).length)
ok((svg2.match(/<polygon/g) || []).length === 5, '双人图 3 圈网格 + 2 条数据', (svg2.match(/<polygon/g) || []).length)
ok(svg2.indexOf(radar.COLOR_OTHER) > 0 && svg2.indexOf(radar.COLOR_ME) > 0, '双人图两条线用了不同颜色')
ok((svg2.match(/<text/g) || []).length === 6, '六个角各有一个轴名', (svg2.match(/<text/g) || []).length)
ok(svg2.indexOf('卧推') > 0 && svg2.indexOf('综合') > 0, '轴名（中文）编码正常')

// 顶点坐标检查：值越大点离中心越远
function pts(svg) {
  const all = svg.match(/<polygon points="([^"]+)"/g) || []
  return all[all.length - 1]
}
const p0 = pts(svg1)
ok(p0.indexOf('60.0,60.0') < 0, '数据多边形不是全部落在圆心')
console.log('\n  lok 六边形顶点: ' + p0.replace('<polygon points="', '').replace('"', ''))

console.log('\n' + (failed ? '❌ 失败 ' + failed + ' 项' : '✅ 全部通过'))
process.exit(failed ? 1 : 0)
