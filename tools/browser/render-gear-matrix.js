// 装备外观矩阵：12 部位 × 前缀风格 实时渲染验证
// 用法：node tools/browser/render-gear-matrix.js
const fs = require('fs')
const path = require('path')
const puppeteer = require('puppeteer-core')

const root = path.join(__dirname, '..', '..')
const bundle = fs.readFileSync(path.join(root, 'docs', 'harness-bundle.js'), 'utf8')

// 每个前缀一行：同一套 12 件装备（传说/史诗色交替），看前缀风格差异
const ROWS = [0, 1, 2, 3, 4, 5, 6]
const PFX_NAMES = ['朴素', '健身狂人', '武术大师', '街头王者', '竞技精英', '隐世高手', '炼体宗师']
const KEYS = ['regen', 'luck', 'critd', 'spd%', 'range', 'hp%', 'dr', 'aspd%', 'atk%', 'leech', 'crit', 'cry']
const COLS = ['#F0B050', '#C8A0F8']
const gearList = pfx => KEYS.map((k, i) => ({ k, c: COLS[i % 2], pfx, pat: ['plain', 'stripes', 'bands', 'studs', 'sash', 'halo', 'runes'][pfx], accent: ['', '#6AE8A0', '#E2B85C', '#F06A9A', '#6AB8F0', '#B8C8D8', '#C09AF8'][pfx] }))

const CELL_W = 170, CELL_H = 235
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body { margin:0; background:#14161c; font:12px/1.4 monospace; color:#cfd8e3 }
  canvas { display:block }
</style></head><body>
<canvas id="stage" width="${CELL_W * 4}" height="${CELL_H * ROWS.length + 24}"></canvas>
<script>${bundle}</script>
<script>
const sprites = __m['sprites']
const cv = document.getElementById('stage')
const ctx = cv.getContext('2d')
ctx.fillStyle = '#1A1D26'; ctx.fillRect(0, 0, cv.width, cv.height)
const KEYS = ${JSON.stringify(KEYS)}
const NAMES = ${JSON.stringify(PFX_NAMES)}
const ROWS = ${JSON.stringify(ROWS)}
const gearList = ${gearList.toString()}
let y = 8
for (const pfx of ROWS) {
  ctx.fillStyle = '#8FA0B5'; ctx.font = '12px monospace'
  ctx.fillText('前缀 ' + pfx + ' · ' + NAMES[pfx], 8, y + 12)
  y += 18
  // 每行 4 个小人：① 全 12 件（半身色交替） ② 只头/胸/腰 ③ 只腕/手/片 ④ 只腿/踝/膝
  const sets = [
    KEYS.map((k, i) => ({ k, c: ${JSON.stringify(COLS)}[i % 2], pfx, pat: PATOF(pfx), accent: ACCOF(pfx) })),
    ['regen', 'luck', 'critd', 'atk%'].map(k => mk(k, 0)),
    ['hp%', 'spd%', 'range', 'dr'].map(k => mk(k, 2)),
    ['leech', 'crit', 'cry', 'regen'].map(k => mk(k, 5))
  ]
  sets.forEach((list, i) => {
    const cx = 85 + i * ${CELL_W}, cy = y + 108
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.strokeRect(cx - 82, cy - 104, 164, 210)
    sprites.hero(ctx, cx, cy, 150, 1.2, { fat: 0.4, muscle: 0.55, sex: 'm', gearList: list })
  })
  y += ${CELL_H - 8}
}
function PATOF (p) { return ['plain', 'stripes', 'bands', 'studs', 'sash', 'halo', 'runes'][p] }
function ACCOF (p) { return ['', '#6AE8A0', '#E2B85C', '#F06A9A', '#6AB8F0', '#B8C8D8', '#C09AF8'][p] }
function mk (k, p) { return { k, c: '#F0B050', pfx: p, pat: PATOF(p), accent: ACCOF(p) } }
document.title = 'DONE'
</script></body></html>`

const out = 'C:/Users/yuuolo/Documents/deepseek/.dsh-tools/ui-preview'
fs.mkdirSync(out, { recursive: true })
const htmlPath = path.join(out, 'gear-matrix.html')
fs.writeFileSync(htmlPath, html)

;(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars']
  })
  const page = await browser.newPage()
  page.on('pageerror', e => console.error('PAGE-ERROR:', e.message))
  await page.setViewport({ width: CELL_W * 4, height: CELL_H * ROWS.length + 24, deviceScaleFactor: 2 })
  await page.goto('file:///' + htmlPath.replace(/\\/g, '/'), { waitUntil: 'networkidle0' })
  await new Promise(r => setTimeout(r, 500))
  await page.screenshot({ path: out + '/gear-matrix.png', fullPage: true })
  await browser.close()
  console.log('效果图: ' + out + '/gear-matrix.png')
})().catch(e => { console.error('失败:', e.message); process.exit(1) })
