// 炼体宗 · 山门在线同屏枢纽 + 轻社交（抱拳打气 / 预设修仙气泡）+ 实时邀约擂台切磋
//
// 设计原则：
//   1. 单容器纯内存 WS 枢纽（路径 /ws/xiu），零新表、零 Redis，附带定时清理防止内存泄漏；
//   2. 健身房小规模同时在线：实时在线真人为主 + 今日/近期活跃同门巡游分身补位（最多凑满 8 人），山门永不冷清；
//   3. 微信个人主体合规：绝无自由打字聊天，所有气泡严格限制在服务端预设短语索引 PHRASES 内；
//   4. 实时擂台切磋：双方同意后同步进入 arena.js 切磋对方完整分身（限时 60 秒、不扣斗法次数、不改榜位），
//      战斗中通过 WS 实时同步双方血量进度，结束后展示双边对比战报；每日首场真人切磋双方各得 10 灵石。
const crypto = require('crypto')
const { URL } = require('url')
const { WebSocketServer } = require('ws')
const { query, tx } = require('./db')
const { need, fail, cnDate, memberLabel, newId } = require('./common')
const { combatGet } = require('./xiu-combat-cfg')
const xiu = require('./xiu')
const X = xiu.internal

// 预设修仙短语（严格索引白名单，杜绝自由文本 UGC）
const PHRASES = [
  '道友请了！',
  '刚练完，切磋一局？',
  '今日气血正旺！',
  '秘境三缺一～',
  '抱拳致敬，共勉！',
  '闭关去了，回见！'
]

const GREET_DAILY_CAP = 3     // 每日抱拳打气最多拿几次灵石（发送/受赠均限制）
const GREET_REWARD = 5        // 每次有效抱拳灵石
const SPAR_DAILY_REWARD = 10  // 每日首场真人切磋灵石
const TOKEN_TTL_MS = 30 * 60e3
const SPAR_INVITE_TTL_MS = 28e3
const SPAR_ROOM_TTL_MS = 180e3
const PHANTOM_TARGET_TOTAL = 8

// 内存状态
const tokens = new Map()      // token -> { openid, profile, exp }
const shanmen = new Map()     // pid -> { ws, openid, profile, x, y, dir, moving, lastAt }
const openidByPid = new Map() // pid -> openid (用于快速反查)
const sparInvites = new Map() // sparId -> { id, fromPid, fromOpenid, fromName, toPid, toOpenid, toName, createdAt, accepted }
const sparRooms = new Map()   // sparId -> { id, aPid, bPid, aOpenid, bOpenid, aName, bName, createdAt, sockets: Map(pid->ws), state: Map(pid->{myHpPct,oppHpPct,done,win,ms}), settled: boolean }

function clampNum(v, lo, hi, def) {
  const n = Number(v)
  if (!Number.isFinite(n)) return def
  return Math.max(lo, Math.min(hi, n))
}

function safeSend(ws, obj) {
  if (!ws || ws.readyState !== 1) return
  try { ws.send(JSON.stringify(obj)) } catch (e) {}
}

function broadcastShanmen(obj, exceptPid) {
  const raw = JSON.stringify(obj)
  for (const [pid, client] of shanmen.entries()) {
    if (exceptPid && pid === exceptPid) continue
    if (client.ws && client.ws.readyState === 1) {
      try { client.ws.send(raw) } catch (e) {}
    }
  }
}

