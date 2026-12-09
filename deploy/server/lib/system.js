// 系统初始化：第一个调用者成为管理员，写入示例卡种/娱乐项目/团课和入场码密钥
const crypto = require('crypto')
const { tx, query } = require('./db')
const { fail, newId, configGet } = require('./common')
const features = require('./features')

async function isInitialized() {
  return !!(await configGet('system'))
}

async function systemStatus() {
  return { initialized: await isInitialized() }
}

/** 小程序启动时拉一次功能开关，决定隐藏哪些入口与 tab（不需要登录态） */
async function featureFlags({ me }) {
  return features.flags(me)
}

// 哨兵（config/system）最后写：中途失败不会被误标记为已初始化，重新点一次会续上
async function bootstrap({ openid, me }) {
  if (await isInitialized()) fail('系统已经初始化过了')

  const now = Date.now()
  await tx(async client => {
    await client.query(
      `insert into members (openid, role, created_at) values ($1, 'admin', $2)
       on conflict (openid) do update set role = 'admin'`,
      [openid, now]
    )




    const secret = await client.query('select 1 from config where key = $1', ['secret'])
    if (secret.rowCount === 0) {
      await client.query('insert into config (key, value) values ($1, $2)', [
        'secret', JSON.stringify({ value: crypto.randomBytes(32).toString('hex') })
      ])
    }

    const sentinel = await client.query(
      'insert into config (key, value) values ($1, $2) on conflict (key) do nothing',
      ['system', JSON.stringify({ initializedAt: now, by: openid })]
    )
    if (sentinel.rowCount === 0) fail('系统已经初始化过了')
  })

  return { initialized: true }
}

// 客户端错误报告：一次最多 10 条，每人每天最多 200 条；顺手清掉 30 天前的
const LOG_KINDS = ['error', 'reject', 'stall', 'memory', 'login', 'notfound', 'api']
async function clientLog({ openid, data }) {
  const items = Array.isArray(data && data.items) ? data.items.slice(0, 10) : []
  if (!items.length) return { saved: 0 }
  const now = Date.now()
  const day = now - (now % 864e5)
  const n = (await query('select count(*)::int as n from client_logs where openid = $1 and created_at >= $2', [openid, day])).rows[0].n
  if (n >= 200) return { saved: 0 }
  const cut = (v, len) => String(v == null ? '' : v).slice(0, len)
  const ver = cut(data.ver, 60)
  const device = cut(data.device, 160)
  let saved = 0
  for (const it of items.slice(0, 200 - n)) {
    const kind = LOG_KINDS.includes(it && it.kind) ? it.kind : 'error'
    let info = {}
    try { const s = JSON.stringify((it && it.info) || {}); info = s.length <= 6000 ? JSON.parse(s) : { truncated: s.slice(0, 6000) } } catch (e) { info = {} }
    await query(
      `insert into client_logs (id, openid, kind, msg, route, info, ver, device, at, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [newId(), openid, kind, cut(it.msg, 1500), cut(it.route, 200), JSON.stringify(info), ver, device, Math.round(Number(it.at) || now), now])
    saved++
  }
  if (Math.random() < 0.02) await query('delete from client_logs where created_at < $1', [now - 30 * 864e5])
  return { saved }
}

module.exports = { systemStatus, bootstrap, isInitialized, featureFlags, clientLog }
