// 炼体宗 · 修炼页（修仙版第一步）
// 洞府场景（像素风立绘 + 竖版背景，图片都放服务器）+ 境界进度 + 宗门周榜 / 修为明细 / 境界墙
// 修为全部由服务端从训练和友圈打卡推导（lib/xiu.js），这里只展示。
const api = require('../../utils/api')
const { warmCommonAssets } = require('../../utils/xiu-assets')
// 洞府声音：环境声与界面音都在 /xiu/audio/（v=4 升级为 PixelLab 音频，见 tools/pixellab/build-audio.py）
const AMB_V = 4
const UI_VOL = { ui_tap: 0.35, gain: 0.6, levelup: 0.7, look_pick: 0.4, look_save: 0.55, eyes: 0.28, mote: 0.12, crane: 0.42, dragon_roar: 0.45 }
const features = require('../../utils/features')

// 立绘、背景都是按同一像素比例画的：背景 288×512，人物 128×192，法相 256×256（单位：美术像素）
// 页面宽 750rpx ⇒ 1 美术像素 = 750/288 rpx
const PX = 750 / 288
// 换形象预览小图的缓存版本（public/xiu/char/preview 换图时 +1）
const PREVIEW_V = 1
// 动态洞府（tools/scene/dongfu_layers.py 拆的层）和打坐小人（tools/pixellab/build-seat.py）的缓存版本
const DF_V = 5
const SEAT_V = 15
// 洞府周遭按钮停留时长（毫秒）：点洞府显现，静置后自动隐退
const SCENE_BTNS_HOLD_MS = 5500
// 打坐小人：放大 2 倍，悬在洞口前的石径上方（美术像素坐标；再往下会被底部按钮挡住）
const SEAT_SCALE = 2
const SEAT_AT = [144, 402]
const SEAT_LIFT = 8      // 离地多高（影子留在地上）
const R = v => Math.round(v * PX * 10) / 10

// 白天 6:00–18:00，其余是夜里（体验版可以 ?night=1 / ?night=0 强制）
function isNight(force) {
  if (force === '1' || force === '0') return force === '1'
  const h = new Date().getHours()
  return h < 6 || h >= 18
}

function getJson(url) {
  return new Promise(resolve => wx.request({ url, success: r => resolve(r.statusCode === 200 ? r.data : null), fail: () => resolve(null) }))
}

function rackView(m, night, weapon) {
  if (!m || !m.rack) return null
  const dir = abs('/xiu/bg/dongfu/')
  const suf = (night ? '_night' : '') + '.png?v=' + DF_V
  let name = 'rack_none'
  if (weapon && weapon.q >= 0) {
    const q = Math.max(0, Math.min(4, Math.floor(Number(weapon.q) || 0)))
    const wt = weapon.type || 'sword'
    name = (wt === 'blade' || wt === 'staff' || wt === 'fist_w') ? ('rack_' + wt + '_' + q) : ('rack_' + q)
  }
  return {
    url: dir + name + suf,
    left: R(m.rack.x),
    top: R(m.rack.y),
    w: R(m.rack.w),
    h: R(m.rack.h)
  }
}

// 洞府各层摆放（都换算成 rpx）
function dfView(m, night) {
  const dir = abs('/xiu/bg/dongfu/')
  const t = night ? 'night' : 'day'
  const v = '.png?v=' + DF_V
  return {
    night,
    h: R(m.h),
    far: dir + 'far_' + t + v,
    cave: dir + 'cave_' + t + v,
    pine1: dir + 'pine1_' + t + v,
    pine2: dir + 'pine2_' + t + v,
    stars1: dir + 'stars1' + v,
    stars2: dir + 'stars2' + v,
    flame: dir + 'flame' + v,
    mistUrl: dir + 'mist' + v,
    mist: (m.mist || []).map(x => ({ top: R(x.y), h: R(x.h), op: Math.round(x.op * (night ? 0.55 : 1) * 100) / 100, dur: x.dur, rev: !!x.rev })),
    water: (m.water || []).map((x, i) => ({ key: 'w' + i, url: dir + x.src.replace('.png', v), left: R(x.x), top: R(x.y), w: R(x.w), h: R(x.h), n: x.n, dur: x.h > 80 ? 1.6 : 0.8 })),
    lights: (m.lights || []).map((x, i) => ({ key: 'l' + i, c: x.c, left: R(x.x - x.r), top: R(x.y - x.r), size: R(x.r * 2), dur: (1.3 + (i * 0.37) % 1.1).toFixed(2), delay: ((i * 0.61) % 1.5).toFixed(2) })),
    herbs: (m.herbs || []).map((x, i) => ({
      key: 'h' + i, left: R(x.x - x.r), top: R(x.y - x.r), size: R(x.r * 2),
      dur: 11 + i * 1.7, delay: -(i * 3.1)
    }))
  }
}

