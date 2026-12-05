// 双人实时合作（M-C1）：WebSocket 房间中继
//
// 架构：纯内存房间 + 消息扇出（单容器部署成立）。服务端不做游戏模拟，只做：
//   房间生命周期（建房/邀请码加入/离房/心跳清理）+ 鉴权（game_token / game_session）+ 消息中继。
// 游戏逻辑（怪物、伤害、层进度）全部在两端本地模拟，通过 relay 事件对齐 —— 对延迟最鲁棒。
//
// 客户端消息：
//   {t:'create', name}            建房 → {t:'created', code}
//   {t:'join', code, name}        入房 → {t:'joined', members, floor, host, resumed}
//                                 同 openid 既有席位（在线被顶替 / 断线待归被认领）原位恢复房主与层数
//   {t:'leave'}                   离房
//   {t:'relay', d:{...}}          扇出给同房其他人 → {t:'peer', id, d}
//   {t:'ping'}                    心跳 → {t:'pong'}
// 服务端消息：
//   {t:'hi', id}                  连接分配的临时 id（auth 成功后）
//   {t:'peerJoin', id, name, host} / {t:'peerLeft', id, reason}  reason: 'left' 主动退出 | 'down' 断线/超时
//   {t:'kicked', reason}          （随后主动断开）
//   {t:'err', msg}
//
// relay.d 的约定（业务语义在客户端）：
//   {k:'st', x,y,hp,mhp,fl,st,wep,skt,fat,mus,sex}   玩家状态 10Hz
//   {k:'skill', x,y,skt,dmg} / {k:'hit',...} / {k:'kill',...} / {k:'clear', fl} / {k:'die'} / {k:'sync', fl}
const { WebSocketServer } = require('ws')
const { URL } = require('url')
const { verifyToken, verifySession } = require('./game-token')
const { query, one } = require('./db')
const { configGet } = require('./common')

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'   // 去掉易混淆的 I/L/O/0/1
const CODE_LEN = 4
const DEFAULT_MAX_ROOM = 0                             // 1.8.0：0 = 不限人数（后台 game_settings.roomMax 可改）
// 1.8.7：把「切后台 / 断网」的容忍窗口整体拉长。原来 45s 静默就判离线、5 分钟删席位，
// 手机切个 app、地铁里断一下网，回来房间就没了；恢复网络也赶不上。
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000                // 空房回收 2h（必须 ≥ DOWN_KEEP_MS，否则待归席位还没过期房先没了）
const DOWN_KEEP_MS = 30 * 60 * 1000                    // 断线席位保留 30 分钟（房主身份与层数一并留着，回来原位认领）
const PEER_SILENT_MS = 120 * 1000                      // 心跳静默 120s 才判离线（客户端 15s 一跳，容忍连丢 8 次）
const HOST_TRANSFER_MS = 120 * 1000                    // 房主断线满 2 分钟才把指挥权交给在线队友（原席位仍保留，回来变普通成员）
const RATE_BURST = 60                                  // 令牌桶：突发 60 条
const RATE_REFILL = 25                                 // 每秒回 25 条（10Hz 状态 + 事件余量足够）

const rooms = new Map()          // code -> room
const connRoom = new Map()       // connId -> room code
let SEQ = 0

// ---------- 1.8.0：房间人数上限（后台可配，0 = 不限）----------
let roomMaxCache = DEFAULT_MAX_ROOM
let roomMaxAt = 0
async function roomMax() {
  if (Date.now() - roomMaxAt < 5000) return roomMaxCache
  try {
    const cfg = await configGet('game_settings')
    const n = Number(cfg && cfg.roomMax)
    roomMaxCache = Number.isFinite(n) && n >= 0 && n <= 99 ? Math.round(n) : DEFAULT_MAX_ROOM
  } catch (e) { roomMaxCache = DEFAULT_MAX_ROOM }
  roomMaxAt = Date.now()
  return roomMaxCache
}