// 构造一名会员在山门的公开形象与资料（不暴露 openid）
async function buildMemberProfile(openid, rules) {
  const r = (await query(
    `select m.openid, m.nick_name, m.phone, m.gender, m.is_test,
            s.total, s.realm_cap, s.figure, s.hair, s.school, s.karma,
            l.daohao
       from members m
       left join xiu_state s on s.openid = m.openid
       left join xiu_ladder l on l.openid = m.openid
      where m.openid = $1`,
    [openid]
  )).rows[0]
  if (!r) return null
  const today = cnDate(Date.now())
  const [gear, trained] = await Promise.all([
    X.gearTotals(openid),
    query("select 1 from xiu_ledger where openid = $1 and source in ('checkin', 'strength', 'activity') and date = $2 limit 1", [openid, today])
  ])
  const realm = X.realmCapped(Number(r.total) || 0, r.realm_cap, rules.thresholds)
  const school = X.schoolOf(r, realm.realm)
  const fig = X.figureOf(r, r.gender)
  const pid = X.pidOf(openid)
  openidByPid.set(pid, openid)
  return {
    pid,
    name: r.daohao || memberLabel({ nickName: r.nick_name, phone: r.phone }),
    realm: realm.realm,
    realmName: realm.fullName,
    school,
    schoolName: (school && X.SCHOOLS[school]) ? X.SCHOOLS[school].name : '',
    title: require('./xiu-qiyu').internal.titleOf(Number(r.karma) || 0),
    trainedToday: trained.rows.length > 0,
    isTest: !!r.is_test,
    look: X.lookOf(fig, {
      outfitQ: Math.max(0, gear.bodyQ),
      weapon: gear.weaponQ >= 0 ? { type: gear.weaponType || 'sword', q: gear.weaponQ } : null
    }, r)
  }
}

function publicPeer(client) {
  return Object.assign({}, client.profile, {
    online: true,
    x: Math.round(client.x),
    y: Math.round(client.y),
    dir: client.dir || 0,
    moving: !!client.moving
  })
}

// 根据短 pid 查找目标 openid（优先缓存，再查近期有修炼档案的会员）
async function resolveOpenidByPid(pid) {
  const clean = String(pid || '').trim()
  if (!/^[0-9a-f]{16}$/.test(clean)) return ''
  if (openidByPid.has(clean)) return openidByPid.get(clean)
  const rows = (await query('select openid from xiu_state order by synced_at desc limit 400')).rows
  for (const r of rows) {
    const p = X.pidOf(r.openid)
    openidByPid.set(p, r.openid)
    if (p === clean) return r.openid
  }
  return ''
}

// 活跃巡游分身（填补山门人气：优先今日练过、其次近期活跃，排除自己/已在线真人/测试账号）
async function fetchPhantoms(myOpenid, onlineOpenids, needCount, rules) {
  if (needCount <= 0) return []
  const today = cnDate(Date.now())
  const rows = (await query(
    `select m.openid, m.nick_name, m.phone, m.gender,
            s.total, s.realm_cap, s.figure, s.hair, s.school, s.karma, s.synced_at,
            l.daohao,
            exists(select 1 from xiu_ledger xl where xl.openid = m.openid and xl.source in ('checkin', 'strength', 'activity') and xl.date = $2) as trained_today
       from xiu_state s
       join members m on m.openid = s.openid
       left join xiu_ladder l on l.openid = m.openid
      where s.openid <> $1
        and coalesce(m.is_test, false) = false
        and s.total > 0
      order by trained_today desc, s.synced_at desc, s.total desc
      limit 24`,
    [myOpenid, today]
  )).rows
  const picked = []
  for (const r of rows) {
    if (onlineOpenids.has(r.openid)) continue
    picked.push(r)
    if (picked.length >= needCount) break
  }
  if (!picked.length) return []
  const ids = picked.map(r => r.openid)
  const items = (await query(
    'select openid, slot, quality, name, stats from xiu_items where openid = any($1::text[]) and equipped',
    [ids]
  )).rows
  const gearMap = new Map()
  for (const it of items) {
    const g = gearMap.get(it.openid) || { bodyQ: -1, weaponQ: -1, weaponType: 'sword' }
    if (it.slot === 'body') g.bodyQ = it.quality
    if (it.slot === 'weapon') {
      g.weaponQ = it.quality
      const nm = String(it.name || '')
      g.weaponType = (it.stats && it.stats.wtype) || (/拳|指虎/.test(nm) ? 'fist_w' : (/棍/.test(nm) ? 'staff' : (/刀/.test(nm) ? 'blade' : 'sword')))
    }
    gearMap.set(it.openid, g)
  }
  const titleOf = require('./xiu-qiyu').internal.titleOf
  return picked.map(r => {
    const pid = X.pidOf(r.openid)
    openidByPid.set(pid, r.openid)
    const realm = X.realmCapped(Number(r.total) || 0, r.realm_cap, rules.thresholds)
    const school = X.schoolOf(r, realm.realm)
    const g = gearMap.get(r.openid) || { bodyQ: -1, weaponQ: -1, weaponType: 'sword' }
    const fig = X.figureOf(r, r.gender)
    return {
      pid,
      name: r.daohao || memberLabel({ nickName: r.nick_name, phone: r.phone }),
      realm: realm.realm,
      realmName: realm.fullName,
      school,
      schoolName: (school && X.SCHOOLS[school]) ? X.SCHOOLS[school].name : '',
      title: titleOf(Number(r.karma) || 0),
      trainedToday: !!r.trained_today,
      online: false,
      look: X.lookOf(fig, {
        outfitQ: Math.max(0, g.bodyQ),
        weapon: g.weaponQ >= 0 ? { type: g.weaponType || 'sword', q: g.weaponQ } : null
      }, r)
    }
  })
}