// 打坐小人：和战斗里同一个纸娃娃（体型 / 法袍品质换色 / 发色）
function seatView(meta, look) {
  if (!meta || !look) return null
  const body = look.body === 'f' ? 'f' : 'm'
  const S = meta[body]
  if (!S) return null
  const hair = S.hairs.indexOf(look.hair) >= 0 ? look.hair : 'topknot'
  const q = Math.max(0, Math.min(4, Number(look.q) || 0))
  const w = S.cell[0] * SEAT_SCALE
  const h = S.cell[1] * SEAT_SCALE
  const x = SEAT_AT[0] - S.base[0] * SEAT_SCALE
  const y = SEAT_AT[1] - SEAT_LIFT - S.base[1] * SEAT_SCALE
  return {
    // 地上的影子：比人窄一些，压扁
    shadow: { left: R(SEAT_AT[0] - w * 0.32), top: R(SEAT_AT[1] - 5), w: R(w * 0.64), h: R(10) },
    url: abs('/xiu/char/seat/' + body + '_' + q + '_' + hair + '.png?v=' + SEAT_V),
    n: S.n, w: R(w), h: R(h), left: R(x), top: R(y),
    // 光效、法相、闭关气泡都围着人物摆
    hero: { left: R(x), top: R(y), w: R(w), h: R(h) },
    fx: { left: R(SEAT_AT[0] - 128), top: R(y + h / 2 - 140), size: R(256) }
  }
}