// ---------- 1.8.0：房间列表（供其他会员浏览并申请加入）----------
// 只列「有在线成员」的进行中房间；不暴露 openid，只给房主昵称与进度。
function publicRooms() {
  const now = Date.now()
  const list = []
  for (const [code, room] of rooms) {
    const live = onlineMembers(room)
    if (!live.length) continue
    const host = live.find(m => m.host) || live[0]
    list.push({
      code,
      host: host.name || '房主',
      size: live.length,
      floor: Math.max.apply(null, live.map(m => m.floor || 1)),
      started: !!room.started,
      idleSec: Math.max(0, Math.round((now - room.updatedAt) / 1000))
    })
  }
  list.sort((a, b) => b.size - a.size || a.code.localeCompare(b.code))
  return list
}
function broadcastRooms() {
  if (!wssRef) return
  const payload = JSON.stringify({ t: 'rooms', rooms: publicRooms(), max: roomMaxCache })
  for (const cli of wssRef.clients) {
    if (cli.readyState === 1) { try { cli.send(payload) } catch (e) {} }
  }
}
let wssRef = null

function newCode() {
  for (let tries = 0; tries < 50; tries++) {
    let c = ''
    for (let i = 0; i < CODE_LEN; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
    if (!rooms.has(c)) return c
  }
  return null
}

// 在线成员（断线待归的成员仍占席位，但不出现在成员列表/广播里）
function onlineMembers(room) {
  return Array.from(room.members.values()).filter(m => !m.downAt)
}
function roomPeers(room) {
  return onlineMembers(room).map(m => ({ id: m.id, name: m.name, host: m.host }))
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(obj)) } catch (e) {} }
}

// 房间内已经没有「在线房主」时，把房主交给最早加入的在线成员。
// 1.8.7：断线待归的席位不再占住房主身份 —— 否则 transferHost 会误判「还有房主」而一直不交接，
// 1.8.6 的「换层由房主发令」就会让全队卡死在当前层。原席位仍保留（m.host 清 true），
// 本人回来 join 时原位认领，变成普通成员继续玩。
function transferHost(room) {
  const live = onlineMembers(room)
  if (live.some(m => m.host)) return                  // 有在线房主，不用转
  if (!live.length) return                            // 没人在线，留着席位等人回来
  for (const m of room.members.values()) if (m.host && m.downAt) m.host = false
  const next = live[0]
  next.host = true
  room.hostOpenid = next.conn.openid
  if (room.approved) room.approved.add(next.conn.openid)
  for (const p of live) send(p.conn.ws, { t: 'host', id: next.id })
}

// 离房：reason
//   'left'  主动点「离开房间」/ 被踢 → 彻底移除，不保留席位
//   'drop'  同 openid 的新连接接管 → 彻底移除旧席位（由新连接原位恢复）
//   其他    连接断开（'down'）→ 席位保留 DOWN_KEEP_MS，房主身份与层数一并留着，
//           本人回来 join 时原位认领；期间房间不会因「没人」被销毁。
// peerLeft 带原因，其余玩家据此提示「队友退出了房间」还是「等待重连」。
function leaveRoom(connId, notify, reason) {
  const code = connRoom.get(connId)
  if (!code) return
  const room = rooms.get(code)
  connRoom.delete(connId)
  if (!room) return
  const m = room.members.get(connId)
  if (!m) return
  const final = reason === 'left' || reason === 'drop'
  room.updatedAt = Date.now()
  if (final) room.members.delete(connId)
  else m.downAt = Date.now()            // 断线：只标记，不删席位
  if (notify !== false) {
    for (const p of onlineMembers(room)) {
      send(p.conn.ws, { t: 'peerLeft', id: connId, reason: final ? 'left' : 'down' })
    }
  }
  // 房主彻底离开才移交；断线保留期间不移交，避免本人回来后身份丢失
  if (m.host && final) transferHost(room)
  // 主动退出是明确意图，空房立即回收（不必等「创建满 3s」的竞态保护）；
  // 断线保留席位时 members 不为空，房间不会被删。
  if (!room.members.size && (reason === 'left' || Date.now() - room.createdAt > 3000)) rooms.delete(code)
  broadcastRooms()
}

async function labelOf(openid) {
  try {
    const r = await one('select nick_name, phone from members where openid = $1', [openid])
    if (!r) return '会员'
    return r.nick_name || ('会员' + String(r.phone || '').slice(-4))
  } catch (e) { return '会员' }
}