async function greetCountToday(openid, today) {
  const since = Date.parse(today + 'T00:00:00+08:00')
  const r = (await query(
    `select count(*)::int as n from xiu_claims where openid = $1 and kind = 'hub_greet' and created_at >= $2`,
    [openid, since]
  )).rows[0]
  return r ? r.n : 0
}

// ---------- 对外 HTTP Actions ----------

async function xiuHubTicket({ me }) {
  need(me, 'member')
  await X.needBody(me)
  const rules = await X.rulesGet()
  const profile = await buildMemberProfile(me._id, rules)
  if (!profile) fail('找不到你的修炼档案')
  const token = crypto.randomBytes(24).toString('hex')
  tokens.set(token, { openid: me._id, profile, exp: Date.now() + TOKEN_TTL_MS })

  const onlineList = []
  const onlineOpenids = new Set([me._id])
  for (const [pid, client] of shanmen.entries()) {
    if (pid === profile.pid) continue
    if (client.profile && client.profile.isTest && !me.isTest) continue
    onlineList.push(publicPeer(client))
    onlineOpenids.add(client.openid)
  }
  const needPhantoms = Math.max(0, PHANTOM_TARGET_TOTAL - 1 - onlineList.length)
  const phantoms = await fetchPhantoms(me._id, onlineOpenids, needPhantoms, rules)
  const today = cnDate(Date.now())
  const greeted = await greetCountToday(me._id, today)

  return {
    token,
    wsPath: '/ws/xiu',
    me: profile,
    phrases: PHRASES,
    online: onlineList,
    phantoms,
    greetLeft: Math.max(0, GREET_DAILY_CAP - greeted),
    greetReward: GREET_REWARD
  }
}

