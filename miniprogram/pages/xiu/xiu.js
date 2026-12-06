// 炼体宗 · 修炼页（修仙版第一步）
// 洞府场景（像素风立绘 + 竖版背景，图片都放服务器）+ 境界进度 + 宗门周榜 / 修为明细 / 境界墙
// 修为全部由服务端从训练和友圈打卡推导（lib/xiu.js），这里只展示。
const api = require('../../utils/api')
const features = require('../../utils/features')

// 立绘、背景都是按同一像素比例画的：背景 288×512，人物 128×192，法相 256×256（单位：美术像素）
// 页面宽 750rpx ⇒ 1 美术像素 = 750/288 rpx
const PX = 750 / 288
// 换形象预览小图的缓存版本（public/xiu/char/preview 换图时 +1）
const PREVIEW_V = 1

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
    fxUrl: '',
    aura: '',
    // 突破动画
    levelUp: null,
    luShow: false,
    luHero: '',
    canGame: true,
    canPost: true,
    figure: 'm',
    figureChosen: false,
    look: null,         // 服务端 lookView：{ figure, hair, freeLeft, cost, hairs }
    lk: null,           // 换形象面板：{ figure, hair, cards: [...], hairs: [...] }
    // 第二步：洞府闭关 / 灵石灵草 / 破境机缘
    idle: null,
    wallet: { stones: 0, herbs: 0 },
    chances: null,
    claiming: false,
    gainFx: '',
    trib: null,
    breaks: [],
    duelNews: 0
  },

  onLoad() {
    features.ensure().then(f => this.setData({ canPost: f.moments !== false }))
    this.fitScene()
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

  onShow() {
    this.syncTabBar()
    this.load()
    // 闭关所得随时间涨：页面开着时每 2 分钟刷新一次
    if (this._idleTimer) clearInterval(this._idleTimer)
    this._idleTimer = setInterval(() => this.refreshIdle(), 120e3)
    if (this.data.boardLoaded || this.data.tab === 'board') this.loadBoard()
  },

  onHide() {
    if (this._idleTimer) { clearInterval(this._idleTimer); this._idleTimer = null }
  },

  onUnload() {
    if (this._idleTimer) { clearInterval(this._idleTimer); this._idleTimer = null }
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
    this.setData({ claiming: true })
    api.call('xiuIdleClaim', {}, { silent: true }).then(r => {
      const parts = []
      if (r.xp) parts.push('修为 +' + r.xp)
      if (r.stones) parts.push('灵石 +' + r.stones)
      if (r.herbs) parts.push('灵草 +' + r.herbs)
      this.setData({ claiming: false, gainFx: parts.join('  '), wallet: r.wallet || this.data.wallet })
      setTimeout(() => this.setData({ gainFx: '' }), 2200)
      this.load()
    }, err => {
      this.setData({ claiming: false })
      wx.showToast({ title: err.message || '收取失败', icon: 'none' })
    })
  },

  onPullDownRefresh() {
    Promise.all([this.load(), this.loadBoard()]).then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh())
  },

  load() {
    return api.call('xiuMe', {}, { silent: this.data.loaded }).then(r => {
      const st = r.status || {}
      const art = st.art || {}
      // 「筑基中期」拆成大字「筑基」+ 小字「中期」（WXML 里不能调字符串方法）
      st.layerName = st.fullName && st.name && st.fullName !== st.name ? st.fullName.slice(st.name.length) : ''
      this.setData({
        loaded: true,
        status: st,
        week: r.week || null,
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
        wallet: r.wallet || { stones: 0, herbs: 0 },
        chances: r.chances || null,
        trib: r.trib || null,
        canPractice: !!r.canPractice,
        duelNews: r.duelNews || 0
      })
      if (r.levelUp) this.showLevelUp(r.levelUp, st)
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
    const tab = e.currentTarget.dataset.t
    if (tab === this.data.tab) return
    this.setData({ tab })
    if ((tab === 'board' || tab === 'wall') && !this.data.boardLoaded) this.loadBoard()
  },

  moreLedger() {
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
      luShow: false
    })
    setTimeout(() => this.setData({ luShow: true }), 30)
  },

  closeLevelUp() {
    const lu = this.data.levelUp
    if (!lu) return
    this.setData({ luShow: false })
    setTimeout(() => this.setData({ levelUp: null }), 260)
    api.call('xiuSeen', { level: lu.to }, { silent: true }).catch(() => {})
  },

  noop() {},

  // 换形象：体型（男修 / 女修）+ 发色。影响立绘和战斗里的纸娃娃，不改个人资料里的性别。
  // 前 3 次免费，之后每次收灵石（服务端算）；预览小图在 /xiu/char/preview/<体型>_<发型>.png
  pickFigure() {
    const lk = this.data.look || { figure: this.data.figure, hair: 'topknot', freeLeft: 3, cost: 0, hairs: [] }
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
  lkFig(e) { this.setLk(e.currentTarget.dataset.v, this.data.lk.hair) },
  lkHair(e) { this.setLk(this.data.lk.figure, e.currentTarget.dataset.v) },
  lkClose() { this.setData({ lk: null }) },
  lkSave() {
    const lk = this.data.lk
    const look = this.data.look || {}
    if (!lk || !lk.changed) { this.setData({ lk: null }); return }
    const go = () => api.call('xiuFigure', { figure: lk.figure, hair: lk.hair }, { loading: '换装中' }).then(r => {
      this.setData({ lk: null })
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
    wx.navigateTo({ url: '/pages/moments/post/post' })
  },

  goBag() {
    wx.navigateTo({ url: '/pages/bag/bag' })
  },

  goDuel() {
    wx.navigateTo({ url: '/pages/duel/duel' })
  },

  goMijing() {
    wx.navigateTo({ url: '/pages/mijing/mijing' })
  },

  goSpells() {
    wx.navigateTo({ url: '/pages/spells/spells' })
  },

  goTrib() {
    wx.navigateTo({ url: '/pages/trib/trib' })
  },

  onShareAppMessage() {
    const st = this.data.status
    return {
      title: st ? '我在炼体宗修到了「' + st.fullName + '」，一起来练' : '炼体宗：每一次训练都是修炼',
      path: '/pages/index/index'
    }
  }
})