function abs(path) {
  if (!path) return ''
  if (/^https?:\/\//.test(path)) return path
  return api.base() + path
}

Page({
  data: {
    loaded: false,
    status: null,
    week: null,
    recent: [],
    ledger: [],
    ledgerMore: false,
    ledgerLoading: false,
    tab: 'board',
    board: [],
    boardMe: null,
    lastTop: [],
    wall: [],
    boardLoaded: false,
    weekText: '',
    // 场景尺寸（rpx）
    sceneH: Math.round(512 * PX),
    hero: { left: Math.round(80 * PX), top: Math.round(280 * PX), w: Math.round(128 * PX), h: Math.round(192 * PX) },
    fx: { left: Math.round(16 * PX), top: Math.round(216 * PX), size: Math.round(256 * PX) },
    bgUrl: '',
    heroUrl: '',
    df: null,           // 动态洞府各层（dfView）
    rack: null,         // 洞府兵器架（按当前穿戴兵器种类与品质昼夜切换）
    seat: null,         // 打坐小人（seatView）
    sceneBtnsOn: true,  // 周遭按钮是否显现（轻点显现，静置后自动隐退）
    fxUrl: '',
    aura: '',
    // 突破动画
    levelUp: null,
    luShow: false,
    luHero: '',
    luSeat: null,       // 突破动画里的人物：和洞府里同一个打坐小人（放大），没有时用境界立绘
    canGame: true,
    canPost: false,
    figure: 'm',
    figureChosen: false,
    look: null,         // 服务端 lookView：{ figure, hair, freeLeft, cost, hairs }
    lk: null,           // 换形象面板：{ figure, hair, cards: [...], hairs: [...] }
    // 第二步：洞府闭关 / 灵石灵草 / 破境机缘
    idle: null,
    wallet: { stones: 0, herbs: 0, pills: 0 },
    chances: null,
    milestones: null,
    enlighten: null,
    msBusy: false,
    xpModal: null,
    claiming: false,
    gainFx: '',
    trib: null,
    breaks: [],
    duelNews: 0
  },

  onLoad(q) {
    this.forceNight = q && q.night

  },

  // 洞府分层和打坐小人的摆放数据：拉一次，存在页面上
  loadScene() {
    Promise.all([
      getJson(abs('/xiu/bg/dongfu/dongfu.json?v=' + DF_V)),
      getJson(abs('/xiu/char/seat/seat.json?v=' + SEAT_V))
    ]).then(([dm, sm]) => {
      this.dfMeta = dm && dm.lights ? dm : null
      this.seatMeta = sm && sm.seat ? sm.seat : null
      this.applyScene()
    })
  },
  applyScene() {
    const up = {}
    if (this.dfMeta) {
      const night = isNight(this.forceNight)
      if (!this.data.df || this.data.df.night !== night) up.df = dfView(this.dfMeta, night)
      const rk = rackView(this.dfMeta, night, this.seatLook && this.seatLook.weapon)
      if (rk && (!this.data.rack || this.data.rack.url !== rk.url)) up.rack = rk
    }
    const st = seatView(this.seatMeta, this.seatLook)
    if (st) {
      const cur = this.data.seat
      if (!cur || cur.url !== st.url) Object.assign(up, { seat: st, hero: st.hero, fx: st.fx })
    }
    if (Object.keys(up).length) this.setData(up)
  },

  syncSceneClock() {
    clearTimeout(this.sceneClock)
    this.applyScene()
    if (this.forceNight === '0' || this.forceNight === '1') return
    const now = new Date()
    const next = new Date(now)
    next.setHours(now.getHours() < 6 ? 6 : now.getHours() < 18 ? 18 : 30, 0, 0, 0)
    this.sceneClock = setTimeout(() => this.syncSceneClock(), next - now)
  },

  // 修仙是底部 tab 页：洞府场景的高度收到「一屏减去底部 tabBar」，场景底部的按钮不被 tabBar 挡住。
  // 背景是按宽度铺的，只裁掉最下面一点地面；最矮不低于 1180rpx（人物脚下还看得见）
  fitScene() {
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      const k = 750 / (info.windowWidth || 375)
      const safeBottom = info.safeArea ? Math.max(0, (info.screenHeight || 0) - info.safeArea.bottom) : 0
      const avail = Math.round(info.windowHeight * k - 100 - safeBottom * k)
      const full = Math.round(512 * PX)
      this.setData({ sceneH: Math.max(1180, Math.min(full, avail)) })
    } catch (e) {}
  },

  // 底部「修仙」是 tab 页：每次显示同步一下自定义 tabBar 的高亮
  syncTabBar() {
    const bar = typeof this.getTabBar === 'function' ? this.getTabBar() : null
    if (bar && typeof bar.refresh === 'function') bar.refresh()
  },

  // ---- 洞府环境声：白天风声流水鸟鸣、夜里虫鸣；和战斗页共用「声音」开关（xiuSound）----
  ambOn() {
    let on = true
    try { on = wx.getStorageSync('xiuSound') !== 'off' } catch (e) {}
    return on
  },
  playAmb() {
    if (!this.ambOn()) { this.stopAmb(); return }
    const name = isNight(this.forceNight) ? 'amb_night' : 'amb_day'
    if (this.amb && this.ambName === name) { try { this.amb.play() } catch (e) {} return }
    this.stopAmb(true)
    try {
      try { wx.setInnerAudioOption && wx.setInnerAudioOption({ obeyMuteSwitch: true, mixWithOther: true }) } catch (e) {}
      const a = wx.createInnerAudioContext()
      a.src = api.base() + '/xiu/audio/' + name + '.mp3?v=' + AMB_V
      a.loop = true
      a.volume = 0.32
      a.play()
      this.amb = a
      this.ambName = name
    } catch (e) { this.amb = null }
  },
  stopAmb(destroy) {
    if (!this.amb) return
    try { this.amb.pause(); if (destroy) { this.amb.stop(); this.amb.destroy() } } catch (e) {}
    if (destroy) { this.amb = null; this.ambName = '' }
  },
  toggleAmb() {
    this.wakeSceneBtns()
    const on = !this.ambOn()
    try { wx.setStorageSync('xiuSound', on ? 'on' : 'off') } catch (e) {}
    this.setData({ sndOn: on })
    if (on) { this.playAmb(); this.ui('ui_tap') } else this.stopAmb(true)
  },
  // ---- 洞府界面音：点按钮、领灵石、突破、换形象、打坐睁眼、灵光点（声音开关关了就不响）----
  ui(k) {
    if (!this.ambOn()) return
    const pool = this._ui || (this._ui = {})
    let a = pool[k]
    if (!a) {
      try {
        a = wx.createInnerAudioContext()
        a.src = api.base() + '/xiu/audio/' + k + '.mp3?v=' + AMB_V
        a.volume = UI_VOL[k] || 0.5
        pool[k] = a
      } catch (e) { return }
    }
    try { a.stop(); a.play() } catch (e) {}
  },
  uiDestroy() {
    Object.keys(this._ui || {}).forEach(k => { try { this._ui[k].destroy() } catch (e) {} })
    this._ui = {}
  },
  // 打坐：每 11 秒睁一次眼（停 1.3 秒），睁眼时一声轻磬；灵光点偶尔闪一声。由这里的定时器驱动，画面和声音对得上
  startSeatLife() {
    this.stopSeatLife()
    const blink = () => {
      this._eyeT = setTimeout(() => {
        if (this.data.seat) { this.setData({ eyesOpen: true }); this.ui('eyes') }
        this._eyeT = setTimeout(() => { this.setData({ eyesOpen: false }); blink() }, 1320)
      }, 9680)
    }
    blink()
    const mote = () => { this._moteT = setTimeout(() => { if (this.data.seat) this.ui('mote'); mote() }, 7000 + Math.random() * 6000) }
    mote()
    // 洞府景物声：白天白鹤每 25s 飞过时发出一声鹤鸣；夜里龙每 36s 现身时发出低吼龙吟（对齐 CSS 周期）
    const night = this.data.df ? !!this.data.df.night : isNight(this.forceNight)
    const sceneSound = night ? 'dragon_roar' : 'crane'
    const scenePeriod = night ? 36000 : 25000
    const sceneFirst = night ? 1300 : 1500
    this._sceneT = setTimeout(() => {
      if (this.data.df && !!this.data.df.night === night) this.ui(sceneSound)
      this._sceneInt = setInterval(() => {
        if (this.data.df && !!this.data.df.night === night) this.ui(sceneSound)
      }, scenePeriod)
    }, sceneFirst)
  },
  stopSeatLife() {
    if (this._eyeT) { clearTimeout(this._eyeT); this._eyeT = null }
    if (this._moteT) { clearTimeout(this._moteT); this._moteT = null }
    if (this._sceneT) { clearTimeout(this._sceneT); this._sceneT = null }
    if (this._sceneInt) { clearInterval(this._sceneInt); this._sceneInt = null }
  },

  clearSceneBtnsTimer() {
    if (this._sceneBtnsTimer) { clearTimeout(this._sceneBtnsTimer); this._sceneBtnsTimer = null }
  },
  wakeSceneBtns() {
    if (!this.data.sceneBtnsOn) this.setData({ sceneBtnsOn: true })
    if (this._warmTimer) { clearTimeout(this._warmTimer); this._warmTimer = null }
    this.clearSceneBtnsTimer()
    this._sceneBtnsTimer = setTimeout(() => {
      this._sceneBtnsTimer = null
      this.setData({ sceneBtnsOn: false })
    }, SCENE_BTNS_HOLD_MS)
  },
  tapSceneHero() {
    if (!this.data.sceneBtnsOn) { this.wakeSceneBtns(); return }
    this.wakeSceneBtns()
    this.pickFigure()
  },
  tapSceneRack() {
    if (!this.data.sceneBtnsOn) { this.wakeSceneBtns(); return }
    this.wakeSceneBtns()
    this.goBag()
  },

  async onShow() {
    const visit = this.visit = (this.visit || 0) + 1
    this.setData({ accessReady: false, showIdleHint: false })
    const home = await api.call('home', {}, { silent: true }).catch(() => null)
    if (visit !== this.visit) return
    if (home && home.features) features.set(home.features)
    if (!home || !home.me || !home.features || !home.features.xiuxian ||
        !(String(home.me.nickName || '').trim() || String(home.me.phone || '').trim())) {
      wx.switchTab({ url: '/pages/index/index' })
      return
    }
    this.setData({ accessReady: true, canPost: home.features.moments !== false &&
      (home.me.role === 'coach' || home.me.role === 'admin') })
    if (!this.sceneStarted) {
      this.sceneStarted = true
      this.fitScene()
      this.loadScene()
    }
    this.syncSceneClock()
    this.syncTabBar()
    this.setData({ sndOn: this.ambOn() })
    if (!this.data.noBody) { this.playAmb(); this.startSeatLife() }
    this.wakeSceneBtns()
    this.load(visit)
    // 闭关所得随时间涨：页面开着时每 2 分钟刷新一次
    if (this._idleTimer) clearInterval(this._idleTimer)
    this._idleTimer = setInterval(() => this.refreshIdle(), 120e3)
    if (this.data.boardLoaded || this.data.tab === 'board') this.loadBoard()
  },

  onHide() {
    clearTimeout(this.sceneClock)
    this.visit++
    this.setData({ accessReady: false })
    if (this._idleTimer) { clearInterval(this._idleTimer); this._idleTimer = null }
    if (this._warmTimer) { clearTimeout(this._warmTimer); this._warmTimer = null }
    this.clearSceneBtnsTimer()
    this.stopAmb(false)
    this.stopSeatLife()
  },

  onUnload() {
    clearTimeout(this.sceneClock)
    this.visit++
    if (this._idleTimer) { clearInterval(this._idleTimer); this._idleTimer = null }
    if (this._warmTimer) { clearTimeout(this._warmTimer); this._warmTimer = null }
    this.clearSceneBtnsTimer()
    this.stopAmb(true)
    this.stopSeatLife()
    this.uiDestroy()
  },

  refreshIdle() {
    api.call('xiuMe', { lite: true }, { silent: true }).then(r => {
      this.setData({ idle: r.idle || null, wallet: r.wallet || this.data.wallet })
    }, () => {})
  },

  // 收取闭关所得
  claimIdle() {
    const idle = this.data.idle
    if (this.data.claiming || !idle) return
    if (idle.xp < 1 && idle.stones < 1 && idle.herbs < 1) {
      wx.showToast({ title: '闭关时间还短，过一会儿再来收', icon: 'none' })
      return
    }
    this.ui('ui_tap')
    this.setData({ claiming: true })
    api.call('xiuIdleClaim', {}, { silent: true }).then(r => {
      this.ui('gain')
      const parts = []
      if (r.xp) parts.push('修为 +' + r.xp)
      if (r.enlighten && r.enlighten.triggered) parts.push('顿悟 +' + r.enlighten.xp)
      if (r.stones) parts.push('灵石 +' + r.stones)
      if (r.herbs) parts.push('灵草 +' + r.herbs)
      const up = { claiming: false, gainFx: parts.join('  '), wallet: r.wallet || this.data.wallet }
      if (r.enlighten && r.enlighten.triggered && r.xpProgress) {
        up.xpModal = Object.assign({ badge: r.enlighten.pity ? '顿悟机缘 · 保底触发' : '顿悟机缘' }, r.xpProgress)
      }
      this.setData(up)
      setTimeout(() => this.setData({ gainFx: '' }), 2200)
      this.load()
    }, err => {
      this.setData({ claiming: false })
      wx.showToast({ title: err.message || '收取失败', icon: 'none' })
    })
  },

  onPullDownRefresh() {
    if (!this.data.accessReady) return wx.stopPullDownRefresh()
    Promise.all([this.load(), this.loadBoard()]).then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh())
  },

  dismissIdleHint() {
    this.setData({ showIdleHint: false })
  },

  toggleGuide() {
    this.setData({ guideOpen: !this.data.guideOpen })
  },

  toggleMethods() {
    this.setData({ methodsOpen: !this.data.methodsOpen })
  },

  async changeMethod(e) {
    const idle = this.data.idle
    if (!idle || this.data.methodBusy) return
    const book = idle.books.find(b => b.key === e.currentTarget.dataset.key)
    if (!book) return
    const op = book.active ? 'upgrade' : book.level ? 'equip' : 'learn'
    this.setData({ methodBusy: true })
    try {
      await api.call('xiuMethodChange', { key: book.key, level: book.level, active: idle.active, op }, { silent: true })
      wx.showToast({ title: book.name + (book.active ? '已升级' : '已主修'), icon: 'none' })
    } catch (err) {
      wx.showToast({ title: err.message || '心法操作失败', icon: 'none' })
    } finally {
      try { await this.load() } finally { this.setData({ methodBusy: false }) }
    }
  },

  load(entryVisit) {
    return api.call('xiuMe', {}, { silent: this.data.loaded }).then(r => {
      // 没体测过：无缘仙门（不建修炼档，关掉洞府的声音）
      if (r.noBody) {
        this.stopAmb(true)
        this.stopSeatLife()
        this.setData({ loaded: true, noBody: true, status: null, idle: null, seat: null })
        return
      }
      if (this.data.noBody) this.setData({ noBody: false })
      const st = r.status || {}
      const art = st.art || {}
      const entryHint = entryVisit && entryVisit === this.visit && r.idle &&
        !(r.idle.xp >= 1 || r.idle.stones >= 1)
      // 「筑基中期」拆成大字「筑基」+ 小字「中期」（WXML 里不能调字符串方法）
      st.layerName = st.fullName && st.name && st.fullName !== st.name ? st.fullName.slice(st.name.length) : ''
      this.setData({
        loaded: true,
        status: st,
        week: r.week || null,
        cultivationRules: r.cultivationRules || null,
        recent: r.recent || [],
        ledger: r.recent || [],
        ledgerMore: (r.recent || []).length >= 30,
        bgUrl: abs(art.bg),
        heroUrl: abs(art.portrait),
        fxUrl: abs(art.faxiang),
        aura: art.aura || '',
        figure: r.figure || 'm',
        figureChosen: !!r.figureChosen,
        look: r.look || null,
        idle: r.idle || null,
        showIdleHint: entryVisit === this.visit ? !!entryHint : this.data.showIdleHint,
        wallet: r.wallet || { stones: 0, herbs: 0, pills: 0 },
        chances: r.chances || null,
        milestones: r.milestones ? Object.assign({}, r.milestones, {
          trainPct: Math.min(100, Math.round((r.milestones.trainDays || 0) * 100 / Math.max(1, r.milestones.targetDays || 7))),
          unclaimedMijingText: (r.milestones.unclaimedMijingFirst || []).map(x => x.bossName + '(+' + x.xp + ')').join('、')
        }) : null,
        enlighten: r.enlighten || null,
        trib: r.trib || null,
        canPractice: !!r.canPractice,
        canDummy: !!r.canDummy,
        duelNews: r.duelNews || 0,
        qiyuReady: r.qiyuReady || 0,
        tasksUnclaimed: r.tasksUnclaimed || 0,
        rest: r.rest || null,
        karmaTitle: r.karmaTitle || '',
        school: r.school || null,
        gongfa: r.gongfa || null,
        sponsor: r.sponsor && r.sponsor.qrUrl ? { title: r.sponsor.title, desc: r.sponsor.desc, qrUrl: abs(r.sponsor.qrUrl) } : null,
        body: r.body ? Object.assign({}, r.body, { atkAll: r.body.atkPct + r.body.gradePct, hpAll: r.body.hpPct + r.body.gradePct }) : null
      })
      this.seatLook = r.seat || null
      this.applyScene()
      if (!this._warmTimer) {
        this._warmTimer = setTimeout(() => {
          this._warmTimer = null
          warmCommonAssets(api.base(), r.look)
        }, 2200)
      }
      if (r.levelUp) this.showLevelUp(r.levelUp, st)
      else this.checkBodyChange()
    }, () => this.setData({ loaded: true }))
  },

  loadBoard() {
    return api.call('xiuBoard', {}, { silent: true }).then(r => {
      const wk = r.week || {}
      const md = s => (s ? Number(s.slice(5, 7)) + '月' + Number(s.slice(8, 10)) + '日' : '')
      this.setData({
        boardLoaded: true,
        board: (r.board || []).map(b => Object.assign(b, { initial: (b.name || '?').slice(0, 1) })),
        boardMe: r.me || null,
        breaks: r.breaks || [],
        lastTop: (r.lastWeekTop3 || []).map(b => Object.assign(b, { initial: (b.name || '?').slice(0, 1) })),
        wall: (r.wall || []).map(g => Object.assign(g, {
          members: g.members.map(m => Object.assign(m, { initial: (m.name || '?').slice(0, 1) }))
        })),
        weekText: wk.start ? md(wk.start) + ' – ' + md(wk.end) : ''
      })
    }, () => {})
  },

  tapTab(e) {
    this.ui('ui_tap')
    const tab = e.currentTarget.dataset.t
    if (tab === this.data.tab) return
    this.setData({ tab })
    if ((tab === 'board' || tab === 'wall') && !this.data.boardLoaded) this.loadBoard()
  },

  moreLedger() {
    this.ui('ui_tap')
    if (this.data.ledgerLoading || !this.data.ledgerMore) return
    const last = this.data.ledger[this.data.ledger.length - 1]
    if (!last) return
    this.setData({ ledgerLoading: true })
    api.call('xiuLedger', { beforeDate: last.date, beforeId: last.id }, { silent: true }).then(r => {
      this.setData({
        ledger: this.data.ledger.concat(r.list || []),
        ledgerMore: !!r.hasMore,
        ledgerLoading: false
      })
    }, () => this.setData({ ledgerLoading: false }))
  },

  // ---------- 突破 / 入宗动画 ----------
  showLevelUp(lu, st) {
    // 同一次进入页面只播一次（onShow 会重复拉数据）
    if (this._luShown === lu.to + ':' + lu.first) return
    this._luShown = lu.to + ':' + lu.first
    this.setData({
      levelUp: lu,
      luHero: abs((st.art || {}).portrait),
      luSeat: this.data.seat ? { url: this.data.seat.url, n: this.data.seat.n, w: Math.round(this.data.seat.w * 1.5), h: Math.round(this.data.seat.h * 1.5) } : null,
      luShow: false
    })
    setTimeout(() => { this.setData({ luShow: true }); this.ui('levelup') }, 30)
  },

  // ---------- 体魄：属性按最新一次体测 ----------
  bodyKey(b) { return b ? [b.id, b.atkAll, b.hpAll, b.gradeName].join(':') : '' },
  // 新体测录入后第一次打开洞府：告诉会员属性变了多少（第一次看到只记下，不弹）
  checkBodyChange() {
    const b = this.data.body
    if (!b) return
    let old = null
    try { old = wx.getStorageSync('xiuBodySeen') || null } catch (e) {}
    const key = this.bodyKey(b)
    try { wx.setStorageSync('xiuBodySeen', { key, atkAll: b.atkAll, hpAll: b.hpAll, gradeName: b.gradeName }) } catch (e) {}
    if (!old || !old.key || old.key === key) return
    const sign = v => (v >= 0 ? '+' : '') + v + '%'
    const line = (n, a, c) => n + '：' + sign(a) + (a === c ? '（不变）' : ' → ' + sign(c) + (c > a ? ' ↑' : ' ↓'))
    const lines = [
      '根骨：' + old.gradeName + (old.gradeName === b.gradeName ? '（不变）' : ' → ' + b.gradeName),
      line('攻击', old.atkAll, b.atkAll),
      line('气血', old.hpAll, b.hpAll)
    ]
    const up = b.atkAll + b.hpAll >= old.atkAll + old.hpAll
    wx.showModal({
      title: up ? '新体测已生效 · 体魄精进' : '新体测已生效',
      content: lines.join('\n') + (up ? '' : '\n\n练回来，下次体测属性还会涨回去。'),
      showCancel: false, confirmText: '知道了'
    })
  },
  openBody() {
    const b = this.data.body
    if (!b) return
    this.ui('ui_tap')
    const lines = [
      '来自 ' + b.date + ' 的体测',
      '骨骼肌率 ' + (b.smr !== null && b.smr !== undefined ? b.smr + '%' : (b.muscleRate ? '未测（按肌肉率 ' + b.muscleRate + '%）' : '未测')) + ' → 攻击 +' + b.atkPct + '%',
      '体脂率 ' + (b.bodyFat ? b.bodyFat + '%' : '未测') + ' → 气血 +' + b.hpPct + '%',
      (b.byScore ? '体测仪评分 ' + b.deviceScore : '报告没有评分，按前两项推算') + ' → 根骨' + b.gradeName + '，攻击、气血各 +' + b.gradePct + '%',
      '',
      '每次新体测都按最新数值重算：练好了涨，练退了也会掉。'
    ]
    wx.showModal({ title: '体魄 · 根骨' + b.gradeName, content: lines.join('\n'), showCancel: false, confirmText: '知道了' })
  },
  goFitness() {
    wx.navigateTo({ url: '/pages/fitness/fitness' })
  },

  closeLevelUp() {
    const lu = this.data.levelUp
    if (!lu) return
    this.ui('ui_tap')
    this.setData({ luShow: false })
    setTimeout(() => { this.setData({ levelUp: null }); this.checkBodyChange() }, 260)
    api.call('xiuSeen', { level: lu.to }, { silent: true }).catch(() => {})
  },

  noop() {},

  // 换形象：体型（男修 / 女修）+ 发色。影响立绘和战斗里的纸娃娃，不改个人资料里的性别。
  // 前 3 次免费，之后每次收灵石（服务端算）；预览小图在 /xiu/char/preview/<体型>_<发型>.png
  pickFigure() {
    const lk = this.data.look || { figure: this.data.figure, hair: 'topknot', freeLeft: 3, cost: 0, hairs: [] }
    this.ui('ui_tap')
    this.setLk(lk.figure, lk.hair)
  },
  setLk(figure, hair) {
    const lk = this.data.look || { hairs: [] }
    const pv = (f, h) => abs('/xiu/char/preview/' + f + '_' + h + '.png?v=' + PREVIEW_V)
    this.setData({
      lk: {
        figure, hair,
        cards: [{ v: 'm', n: '男修', url: pv('m', hair) }, { v: 'f', n: '女修', url: pv('f', hair) }],
        hairs: (lk.hairs || []).map(h => ({ v: h.key, n: h.name, url: pv(figure, h.key) })),
        changed: figure !== lk.figure || hair !== lk.hair
      }
    })
  },
  lkFig(e) { this.ui('look_pick'); this.setLk(e.currentTarget.dataset.v, this.data.lk.hair) },
  lkHair(e) { this.ui('look_pick'); this.setLk(this.data.lk.figure, e.currentTarget.dataset.v) },
  lkClose() { this.ui('ui_tap'); this.setData({ lk: null }) },
  lkSave() {
    const lk = this.data.lk
    const look = this.data.look || {}
    if (!lk || !lk.changed) { this.setData({ lk: null }); return }
    const go = () => api.call('xiuFigure', { figure: lk.figure, hair: lk.hair }, { loading: '换装中' }).then(r => {
      this.setData({ lk: null })
      this.ui('look_save')
      if (r && r.charged) wx.showToast({ title: '灵石 -' + r.charged, icon: 'none' })
      this.load()
    })
    if (!look.cost) { go(); return }
    wx.showModal({
      title: '改形象', content: '免费次数用完了，这次要花 ' + look.cost + ' 灵石（现有 ' + ((this.data.wallet && this.data.wallet.stones) || 0) + '）。',
      confirmText: '改', success: r => { if (r.confirm) go() }
    })
  },

  // ---------- 跳转 ----------
  goPost() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/moments/post/post' })
  },

  goBag() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/bag/bag' })
  },

  goDuel() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/duel/duel' })
  },

  // ---- 静修：拉伸 / 放松 / 冥想打卡（不涨修为，推动奇遇）、养伤开关 ----
  openCalm() { this.ui('ui_tap'); this.setData({ calmOpen: true }) },
  closeCalm() { this.setData({ calmOpen: false }) },
  doCalm(e) {
    const kind = e.currentTarget.dataset.k
    if (this._calmBusy) return
    this._calmBusy = true
    api.call('xiuCalm', { kind }).then(r => {
      this._calmBusy = false
      this.ui('gain')
      this.setData({ rest: r.rest, qiyuReady: r.ready || 0 })
      wx.showToast({ title: r.name + '完成，奇遇有动静了', icon: 'none' })
    }, () => { this._calmBusy = false })
  },
  toggleInjury() {
    const on = !(this.data.rest && this.data.rest.injured)
    wx.showModal({
      title: on ? '开始养伤？' : '伤好了？',
      content: on ? '养伤期间奇遇链不用等训练，奇遇换成养伤的。伤好了回来点「出关」。' : '出关后有一次「伤愈出关」奇遇。回来练的时候先从轻的开始。',
      success: res => {
        if (!res.confirm) return
        api.call('xiuInjury', { on }).then(r => {
          this.ui('ui_tap')
          if (!on && r.healReady) wx.showToast({ title: '出关奇遇在告示栏等你', icon: 'none' })
          this.load()
        })
      }
    })
  },

  closeXpModal() {
    this.ui('ui_tap')
    this.setData({ xpModal: null })
  },
  goTribFromModal() {
    this.ui('ui_tap')
    this.setData({ xpModal: null })
    wx.navigateTo({ url: '/pages/trib/trib' })
  },
  claimMilestone() {
    if (this.data.msBusy) return
    this.ui('ui_tap')
    this.setData({ msBusy: true })
    api.call('xiuMilestoneClaim', {}, { silent: true }).then(r => {
      this.ui('gain')
      this.setData({ msBusy: false, wallet: r.wallet || this.data.wallet })
      wx.showToast({ title: r.testAccount ? (r.note || '测试账号不发放') : '获赠凝元丹 ×1，服丹可 +' + (r.pillXp || 100) + ' 修为', icon: 'none', duration: 2600 })
      this.load()
    }, err => {
      this.setData({ msBusy: false })
      wx.showToast({ title: err.message || '领取失败', icon: 'none' })
    })
  },
  usePill() {
    if (this.data.msBusy) return
    this.ui('ui_tap')
    this.setData({ msBusy: true })
    api.call('xiuPillUse', {}, { silent: true }).then(r => {
      this.ui('gain')
      const up = { msBusy: false, wallet: r.wallet || this.data.wallet }
      if (r.xpProgress) up.xpModal = Object.assign({ badge: '服丹炼化' }, r.xpProgress)
      this.setData(up)
      if (r.testAccount) wx.showToast({ title: r.note || '测试账号不入修为', icon: 'none' })
      this.load()
    }, err => {
      this.setData({ msBusy: false })
      wx.showToast({ title: err.message || '服丹失败', icon: 'none' })
    })
  },
  claimMijingFirst() {
    if (this.data.msBusy) return
    this.ui('ui_tap')
    this.setData({ msBusy: true })
    api.call('xiuMijingFirstClaim', {}, { silent: true }).then(r => {
      this.ui('gain')
      const up = { msBusy: false }
      if (r.xpProgress) up.xpModal = Object.assign({ badge: '秘境首通补领' }, r.xpProgress)
      this.setData(up)
      if (r.testAccount) wx.showToast({ title: r.note || '测试账号不补领', icon: 'none' })
      this.load()
    }, err => {
      this.setData({ msBusy: false })
      wx.showToast({ title: err.message || '补领失败', icon: 'none' })
    })
  },
  claimGift(e) {
    const code = e.currentTarget.dataset.code
    if (!code || this.data.msBusy) return
    this.ui('ui_tap')
    this.setData({ msBusy: true })
    api.call('xiuGiftClaim', { code }, { silent: true }).then(r => {
      this.ui('gain')
      this.setData({ msBusy: false, wallet: r.wallet || this.data.wallet })
      wx.showToast({ title: r.testAccount ? (r.note || '测试账号不参与礼包') : '已领取凝元丹 ×' + (r.pills || 1) + '，服丹即可入账修为', icon: 'none', duration: 2600 })
      this.load()
    }, err => {
      this.setData({ msBusy: false })
      wx.showToast({ title: err.message || '领取失败', icon: 'none' })
    })
  },

  goTasks() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/xiu/tasks/tasks' })
  },

  goMap() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/xiu/shanmen/shanmen' })
  },

  goMijing() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/mijing/mijing' })
  },
  goMarket() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/xiu/market/market' })
  },
  goLegacy() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/xiu/legacy/legacy' })
  },

  goSpells() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/spells/spells' })
  },
  goGongfa() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/xiu/gongfa/gongfa' })
  },
  goSchool() {
    this.ui('ui_tap')
    const s = this.data.school && this.data.school.key ? ('?s=' + this.data.school.key) : ''
    wx.navigateTo({ url: '/pages/xiu/school/school' + s })
  },
  openSponsor() {
    this.ui('ui_tap')
    this.setData({ sponsorOpen: true })
  },
  closeSponsor() {
    this.setData({ sponsorOpen: false })
  },

  goTrib() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/trib/trib' })
  },
  goDummy() {
    this.ui('ui_tap')
    wx.navigateTo({ url: '/pages/trib/trib?mode=dummy' })
  },

  onShareAppMessage() {
    const st = this.data.status
    return {
      title: st ? '我在炼体宗修到了「' + st.fullName + '」，一起来练' : '炼体宗：每一次训练都是修炼',
      path: '/pages/index/index'
    }
  }
})
