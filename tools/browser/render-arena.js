// 场地俯视图：1 人圆形 / 4 人椭圆 / 6 人椭圆，验证地图随人数缩放与可行走范围形状
// 用法：NODE_PATH=<puppeteer-core 目录> node tools/browser/render-arena.js
const fs = require('fs')
const path = require('path')
const puppeteer = require('puppeteer-core')

const root = path.join(__dirname, '..', '..')
const bundle = fs.readFileSync(path.join(root, 'docs', 'harness-bundle.js'), 'utf8')
const out = 'C:/Users/yuuolo/Documents/deepseek/.dsh-tools/ui-preview'
fs.mkdirSync(out, { recursive: true })

const W = 430, H = 350
const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>
  body { margin:0; background:#0A0C11; color:#D8D2C4; font-family:-apple-system,sans-serif; }
  .row { display:flex; gap:14px; padding:14px; }
  .cell { background:#14171E; border:1px solid rgba(232,184,64,0.25); border-radius:10px; padding:10px; }
  h3 { margin:0 0 6px; font-size:15px; color:#E8B840; font-weight:600; }
  canvas { display:block; border-radius:6px; }
  .info { margin-top:6px; font:12px monospace; color:#9AA4B2; }
  #dbg { padding:4px 14px; color:#8f8; font:11px monospace; }
</style></head><body>
<div id="dbg">booting…</div>
<div class="row">
  <div class="cell"><h3>1 人 · 圆形小场</h3><canvas id="c1" width="${W}" height="${H}"></canvas><div class="info" id="d1"></div></div>
  <div class="cell"><h3>4 人 · 椭圆中场</h3><canvas id="c4" width="${W}" height="${H}"></canvas><div class="info" id="d4"></div></div>
  <div class="cell"><h3>6 人 · 椭圆最大场</h3><canvas id="c6" width="${W}" height="${H}"></canvas><div class="info" id="d6"></div></div>
</div>
<script>${bundle}</script>
<script>
'use strict'
const dbg = document.getElementById('dbg')
window.addEventListener('error', e => { dbg.textContent = 'PAGE-ERROR: ' + (e.error && e.error.stack || e.message).slice(0, 300) })
function boot (id, n) {
  const show = document.getElementById('c' + id), sctx = show.getContext('2d')
  const cv = document.createElement('canvas')
  const host = __m.host.createHost({
    canvas: cv, ctx: cv.getContext('2d'), dpr: 1, width: 375, height: 700,
    query: {}, setData: function () {}, request: function () { return Promise.reject(new Error('offline')) }
  })
  const eng = __m.engine(host)
  eng.start()
  eng.dbgSetCoopPeers(n)
  eng.startRun()
  const a = eng.dbgArena()
  eng.dbgRenderArena(sctx, ${W}, ${H}, 1.2)
  document.getElementById('d' + id).textContent =
    '世界 ' + a.WW + '×' + a.WH + ' · ' + a.shape + ' · rx=' + Math.round(a.rx) + ' ry=' + Math.round(a.ry) + ' · 并肩 ' + a.pn + ' 人'
  return a
}
try {
  const r = [boot(1, 1), boot(4, 4), boot(6, 6)]
  dbg.textContent = 'OK ' + r.map(x => x.WW + '×' + x.WH).join(' / ')
  document.title = 'DONE'
} catch (e) { dbg.textContent = 'BOOT-ERR: ' + e.message + ' | ' + e.stack.slice(0, 200) }
</script></body></html>`

const htmlPath = path.join(out, 'arena.html')
fs.writeFileSync(htmlPath, html)

;(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars']
  })
  const page = await browser.newPage()
  page.on('pageerror', e => console.error('PAGE-ERROR:', e.message))
  await page.setViewport({ width: W * 3 + 14 * 4 + 28, height: H + 90, deviceScaleFactor: 2 })
  await page.goto('file:///' + htmlPath.replace(/\\/g, '/'), { waitUntil: 'networkidle0' })
  await new Promise(r => setTimeout(r, 700))
  console.log('title:', await page.title())
  console.log('dbg:', await page.$eval('#dbg', el => el.textContent))
  await page.screenshot({ path: out + '/arena.png', fullPage: true })
  await browser.close()
  console.log('效果图: ' + out + '/arena.png')
})().catch(e => { console.error('失败:', e.message); process.exit(1) })
