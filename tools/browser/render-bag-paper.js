// 纸娃娃背包面板 1:1 预览：真引擎数据（renderBag 推送）+ 真 hero 渲染 + 面板 CSS 复刻
// 用法：NODE_PATH=<puppeteer-core 目录> node tools/browser/render-bag-paper.js
const fs = require('fs')
const path = require('path')
const puppeteer = require('puppeteer-core')

const root = path.join(__dirname, '..', '..')
const bundle = fs.readFileSync(path.join(root, 'docs', 'harness-bundle.js'), 'utf8')

// 注入到 P.bag 的装备（覆盖不同稀有度/前缀/槽位，8 穿 4 空）
const INJECT = [
  { k: 'regen',  c: '#C878F0', v: 0.4,  txt: '每秒回复 +0.4', name: '炼体宗师 · 史诗 · 磐石护齿', pfx: 6 },
  { k: 'luck',   c: '#F0B050', v: 0.2,  txt: '幸运 +20%',     name: '健身狂人 · 稀有 · 掉宝头带', pfx: 1 },
  { k: 'critd',  c: '#E06060', v: 0.14, txt: '暴伤 +14%',     name: '街头王者 · 传说 · 弱点洞察背心', pfx: 3 },
  { k: 'hp%',    c: '#58C878', v: 0.12, txt: '生命 +12%',     name: '竞技精英 · 稀有 · 活力护腕', pfx: 4 },
  { k: 'atk%',   c: '#E2B85C', v: 0.10, txt: '攻击 +10%',     name: '武术大师 · 史诗 · 千钧束腰', pfx: 2 },
  { k: 'leech',  c: '#6AB8F0', v: 0.06, txt: '击杀回复 +6%',  name: '隐世高手 · 史诗 · 吸元绑带', pfx: 5 },
  { k: 'crit',   c: '#F06A9A', v: 0.08, txt: '暴击 +8%',      name: '街头王者 · 史诗 · 破绽护踝', pfx: 3 },
  { k: 'dr',     c: '#B8C8D8', v: 0.09, txt: '减伤 +9%',      name: '隐世高手 · 稀有 · 铁山杠铃片', pfx: 5 }
]

