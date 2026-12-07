// 错误报告：把真机上才出现的问题悄悄报给服务器（clientLog），方便排查。
//
// 报什么：
//   error   脚本报错（App.onError）
//   reject  没人接的 Promise 报错（业务提示类的报错不报，见 api.js 的 err.fromApi）
//   stall   卡顿：JS 线程停住超过 STALL_MS（每秒一跳的计时器，前后两跳隔太久就是卡住了；切后台不算）
//   memory  内存告警（wx.onMemoryWarning）
//   login   wx.login 超时 / 失败
//   notfound 页面不存在
// 每条带：当时的页面、最近 20 步「足迹」（换页、请求和耗时）、机型、版本。
// 先存本地（wx storage），发成功才删 —— 就算这次卡死了，下次打开也会补发。
const KEY = 'clientLogQ'
const MAX_Q = 30          // 本地最多攒这么多条
const MAX_SESSION = 40    // 一次打开最多报这么多条（防刷屏）
const STALL_MS = 4000
const CRUMBS = 20

let crumbs = []
let sent = 0
let seen = {}
let flushT = null
let flushing = false
let lastTick = 0
let foreground = true
let inited = false

function now() { return Date.now() }

function route() {
  try {
    const ps = getCurrentPages()
    return ps.length ? ps.map(p => p.route).join(' > ') : ''
  } catch (e) { return '' }
}

let devCache = ''
function device() {
  if (devCache) return devCache
  try {
    const d = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()
    const b = wx.getAppBaseInfo ? wx.getAppBaseInfo() : {}
    devCache = [d.model, d.system, 'wx ' + (b.version || ''), 'lib ' + (b.SDKVersion || '')].filter(Boolean).join(' / ')
  } catch (e) { devCache = 'unknown' }
  return devCache
}
function version() {
  try {
    const m = wx.getAccountInfoSync().miniProgram
    return (m.envVersion || '') + ' ' + (m.version || '')
  } catch (e) { return '' }
}

// 足迹：换页、请求（耗时、成败）
function crumb(s) {
  crumbs.push(Math.round((now() % 864e5) / 1000) + ' ' + String(s).slice(0, 120))
  if (crumbs.length > CRUMBS) crumbs.shift()
}

function readQ() {
  try { return wx.getStorageSync(KEY) || [] } catch (e) { return [] }
}
function writeQ(q) {
  try { wx.setStorageSync(KEY, q.slice(-MAX_Q)) } catch (e) {}
}

function report(kind, msg, info) {
  try {
    const m = String((msg && (msg.stack || msg.message)) || msg || '').slice(0, 1500)
    // 同一条一次打开只报一次
    const sig = kind + ':' + m.slice(0, 200)
    if (seen[sig]) return
    seen[sig] = 1
    if (sent >= MAX_SESSION) return
    sent++
    const q = readQ()
    q.push({ kind, msg: m, route: route(), at: now(), info: Object.assign({ crumbs: crumbs.slice() }, info || {}) })
    writeQ(q)
    scheduleFlush(kind === 'stall' ? 300 : 2000)
  } catch (e) {}
}

function scheduleFlush(ms) {
  if (flushT) return
  flushT = setTimeout(() => { flushT = null; flush() }, ms)
}

function flush() {
  if (flushing) return
  const q = readQ()
  if (!q.length) return
  flushing = true
  const batch = q.slice(0, 10)
  // 用的时候再加载 api（api 里也会调这里记足迹，避免互相 require）
  const api = require('./api')
  api.call('clientLog', { items: batch, ver: version(), device: device() }, { silent: true, noCrumb: true }).then(() => {
    flushing = false
    const rest = readQ().slice(batch.length)
    writeQ(rest)
    if (rest.length) scheduleFlush(1000)
  }, () => { flushing = false })
}

// App.onLaunch 里调用一次
function init() {
  if (inited) return
  inited = true
  try {
    if (wx.onAppRoute) wx.onAppRoute(r => crumb('→ ' + (r && r.path) + (r && r.openType ? ' (' + r.openType + ')' : '')))
  } catch (e) {}
  try { wx.onMemoryWarning(r => report('memory', '内存告警 level ' + (r && r.level), {})) } catch (e) {}
  try { wx.onAppHide(() => { foreground = false; crumb('切后台') }) } catch (e) {}
  try { wx.onAppShow(() => { foreground = true; lastTick = now(); crumb('回前台'); scheduleFlush(1500) }) } catch (e) {}
  // 卡顿检测：每秒一跳；在前台时两跳之间隔了 STALL_MS 以上，说明 JS 线程被卡住了这么久
  // 开发者工具窗口在后台时计时器会被压得很慢，不算（只在真机上测）
  let tool = false
  try { tool = (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()).platform === 'devtools' } catch (e) {}
  if (tool) { scheduleFlush(3000); return }
  lastTick = now()
  setInterval(() => {
    const t = now()
    const gap = t - lastTick
    lastTick = t
    if (foreground && gap > STALL_MS) report('stall', '卡住 ' + (gap / 1000).toFixed(1) + ' 秒', { gap })
  }, 1000)
  // 上次没发出去的补发
  scheduleFlush(3000)
}

module.exports = { init, report, crumb, flush }