function attach(server) {
  // noServer 模式：由这里统一接管 upgrade 路由（只认 /ws），
  // 其他路径（如 /test-api/ws 的代理升级）留给宿主的其他 upgrade 监听者，互不干扰。
  // perMessageDeflate 关闭：微信开发者工具对压缩帧的支持有缺陷（握手成功但消息被静默丢弃），
  // 状态包本来就很小，压缩无收益。
  // 1.8.6 的「整层怪物规格」wave 是单帧较大消息（28 只怪 + 障碍），8KB 上限偏紧，
  // 一旦超限 ws 会直接以 1009 关闭连接，表现为「房主一换层就掉线」。放到 32KB 留余量。
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false })
  wssRef = wss
  server.on('upgrade', (req, socket, head) => {
    const p = (req.url || '').split('?')[0]
    if (p === '/ws') {
      wss.handleUpgrade(req, socket, head, client => wss.emit('connection', client, req))
    }
    // 非本模块路径：不处理（宿主的 /test-api/ws 代理监听者负责）
  })

  wss.on('connection', (ws, req) => {
    // 鉴权：?t= 为 game_token（不消费，TTL 内可重连复用）或 game_session
    let auth = null
    try {
      const q = new URL(req.url, 'http://x').searchParams
      const tk = q.get('t') || ''
      auth = verifySession(tk) || verifyToken(tk)
    } catch (e) { auth = null }
    console.log('[coop] conn', (req.url || '').split('?')[0], auth ? ('ok ' + auth.o.slice(0, 8) + '…') : 'AUTH-FAIL')
    if (!auth) { try { ws.close(4001, 'unauthorized') } catch (e) {} return }

    const conn = {
      id: 'c' + (++SEQ) + Math.random().toString(36).slice(2, 6),
      ws,
      openid: auth.o,
      name: '会员',
      room: null,
      pendingCode: '',           // 1.8.0：等待房主批准的房间码
      lastSeen: Date.now(),
      tokens: RATE_BURST
    }
    ws._conn = conn
    send(ws, { t: 'hi', id: conn.id })
    // 1.8.0：进游戏即可看到进行中的房间（先发当前缓存，再补一发读库后的准确 max）
    send(ws, { t: 'rooms', rooms: publicRooms(), max: roomMaxCache })
    roomMax().then(max => {
      if (ws.readyState === 1) send(ws, { t: 'rooms', rooms: publicRooms(), max })
    }).catch(() => {})

    ws.on('pong', () => { conn.lastSeen = Date.now() })
    ws.on('message', raw => {
      conn.lastSeen = Date.now()
      // 限流：令牌桶
      const now = Date.now()
      conn.tokens = Math.min(RATE_BURST, conn.tokens + (now - (conn.lastTick || now)) / 1000 * RATE_REFILL)
      conn.lastTick = now
      if (conn.tokens < 1) return
      conn.tokens -= 1

      let msg = null
      try { msg = JSON.parse(String(raw)) } catch (e) { return }
      if (!msg || typeof msg.t !== 'string') return
      handle(conn, msg)
    })
    ws.on('close', () => leaveRoom(conn.id, true, 'down'))
    ws.on('error', () => leaveRoom(conn.id, true, 'down'))
  })

  // 心跳：15s ping 一次，静默超时踢掉；顺手回收空房
  const hb = setInterval(() => {
    const now = Date.now()
    for (const cli of wss.clients) {
      if (cli.readyState !== 1) continue
      try { cli.ping() } catch (e) {}
    }
    for (const [code, room] of rooms) {
      for (const [cid, m] of room.members) {
        if (m.downAt) {
          // 待归席位过期：彻底移除（房主身份这时才移交给在线队友）
          if (now - m.downAt > DOWN_KEEP_MS) {
            room.members.delete(cid)
            connRoom.delete(cid)
            room.updatedAt = now
            for (const p of onlineMembers(room)) send(p.conn.ws, { t: 'peerLeft', id: cid, reason: 'left' })
            if (m.host) transferHost(room)
          }
        } else if (now - m.conn.lastSeen > PEER_SILENT_MS) {
          leaveRoom(cid, true, 'down')        // 静默超时 → 转「断线待归」，房间不散
        }
      }
      // 1.8.7：房主断线满 HOST_TRANSFER_MS → 把指挥权交给在线队友（原席位保留，回来变普通成员）。
      // 1.8.6 起换层由房主广播层规格，房主掉线若一直不交接，全队会永远卡在当前层。
      const hostM = Array.from(room.members.values()).find(x => x.host && x.downAt)
      if (hostM && now - hostM.downAt > HOST_TRANSFER_MS) transferHost(room)
      // 无在线成员且无未过期待归席位 → 回收；长时间空房也回收
      const live = onlineMembers(room).length
      const pending = Array.from(room.members.values()).filter(m => m.downAt && now - m.downAt <= DOWN_KEEP_MS).length
      if ((!live && !pending) || (now - room.createdAt > 3000 && now - room.updatedAt > ROOM_IDLE_MS && !live)) rooms.delete(code)
    }
  }, 15000)
  if (hb.unref) hb.unref()

  async function handle(conn, msg) {
    switch (msg.t) {
      case 'ping': send(conn.ws, { t: 'pong' }); return
      // ---------- 1.8.0：房间列表 / 一次性许可 ----------
      case 'rooms': send(conn.ws, { t: 'rooms', rooms: publicRooms(), max: await roomMax() }); return
      case 'start': {
        const code = connRoom.get(conn.id)
        const room = code && rooms.get(code)
        if (room) { room.started = true; room.updatedAt = Date.now(); broadcastRooms() }
        return
      }
      // 房主批准 / 拒绝：只有房主能操作，批准后把 openid 写入房间授权表（一次即可，之后重连免审）
      case 'approve':
      case 'reject': {
        const code = connRoom.get(conn.id)
        const room = code && rooms.get(code)
        const me = room && room.members.get(conn.id)
        if (!me || !me.host) { send(conn.ws, { t: 'err', msg: '只有房主能处理加入申请' }); return }
        const target = String(msg.id || '')
        let applicant = null
        for (const cli of wssRef.clients) {
          if (cli._conn && cli._conn.id === target) { applicant = cli._conn; break }
        }
        if (!applicant) return
        if (msg.t === 'reject') {
          send(applicant.ws, { t: 'rejected', code, msg: '房主拒绝了你的加入申请' })
          applicant.pendingCode = ''
          return
        }
        if (!room.approved) room.approved = new Set()
        room.approved.add(applicant.openid)
        send(applicant.ws, { t: 'approved', code })
        return
      }

      case 'create': {
        if (conn.room) leaveRoom(conn.id, false, 'left')
        const code = newCode()
        if (!code) { send(conn.ws, { t: 'err', msg: '房间创建失败，请重试' }); return }
        conn.name = await labelOf(conn.openid)
        const room = {
          code, members: new Map(), createdAt: Date.now(), updatedAt: Date.now(),
          hostOpenid: conn.openid, approved: new Set([conn.openid]), started: false
        }
        rooms.set(code, room)
        room.members.set(conn.id, { id: conn.id, conn, name: conn.name, host: true, floor: 1 })
        connRoom.set(conn.id, code)
        send(conn.ws, { t: 'created', code, id: conn.id })
        broadcastRooms()
        return
      }
      case 'join': {
        const code = String(msg.code || '').toUpperCase().trim()
        const room = rooms.get(code)
        if (!room) { send(conn.ws, { t: 'err', msg: '房间不存在或已解散' }); return }
        if (conn.room === code) return
        conn.name = await labelOf(conn.openid)
        // 同 openid 的既有席位：在线的顶替、断线待归的原位认领（房主身份 + 层数一起恢复）
        let prev = null
        for (const [cid, m] of room.members) {
          if (m.conn && m.conn.openid === conn.openid) { prev = { cid, m }; break }
        }
        // 1.8.0：一次性许可 —— 房主批准过 / 房主本人 / 原位认领，都直接进；
        // 断线重连走 prev，无需再次请求；新会员首次进房必须先申请。
        const granted = room.approved && room.approved.has(conn.openid)
        if (!prev && !granted && room.hostOpenid !== conn.openid) {
          conn.pendingCode = code
          send(conn.ws, { t: 'needApproval', code, host: (Array.from(room.members.values()).find(m => m.host) || {}).name || '房主' })
          const host = onlineMembers(room).find(m => m.host)
          if (host) send(host.conn.ws, { t: 'joinReq', id: conn.id, name: conn.name, code })
          else send(conn.ws, { t: 'err', msg: '房主暂时离线，请稍后再试' })
          return
        }
        if (conn.room) leaveRoom(conn.id, false, 'drop')
        // 容量按占位数算：断线待归的席位仍占位，保证本人回得来；认领不额外占位
        const cap = await roomMax()
        if (!prev && cap > 0 && room.members.size >= cap) { send(conn.ws, { t: 'err', msg: '房间已满（上限 ' + cap + ' 人）' }); return }
        conn.pendingCode = ''
        let wasHost = false, prevFloor = 1
        if (prev) {
          wasHost = !!prev.m.host
          prevFloor = prev.m.floor || 1
          if (!prev.m.downAt) {                     // 在线旧连接（换设备）→ 顶替
            send(prev.m.conn.ws, { t: 'kicked', reason: 'replaced' })
            try { prev.m.conn.ws.close(4002, 'replaced') } catch (e) {}
          }
          room.members.delete(prev.cid)             // 旧席位交给新连接，不留待归
          connRoom.delete(prev.cid)
        }
        const firstFloor = prev ? prevFloor
          : (room.members.size ? Math.max.apply(null, Array.from(room.members.values()).map(m => m.floor || 1)) : 1)
        const hasHost = Array.from(room.members.values()).some(m => m.host)
        const host = prev ? wasHost : !hasHost
        room.members.set(conn.id, { id: conn.id, conn, name: conn.name, host, floor: firstFloor })
        connRoom.set(conn.id, code)
        room.updatedAt = Date.now()
        send(conn.ws, { t: 'joined', code, id: conn.id, members: roomPeers(room), floor: firstFloor, host, resumed: !!prev })
        // host 是「新加入者」的身份（旧代码误传接收者 p.host，会让队友把新人错标成房主）
        for (const p of onlineMembers(room)) if (p.id !== conn.id) send(p.conn.ws, { t: 'peerJoin', id: conn.id, name: conn.name, host })
        broadcastRooms()
        return
      }
      case 'leave': leaveRoom(conn.id, true, 'left'); return
      case 'relay': {
        const code = connRoom.get(conn.id)
        if (!code) { send(conn.ws, { t: 'err', msg: '不在房间中' }); return }
        const room = rooms.get(code)
        const m = room && room.members.get(conn.id)
        if (!m || !room) { leaveRoom(conn.id, false, 'drop'); return }
        const d = msg.d
        if (!d || typeof d !== 'object') return
        if (d.k === 'st' && Number(d.fl) > 0) m.floor = Math.min(1000, Math.floor(Number(d.fl)))   // 房间进度跟踪（新人入房对齐）
        if (d.k === 'st' && m.host && !room.started) { room.started = true; broadcastRooms() }
        const out = JSON.stringify({ t: 'peer', id: conn.id, d })
        for (const p of onlineMembers(room)) {
          if (p.id === conn.id) continue
          if (p.conn.ws && p.conn.ws.readyState === 1) { try { p.conn.ws.send(out) } catch (e) {} }
        }
        return
      }
      default: return
    }
  }
}

