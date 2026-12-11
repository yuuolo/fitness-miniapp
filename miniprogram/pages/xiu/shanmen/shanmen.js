// 炼体宗 · 山门（可走动的场景）：从洞府「出关游历」出来先到这里，走到各处去各个玩法；出山门是世界地图。
// 场景图和布局（能走的地方、建筑、同门）放在服务器 /xiu/map/shanmen.{png,json}，换图不用发版。
// 走动 / 寻路 / 画面在 scene.js；这里管加载、面板和跳转。
const api = require('../../../utils/api')
const { loadPack } = require('../../trib/fighter')
const { createScene } = require('./scene')

const HINT_KEY = 'xiuSmHint'
const SM_AUDIO_V = 2

// 只留走动要用的动作，少下几张图
function slim(meta, keep) {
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

Page({
  data: {
    ready: false,
    err: '',
    near: null,      // 靠近的门口 / 同门：{ kind, key, name }
    sheet: null,     // 打开的面板
    hint: false,     // 第一次来：操作提示
    bgmOn: false,    // 山门背景音乐是否正在播放
    info: {}
  },

  onLoad(q) {
    this.from = q && q.from === 'map' ? 'gate' : 'cave'
    this.badges = {}
    this.map = null
    let seen = false
    try { seen = !!wx.getStorageSync(HINT_KEY) } catch (e) {}
    if (!seen) this.setData({ hint: true })
  },

  onReady() {
    this.init()
  },

  onShow() {
    if (this._shown) {
      if (this.scene) this.scene.start()
      this.loadMap(true)
      if (this._bgmWasPlaying && this.soundOn()) this.playBgm()
      else this.syncStep()
    }
    this._shown = true
  },

  onHide() {
    if (this.scene) { this.scene.setJoy(null); this.scene.stop() }
    this._touch = null
    this._moving = false
    this._bgmWasPlaying = !!this._bgmPlaying
    this.pauseAudio()
  },

  onUnload() {
    this._dead = true
    if (this.scene) this.scene.stop()
    this.scene = null
    this.destroyAudio()
  },

  // ---------- 加载 ----------
  init() {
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
      Promise.all([this.loadMap(false), this.getJson('/xiu/map/shanmen.json', d => !!d.walk), this.getJson('/xiu/char/meta.json', d => !!d.bodies)]).then(([map, layout, meta]) => {
        if (this._dead) return
        if (!map) return
        if (!layout) { this.setData({ err: '山门的图没加载出来，稍后再试' }); return }
        this.layout = layout
        const base = api.base()
        const io = { image: url => this.oneImage(canvas, url) }
        const jobs = [this.oneImage(canvas, base + layout.img + '?v=' + (layout.v || 1))]
        if (meta) {
          const pm = slim(meta, ['idle', 'run'])
          const nm = slim(meta, ['idle', 'breathe'])
          jobs.push(loadPack(pm, Object.assign({ body: 'm' }, map.look), base, io).catch(() => null))
          ;(layout.npcs || []).forEach(n => jobs.push(loadPack(nm, n.look, base, io).catch(() => null)))
        }
        return Promise.all(jobs).then(([bg, player, ...npcPacks]) => {
          if (this._dead) return
          if (!bg) { this.setData({ err: '山门的图没加载出来，稍后再试' }); return }
          const npcs = {}
          ;(layout.npcs || []).forEach((n, i) => { if (npcPacks[i]) npcs[n.key] = npcPacks[i] })
          const sp = (layout.spawn && layout.spawn[this.from]) || [layout.w / 2, layout.h / 2, 0]
          this.scene = createScene({
            canvas, ctx, dpr, width: hit.width, height: hit.height, layout, bg,
            rigs: { player, npcs },
            spawn: sp,
            badges: this.badges,
            joyView: () => this._joyView || null,
            onNear: n => this.setData({ near: n ? { kind: n.kind, key: n.key, name: n.name } : null }),
            onMove: mv => this.setMoving(mv),
            onArrive: tg => this.open(tg)
          })
          this.scene.start()
          this.setData({ ready: true })
          this.playBgm()
        })
      }).catch(e => { if (!this._dead) this.setData({ err: (e && e.message) || '山门没加载出来' }) })
    })
  },

  loadMap(silent) {
    return api.call('xiuMap', {}, { silent: true }).then(r => {
      this.map = r
      const regions = r.regions || []
      const sm = regions.find(g => g.key === 'shanmen') || {}
      const tr = regions.find(g => g.kind === 'trib') || {}
      // 告示栏：各处能去的奇遇
      const events = []
      regions.forEach(g => (g.events || []).forEach(e => events.push(Object.assign({ regionName: g.name, regionOpen: g.open }, e))))
      const playable = events.filter(e => e.playable && e.regionOpen).length
      // 名字牌上的小红点（引擎直接读这个对象）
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

  getJson(path, ok) {
    return new Promise(done => {
      wx.request({
        url: api.base() + path + '?t=' + Math.floor(Date.now() / 600000),
        success: r => done(r.statusCode === 200 && r.data && ok(r.data) ? r.data : null),
        fail: () => done(null)
      })
    })
  },
  oneImage(canvas, url) {
    return new Promise(done => {
      const img = canvas.createImage()
      const timer = setTimeout(() => done(null), 10000)
      img.onload = () => { clearTimeout(timer); done(img) }
      img.onerror = () => { clearTimeout(timer); done(null) }
      img.src = url
    })
  },

  // ---------- 操作：单指拖动是摇杆，轻点是走过去 ----------
  onTouchStart(e) {
    if (!this.scene || this.data.sheet) return
    const t = e.touches[0]
    this._touch = { x: t.clientX, y: t.clientY, at: Date.now(), joy: false }
  },
  onTouchMove(e) {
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
  onTouchEnd() {
    const T = this._touch
    this._touch = null
    this._joyView = null
    if (!this.scene) return
    this.scene.setJoy(null)
    if (T && !T.joy && Date.now() - T.at < 500) { this.scene.tap(T.x, T.y); this.dropHint() }
  },
  dropHint() {
    if (!this.data.hint) return
    this.setData({ hint: false })
    try { wx.setStorageSync(HINT_KEY, 1) } catch (e) {}
  },

  // ---------- 面板 ----------
  tapNear() {
    const n = this.scene && this.scene.near()
    if (n) this.open(n)
  },
  open(tg) {
    if (!tg || this._dead) return
    this.tapSound()
    const info = this.data.info || {}
    if (tg.kind === 'npc') {
      const n = (this.layout.npcs || []).find(x => x.key === tg.key) || {}
      let line = ''
      // 有事就先说事，没事随口一句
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
  closeSheet() { this.setData({ sheet: null }); this.syncStep() },
  noop() {},

  go() {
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
  goZhen() {
    this.tapSound()
    this.setData({ sheet: null })
    wx.navigateTo({ url: '/pages/xiu/school/school?s=zhen' })
  },
  goGongfa() {
    this.tapSound()
    this.setData({ sheet: null })
    wx.navigateTo({ url: '/pages/xiu/gongfa/gongfa' })
  },
  goLegacy() {
    this.tapSound()
    this.setData({ sheet: null })
    wx.navigateTo({ url: '/pages/xiu/legacy/legacy' })
  },
  goTasks() {
    this.tapSound()
    this.setData({ sheet: null })
    wx.navigateTo({ url: '/pages/xiu/tasks/tasks' })
  },
  goQiyu(e) {
    const k = e.currentTarget.dataset.k
    const ev = ((this.data.info && this.data.info.events) || []).find(x => x.key === k)
    if (!ev) return
    if (!ev.regionOpen) { wx.showToast({ title: '那里还去不了', icon: 'none' }); return }
    if (!ev.playable) { wx.showToast({ title: ev.hint || '今天的奇遇用完了，明天再来', icon: 'none' }); return }
    this.tapSound()
    this.setData({ sheet: null })
    wx.navigateTo({ url: '/pages/xiu/qiyu/qiyu?key=' + encodeURIComponent(k) })
  },

  // 声音开关和洞府共用（xiuSound）：山门进场播背景音乐，背景音乐停止后人物跑动播跑步声
  soundOn() {
    let on = true
    try { on = wx.getStorageSync('xiuSound') !== 'off' } catch (e) {}
    return on
  },
  playBgm() {
    if (this._dead || !this.soundOn()) { this._bgmPlaying = false; this.setData({ bgmOn: false }); this.syncStep(); return }
    try { wx.setInnerAudioOption && wx.setInnerAudioOption({ obeyMuteSwitch: true, mixWithOther: true }) } catch (e) {}
    if (!this._bgm) {
      try {
        const a = wx.createInnerAudioContext()
        a.src = api.base() + '/xiu/audio/bgm_shanmen.mp3?v=' + SM_AUDIO_V
        a.loop = false
        a.volume = 0.36
        a.onEnded(() => {
          this._bgmPlaying = false
          if (!this._dead) this.setData({ bgmOn: false })
          this.syncStep()
        })
        a.onStop(() => {
          this._bgmPlaying = false
          if (!this._dead) this.setData({ bgmOn: false })
          this.syncStep()
        })
        a.onError(() => {
          this._bgmPlaying = false
          if (!this._dead) this.setData({ bgmOn: false })
          this.syncStep()
        })
        this._bgm = a
      } catch (e) { return }
    }
    this._bgmPlaying = true
    this.setData({ bgmOn: true })
    this.syncStep()
    try { this._bgm.play() } catch (e) {}
  },
  stopBgm() {
    this._bgmPlaying = false
    if (!this._dead) this.setData({ bgmOn: false })
    if (this._bgm) { try { this._bgm.stop() } catch (e) {} }
    this.syncStep()
  },
  toggleBgm() {
    if (this._bgmPlaying) this.stopBgm()
    else {
      try { wx.setStorageSync('xiuSound', 'on') } catch (e) {}
      this.playBgm()
    }
  },
  setMoving(mv) {
    this._moving = !!mv
    this.syncStep()
  },
  syncStep() {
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
  pauseAudio() {
    this._bgmPlaying = false
    if (this._bgm) { try { this._bgm.pause() } catch (e) {} }
    this._stepPlaying = false
    if (this._step) { try { this._step.pause() } catch (e) {} }
  },
  destroyAudio() {
    this._bgmPlaying = false
    this._stepPlaying = false
    if (this._bgm) { try { this._bgm.stop(); this._bgm.destroy() } catch (e) {} this._bgm = null }
    if (this._step) { try { this._step.stop(); this._step.destroy() } catch (e) {} this._step = null }
    if (this._tap) { try { this._tap.destroy() } catch (e) {} this._tap = null }
  },
  tapSound() {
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
