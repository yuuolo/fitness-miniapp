// 炼体宗 · 山门（可走动场景 + 在线同屏 + 抱拳打气 + 预设修仙气泡 + 实时邀约擂台切磋）
const api = require('../../../utils/api')
const { createHubClient } = require('../../../utils/xiu-ws')
const { loadCanvasImage, loadJsonCached } = require('../../../utils/xiu-assets')
const { loadPack } = require('../../trib/fighter')
const { createScene } = require('./scene')

const HINT_KEY = 'xiuSmHint'
const SM_AUDIO_V = 2

function slim (meta, keep) {
  const m = JSON.parse(JSON.stringify(meta))
  Object.keys(m.bodies || {}).forEach(b => {
    const outs = m.bodies[b].outfits || {}
    Object.keys(outs).forEach(k => {
      const a = {}
      keep.forEach(n => { if (outs[k].anims[n]) a[n] = outs[k].anims[n] })
      outs[k].anims = a
    })
  })
  return m
}

function lookKey (look) {
  const l = look || {}
  const w = l.weapon || {}
  return [l.body || 'm', l.q || 0, l.hair || '', w.type || '', w.q || 0].join('|')
}

Page({
  data: {
    ready: false,
    err: '',
    loadPct: 0,
    loadText: '山门云雾散开中…',
    near: null,           // 靠近的同门 / NPC / 门口
    sheet: null,          // 打开的面板（npc / spot / peer / peers）
    hint: false,
    bgmOn: false,
    info: {},
    // 在线与同门互动
    wsOnline: false,
    onlineCount: 1,       // 山门在线真人（含自己）
    peerList: [],         // 同门名单（在线真人在前，巡游分身在后）
    phrases: [],          // 服务端下发预设修仙短语
    showBubbles: false,
    greetLeft: 3,
    greetReward: 5,
    incomingSpar: null,   // 收到的实时切磋邀请：{ sparId, from, leftSec }
    waitingSpar: null     // 发出的实时切磋邀请：{ sparId, toPid, toName }
  },

  onLoad (q) {
    this.from = q && q.from === 'map' ? 'gate' : 'cave'
    this.badges = {}
    this.map = null
    this._peerMap = {}
    this._packCache = {}
    this._myPid = ''
    let seen = false
    try { seen = !!wx.getStorageSync(HINT_KEY) } catch (e) {}
    if (!seen) this.setData({ hint: true })
  },

  onReady () {
    this.init()
  },

  onShow () {
    if (this._shown) {
      if (this.scene) this.scene.start()
      this.loadMap(true)
      this.connectHub()
      if (this._bgmWasPlaying && this.soundOn()) this.playBgm()
      else this.syncStep()
    }
    this._shown = true
  },

  onHide () {
    if (this.scene) { this.scene.setJoy(null); this.scene.stop() }
    this._touch = null
    this._moving = false
    this._bgmWasPlaying = !!this._bgmPlaying
    this.pauseAudio()
    this.disconnectHub()
  },

  onUnload () {
    this._dead = true
    if (this.scene) this.scene.stop()
    this.scene = null
    this.destroyAudio()
    this.disconnectHub()
  },

  // ---------- 加载 ----------
  init () {
    wx.createSelectorQuery().select('#scene').fields({ node: true, size: true }).exec(res => {
      const hit = res && res[0]
      if (!hit || !hit.node) { this.setData({ err: '画面没准备好，退出再进来试试' }); return }
      const canvas = hit.node
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      const dpr = info.pixelRatio || 2
      canvas.width = Math.round(hit.width * dpr)
      canvas.height = Math.round(hit.height * dpr)
      const ctx = canvas.getContext('2d')
      this.canvas = canvas
      this.setData({ err: '', loadPct: 12, loadText: '正在读取山门舆图…' })
      Promise.all([this.loadMap(false), this.getJson('/xiu/map/shanmen.json', d => !!d.walk), this.getJson('/xiu/char/meta.json', d => !!d.bodies)]).then(([map, layout, meta]) => {
        if (this._dead) return
        if (!map) return
        if (!layout) { this.setData({ err: '山门的图没加载出来，点此重试' }); return }
        this.layout = layout
        this._peerMeta = meta ? slim(meta, ['idle', 'run']) : null
        const nm = meta ? slim(meta, ['idle', 'breathe']) : null
        const base = api.base()
        const io = { image: (url, opts) => this.oneImage(canvas, url, opts) }
        this._io = io

        let doneSteps = 0
        const totalSteps = 1 + (meta ? 3 : 0)
        const tick = txt => {
          if (this._dead || this.data.ready) return
          doneSteps++
          const pct = Math.min(96, 25 + Math.round((doneSteps / Math.max(1, totalSteps)) * 70))
          this.setData({ loadPct: pct, loadText: txt || '正在加载山门画卷…' })
        }
        this.setData({ loadPct: 28, loadText: '正在绘制山门画卷…' })

        // 第一级只等山门背景与玩家自己（秒进山门），NPC 与在线同门在后台限并发热挂载
        const jobs = [
          this.oneImage(canvas, base + layout.img + '?v=' + (layout.v || 1), { priority: 1 }).then(img => { tick('正在凝练本尊法相…'); return img })
        ]
        if (meta) {
          jobs.push(loadPack(this._peerMeta, Object.assign({ body: 'm' }, map.look), base, io, {
            onlyAnims: ['idle', 'run'],
            coreAnims: ['idle', 'run'],
            priority: 1,
            onStep: () => tick('正在凝练本尊法相…')
          }).catch(() => null))
        }
        return Promise.all(jobs).then(([bg, player]) => {
          if (this._dead) return
          if (!bg) { this.setData({ err: '网络较慢，山门画卷未加载出来，点此重试' }); return }
          if (player && map.look) this._packCache[lookKey(map.look)] = player
          const sp = (layout.spawn && layout.spawn[this.from]) || [layout.w / 2, layout.h / 2, 0]
          this.scene = createScene({
            canvas, ctx, dpr, width: hit.width, height: hit.height, layout, bg,
            rigs: { player, npcs: {} },
            spawn: sp,
            badges: this.badges,
            joyView: () => this._joyView || null,
            onNear: n => this.setData({
              near: n ? {
                kind: n.kind, key: n.key, name: n.name,
                online: !!n.online, realmName: n.realmName || '', schoolName: n.schoolName || '', trainedToday: !!n.trainedToday
              } : null
            }),
            onMove: mv => this.setMoving(mv),
            onPos: pos => this.emitPos(pos),
            onArrive: tg => this.open(tg)
          })
          this.scene.start()
          this.setData({ ready: true, loadPct: 100 })
          // 静态 NPC 走优先级 2 后台加载并热挂载进场景
          if (nm) {
            ;(layout.npcs || []).forEach(n => {
              loadPack(nm, n.look, base, io, {
                onlyAnims: ['idle', 'breathe'],
                coreAnims: ['idle'],
                priority: 2
              }).then(pk => {
                if (!this._dead && pk && this.scene) this.scene.setNpcRig(n.key, pk)
              }).catch(() => {})
            })
          }
          this.playBgm()
          this.connectHub()
        })
      }).catch(e => { if (!this._dead) this.setData({ err: (e && e.message) || '山门没加载出来，点此重试' }) })
    })
  },

  // ---------- 在线同屏枢纽（WS + 巡游分身补位） ----------
  connectHub () {
    if (this._dead || !this.scene) return
    this.disconnectHub()
    api.call('xiuHubTicket', {}, { silent: true }).then(r => {
      if (this._dead || !this.scene || !r) return
      this._myPid = (r.me && r.me.pid) || ''
      this.setData({
        phrases: r.phrases || [],
        greetLeft: r.greetLeft !== undefined ? r.greetLeft : 3,
        greetReward: r.greetReward || 5
      })
      // 先落位在线真人 + 巡游分身
      this._peerMap = {}
      ;(r.online || []).forEach(p => this.addOrUpdatePeer(Object.assign({}, p, { online: true })))
      ;(r.phantoms || []).forEach(p => this.addOrUpdatePeer(Object.assign({}, p, { online: false })))
      this.refreshPeerList()

      if (r.token && r.wsPath) {
        const url = api.wsBase() + r.wsPath + '?token=' + encodeURIComponent(r.token) + '&ch=shanmen'
        this._hub = createHubClient(url, {
          onOpen: () => {
            if (this._dead) return
            this.setData({ wsOnline: true })
            if (this.scene) {
              const p = this.scene.pos()
              this._hub.send({ t: 'move', x: Math.round(p.x), y: Math.round(p.y), dir: p.dir, moving: false })
            }
          },
          onClose: () => {
            if (!this._dead) this.setData({ wsOnline: false })
          },
          onMessage: msg => this.onHubMsg(msg)
        })
      }
    }, () => {})
  },

  disconnectHub () {
    clearInterval(this._invTimer)
    this._invTimer = null
    if (this._hub) { this._hub.close(); this._hub = null }
    if (!this._dead) this.setData({ wsOnline: false, incomingSpar: null, waitingSpar: null })
  },

  addOrUpdatePeer (p) {
    if (!p || !p.pid || p.pid === this._myPid) return
    this._peerMap[p.pid] = Object.assign({}, this._peerMap[p.pid] || {}, p)
    if (this.scene) this.scene.upsertPeer(this._peerMap[p.pid])
    this.ensurePeerRig(p.pid, p.look)
  },

  ensurePeerRig (pid, look) {
    if (!this._peerMeta || !this._io || !this.scene) return
    const key = lookKey(look)
    if (this._packCache[key]) {
      this.scene.setPeerRig(pid, this._packCache[key])
      return
    }
    if (!this._packInflight) this._packInflight = {}
    if (!this._packInflight[key]) {
      // 同门外观走优先级 3 排队加载，不抢主场景；失败时清理 _packInflight 以便后续自动恢复重试
      this._packInflight[key] = loadPack(this._peerMeta, Object.assign({ body: 'm' }, look), api.base(), this._io, {
        onlyAnims: ['idle', 'run'],
        coreAnims: ['idle', 'run'],
        priority: 3
      }).then(pk => {
        delete this._packInflight[key]
        if (pk) this._packCache[key] = pk
        return pk
      }).catch(() => {
        delete this._packInflight[key]
        return null
      })
    }
    this._packInflight[key].then(pk => {
      if (this._dead || !pk || !this.scene) return
      Object.keys(this._peerMap).forEach(pId => {
        const peer = this._peerMap[pId]
        if (peer && lookKey(peer.look) === key) {
          this.scene.setPeerRig(pId, pk)
        }
      })
    })
  },

  retryInit () {
    if (this.data.ready) return
    this.init()
  },

  refreshPeerList () {
    const arr = Object.keys(this._peerMap).map(k => this._peerMap[k])
    arr.sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || (b.trainedToday ? 1 : 0) - (a.trainedToday ? 1 : 0))
    const onlineReal = arr.filter(x => x.online).length + 1
    this.setData({
      peerList: arr.map(x => ({
        pid: x.pid, name: x.name, realmName: x.realmName || '', schoolName: x.schoolName || '',
        online: !!x.online, trainedToday: !!x.trainedToday
      })),
      onlineCount: onlineReal
    })
  },

  emitPos (pos) {
    if (this._hub && this._hub.isOpen()) {
      this._hub.send({ t: 'move', x: pos.x, y: pos.y, dir: pos.dir, moving: !!pos.moving })
    }
  },

  onHubMsg (msg) {
    if (!msg || this._dead) return
    const t = msg.t
    if (t === 'welcome') {
      ;(msg.online || []).forEach(p => this.addOrUpdatePeer(Object.assign({}, p, { online: true })))
      this.refreshPeerList()
    } else if (t === 'join' && msg.peer) {
      this.addOrUpdatePeer(Object.assign({}, msg.peer, { online: true }))
      this.refreshPeerList()
    } else if (t === 'leave' && msg.pid) {
      const cur = this._peerMap[msg.pid]
      if (cur) {
        // 离线后改为巡游分身或移出
        delete this._peerMap[msg.pid]
        if (this.scene) this.scene.removePeer(msg.pid)
        this.refreshPeerList()
      }
    } else if (t === 'move' && msg.pid) {
      if (this.scene) this.scene.updatePeerPos(msg.pid, msg.x, msg.y, msg.dir, msg.moving)
    } else if (t === 'bubble') {
      const target = msg.pid === this._myPid ? 'self' : msg.pid
      if (this.scene) this.scene.showBubble(target, msg.text, false)
    } else if (t === 'greet') {
      const f = msg.fromPid === this._myPid ? 'self' : msg.fromPid
      const tg = msg.targetPid === this._myPid ? 'self' : msg.targetPid
      if (this.scene) {
        this.scene.showGreetFx(f)
        this.scene.showGreetFx(tg)
        this.scene.showBubble(f, '向 ' + (msg.targetName || '同门') + ' 抱拳致敬！', true)
      }
      if (msg.targetPid === this._myPid && msg.fromPid !== this._myPid) {
        wx.showToast({ title: msg.fromName + ' 向你抱拳打气！', icon: 'none' })
      }
    } else if (t === 'spar_sent') {
      this.setData({ waitingSpar: { sparId: msg.sparId, toPid: msg.toPid, toName: msg.toName }, sheet: null })
    } else if (t === 'spar_invited' && msg.from) {
      this.showIncomingSpar(msg.sparId, msg.from, msg.ttlSec || 25)
    } else if (t === 'spar_declined') {
      this.setData({ waitingSpar: null })
      wx.showToast({ title: (msg.byName || '对方') + ' 正在调息，改日再切磋', icon: 'none' })
    } else if (t === 'spar_timeout') {
      this.setData({ waitingSpar: null })
      wx.showToast({ title: '对方暂无回应，可直接切磋分身', icon: 'none' })
    } else if (t === 'spar_cancelled') {
      if (this.data.incomingSpar && this.data.incomingSpar.sparId === msg.sparId) {
        clearInterval(this._invTimer)
        this.setData({ incomingSpar: null })
      }
    } else if (t === 'spar_err') {
      this.setData({ waitingSpar: null })
      if (msg.msg) wx.showToast({ title: msg.msg, icon: 'none' })
    } else if (t === 'spar_go' && msg.sparId && msg.oppPid) {
      clearInterval(this._invTimer)
      this.setData({ waitingSpar: null, incomingSpar: null, sheet: null })
      wx.navigateTo({
        url: '/pages/trib/trib?mode=spar&sparId=' + encodeURIComponent(msg.sparId) + '&target=' + encodeURIComponent(msg.oppPid)
      })
    }
  },

  showIncomingSpar (sparId, from, ttlSec) {
    clearInterval(this._invTimer)
    let left = ttlSec || 25
    this.setData({ incomingSpar: { sparId, from, leftSec: left } })
    this._invTimer = setInterval(() => {
      left--
      if (left <= 0 || this._dead) {
        clearInterval(this._invTimer)
        this._invTimer = null
        if (!this._dead) this.setData({ incomingSpar: null })
      } else {
        this.setData({ 'incomingSpar.leftSec': left })
      }
    }, 1000)
  },

  // ---------- 轻社交操作：气泡 / 抱拳 / 切磋 / 寻人 ----------
  toggleBubbles () {
    this.tapSound()
    this.setData({ showBubbles: !this.data.showBubbles })
  },
  sendBubble (e) {
    const idx = Number(e.currentTarget.dataset.i)
    const text = (this.data.phrases || [])[idx]
    if (!text) return
    this.tapSound()
    this.setData({ showBubbles: false })
    if (this._hub && this._hub.isOpen()) {
      this._hub.send({ t: 'bubble', i: idx })
    } else if (this.scene) {
      this.scene.showBubble('self', text, false)
    }
  },
  openPeerList () {
    this.tapSound()
    this.setData({ showBubbles: false, sheet: { kind: 'peers' } })
    this.syncStep()
  },
  walkToDisciple (e) {
    const pid = e.currentTarget.dataset.pid
    if (!pid || !this.scene) return
    this.tapSound()
    this.setData({ sheet: null })
    this.syncStep()
    this.scene.walkToPeer(pid)
  },
  tapGreetPeer () {
    const sh = this.data.sheet
    const targetPid = (sh && sh.kind === 'peer' && sh.pid) || (this.data.near && this.data.near.kind === 'peer' && this.data.near.key)
    if (!targetPid) return
    this.tapSound()
    api.call('xiuHubGreet', { targetPid }, { silent: true }).then(r => {
      if (this._dead || !r) return
      this.setData({ greetLeft: r.greetLeft !== undefined ? r.greetLeft : this.data.greetLeft })
      if (this.scene && (!this._hub || !this._hub.isOpen())) {
        this.scene.showGreetFx('self')
        this.scene.showGreetFx(targetPid)
        this.scene.showBubble('self', '向 ' + (r.targetName || '同门') + ' 抱拳致敬！', true)
      }
      wx.showToast({ title: r.note || '抱拳致敬成功', icon: 'none' })
    }, err => {
      wx.showToast({ title: (err && err.message) || '抱拳失败', icon: 'none' })
    })
  },
  tapSparPeer () {
    const sh = this.data.sheet
    const pid = (sh && sh.kind === 'peer' && sh.pid) || (this.data.near && this.data.near.kind === 'peer' && this.data.near.key)
    if (!pid) return
    const p = this._peerMap[pid]
    this.tapSound()
    // 在线真人且 WS 连通 → 发实时切磋邀约；巡游分身 → 直接开打分身切磋
    if (p && p.online && this._hub && this._hub.isOpen()) {
      this._hub.send({ t: 'spar_invite', targetPid: pid })
      return
    }
    this.setData({ sheet: null })
    wx.navigateTo({ url: '/pages/trib/trib?mode=spar&target=' + encodeURIComponent(pid) })
  },
  tapCancelSpar () {
    const w = this.data.waitingSpar
    if (!w) return
    this.tapSound()
    if (this._hub && this._hub.isOpen()) this._hub.send({ t: 'spar_cancel', sparId: w.sparId })
    this.setData({ waitingSpar: null })
  },
  tapAcceptSpar () {
    const inv = this.data.incomingSpar
    if (!inv) return
    this.tapSound()
    clearInterval(this._invTimer)
    if (this._hub && this._hub.isOpen()) this._hub.send({ t: 'spar_reply', sparId: inv.sparId, accept: true })
    this.setData({ incomingSpar: null })
  },
  tapDeclineSpar () {
    const inv = this.data.incomingSpar
    if (!inv) return
    this.tapSound()
    clearInterval(this._invTimer)
    if (this._hub && this._hub.isOpen()) this._hub.send({ t: 'spar_reply', sparId: inv.sparId, accept: false })
    this.setData({ incomingSpar: null })
  },

  loadMap (silent) {
    return api.call('xiuMap', {}, { silent: true }).then(r => {
      this.map = r
      const regions = r.regions || []
      const sm = regions.find(g => g.key === 'shanmen') || {}
      const tr = regions.find(g => g.kind === 'trib') || {}
      const events = []
      regions.forEach(g => (g.events || []).forEach(e => events.push(Object.assign({ regionName: g.name, regionOpen: g.open }, e))))
      const playable = events.filter(e => e.playable && e.regionOpen).length
      Object.keys(this.badges).forEach(k => delete this.badges[k])
      if (sm.duelNews) this.badges.doufa = sm.duelNews
      if (playable) this.badges.gaoshi = playable
      if (tr.trib && tr.trib.xpReady) this.badges.wentian = '!'
      if (r.tasksUnclaimed) this.badges.dadian = r.tasksUnclaimed
      this.setData({
        info: {
          realmName: r.realmName || '', title: r.title || '', karma: r.karma || 0,
          qiyuLeft: r.qiyuLeft || 0, mijingLeft: r.mijingLeft || 0,
          duelNews: sm.duelNews || 0, trib: tr.trib || null, events, playable, tasks: r.tasksUnclaimed || 0
        }
      })
      return r
    }, err => {
      if (!silent) this.setData({ err: (err && err.message) || '山门没加载出来' })
      return null
    })
  },

  getJson (path, ok) {
    return loadJsonCached(api.base(), path, ok)
  },
  oneImage (canvas, url, opts) {
    return loadCanvasImage(canvas, url, opts)
  },

  // ---------- 操作：单指拖动是摇杆，轻点是走过去 ----------
  onTouchStart (e) {
    if (!this.scene || this.data.sheet) return
    if (this.data.showBubbles) this.setData({ showBubbles: false })
    const t = e.touches[0]
    this._touch = { x: t.clientX, y: t.clientY, at: Date.now(), joy: false }
  },
  onTouchMove (e) {
    const T = this._touch
    if (!T || !this.scene) return
    const t = e.touches[0]
    const dx = t.clientX - T.x
    const dy = t.clientY - T.y
    const d = Math.hypot(dx, dy)
    if (!T.joy && d > 10) { T.joy = true; this.dropHint() }
    if (!T.joy) return
    const R = 38
    const k = Math.min(1, d / R)
    this._joyView = { ox: T.x, oy: T.y, kx: T.x + (d ? dx / d : 0) * R * k, ky: T.y + (d ? dy / d : 0) * R * k }
    this.scene.setJoy(d > 4 ? { x: dx / d, y: dy / d, m: Math.max(0.45, k) } : null)
  },
  onTouchEnd () {
    const T = this._touch
    this._touch = null
    this._joyView = null
    if (!this.scene) return
    this.scene.setJoy(null)
    if (T && !T.joy && Date.now() - T.at < 500) { this.scene.tap(T.x, T.y); this.dropHint() }
  },
  dropHint () {
    if (!this.data.hint) return
    this.setData({ hint: false })
    try { wx.setStorageSync(HINT_KEY, 1) } catch (e) {}
  },

  // ---------- 面板 ----------
  tapNear () {
    const n = this.scene && this.scene.near()
    if (n) this.open(n)
  },
  open (tg) {
    if (!tg || this._dead) return
    this.tapSound()
    const info = this.data.info || {}
    if (tg.kind === 'peer') {
      const p = this._peerMap[tg.key] || tg.ref || {}
      this.setData({
        showBubbles: false,
        sheet: {
          kind: 'peer',
          pid: p.pid || tg.key,
          name: p.name || tg.name || '同门',
          realmName: p.realmName || '',
          schoolName: p.schoolName || '',
          title: p.title || '',
          online: !!p.online,
          trainedToday: !!p.trainedToday
        }
      })
      this.syncStep()
      return
    }
    if (tg.kind === 'npc') {
      const n = (this.layout.npcs || []).find(x => x.key === tg.key) || {}
      let line = ''
      if (n.key === 'zhishi' && info.playable) line = '告示栏上新贴了 ' + info.playable + ' 条传闻，出门前去看看吧。'
      else if (n.key === 'shijie' && info.duelNews) line = '有同门在斗法台上找过你（' + info.duelNews + ' 回），去看看战报吧。'
      else {
        const ls = n.lines || ['……']
        this._lineI = ((this._lineI || 0) + 1 + Math.floor(Math.random() * ls.length)) % ls.length
        line = ls[this._lineI]
      }
      this.setData({ sheet: { kind: 'npc', name: n.name, line } })
      this.syncStep()
      return
    }
    const sp = tg.ref || (this.layout.spots || []).find(x => x.key === tg.key)
    if (!sp) return
    this.setData({ sheet: { kind: 'spot', key: sp.key, go: sp.go, name: sp.name, sub: sp.sub || '', desc: sp.desc || '' } })
    this.syncStep()
  },
  closeSheet () { this.setData({ sheet: null }); this.syncStep() },
  noop () {},

  go () {
    const sh = this.data.sheet
    if (!sh) return
    const g = sh.go
    this.tapSound()
    this.setData({ sheet: null })
    const pages = getCurrentPages()
    const prev = pages.length > 1 ? pages[pages.length - 2].route : ''
    if (g === 'trib') wx.navigateTo({ url: '/pages/trib/trib' })
    else if (g === 'spells') wx.navigateTo({ url: '/pages/spells/spells' })
    else if (g === 'bag') wx.navigateTo({ url: '/pages/bag/bag' })
    else if (g === 'duel') wx.navigateTo({ url: '/pages/duel/duel' })
    else if (g === 'home') {
      if (prev === 'pages/xiu/xiu') wx.navigateBack()
      else wx.switchTab({ url: '/pages/xiu/xiu' })
    } else if (g === 'map') {
      if (prev === 'pages/xiu/map/map') wx.navigateBack()
      else wx.navigateTo({ url: '/pages/xiu/map/map' })
    }
  },
  goZhen () { this.tapSound(); this.setData({ sheet: null }); wx.navigateTo({ url: '/pages/xiu/school/school?s=zhen' }) },
  goGongfa () { this.tapSound(); this.setData({ sheet: null }); wx.navigateTo({ url: '/pages/xiu/gongfa/gongfa' }) },
  goLegacy () { this.tapSound(); this.setData({ sheet: null }); wx.navigateTo({ url: '/pages/xiu/legacy/legacy' }) },
  goTasks () { this.tapSound(); this.setData({ sheet: null }); wx.navigateTo({ url: '/pages/xiu/tasks/tasks' }) },
  goQiyu (e) {
    const k = e.currentTarget.dataset.k
    const ev = ((this.data.info && this.data.info.events) || []).find(x => x.key === k)
    if (!ev) return
    if (!ev.regionOpen) { wx.showToast({ title: '那里还去不了', icon: 'none' }); return }
    if (!ev.playable) { wx.showToast({ title: ev.hint || '今天的奇遇用完了，明天再来', icon: 'none' }); return }
    this.tapSound()
    this.setData({ sheet: null })
    wx.navigateTo({ url: '/pages/xiu/qiyu/qiyu?key=' + encodeURIComponent(k) })
  },

  // ---------- 声音 ----------
  soundOn () {
    let on = true
    try { on = wx.getStorageSync('xiuSound') !== 'off' } catch (e) {}
    return on
  },
  playBgm () {
    if (this._dead || !this.soundOn()) { this._bgmPlaying = false; this.setData({ bgmOn: false }); this.syncStep(); return }
    try { wx.setInnerAudioOption && wx.setInnerAudioOption({ obeyMuteSwitch: true, mixWithOther: true }) } catch (e) {}
    if (!this._bgm) {
      try {
        const a = wx.createInnerAudioContext()
        a.src = api.base() + '/xiu/audio/bgm_shanmen.mp3?v=' + SM_AUDIO_V
        a.loop = false
        a.volume = 0.36
        a.onEnded(() => { this._bgmPlaying = false; if (!this._dead) this.setData({ bgmOn: false }); this.syncStep() })
        a.onStop(() => { this._bgmPlaying = false; if (!this._dead) this.setData({ bgmOn: false }); this.syncStep() })
        a.onError(() => { this._bgmPlaying = false; if (!this._dead) this.setData({ bgmOn: false }); this.syncStep() })
        this._bgm = a
      } catch (e) { return }
    }
    this._bgmPlaying = true
    this.setData({ bgmOn: true })
    this.syncStep()
    try { this._bgm.play() } catch (e) {}
  },
  stopBgm () {
    this._bgmPlaying = false
    if (!this._dead) this.setData({ bgmOn: false })
    if (this._bgm) { try { this._bgm.stop() } catch (e) {} }
    this.syncStep()
  },
  toggleBgm () {
    if (this._bgmPlaying) this.stopBgm()
    else {
      try { wx.setStorageSync('xiuSound', 'on') } catch (e) {}
      this.playBgm()
    }
  },
  setMoving (mv) {
    this._moving = !!mv
    this.syncStep()
  },
  syncStep () {
    const want = !this._dead && !this._bgmPlaying && this._moving && !this.data.sheet && this.soundOn()
    if (want) {
      if (!this._step) {
        try {
          const s = wx.createInnerAudioContext()
          s.src = api.base() + '/xiu/audio/step_run.mp3?v=' + SM_AUDIO_V
          s.loop = true
          s.volume = 0.45
          this._step = s
        } catch (e) { return }
      }
      if (!this._stepPlaying) { this._stepPlaying = true; try { this._step.play() } catch (e) {} }
    } else if (this._step && this._stepPlaying) {
      this._stepPlaying = false
      try { this._step.pause() } catch (e) {}
    }
  },
  pauseAudio () {
    this._bgmPlaying = false
    if (this._bgm) { try { this._bgm.pause() } catch (e) {} }
    this._stepPlaying = false
    if (this._step) { try { this._step.pause() } catch (e) {} }
  },
  destroyAudio () {
    this._bgmPlaying = false
    this._stepPlaying = false
    if (this._bgm) { try { this._bgm.stop(); this._bgm.destroy() } catch (e) {} this._bgm = null }
    if (this._step) { try { this._step.stop(); this._step.destroy() } catch (e) {} this._step = null }
    if (this._tap) { try { this._tap.destroy() } catch (e) {} this._tap = null }
  },
  tapSound () {
    if (!this.soundOn()) return
    try {
      if (!this._tap) {
        this._tap = wx.createInnerAudioContext()
        this._tap.src = api.base() + '/xiu/audio/ui_tap.mp3?v=4'
        this._tap.volume = 0.35
      }
      this._tap.stop(); this._tap.play()
    } catch (e) {}
  }
})
