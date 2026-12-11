// 炼体宗 · 互动一期（山门在线同屏 + 轻社交 + 实时邀约切磋）集成测试
require('./_guard')
const assert = require('assert')
const http = require('http')
const WebSocket = require('ws')
const { query, pool, ensureSchema } = require('../lib/db')
const { newId } = require('../lib/common')
const hub = require('../lib/xiu-hub')

let passed = 0
function ok(msg) { passed++; console.log('  ✓ ' + msg) }

async function seedMember(openid, name, isTest) {
  const now = Date.now()
  await query(
    `insert into members (openid, nick_name, phone, role, is_test, created_at)
     values ($1, $2, $3, 'member', $4, $5)
     on conflict (openid) do update set nick_name = excluded.nick_name, is_test = excluded.is_test`,
    [openid, name, '139' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), !!isTest, now]
  )
  await query(
    `insert into body_records (id, openid, date, weight, height, body_fat, muscle, measured_at, created_at)
     values ($1, $2, '2026-12-10', 70, 175, 16, 55, $3, $3)`,
    [newId(), openid, now]
  )
  await query(
    `insert into xiu_state (openid, total, realm_cap, synced_at)
     values ($1, 1800, 3, $2)
     on conflict (openid) do update set total = 1800, realm_cap = 3`,
    [openid, now]
  )
}

async function meOf(openid) {
  const r = (await query('select openid, nick_name, phone, role, gender, is_test from members where openid = $1', [openid])).rows[0]
  return { _id: r.openid, nickName: r.nick_name, phone: r.phone, role: r.role, gender: r.gender, isTest: !!r.is_test }
}

async function cleanup(ids) {
  const tables = [
    ['xiu_claims', 'openid'], ['xiu_ladder', 'openid'], ['xiu_state', 'openid'],
    ['body_records', 'openid'], ['members', 'openid']
  ]
  for (const [t, col] of tables) {
    await query(`delete from ${t} where ${col} = any($1::text[])`, [ids])
  }
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const queue = []
    const waiters = []
    ws.on('message', raw => {
      let msg
      try { msg = JSON.parse(String(raw)) } catch (e) { return }
      for (let i = 0; i < waiters.length; i++) {
        if (waiters[i].pred(msg)) {
          const w = waiters.splice(i, 1)[0]
          clearTimeout(w.timer)
          w.resolve(msg)
          return
        }
      }
      queue.push(msg)
    })
    ws.waitFor = (pred, timeoutMs) => new Promise((res, rej) => {
      for (let i = 0; i < queue.length; i++) {
        if (pred(queue[i])) return res(queue.splice(i, 1)[0])
      }
      const w = {
        pred,
        resolve: res,
        timer: setTimeout(() => {
          const idx = waiters.indexOf(w)
          if (idx >= 0) waiters.splice(idx, 1)
          rej(new Error('WS waitFor timeout'))
        }, timeoutMs || 4000)
      }
      waiters.push(w)
    })
    ws.once('open', () => resolve(ws))
    ws.once('error', reject)
  })
}