const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>
  /* ====== play.wxss 复刻（rpx→px @0.5，视口 375×812 模拟真机）====== */
  body { margin:0; background:#0C0E13; font-family: -apple-system, sans-serif; }
  #phone { width:375px; height:812px; position:relative; overflow:hidden; background:#14161c; }
  #stage { position:absolute; left:-9999px; }
  .ovl { position:fixed; top:0; left:0; right:0; bottom:0; display:flex; align-items:center; justify-content:center; }
  .ovl-body { width:100%; max-height:92vh; display:flex; flex-direction:column; padding:19px 17px 13px;
    box-sizing:border-box; border-radius:14px;
    background:linear-gradient(180deg, rgba(30,34,42,0.98), rgba(18,20,26,0.98));
    border:1px solid rgba(255,255,255,0.08); box-shadow:0 12px 40px rgba(0,0,0,0.6); }
  .bag-head { display:flex; align-items:baseline; justify-content:space-between; }
  .bag-title { font-size:20px; font-weight:600; color:#F0EADC; }
  .bag-score { font-size:15px; font-weight:600; color:#E8B840; }
  .dim { font-weight:400; color:#7D766E; font-size:13px; }
  .wrow { display:flex; align-items:center; justify-content:space-between; padding:7px 8px; border-radius:7px;
    background:rgba(255,255,255,0.03); border-left:2px solid #B8C0CC; margin-top:7px; }
  .wrow-l { flex:1; min-width:0; }
  .wtx { font-size:13px; color:#C8CFD8; }
  .wsub { display:block; margin-top:2px; font-size:11px; color:#9AA4B2; }
  .wsc { font-size:14px; font-weight:600; }
  .paper { display:flex; gap:6px; margin-top:7px; align-items:stretch; }
  .doll-col { flex:1; min-width:0; display:flex; flex-direction:column; gap:5px; }
  .doll-mid { flex:0 0 100px; display:flex; flex-direction:column; align-items:center; }
  .bag-doll { width:100px; height:228px; border-radius:8px;
    background:radial-gradient(ellipse at 50% 40%, rgba(232,184,64,0.10), rgba(0,0,0,0.35) 75%);
    border:1px solid rgba(232,184,64,0.25); }
  .eq-cell { flex:1; min-height:31px; padding:4px 6px; box-sizing:border-box; border-radius:6px;
    background:rgba(0,0,0,0.28); border:1px solid rgba(255,255,255,0.10);
    display:flex; align-items:center; overflow:hidden; }
  .eq-cell.on { background:rgba(255,255,255,0.06); }
  .eq-lb { flex:0 0 auto; font-size:10px; color:#B9A25F; padding:1px 3px; margin-right:5px;
    border:1px solid rgba(185,162,95,0.45); border-radius:4px; background:rgba(185,162,95,0.10); }
  .eq-main { flex:1; min-width:0; display:flex; flex-direction:column; }
  .eq-tx { font-size:11px; color:#5F6A76; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .eq-sc { margin-top:1px; font-size:9.5px; color:#E8B840; }
  .ach { margin-top:5px; font-size:12px; color:#A9955F; }
  .scroll { flex:1; min-height:0; max-height:36vh; margin-top:8px; overflow-y:auto; }
  .sec { margin:9px 0 5px; font-size:13px; color:#7D766E; letter-spacing:0.5px; }
  .empty { padding:20px 0; text-align:center; font-size:13px; color:#5F6A76; }
  .item { margin-bottom:6px; padding:8px 9px; border-radius:8px; background:rgba(255,255,255,0.04);
    border-left:2px solid #B8C0CC; }
  .it-head { display:flex; align-items:baseline; justify-content:space-between; }
  .it-name { font-size:15px; font-weight:600; }
  .it-sc { font-size:12px; color:#8C97A4; }
  .it-sub { margin-top:3px; font-size:13px; color:#9C948C; }
  .it-delta { margin-top:3px; font-size:12px; }
  .bag-foot { display:flex; align-items:center; gap:9px; margin-top:12px; }
  .bag-foot .btn-main { flex:1; margin-top:0; }
  .bag-clear { height:46px; line-height:44px; padding:0 15px; font-size:16px; color:#E08888;
    border:1px solid rgba(224,136,136,0.55); border-radius:999px; box-sizing:border-box; }
  .btn-main { height:46px; line-height:46px; border-radius:999px; font-size:19px; font-weight:600;
    color:#1A1620; background:linear-gradient(135deg,#F18A5F,#E9603A);
    box-shadow:0 6px 17px rgba(233,96,58,0.32); text-align:center; }
  #dbg { color:#9f8; font:11px monospace; position:absolute; top:2px; left:4px; }
</style></head><body>
<div id="phone">
  <div id="dbg">booting…</div>
  <div class="ovl" id="bagOvl" style="display:none"><div class="ovl-body wide" id="bagBody"></div></div>
</div>
<canvas id="stage" width="414" height="700"></canvas>
<script>${bundle}</script>
<script>
'use strict'
const dbg = document.getElementById('dbg')
window.addEventListener('error', e => { dbg.textContent = 'PAGE-ERROR: ' + (e.error && e.error.stack || e.message).slice(0, 300) })
const cv = document.getElementById('stage')
const host = __m.host.createHost({
  canvas: cv, ctx: cv.getContext('2d'), dpr: 2, width: 414, height: 700,
  query: {}, setData: patch => { window.__LAST_SETDATA__ = Object.assign({}, window.__LAST_SETDATA__, patch) },
  request: () => Promise.reject(new Error('offline'))
})
const eng = __m.engine(host)
window.__ENG__ = eng
eng.start()
setTimeout(() => {
  try {
    eng.startRun()
    const P = eng.dbgP()
    const inject = ${JSON.stringify(INJECT)}
    inject.forEach(g => P.bag.push({ type: 'gear', item: Object.assign({ score: 0 }, g) }))
    // 从后往前穿（避免索引位移），穿 8 件留 4 空
    for (let i = inject.length - 1; i >= 0; i--) eng.useBagItem(P.bag.length - 1)
    eng.toggleBag()   // → openBag，renderBag 经 HOST.ui 推送真实 payload
    setTimeout(renderPanel, 120)
  } catch (e) { dbg.textContent = 'BOOT-ERR: ' + e.message }
}, 600)
setInterval(() => {
  try {
    const eng2 = window.__ENG__
    if (eng2 && !window.__LAST_SETDATA__) dbg.textContent = 'state=' + JSON.stringify(eng2.debugState())
  } catch (e) {}
}, 300)

// ====== 依据真实 bag payload 渲染面板（结构与 play.wxml 一致）======
function el (tag, cls, style, html) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (style) n.setAttribute('style', style)
  if (html != null) n.innerHTML = html
  return n
}
function slotCell (item) {
  const filled = item.filled
  return el('view', 'eq-cell ' + (filled ? 'on' : ''),
    filled ? 'border-color:' + item.color : '',
    '<text class="eq-lb">' + item.label + '</text>' +
    '<view class="eq-main">' +
    '<text class="eq-tx" style="' + (filled ? 'color:' + item.color : '') + '">' + (filled ? item.txt : '空') + '</text>' +
    '<text class="eq-sc">' + (filled ? '评分 ' + item.score : '—') + '</text>' +
    '</view>')
}
function renderPanel () {
  const bag = window.__LAST_SETDATA__ && window.__LAST_SETDATA__.bag
  if (!bag) { dbg.textContent = 'no bag payload · keys=' + JSON.stringify(Object.keys(window.__LAST_SETDATA__ || {})) + ' · state=' + JSON.stringify((window.__ENG__ || { debugState: () => ({}) }).debugState()); return }
  dbg.textContent = 'bag payload ok · slotsL=' + bag.slotsL.length + ' slotsR=' + bag.slotsR.length + ' items=' + bag.items.length
  const body = document.getElementById('bagBody')
  body.innerHTML = ''
  const head = el('view', 'bag-head')
  head.appendChild(el('text', 'bag-title', '', '行李包 ' + bag.count + '/' + bag.max))
  head.appendChild(el('view', 'bag-score', '', '⚔ ' + bag.score + '<text class="dim">（武器 ' + bag.wsc + ' + 部位 ' + bag.eqSum + '）</text>'))
  body.appendChild(head)
  const wr = el('view', 'wrow', 'border-left-color:' + bag.weaponColor)
  const wrl = el('view', 'wrow-l')
  wrl.appendChild(el('text', 'wtx', 'color:' + bag.weaponColor, bag.weaponRar + ' · ' + bag.weaponName + '（' + bag.weaponCat + '）'))
  wrl.appendChild(el('text', 'wsub', '', (bag.weaponTxt || '基础武器') + ' · 技能【' + bag.weaponSk + '】'))
  wr.appendChild(wrl)
  wr.appendChild(el('text', 'wsc', 'color:' + bag.weaponColor, String(bag.weaponScore)))
  body.appendChild(wr)
  const paper = el('view', 'paper')
  const colL = el('view', 'doll-col'); bag.slotsL.forEach(s => colL.appendChild(slotCell(s)))
  const mid = el('view', 'doll-mid')
  const doll = document.createElement('canvas')
  doll.className = 'bag-doll'; doll.id = 'bagDoll'; doll.width = 200; doll.height = 456
  mid.appendChild(doll)
  paper.appendChild(colL); paper.appendChild(mid)
  const colR = el('view', 'doll-col'); bag.slotsR.forEach(s => colR.appendChild(slotCell(s)))
  paper.appendChild(colR)
  body.appendChild(paper)
  body.appendChild(el('view', 'ach', '', (bag.ach ? '🏆 乾坤袋已激活 · 攻/命/攻速/暴击/幸运全加成' : '负重行者 大背包 ' + bag.bigCnt + '/4') + '　·　点已穿槽收回装备'))
  const scroll = el('view', 'scroll')
  scroll.appendChild(el('view', 'sec', '', '包内 · 点按穿上'))
  if (!bag.items.length) scroll.appendChild(el('view', 'empty', '', '空空如也 · 击败怪物捡取掉落'))
  bag.items.forEach(it => {
    const n = el('view', 'item', 'border-color:' + it.color)
    const h = el('view', 'it-head')
    h.appendChild(el('text', 'it-name', 'color:' + it.color, it.name))
    h.appendChild(el('text', 'it-sc', '', '评分 ' + it.score))
    n.appendChild(h)
    n.appendChild(el('view', 'it-sub', '', it.sub))
    n.appendChild(el('view', 'it-delta', '', '<text class="dim">' + it.deltaLabel + '</text> <text style="color:' + it.deltaColor + '">' + it.delta + '</text>'))
    scroll.appendChild(n)
  })
  body.appendChild(scroll)
  const foot = el('view', 'bag-foot')
  foot.appendChild(el('view', 'bag-clear', '', '🗑 清空'))
  foot.appendChild(el('button', 'btn-main', '', '继续战斗'))
  body.appendChild(foot)
  document.getElementById('bagOvl').style.display = 'flex'
  // 人物预览：真引擎 renderDollTo，呼吸动画
  const ctx = doll.getContext('2d')
  ctx.setTransform(2, 0, 0, 2, 0, 0)
  const loop = () => { try { eng.renderDollTo(ctx, 100, 228, Date.now() / 1000) } catch (e) {} ; requestAnimationFrame(loop) }
  loop()
}
</script></body></html>`

const out = path.join('C:/Users/yuuolo/Documents/deepseek/.dsh-tools/ui-preview/bag-paper.html')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, html)

;(async () => {
  const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--no-sandbox'] })
  const p = await b.newPage()
  p.on('pageerror', e => console.log('PAGE-ERR', e.message))
  await p.setViewport({ width: 375, height: 812, deviceScaleFactor: 2 })
  await p.goto('file:///' + out.replace(/\\\\/g, '/'))
  await new Promise(r => setTimeout(r, 2500))
  const dbg = await p.$eval('#dbg', n => n.textContent)
  console.log('DBG:', dbg)
  await p.screenshot({ path: 'C:/Users/yuuolo/Documents/deepseek/.dsh-tools/ui-preview/bag-paper.png' })
  await b.close()
  console.log('OK')
})().catch(e => { console.error(e.message); process.exit(1) })
