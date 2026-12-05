// M2 客户端联调用的协议级 mock API（零依赖：node m2-mock-api.js 即可起服务）
// 与 deploy/server/lib/game.js 的 action 契约一致：gameSessionExchange / gameSnapshot / gameSavePut / gameSaveGet
// 用途：本地 file:// 打开 rogue-game-m1.html?api=http://127.0.0.1:8787/api&t=TESTTICKET 做端到端验证
// 注意：这不是服务端实现，服务端真身在 lib/game.js；这里只为客户端联调提供同协议假后端。
const http = require('http')
const fs = require('fs')
const path = require('path')

const PORT = Number(process.env.PORT || 8787)
const DOCS = __dirname

// 静态托管游戏页（与 /api 同源 —— 等价生产上 game.novrein.com 由 nginx 反代 /api 的形态）
const STATIC = {
  '/rogue-game-m1.html': ['rogue-game-m1.html', 'text/html; charset=utf-8'],
  '/rogue-sprites-lib.js': ['rogue-sprites-lib.js', 'text/javascript; charset=utf-8'],
  '/': ['rogue-game-m1.html', 'text/html; charset=utf-8']
}

const member = {
  name: '张伟',
  seed: 'm0820',
  score: { total: 82, lv: 8, title: '宗师' },
  view: { fat: 0.3, muscle: 0.86, sex: 'm' },
  talent: {
    atkMul: 1.246, hpMul: 1.205, regen: 0.0066,
    affinity: { blade: 0.86, heavy: 0.74, burst: 0.62 },
    startFloor: 4
  },
  boss: { openid: 'mock-liqiang', name: '李强', score: 91 }
}

// 模拟身体数据变化：POST /bump 让版本戳前进（联调「天赋已更新」用）
let version = 100
let save = null

http.createServer((req, res) => {
  console.log('[req]', req.method, req.url)
  // 联调工具：GET /bump —— 模拟员工录入新体测：版本戳前进 + 综合分 +1（客户端下一层应弹「天赋已更新」）
  if (req.method === 'GET' && req.url.split('?')[0] === '/bump') {
    version++
    member.score.total = Math.min(100, member.score.total + 1)
    const s = member.score.total
    member.talent.atkMul = Math.round((1 + 0.30 * (s * 0.4) / 40) * 1000) / 1000
    member.talent.hpMul = Math.round((1 + 0.25 * (s * 0.2) / 20) * 1000) / 1000
    member.talent.regen = Math.round((0.008 * (s * 0.4) / 40) * 1000) / 1000
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ code: 0, data: { version, score: member.score.total } }))
    return
  }
  // 静态文件
  if (req.method === 'GET' && STATIC[req.url.split('?')[0]]) {
    const [file, mime] = STATIC[req.url.split('?')[0]]
    res.setHeader('content-type', mime)
    res.end(fs.readFileSync(path.join(DOCS, file)))
    return
  }
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'content-type')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  if (req.method === 'OPTIONS') { res.end(); return }
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    let j = {}
    try { j = JSON.parse(body || '{}') } catch (e) {}
    const { action, data } = j
    let out = null
    try {
      if (action === 'gameSessionExchange') {
        if (!data.token) throw new Error('缺少游戏票')
        out = { session: 'MOCKSESSION-1', exp: Date.now() + 2 * 3600e3, ttl: 7200, member: { name: member.name, seed: member.seed }, version, score: member.score, ready: true, save }
      } else if (action === 'gameSnapshot') {
        const since = Number((data && data.since) || 0)
        if (since && since === version) out = { changed: false, version }
        else out = {
          changed: true, version,
          member: { name: member.name, seed: member.seed },
          ready: true, score: member.score,
          body: { weight: 78, height: 180, bodyFat: 16.5, gender: 'male', sbdTotal: 385 },
          view: member.view, talent: member.talent, affinityBonus: 0.12,
          boss: member.boss, leaders: [member.boss], save
        }
      } else if (action === 'gameSaveGet') {
        out = save
      } else if (action === 'gameSavePut') {
        const expected = save ? save.version : 0
        if (Number(data.version) !== expected) {
          out = { conflict: true, version: expected, save, saved: false }
        } else {
          save = { data: data.save || {}, version: expected + 1, updatedAt: Date.now() }
          out = { conflict: false, saved: true, version: save.version, updatedAt: save.updatedAt }
        }
      } else {
        throw new Error('未知操作：' + action)
      }
      console.log('[mock-api]', action, JSON.stringify(data || {}).slice(0, 400))
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ code: 0, data: out }))
    } catch (e) {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ code: 400, msg: e.message }))
    }
  })
}).listen(PORT, () => console.log('mock game api on http://127.0.0.1:' + PORT + '/api'))
