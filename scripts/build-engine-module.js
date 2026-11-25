// 一次性迁移工具：把 docs/rogue-game-m1.html 的 <script> 转成小程序 engine 模块
//
// 产出 miniprogram/pages/game/engine/engine.js：
//   module.exports = createEngine  →  页面在 onReady 拿到 canvas node 后调用
// 转换只做「宿主 API 替换 + 包装成工厂函数」，业务逻辑一行不动；
// 之后所有维护都直接改 engine.js，不要重跑本脚本（会覆盖手改）。
//
// 用法：node scripts/build-engine-module.js
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const html = fs.readFileSync(path.join(root, 'docs', 'rogue-game-m1.html'), 'utf8')

// 取第二个 <script>（第一个是素材库的 src 引用）
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
if (!blocks.length) throw new Error('没找到内联脚本')
let src = blocks[blocks.length - 1][1]

// ---------- 宿主 API 替换 ----------
// 每条 [原文, 替换] 都必须命中，命中数不对就报错，避免静默漂移
const rules = [
  // 1. 报错钩子：H5 用 document.title 传诊断信息，小程序只能打日志
  [`window.onerror = function (m, s, l, c) { document.title = 'ERR|' + m + ' @' + l + ':' + c; return false }\n`, ''],

  // 2. 主题：小程序页面固定深色，isLight 恒 false
  [`const isLight = new URLSearchParams(location.search).get('theme') === 'light'`, `const isLight = HOST.query.get('theme') === 'light'`],
  [`if (isLight) document.body.classList.add('light')\n`, ''],

  // 3. canvas 与 DPR 由宿主注入
  [`const cv = document.getElementById('game'), ctx = cv.getContext('2d')`, `const cv = HOST.canvas, ctx = HOST.ctx`],
  [`const DPR = Math.min(2, window.devicePixelRatio || 1)`, `const DPR = HOST.dpr`],

  // 4. resize：小程序尺寸固定（disableScroll + 满屏 canvas），只在启动时对齐一次
  [
    `function resize () { W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; cv.style.width = W + 'px'; cv.style.height = H + 'px'; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); if (typeof clampWorld === 'function') clampWorld() }`,
    `function resize () { W = HOST.width; H = HOST.height; cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); if (typeof clampWorld === 'function') clampWorld() }`
  ],
  [`addEventListener('resize', resize); resize()\n`, ''],
  [`if (window.screen && screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', resize)\n`, ''],
  [`if (window.visualViewport) visualViewport.addEventListener('resize', resize)\n`, ''],

  // 5. 存档：localStorage → wx storage（host 里包了 try/catch）
  [`try { const s = localStorage.getItem('lianti_save'); if (s) SAVE = Object.assign(SAVE, JSON.parse(s)) } catch (e) {}`, `try { const s = HOST.storage.get('lianti_save'); if (s) SAVE = Object.assign(SAVE, JSON.parse(s)) } catch (e) {}`],
  [`function persist () { try { localStorage.setItem('lianti_save', JSON.stringify(SAVE)) } catch (e) {} }`, `function persist () { try { HOST.storage.set('lianti_save', JSON.stringify(SAVE)) } catch (e) {} }`],

  // 6. $ 取虚拟元素
  [`const $ = id => document.getElementById(id)`, `const $ = id => HOST.el(id)`],

  // 7. 键盘相关整套去掉（小程序只有触摸）
  [`addEventListener('keydown', e => { keys[e.key.toLowerCase()] = true })\naddEventListener('keyup', e => { keys[e.key.toLowerCase()] = false })\n`, ''],
  [`addEventListener('pointerdown', () => { const a = audio(); if (a && a.state === 'suspended') a.resume() })\naddEventListener('keydown', () => { const a = audio(); if (a && a.state === 'suspended') a.resume() })\n`, ''],

  // 8. 查询参数：HOST.query 提供 get()
  [`const Q = new URLSearchParams(location.search)`, `const Q = HOST.query`],

  // 9. 音频：小程序没有 WebAudio，先整体静音（tone/hiss 内部会因 AC 为 null 直接 return）
  [`function audio () { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)() } catch (e) {} } return AC }`, `function audio () { return null }`],

  // 10. 摇杆：改成宿主注入的指针事件（页面 bindtouch* 转发）
  [
    `cv.addEventListener('pointerdown', e => { joy = { ox: e.clientX, oy: e.clientY, dx: 0, dy: 0 } })\ncv.addEventListener('pointermove', e => { if (joy) { joy.dx = e.clientX - joy.ox; joy.dy = e.clientY - joy.oy } })\naddEventListener('pointerup', () => { joy = null })`,
    `// 摇杆输入由页面 bindtouch* 调 onPointerDown/Move/Up 转发（见文件末尾导出）\nfunction onPointerDown (x, y) { joy = { ox: x, oy: y, dx: 0, dy: 0 } }\nfunction onPointerMove (x, y) { if (joy) { joy.dx = x - joy.ox; joy.dy = y - joy.oy } }\nfunction onPointerUp () { joy = null }`
  ],

  // 11. 时间与帧循环
  [`const r = await fetch(DATA.api, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, data: data || {} })
  })`, `const r = await HOST.request({ action, data: data || {} })`],
  [`document.title = 'DATA-ERR|' + e.message        // headless 验收用`, `console.warn('DATA-ERR|' + e.message)`],
  [`const GHOST_CV = document.createElement('canvas'); GHOST_CV.width = GHOST_HW; GHOST_CV.height = GHOST_HH`, `const GHOST_CV = HOST.offscreen(GHOST_HW, GHOST_HH); GHOST_CV.width = GHOST_HW; GHOST_CV.height = GHOST_HH`]
]