async function main() {
  await ensureSchema()
  const stamp = Date.now()
  const A = 'test_hub_a_' + stamp
  const B = 'test_hub_b_' + stamp
  const C = 'test_hub_c_' + stamp
  const D = 'test_hub_d_' + stamp
  const E = 'test_hub_e_' + stamp
  const T = 'test_hub_t_' + stamp
  const IDS = [A, B, C, D, E, T]
  let srv = null
  const sockets = []

  try {
    await Promise.all([
      seedMember(A, '青莲剑子', false),
      seedMember(B, '玄铁师兄', false),
      seedMember(C, '丹霞仙子', false),
      seedMember(D, '流云散人', false),
      seedMember(E, '沧溟道人', false),
      seedMember(T, '内测号小童', true)
    ])
    const [meA, meB, meC, meD, meE, meT] = await Promise.all(IDS.map(meOf))

    // 1. xiuHubTicket
    const tkA = await hub.xiuHubTicket({ me: meA })
    const tkB = await hub.xiuHubTicket({ me: meB })
    const tkC = await hub.xiuHubTicket({ me: meC })
    const tkD = await hub.xiuHubTicket({ me: meD })
    const tkE = await hub.xiuHubTicket({ me: meE })
    assert.ok(tkA.token && tkA.wsPath === '/ws/xiu', '应返回 WS token 和 wsPath')
    assert.strictEqual(tkA.phrases.length, 6, '预设修仙短语应为 6 条')
    assert.strictEqual(tkA.greetLeft, 3, '今日抱拳灵石次数应为 3')
    assert.ok(tkA.phantoms.every(p => p.name !== '内测号小童'), '普通账号分身列表不应包含测试账号')
    ok('xiuHubTicket 返回有效令牌、6条预设短语并隔离测试账号')

    // 2. xiuHubGreet（+5灵石、同人去重、每日上限3次、测试号隔离）
    const g1 = await hub.xiuHubGreet({ me: meA, data: { targetPid: tkB.me.pid } })
    assert.strictEqual(g1.stones, 5)
    assert.strictEqual(g1.alreadyToday, false)
    assert.strictEqual(g1.greetLeft, 2)
    const g1Dup = await hub.xiuHubGreet({ me: meA, data: { targetPid: tkB.me.pid } })
    assert.strictEqual(g1Dup.stones, 0)
    assert.strictEqual(g1Dup.alreadyToday, true)
    const g2 = await hub.xiuHubGreet({ me: meA, data: { targetPid: tkC.me.pid } })
    const g3 = await hub.xiuHubGreet({ me: meA, data: { targetPid: tkD.me.pid } })
    const g4 = await hub.xiuHubGreet({ me: meA, data: { targetPid: tkE.me.pid } })
    assert.strictEqual(g2.stones, 5)
    assert.strictEqual(g3.stones, 5)
    assert.strictEqual(g4.stones, 0, '第 4 次抱拳应达每日上限')
    assert.strictEqual(g4.greetLeft, 0)
    const gTest = await hub.xiuHubGreet({ me: meT, data: { targetPid: tkB.me.pid } })
    assert.strictEqual(gTest.stones, 0, '测试账号抱拳不发放灵石')
    ok('xiuHubGreet 灵石发放、同人去重、每日上限与测试号隔离均通过')

    // 3. 启动临时 HTTP + WS 服务，测试完整 WS 流程
    srv = http.createServer((req, res) => { res.statusCode = 404; res.end() })
    hub.internal.attachWs(srv)
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
    const port = srv.address().port
    const wsUrl = (tok, qs) => `ws://127.0.0.1:${port}/ws/xiu?token=${encodeURIComponent(tok)}${qs || ''}`

    // 3.1 无效 token 应被拒绝（401）
    await assert.rejects(
      () => connectWs(wsUrl('invalid-token-123')),
      /401|Unexpected server response/,
      '无效令牌应拒绝握手'
    )
    ok('无效 WS token 返回 401 拒绝握手')

    // 3.2 A/B 登录山门：welcome + join + move + bubble
    const wsA = await connectWs(wsUrl(tkA.token))
    sockets.push(wsA)
    const wA = await wsA.waitFor(m => m.t === 'welcome')
    assert.strictEqual(wA.pid, tkA.me.pid)

    const wsB = await connectWs(wsUrl(tkB.token))
    sockets.push(wsB)
    const [wB, joinA] = await Promise.all([
      wsB.waitFor(m => m.t === 'welcome'),
      wsA.waitFor(m => m.t === 'join' && m.peer && m.peer.pid === tkB.me.pid)
    ])
    assert.ok(wB.online.some(p => p.pid === tkA.me.pid), 'B 进山门应看到 A 在线')
    assert.strictEqual(joinA.peer.name, '玄铁师兄')
    ok('山门 WS welcome / join 广播正常')

    wsA.send(JSON.stringify({ t: 'move', x: 240, y: 390, dir: 2, moving: true }))
    const mvB = await wsB.waitFor(m => m.t === 'move' && m.pid === tkA.me.pid)
    assert.strictEqual(mvB.x, 240)
    assert.strictEqual(mvB.y, 390)
    assert.strictEqual(mvB.moving, true)
    ok('山门移动同步广播正常')

    wsA.send(JSON.stringify({ t: 'bubble', i: 99 })) // 非法下标应被忽略
    wsA.send(JSON.stringify({ t: 'bubble', i: 2 }))
    const bubB = await wsB.waitFor(m => m.t === 'bubble' && m.pid === tkA.me.pid)
    assert.strictEqual(bubB.text, hub.internal.PHRASES[2])
    ok('预设修仙短语白名单广播正常（非法下标被忽略）')

    // 3.3 实时邀约切磋：spar_invite -> spar_invited -> spar_reply(accept) -> spar_go
    wsA.send(JSON.stringify({ t: 'spar_invite', targetPid: tkB.me.pid }))
    const [sentA, invB] = await Promise.all([
      wsA.waitFor(m => m.t === 'spar_sent'),
      wsB.waitFor(m => m.t === 'spar_invited')
    ])
    assert.strictEqual(sentA.sparId, invB.sparId)
    assert.ok(invB.from && invB.from.pid === tkA.me.pid)

    wsB.send(JSON.stringify({ t: 'spar_reply', sparId: invB.sparId, accept: true }))
    const [goA, goB] = await Promise.all([
      wsA.waitFor(m => m.t === 'spar_go'),
      wsB.waitFor(m => m.t === 'spar_go')
    ])
    assert.strictEqual(goA.sparId, invB.sparId)
    assert.strictEqual(goA.oppPid, tkB.me.pid)
    assert.strictEqual(goB.oppPid, tkA.me.pid)
    ok('实时切磋邀约与应战（spar_invite -> spar_go）全链路通过')

    // 3.4 双方领切磋开局参数并连 ch=spar 实时同步血量
    const [spA, spB] = await Promise.all([
      hub.xiuSparStart({ me: meA, data: { targetPid: tkB.me.pid, sparId: goA.sparId } }),
      hub.xiuSparStart({ me: meB, data: { targetPid: tkA.me.pid, sparId: goB.sparId } })
    ])
    assert.strictEqual(spA.spar, true)
    assert.strictEqual(spA.live, true)
    assert.strictEqual(spA.timeLimit, 60)
    assert.ok(spA.wsToken && spB.wsToken)

    const swA = await connectWs(wsUrl(spA.wsToken, `&ch=spar&sparId=${encodeURIComponent(goA.sparId)}`))
    const swB = await connectWs(wsUrl(spB.wsToken, `&ch=spar&sparId=${encodeURIComponent(goB.sparId)}`))
    sockets.push(swA, swB)
    await Promise.all([
      swA.waitFor(m => m.t === 'spar_welcome'),
      swB.waitFor(m => m.t === 'spar_welcome')
    ])
    swA.send(JSON.stringify({ t: 'spar_hp', sparId: goA.sparId, myHpPct: 72, oppHpPct: 35, done: false }))
    const peerHpB = await swB.waitFor(m => m.t === 'spar_peer_hp')
    assert.strictEqual(peerHpB.myHpPct, 72)
    assert.strictEqual(peerHpB.oppHpPct, 35)
    assert.strictEqual(peerHpB.done, false)
    ok('ch=spar 实时血量同步（spar_hp -> spar_peer_hp）通过')

    // 3.5 切磋结算：每日首场真人实时切磋 +10 灵石，二次不重复发放，对方可见最终战果
    const finA = await hub.xiuSparFinish({ me: meA, data: { sparId: goA.sparId, win: true, hpPct: 68, oppHpPct: 0, ms: 24000 } })
    assert.strictEqual(finA.live, true)
    assert.strictEqual(finA.rewards.stones, 10)
    const finA2 = await hub.xiuSparFinish({ me: meA, data: { sparId: goA.sparId, win: true, hpPct: 68, oppHpPct: 0, ms: 24000 } })
    assert.strictEqual(finA2.rewards.stones, 0, '同日第二场切磋不重复领首场灵石')
    const finB = await hub.xiuSparFinish({ me: meB, data: { sparId: goB.sparId, win: false, hpPct: 0, oppHpPct: 40, ms: 28000 } })
    assert.strictEqual(finB.rewards.stones, 10)
    assert.ok(finB.peer && finB.peer.done === true && finB.peer.win === true && finB.peer.myHpPct === 68)
    ok('xiuSparFinish 真人首场 +10 灵石去重与对方战果同步通过')

    // 3.6 巡游分身直接切磋（无 sparId）
    const spPhantom = await hub.xiuSparStart({ me: meA, data: { targetPid: tkC.me.pid } })
    assert.strictEqual(spPhantom.spar, true)
    assert.strictEqual(spPhantom.live, false)
    assert.strictEqual(spPhantom.wsToken, '')
    const finPhantom = await hub.xiuSparFinish({ me: meA, data: { win: true, hpPct: 80, oppHpPct: 0, ms: 19000 } })
    assert.strictEqual(finPhantom.live, false)
    assert.strictEqual(finPhantom.rewards.stones, 0)
    ok('巡游分身直接切磋开局与结算通过')

    // 3.7 离场 leave 广播
    wsB.close()
    const leaveA = await wsA.waitFor(m => m.t === 'leave' && m.pid === tkB.me.pid)
    assert.strictEqual(leaveA.pid, tkB.me.pid)
    ok('山门离线 leave 广播通过')

    console.log(`\nALL PASSED (${passed} assertions)`)
  } finally {
    for (const s of sockets) { try { s.close() } catch (e) {} }
    if (srv) await new Promise(r => srv.close(r))
    await cleanup(IDS)
    await pool.end()
  }
}

main().catch(err => {
  console.error('TEST FAILED:', err)
  process.exit(1)
})
