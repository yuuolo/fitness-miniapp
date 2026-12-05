// 双人实时合作（M-C1）：连接层 —— 引擎与服务器 WebSocket 房间中继之间的桥
//
// 职责：建链（game_token / game_session 鉴权）、建房/加入、心跳、断线重连、收发包。
// 游戏语义（状态广播 10Hz、技能/击杀/层进度事件）由 engine 通过 hooks 处理，本模块不碰游戏状态。
//
// 服务器协议见 deploy/server/lib/coop-ws.js 顶部注释。
const HB_MS = 15000          // 心跳间隔（服务器 1.8.7 起要 120s 静默才判离线，容忍连丢 8 次）
const RETRY_MAX = 12         // 被动断线自动重连次数（1.2s~8s 退避约 70s；之后切回前台由 coopResume 再试）
const RETRY_CAP_MS = 8000

function createCoop ({ request, wsBase, getSession, hooks }) {
  const H = hooks || {}
  let sk = null               // SocketTask（小程序）| WebSocket（H5）
  let closedByUs = false
  let retries = 0
  let hbTimer = null
  let myId = ''
  let room = ''               // 房间码（重连后凭它重新 join）
  let wantJoin = null         // { mode:'create'|'join', code }
  let active = false

  function wsUrl () {
    return String(wsBase || '').replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws'
  }

  async function token () {
    const s = getSession && getSession()
    if (s && s !== 'native-login') return s        // H5：直接用 game_session
    const r = await request({ action: 'gameTokenMint', data: {} })
    return r && r.token
  }

  function stopHb () { if (hbTimer) { clearInterval(hbTimer); hbTimer = null } }
  function startHb () {
    stopHb()
    hbTimer = setInterval(() => { send({ t: 'ping' }) }, HB_MS)
    if (hbTimer.unref) hbTimer.unref()
  }

  function send (obj) {
    if (!sk) return
    const str = JSON.stringify(obj)
    try {
      // 双契约：wx SocketTask.send 必须传 {data}（真机上传字符串会静默 fail，
      // 消息发不出去也不抛异常——真机「连接超时」的根因）；浏览器 WebSocket 才收裸字符串。
      if (typeof sk.onOpen === 'function') {
        sk.send({ data: str, fail: e => console.warn('[coop] send fail', e && e.errMsg) })
      } else if (sk.readyState === 1) {
        sk.send(str)
      }
    } catch (e) { /* 未就绪丢弃，状态包下一帧会再发 */ }
  }

  // 建房/入房不必等 hi：服务端 create/join 只用 connection 时分配的 conn.id，
  // hi 只是把它回传给客户端；created/joined 回包里同样带 id。
  // 高并发下 hi 帧可能与 101 握手合并后被中间代理吞掉，只等 hi 会让部分人永远卡在「连接超时」。
  // onOpen 先发一次，hi 到达时若还没发再补一次；用后即清保证不会重复建房。
  function flushWantJoin () {
    if (!wantJoin) return
    const w = wantJoin; wantJoin = null
    send(w.mode === 'create' ? { t: 'create' } : { t: 'join', code: w.code })
  }

  function onMsg (raw) {
    let m = null
    try { m = typeof raw === 'string' ? JSON.parse(raw) : JSON.parse(raw.data) } catch (e) { return }
    if (!m || !m.t) return
    switch (m.t) {
      case 'hi': myId = m.id; flushWantJoin(); break
      case 'created': myId = m.id || myId; room = m.code; active = true; retries = 0; H.onCreated && H.onCreated(m.code, m.id); break
      case 'joined': myId = m.id || myId; room = m.code; active = true; retries = 0; H.onJoined && H.onJoined(m); break
      case 'peerJoin': H.onPeerJoin && H.onPeerJoin(m); break
      case 'peerLeft': H.onPeerLeft && H.onPeerLeft(m); break
      case 'host': H.onHost && H.onHost(m); break
      case 'peer': H.onPeer && H.onPeer(m.id, m.d); break
      // ---------- 1.8.0：房间列表 / 一次性许可 ----------
      case 'rooms': H.onRooms && H.onRooms(m.rooms || [], m.max); break
      case 'needApproval': H.onNeedApproval && H.onNeedApproval(m.code, m.host); break
      case 'joinReq': H.onJoinReq && H.onJoinReq(m.id, m.name, m.code); break
      case 'approved':
        // 房主批准过一次后服务端记住 openid：这里自动补发 join，玩家无需再点；
        // 之后断线重连由服务端授权表 / prev 席位直接放行，永不重复申请。
        H.onApproved && H.onApproved(m.code)
        send({ t: 'join', code: m.code })
        break
      case 'rejected': H.onRejected && H.onRejected(m.msg || '房主拒绝了你的加入申请'); break
      case 'kicked':
        active = false
        if (m.reason === 'replaced') H.onDown && H.onDown('已在其他设备进入该房间')
        else if (m.reason === 'dissolved') H.onDown && H.onDown('房间已被管理员解散')
        break
      case 'err':
        // 重连期间的 err（如「房间不存在或已解散」）：房间已失效，重试无意义 → 放弃重连
        if (!active && room) { room = ''; retries = RETRY_MAX }
        H.onErr && H.onErr(m.msg || '房间服务异常')
        break
      case 'pong': break
      default: break
    }
  }

  // 只关链、不发 leave：服务端把连接关闭视为断线，会保留席位供本人回来重进
  function closeSocket () {
    const t = sk
    sk = null
    if (!t) return
    try {
      if (t.close) { if (typeof t.onOpen === 'function') t.close({ code: 1000 }); else t.close() }
    } catch (e) {}
  }

  function openSocket () {
    return new Promise(async (resolve, reject) => {
      let t = ''
      try { t = await token() } catch (e) { console.warn('[coop] token 失败', e.message); return reject(new Error('连接凭证获取失败：' + e.message)) }
      const url = wsUrl() + '?t=' + encodeURIComponent(t)
      console.log('[coop] 连接', url.replace(/t=[^&]+/, 't=***'))
      try {
        if (typeof wx !== 'undefined' && wx.connectSocket) {
          const sock = wx.connectSocket({ url })
          sk = sock
          sock.onOpen(() => { resolve(); flushWantJoin() })
          sock.onMessage(onMsg)
          // 只处理「当前仍在使用」的 socket：重进/离开时换链，旧链的延迟 close/error 不该触发重连
          sock.onClose(e => { if (sk !== sock) return; console.log('[coop] socket close', e && e.code); onDown(e) })
          sock.onError(e => { if (sk !== sock) return; console.log('[coop] socket error', e && (e.errMsg || e.message)); onDown(e) })
        } else if (typeof WebSocket !== 'undefined') {
          const sock = new WebSocket(url)
          sk = sock
          sock.onopen = () => { resolve(); flushWantJoin() }
          sock.onmessage = onMsg
          sock.onclose = () => { if (sk !== sock) return; onDown() }
          sock.onerror = () => { if (sk !== sock) return; onDown() }
        } else return reject(new Error('当前环境不支持 WebSocket'))
      } catch (e) { console.warn('[coop] connectSocket 抛错', e.message); return reject(new Error('连接失败：' + e.message)) }
      setTimeout(() => reject(new Error('连接超时')), 8000)
    })
  }

  function onDown () {
    stopHb()
    if (closedByUs) return
    H.onDown && H.onDown('')     // 空串 = 静默断线（引擎提示轻一点）
    if (!room || retries >= RETRY_MAX) {
      if (active) {              // 重试耗尽才标记失活；期间 UI 显示「重连中」
        active = false
        H.onErr && H.onErr('连接已断开 · 点「回到房间」重新进入')
      }
      return
    }
    retries++
    setTimeout(async () => {
      try { await openSocket() ; send({ t: 'join', code: room }) } catch (e) { H.onErr && H.onErr(e.message) }
    }, Math.min(1200 * retries, RETRY_CAP_MS))
  }

  return {
    // 1.8.1：首页「观察者」连接 —— 只连链收 rooms 列表，不建房、不入房。
    // 服务端连接建立即推 rooms，房间增减时主动广播；本连接不占房间席位，
    // 也不参与状态/击杀中继。供「炼体者首页」进游戏前浏览进行中的房间。
    async observe () {
      closedByUs = false
      retries = 0
      active = false
      myId = ''
      room = ''
      wantJoin = null        // 关键：不发 create / join，否则首页会凭空建出一个空房
      await openSocket()
      startHb()              // 保活：避免反向代理 idle 超时把观察者连接掐掉
    },

    // mode: 'create' | 'join'；join 时带 code
    async begin (mode, code) {
      closedByUs = false
      retries = 0
      active = false
      myId = ''
      wantJoin = { mode, code: String(code || '').toUpperCase().trim() }
      await openSocket()
      startHb()
      // hi 到达后会自动发 create/join（onMsg 里处理）；8s 保险：没等到 hi 提示
      setTimeout(() => { if (!myId) H.onErr && H.onErr('连接超时，请重试') }, 8500)
    },
    // 手动重进上次房间：重置退避计数、静默换链后重新 join（不发 leave，服务端会保留/认领席位）
    async rejoin (code) {
      const c = String(code || '').toUpperCase().trim()
      if (!c) return false
      closedByUs = true
      stopHb()
      closeSocket()
      closedByUs = false
      room = c
      wantJoin = { mode: 'join', code: c }
      myId = ''
      active = false
      retries = 0
      await openSocket()
      startHb()
      setTimeout(() => { if (!myId) H.onErr && H.onErr('连接超时，请重试') }, 8500)
      return true
    },
    relay (d) { send({ t: 'relay', d }) },
    // ---------- 1.8.0 ----------
    listRooms () { send({ t: 'rooms' }) },                  // 主动刷新进行中的房间列表
    requestJoin (code) { send({ t: 'join', code: String(code || '').toUpperCase().trim() }) },
    approve (id) { send({ t: 'approve', id }) },             // 房主批准（一次即可）
    reject (id) { send({ t: 'reject', id }) },
    markStarted () { send({ t: 'start' }) },                 // 标记本房已开局，供房间列表展示
    leave () {
      closedByUs = true
      send({ t: 'leave' })
      stopHb()
      room = ''; active = false; myId = ''
      closeSocket()
      H.onDown && H.onDown('left')
    },
    // 页面卸载：静默断链（不发 leave），房间与席位保留，下次进来可「回到房间」
    drop () {
      closedByUs = true
      stopHb()
      closeSocket()
    },
    isActive: () => active,
    myId: () => myId,
    room: () => room
  }
}

module.exports = { createCoop }