let out = src
const missed = []
for (const [from, to] of rules) {
  if (out.indexOf(from) < 0) { missed.push(from.slice(0, 60)); continue }
  out = out.split(from).join(to)
}
if (missed.length) {
  console.error('以下替换未命中，请检查原文是否变动：')
  missed.forEach(m => console.error('  -', m))
  process.exit(1)
}

// 全局标识替换
const globalRules = [
  [/\brequestAnimationFrame\(/g, 'HOST.raf('],
  [/\bperformance\.now\(\)/g, 'Date.now()']
]
for (const [re, to] of globalRules) out = out.replace(re, to)

// ---------- 包装成工厂函数 ----------
const sprites = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'game', 'engine', 'sprites.js'), 'utf8')
const exportLine = sprites.match(/module\.exports = \{([\s\S]*?)\}/)
if (!exportLine) throw new Error('sprites.js 没找到导出清单')
const names = exportLine[1].split(',').map(s => s.trim()).filter(Boolean)

const header = `// 炼体者 · 战斗引擎（小程序版）
//
// 由 scripts/build-engine-module.js 从 docs/rogue-game-m1.html 迁移而来。
// 业务逻辑与 H5 完全一致；差异只在宿主层（canvas 注入、无 DOM、无 WebAudio、触摸代替键盘）。
// **迁移之后以本文件为准**，不要再跑脚本覆盖。
//
// 调用：const engine = createEngine(host);  engine.start()
const SP = require('./sprites')
const { ${names.join(', ')} } = SP

module.exports = function createEngine (HOST) {
  if (!HOST || !HOST.canvas) throw new Error('createEngine 需要 HOST（含 canvas/ctx）')
`

const footer = `
  // ---------- 对外接口（页面调这些） ----------
  return {
    start,
    resize,
    // 输入
    onPointerDown,
    onPointerMove,
    onPointerUp,
    // 按钮
    castSkill,
    castJump,
    openBag,
    closeBag,
    startRun,
    resumeRun: () => { const r = runOfSave(); if (r) startRun(r) },
    toggleMute: () => { MUTED = !MUTED; $('btnMute').textContent = MUTED ? '🔇' : '🔊'; if (!MUTED) audio(); hud() },
    // 状态查询（页面渲染弹窗用）
    state: () => state,
    snapshot: () => ({
      state,
      floor,
      kills,
      runGain: Math.floor(runGain),
      bank: SAVE.bank,
      tal: SAVE.tal,
      bag: P.bag,
      eq: P.eq,
      weapon: P.weapon,
      wb: P.wb,
      ach: P.ach,
      bigCnt: P.bigCnt,
      hp: P.hp,
      maxHp: pMaxHp(),
      atk: Math.round(baseAtk()),
      crit: P.crit,
      dataMode: DATA.mode,
      dataName: DATA.name,
      dataScore: DATA.score,
      lv: DATA.lv,
      title: DATA.title,
      startFloor: DT.startFloor,
      best: DATA.save && DATA.save.data && DATA.save.data.bestFloor,
      hasRun: !!runOfSave(),
      runFloor: runOfSave() ? runOfSave().floor : 0,
      worldK: DATA.worldK,
      leaders: DATA.leaders.length,
      dieT: P.dieT
    }),
    // 升级三选一 / 结算面板的数据源
    upgradeChoices: () => UPGRADE_CHOICES.slice(),
    pickUpgrade: (i) => { return pickUpgrade(i) }
  }
}
`

fs.writeFileSync(
  path.join(root, 'miniprogram', 'pages', 'game', 'engine', 'engine.js'),
  header + out + footer
)
console.log('已生成 engine.js，行数约', (header + out + footer).split('\n').length)