function stats() {
  let conns = 0
  for (const room of rooms.values()) conns += onlineMembers(room).length
  return { rooms: rooms.size, players: conns }
}

// ---------- 管理接口（/api/admin/game-rooms，走 requireAdmin） ----------
function roomsInfo() {
  const now = Date.now()
  const list = []
  for (const [code, room] of rooms) {
    const members = []
    for (const m of room.members.values()) {
      members.push({
        id: m.id,
        name: m.name || '会员',
        host: !!m.host,
        floor: m.floor || 1,
        down: !!m.downAt,
        downSec: m.downAt ? Math.max(0, Math.round((now - m.downAt) / 1000)) : 0,
        openid: m.conn && m.conn.openid ? String(m.conn.openid).slice(0, 6) + '…' : ''
      })
    }
    members.sort((a, b) => (b.host ? 1 : 0) - (a.host ? 1 : 0))
    list.push({
      code,
      approved: room.approved ? room.approved.size : 0,
      started: !!room.started,
      size: room.members.size,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      idleMin: Math.max(0, Math.round((now - room.updatedAt) / 60000 * 10) / 10),
      members
    })
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt)
  return list
}

function dissolveRoom(code) {
  const key = String(code || '').toUpperCase().trim()
  const room = rooms.get(key)
  if (!room) return false
  for (const m of room.members.values()) {
    send(m.conn.ws, { t: 'kicked', reason: 'dissolved' })
    try { m.conn.ws.close(4003, 'dissolved') } catch (e) {}
    leaveRoom(m.id, false, 'left')
  }
  rooms.delete(key)
  return true
}

// 后台保存人数上限后调用：立即失效并异步回读一次，让 rooms 广播里的 max 马上反映新值
function refreshRoomMax() {
  roomMaxAt = 0
  roomMax().catch(() => {})
}
module.exports = { attach, stats, roomsInfo, dissolveRoom, refreshRoomMax, _internal: { rooms } }
