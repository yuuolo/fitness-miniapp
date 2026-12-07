// 炼体宗 · 世界地图（出关游历）：从洞府进来，点区域去对应的玩法。
// 区域、开放境界、地图图片和可点范围都由服务端 xiuMap 给（换图不用发版）；没到境界的区域盖着云雾。
const api = require('../../../utils/api')

function abs(path) {
  if (!path) return ''
  if (/^https?:\/\//.test(path)) return path
  return api.base() + path
}

Page({
  data: {
    loaded: false,
    err: '',
    map: null,        // { w, h（rpx）, url }
    regions: [],      // 每个区域：服务端字段 + 画面位置（rpx）
    sel: null,        // 打开的区域面板
    realmName: '',
    mijingLeft: 0
  },

  onLoad() {
    this._first = true
  },

  onShow() {
    this.load()
  },

  onUnload() {
    if (this._tap) { try { this._tap.destroy() } catch (e) {} this._tap = null }
  },

  load() {
    return api.call('xiuMap', {}, { silent: this.data.loaded }).then(r => {
      const art = r.art
      const k = 750 / art.w
      const px = v => Math.round(v * k)
      const regions = (r.regions || []).map(g => {
        const s = art.spots[g.key] || { x: 0, y: 0, w: 0, h: 0, lx: 0, ly: 0 }
        // 云雾比可点范围大一圈，盖得住边缘
        const cw = s.w * 1.3
        const ch = s.h * 1.3
        return Object.assign({}, g, {
          spot: { left: px(s.x), top: px(s.y), w: px(s.w), h: px(s.h) },
          cloud: { left: px(s.x + s.w / 2 - cw / 2), top: px(s.y + s.h / 2 - ch / 2), w: px(cw), h: px(ch) },
          label: { left: px(s.lx), top: px(s.ly) },
          hot: (g.kind === 'trib' && g.trib && g.trib.xpReady) || (g.key === 'shanmen' && g.duelNews > 0)
        })
      })
      this.setData({
        loaded: true, err: '',
        map: { w: 750, h: px(art.h), url: abs(art.url) },
        regions,
        realmName: r.realmName || '',
        mijingLeft: r.mijingLeft || 0
      })
      // 第一次进来：把山门滚到屏幕中间
      if (this._first) {
        this._first = false
        const sm = regions.find(g => g.key === 'shanmen')
        if (sm) {
          const sys = wx.getSystemInfoSync()
          const rpx = sys.windowWidth / 750
          const y = (sm.spot.top + sm.spot.h / 2) * rpx - sys.windowHeight / 2
          setTimeout(() => wx.pageScrollTo({ scrollTop: Math.max(0, y), duration: 0 }), 50)
        }
      }
    }, err => this.setData({ loaded: true, err: (err && err.message) || '地图没加载出来' }))
  },

  // 声音开关和洞府共用（xiuSound）
  tapSound() {
    let on = true
    try { on = wx.getStorageSync('xiuSound') !== 'off' } catch (e) {}
    if (!on) return
    try {
      if (!this._tap) {
        this._tap = wx.createInnerAudioContext()
        this._tap.src = api.base() + '/xiu/audio/ui_tap.mp3?v=3'
        this._tap.volume = 0.35
      }
      this._tap.stop(); this._tap.play()
    } catch (e) {}
  },

  tapRegion(e) {
    const g = this.data.regions.find(x => x.key === e.currentTarget.dataset.k)
    if (!g) return
    this.tapSound()
    this.setData({ sel: g })
  },
  closeSel() { this.setData({ sel: null }) },
  noop() {},

  // 面板里的按钮
  goHome() { this.tapSound(); wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/xiu/xiu' }) }) },
  goDuel() { this.tapSound(); this.setData({ sel: null }); wx.navigateTo({ url: '/pages/duel/duel' }) },
  goTrib() { this.tapSound(); this.setData({ sel: null }); wx.navigateTo({ url: '/pages/trib/trib' }) },
  goMijing() {
    const g = this.data.sel
    if (!g || !g.chapter) return
    this.tapSound()
    this.setData({ sel: null })
    wx.navigateTo({ url: '/pages/trib/trib?mode=mijing&chapter=' + g.chapter })
  }
})