// 抱拳打气：在线真人和巡游分身皆可抱拳，零自由文本，每日每人最多 3 次获赠灵石
async function xiuHubGreet({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const targetPid = String((data && data.targetPid) || '').trim()
  const targetOpenid = await resolveOpenidByPid(targetPid)
  if (!targetOpenid || targetOpenid === me._id) fail('找不到这位同门')

  const rules = await X.rulesGet()
  const [myProf, tgProf] = await Promise.all([
    buildMemberProfile(me._id, rules),
    buildMemberProfile(targetOpenid, rules)
  ])
  if (!myProf || !tgProf) fail('找不到同门资料')

  const now = Date.now()
  const today = cnDate(now)
  const since = Date.parse(today + 'T00:00:00+08:00')
  let stones = 0
  let alreadyToday = false

  if (!me.isTest && !tgProf.isTest) {
    const res = await tx(async c => {
      await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
      await c.query('select openid from xiu_state where openid = $1 for update', [me._id])
      const refSelf = 'hub_greet:' + me._id + ':' + targetOpenid + ':' + today
      const dup = (await c.query('select 1 from xiu_claims where ref = $1 limit 1', [refSelf])).rows
      if (dup.length) return { already: true, stones: 0 }
      const cntMe = (await c.query(
        `select count(*)::int as n from xiu_claims where openid = $1 and kind = 'hub_greet' and created_at >= $2`,
        [me._id, since]
      )).rows[0].n
      let s = 0
      if (cntMe < GREET_DAILY_CAP) {
        const ins = await c.query(
          `insert into xiu_claims (id, openid, kind, stones, note, ref, created_at)
           values ($1, $2, 'hub_greet', $3, $4, $5, $6) on conflict do nothing returning id`,
          [newId(), me._id, GREET_REWARD, '山门抱拳致敬 ' + tgProf.name, refSelf, now]
        )
        if (ins.rowCount) s = GREET_REWARD
      }
      // 对方每天最多收 3 次抱拳灵石
      const cntTg = (await c.query(
        `select count(*)::int as n from xiu_claims where openid = $1 and kind = 'hub_greet_in' and created_at >= $2`,
        [targetOpenid, since]
      )).rows[0].n
      if (cntTg < GREET_DAILY_CAP) {
        const refTg = 'hub_greet_in:' + targetOpenid + ':' + me._id + ':' + today
        await c.query(
          `insert into xiu_claims (id, openid, kind, stones, note, ref, created_at)
           values ($1, $2, 'hub_greet_in', $3, $4, $5, $6) on conflict do nothing`,
          [newId(), targetOpenid, GREET_REWARD, myProf.name + ' 在山门向你抱拳打气', refTg, now]
        )
      }
      return { already: false, stones: s }
    })
    alreadyToday = res.already
    stones = res.stones
    // 抱拳也算「给同门打气」（修身奇遇用）；友圈点赞和挑战留言下线后，这是会员之间打气的主要入口
    require('./xiu-qiyu').internal.noteCheer(me._id, 'greet:' + targetOpenid + ':' + today, 'greet', now)
  }

  // 全山门广播抱拳动画与气泡
  broadcastShanmen({
    t: 'greet',
    fromPid: myProf.pid,
    fromName: myProf.name,
    targetPid: tgProf.pid,
    targetName: tgProf.name,
    text: '抱拳致敬！'
  })

  const greeted = await greetCountToday(me._id, today)
  return {
    ok: true,
    targetName: tgProf.name,
    stones,
    alreadyToday,
    greetLeft: Math.max(0, GREET_DAILY_CAP - greeted),
    note: me.isTest
      ? '测试账号抱拳互动不发放灵石'
      : (alreadyToday ? '今日已向 ' + tgProf.name + ' 抱过拳啦' : (stones > 0 ? '抱拳打气成功，灵石 +' + stones : '抱拳致敬成功（今日抱拳灵石已达上限）'))
  }
}

// 山门切磋开局（支持在线实时切磋 sparId，也支持随时切磋巡游分身；不扣斗法次数、不改排名）
async function xiuSparStart({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const targetPid = String((data && data.targetPid) || '').trim()
  const sparId = String((data && data.sparId) || '').trim()
  const targetOpenid = await resolveOpenidByPid(targetPid)
  if (!targetOpenid || targetOpenid === me._id) fail('找不到这位同门')

  const now = Date.now()
  await X.syncMembers([me._id], now)
  const rules = await X.rulesGet()
  const [myState, oppState, oppMember, myLad, oppLad] = await Promise.all([
    X.stateOf(me._id),
    X.stateOf(targetOpenid),
    query('select openid, nick_name, phone, gender from members where openid = $1', [targetOpenid]),
    query('select daohao from xiu_ladder where openid = $1', [me._id]),
    query('select daohao from xiu_ladder where openid = $1', [targetOpenid])
  ])
  const oppM = oppMember.rows[0]
  if (!oppM) fail('找不到这位同门')

  const myRealm = X.realmCapped(myState.total, myState.realm_cap, rules.thresholds)
  const oppRealm = X.realmCapped(oppState.total, oppState.realm_cap, rules.thresholds)
  const [myCh, oppCh] = await Promise.all([
    X.chancesOf(me._id, now, myState.cap_at),
    X.chancesOf(targetOpenid, now, oppState.cap_at)
  ])
  const [a, b, combatCfg] = await Promise.all([
    X.fighterStats(me._id, myRealm.realm, myCh, myState, { consumeSupply: false }),
    X.fighterStats(targetOpenid, oppRealm.realm, oppCh, oppState, { consumeSupply: false }),
    combatGet()
  ])
  X.capAdvantage(a, b)
  a.maxHp *= 4
  b.maxHp *= 4

  const myName = (myLad.rows[0] && myLad.rows[0].daohao) || memberLabel(me)
  const oppName = (oppLad.rows[0] && oppLad.rows[0].daohao) || memberLabel({ nickName: oppM.nick_name, phone: oppM.phone })
  const myFig = X.figureOf(myState, me.gender)
  const oppFig = X.figureOf(oppState, oppM.gender)

  const liveRoom = sparId ? sparRooms.get(sparId) : null
  const isLive = !!(liveRoom && (liveRoom.aOpenid === me._id || liveRoom.bOpenid === me._id))

  // 顺带签发一张 WS 票供战斗页连实时切磋进度
  const myProf = await buildMemberProfile(me._id, rules)
  const wsToken = crypto.randomBytes(20).toString('hex')
  if (myProf) tokens.set(wsToken, { openid: me._id, profile: myProf, exp: Date.now() + TOKEN_TTL_MS })

  return {
    id: '',
    mode: 'duel',
    spar: true,
    sparId: isLive ? sparId : '',
    live: isLive,
    wsToken: isLive ? wsToken : '',
    wsPath: '/ws/xiu',
    myPid: X.pidOf(me._id),
    oppPid: targetPid,
    name: (isLive ? '实时切磋 · ' : '山门切磋 · ') + oppName,
    combatCfg,
    player: Object.assign(a, {
      name: myName,
      elem: X.mainElem(a.spells),
      portrait: X.artOf(myRealm.realm, myFig === 'f' ? 'female' : 'male').portrait,
      look: X.lookOf(myFig, a, myState)
    }),
    opp: Object.assign(b, {
      name: oppName,
      realmName: oppRealm.fullName,
      elem: X.mainElem(b.spells),
      portrait: X.artOf(oppRealm.realm, oppFig === 'f' ? 'female' : 'male').portrait,
      look: X.lookOf(oppFig, b, oppState)
    }),
    timeLimit: 60,
    art: { bg: '/xiu/duel/bg.png?v=' + X.ART_VERSION }
  }
}

// 山门切磋结算（不改榜位；真人实时切磋每日首场送 10 灵石）
async function xiuSparFinish({ me, data }) {
  need(me, 'member')
  const sparId = String((data && data.sparId) || '').trim()
  const win = !!(data && data.win === true)
  const myHpPct = Math.round(clampNum(data && data.hpPct, 0, 100, win ? 50 : 0))
  const oppHpPct = Math.round(clampNum(data && data.oppHpPct, 0, 100, win ? 0 : 50))
  const ms = Math.round(clampNum(data && data.ms, 0, 36e5, 0))
  const room = sparId ? sparRooms.get(sparId) : null
  const isLive = !!(room && (room.aOpenid === me._id || room.bOpenid === me._id))
  const myPid = X.pidOf(me._id)

  let peerResult = null
  if (isLive) {
    room.state.set(myPid, { myHpPct, oppHpPct, done: true, win, ms })
    const peerPid = room.aPid === myPid ? room.bPid : room.aPid
    peerResult = room.state.get(peerPid) || null
    const peerWs = room.sockets.get(peerPid)
    safeSend(peerWs, { t: 'spar_peer_hp', sparId, myHpPct, oppHpPct, done: true, win, ms })
  }

  let stones = 0
  const now = Date.now()
  if (isLive && !me.isTest) {
    const today = cnDate(now)
    const ref = 'spar_daily:' + me._id + ':' + today
    const ins = await query(
      `insert into xiu_claims (id, openid, kind, stones, note, ref, created_at)
       values ($1, $2, 'spar', $3, '山门真人实时切磋奖励', $4, $5) on conflict do nothing returning id`,
      [newId(), me._id, SPAR_DAILY_REWARD, ref, now]
    )
    if (ins.rowCount) stones = SPAR_DAILY_REWARD
  }

  return {
    ok: true,
    live: isLive,
    win,
    myHpPct,
    oppHpPct,
    peer: peerResult,
    rewards: { stones },
    note: isLive
      ? (stones > 0 ? '实时切磋完成，获今日首场切磋灵石 +' + stones : '实时切磋完成（不扣斗法次数、不改排名）')
      : '山门切磋完成（不扣斗法次数、不改排名）'
  }
}

// ---------- WebSocket 枢纽（/ws/xiu） ----------

function handleShanmenMsg(client, msg) {
  const t = msg && msg.t
  if (t === 'ping') {
    client.lastAt = Date.now()
    safeSend(client.ws, { t: 'pong', at: client.lastAt })
    return
  }
  if (t === 'move') {
    client.lastAt = Date.now()
    client.x = clampNum(msg.x, 0, 384, client.x)
    client.y = clampNum(msg.y, 0, 680, client.y)
    client.dir = Math.max(0, Math.min(7, Math.floor(Number(msg.dir) || 0)))
    client.moving = !!msg.moving
    broadcastShanmen({
      t: 'move',
      pid: client.profile.pid,
      x: Math.round(client.x),
      y: Math.round(client.y),
      dir: client.dir,
      moving: client.moving
    }, client.profile.pid)
    return
  }
  if (t === 'bubble') {
    const idx = Math.floor(Number(msg.i))
    if (!(idx >= 0 && idx < PHRASES.length)) return
    const now = Date.now()
    if (client.lastBubbleAt && now - client.lastBubbleAt < 1800) return
    client.lastBubbleAt = now
    broadcastShanmen({
      t: 'bubble',
      pid: client.profile.pid,
      name: client.profile.name,
      text: PHRASES[idx]
    })
    return
  }
  if (t === 'spar_invite') {
    const targetPid = String(msg.targetPid || '').trim()
    const target = shanmen.get(targetPid)
    if (!target || !target.ws || target.ws.readyState !== 1) {
      safeSend(client.ws, { t: 'spar_err', msg: '对方已离开山门，可直接切磋其分身' })
      return
    }
    if (targetPid === client.profile.pid) return
    const sparId = newId()
    const inv = {
      id: sparId,
      fromPid: client.profile.pid,
      fromOpenid: client.openid,
      fromName: client.profile.name,
      toPid: targetPid,
      toOpenid: target.openid,
      toName: target.profile.name,
      createdAt: Date.now(),
      accepted: false
    }
    sparInvites.set(sparId, inv)
    safeSend(client.ws, { t: 'spar_sent', sparId, toPid: targetPid, toName: target.profile.name })
    safeSend(target.ws, {
      t: 'spar_invited',
      sparId,
      from: {
        pid: client.profile.pid,
        name: client.profile.name,
        realmName: client.profile.realmName,
        schoolName: client.profile.schoolName
      },
      ttlSec: Math.round(SPAR_INVITE_TTL_MS / 1000)
    })
    return
  }
  if (t === 'spar_reply') {
    const sparId = String(msg.sparId || '').trim()
    const accept = !!msg.accept
    const inv = sparInvites.get(sparId)
    if (!inv || inv.toPid !== client.profile.pid) {
      safeSend(client.ws, { t: 'spar_err', msg: '切磋邀请已失效' })
      return
    }
    sparInvites.delete(sparId)
    const fromClient = shanmen.get(inv.fromPid)
    if (!accept) {
      if (fromClient) safeSend(fromClient.ws, { t: 'spar_declined', sparId, byName: inv.toName })
      return
    }
    if (!fromClient || !fromClient.ws || fromClient.ws.readyState !== 1) {
      safeSend(client.ws, { t: 'spar_err', msg: '对方已离开山门' })
      return
    }
    sparRooms.set(sparId, {
      id: sparId,
      aPid: inv.fromPid,
      bPid: inv.toPid,
      aOpenid: inv.fromOpenid,
      bOpenid: inv.toOpenid,
      aName: inv.fromName,
      bName: inv.toName,
      createdAt: Date.now(),
      sockets: new Map(),
      state: new Map(),
      settled: false
    })
    safeSend(fromClient.ws, { t: 'spar_go', sparId, oppPid: inv.toPid, oppName: inv.toName })
    safeSend(client.ws, { t: 'spar_go', sparId, oppPid: inv.fromPid, oppName: inv.fromName })
    return
  }
  if (t === 'spar_cancel') {
    const sparId = String(msg.sparId || '').trim()
    const inv = sparInvites.get(sparId)
    if (inv && inv.fromPid === client.profile.pid) {
      sparInvites.delete(sparId)
      const toClient = shanmen.get(inv.toPid)
      if (toClient) safeSend(toClient.ws, { t: 'spar_cancelled', sparId })
    }
  }
}

function handleSparMsg(ws, entry, sparId, msg) {
  const t = msg && msg.t
  if (t === 'ping') { safeSend(ws, { t: 'pong', at: Date.now() }); return }
  const room = sparRooms.get(sparId)
  if (!room) return
  const myPid = entry.profile.pid
  const peerPid = room.aPid === myPid ? room.bPid : (room.bPid === myPid ? room.aPid : '')
  if (!peerPid) return
  if (t === 'spar_hp') {
    const st = {
      myHpPct: Math.round(clampNum(msg.myHpPct, 0, 100, 100)),
      oppHpPct: Math.round(clampNum(msg.oppHpPct, 0, 100, 100)),
      done: !!msg.done,
      win: !!msg.win,
      ms: Math.round(clampNum(msg.ms, 0, 36e5, 0))
    }
    room.state.set(myPid, st)
    const peerWs = room.sockets.get(peerPid)
    safeSend(peerWs, Object.assign({ t: 'spar_peer_hp', sparId }, st))
  }
}

function attachWs(srv) {
  const wss = new WebSocketServer({ noServer: true })

  srv.on('upgrade', (req, socket, head) => {
    const rawUrl = String(req.url || '')
    if (!rawUrl.startsWith('/ws/xiu')) return
    let parsed
    try { parsed = new URL(rawUrl, 'http://localhost') } catch (e) { socket.destroy(); return }
    const tok = parsed.searchParams.get('token') || ''
    const entry = tokens.get(tok)
    if (!entry || entry.exp < Date.now()) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    const channel = parsed.searchParams.get('ch') || 'shanmen'
    const sparId = parsed.searchParams.get('sparId') || ''
    wss.handleUpgrade(req, socket, head, ws => {
      wss.emit('connection', ws, entry, channel, sparId)
    })
  })

  wss.on('connection', (ws, entry, channel, sparId) => {
    const pid = entry.profile.pid
    if (channel === 'spar' && sparId) {
      const room = sparRooms.get(sparId)
      if (!room || (room.aPid !== pid && room.bPid !== pid)) {
        safeSend(ws, { t: 'spar_err', msg: '切磋房间已结束' })
        try { ws.close() } catch (e) {}
        return
      }
      room.sockets.set(pid, ws)
      const peerPid = room.aPid === pid ? room.bPid : room.aPid
      const peerName = room.aPid === pid ? room.bName : room.aName
      const peerSt = room.state.get(peerPid) || null
      safeSend(ws, { t: 'spar_welcome', sparId, peerPid, peerName, peer: peerSt })
      ws.on('message', raw => {
        let msg
        try { msg = JSON.parse(String(raw || '')) } catch (e) { return }
        handleSparMsg(ws, entry, sparId, msg)
      })
      ws.on('close', () => {
        if (room.sockets.get(pid) === ws) room.sockets.delete(pid)
      })
      return
    }

    // 山门在线频道：同账号重连顶掉旧连接
    const prev = shanmen.get(pid)
    if (prev && prev.ws && prev.ws !== ws) {
      try { prev.ws.close() } catch (e) {}
    }
    const client = {
      ws,
      openid: entry.openid,
      profile: entry.profile,
      x: 192,
      y: 410,
      dir: 0,
      moving: false,
      lastAt: Date.now(),
      lastBubbleAt: 0
    }
    shanmen.set(pid, client)

    const online = []
    for (const [k, c] of shanmen.entries()) {
      if (k === pid) continue
      if (c.profile && c.profile.isTest && !entry.profile.isTest) continue
      online.push(publicPeer(c))
    }
    safeSend(ws, { t: 'welcome', pid, online, onlineCount: online.length + 1 })
    if (!entry.profile.isTest) {
      broadcastShanmen({ t: 'join', peer: publicPeer(client) }, pid)
    }

    ws.on('message', raw => {
      let msg
      try { msg = JSON.parse(String(raw || '')) } catch (e) { return }
      handleShanmenMsg(client, msg)
    })
    ws.on('close', () => {
      if (shanmen.get(pid) === client) {
        shanmen.delete(pid)
        broadcastShanmen({ t: 'leave', pid })
      }
    })
  })

  // 定时回收过期令牌、超时邀请、僵尸连接与结束的切磋房
  const gc = setInterval(() => {
    const now = Date.now()
    for (const [k, v] of tokens.entries()) if (v.exp < now) tokens.delete(k)
    for (const [k, v] of sparInvites.entries()) {
      if (now - v.createdAt > SPAR_INVITE_TTL_MS) {
        sparInvites.delete(k)
        const fc = shanmen.get(v.fromPid)
        if (fc) safeSend(fc.ws, { t: 'spar_timeout', sparId: k, toName: v.toName })
      }
    }
    for (const [k, v] of sparRooms.entries()) {
      if (now - v.createdAt > SPAR_ROOM_TTL_MS) sparRooms.delete(k)
    }
    for (const [pid, c] of shanmen.entries()) {
      if (now - c.lastAt > 75e3) {
        try { c.ws.close() } catch (e) {}
        if (shanmen.get(pid) === c) {
          shanmen.delete(pid)
          broadcastShanmen({ t: 'leave', pid })
        }
      }
    }
  }, 30e3)
  if (gc.unref) gc.unref()
  console.log('xiu-hub ws attached at /ws/xiu')
  return wss
}

module.exports = {
  xiuHubTicket,
  xiuHubGreet,
  xiuSparStart,
  xiuSparFinish,
  internal: {
    PHRASES,
    GREET_DAILY_CAP,
    GREET_REWARD,
    SPAR_DAILY_REWARD,
    attachWs,
    _onlineCount: () => shanmen.size
  }
}
