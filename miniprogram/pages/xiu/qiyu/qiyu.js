// 炼体宗 · 奇遇：一幕文字 + 几个选项；选完当场给结果，链的下一节隔几天解锁（这期间练过、静修或给同门打过气，到点就续）。
// 数据、检定、结算都在服务端（xiuQiyu / xiuQiyuChoose）；选了「拔剑」就去战斗页（trib?mode=qiyu）打一仗，回来接着看结果。
const api = require('../../../utils/api')

function abs(path) {
  if (!path) return ''
  if (/^https?:\/\//.test(path)) return path
  return api.base() + path
}

// 头图：把世界地图上这个区域截出来放大（宽 750rpx，高按比例，最多 360rpx）
function cropView(c) {
  if (!c) return null
  const k = 750 / c.sw
  const h = Math.min(360, Math.round(c.sh * k))
  return { url: abs(c.url), w: Math.round(c.w * k), h: Math.round(c.h * k), left: -Math.round(c.x * k), top: -Math.round((c.y + Math.max(0, c.sh - h / k) / 2) * k), boxH: h }
}

// 结果里的收获：标出扣掉的（红）和有没有拿到法宝
function resultView(r, extra) {
  const gains = (r.gains || []).map(t => ({ t, neg: /\s-\d/.test(t) }))
  return Object.assign({}, r, { gains, hasItem: gains.some(g => g.t.indexOf('法宝') === 0) }, extra)
}

// 页面参数不会自动解码（once:xxx 进来是 once%3Axxx）
function decodeKey(k) { try { return decodeURIComponent(String(k || '')) } catch (e) { return String(k || '') } }

Page({
  data: {
    loaded: false,
    err: '',
    v: null,        // 服务端给的这一幕
    crop: null,
    picked: -1,     // 正在提交的选项
    result: null,   // 刚选完的结果 { choice, lines, gains, state, hint, ending }
    shown: 0        // 文字逐行出现
  },

  onLoad(q) {
    // 页面参数在真机和开发者工具里都不会自动解码（once:xxx 会变成 once%3Axxx），这里解一次
    this.key = decodeKey(q && q.key)
  },

  onShow() {
    // 从战斗页回来：服务端已经结算，重新读这一幕（会带上结果）
    this.load(!!this._back)
    this._back = false
  },

  onUnload() {
    clearInterval(this._timer)
    if (this._tap) { try { this._tap.destroy() } catch (e) {} this._tap = null }
  },

  load(afterFight) {
    return api.call('xiuQiyu', { key: this.key }, { silent: this.data.loaded }).then(v => {
      const result = (v.state === 'wait' || v.state === 'done' || afterFight) && v.last
        ? resultView(v.last, { state: v.state, hint: v.hint || '', ending: v.ending || null, cont: v.state === 'ready' })
        : null
      this.setData({ loaded: true, err: '', v, crop: cropView(v.crop), result, picked: -1 })
      wx.setNavigationBarTitle({ title: v.title || '奇遇' })
      this.reveal(v.scene ? v.scene.lines.length : 0, !!result)
    }, err => this.setData({ loaded: true, err: (err && err.message) || '奇遇没加载出来' }))
  },

  // 一行一行显示；点一下全显示
  reveal(n, instant) {
    clearInterval(this._timer)
    if (instant) { this.setData({ shown: n }); return }
    this.setData({ shown: 1 })
    this._timer = setInterval(() => {
      const s = this.data.shown + 1
      this.setData({ shown: s })
      if (s >= n) clearInterval(this._timer)
    }, 650)
  },
  showAll() {
    const v = this.data.v
    if (v && v.scene && this.data.shown < v.scene.lines.length) { clearInterval(this._timer); this.setData({ shown: v.scene.lines.length }) }
  },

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

  choose(e) {
    const v = this.data.v
    const i = Number(e.currentTarget.dataset.i)
    const ch = v && v.choices && v.choices[i]
    if (!ch || this.data.picked >= 0) return
    if (!ch.ok) { wx.showToast({ title: ch.why, icon: 'none', duration: 2500 }); return }
    if (!v.playable) { wx.showToast({ title: '今天的奇遇用完了，明天再来', icon: 'none' }); return }
    this.tapSound()
    this.setData({ picked: i })
    api.call('xiuQiyuChoose', { key: this.key, scene: v.scene.id, i }).then(r => {
      if (r.fight) { this.goFight(); this.setData({ picked: -1 }); return }
      this.setData({
        picked: -1,
        result: resultView(r.result, { state: r.state, hint: r.hint || '', ending: r.ending || null, cont: r.state === 'ready' }),
        'v.karma': r.karma, 'v.title': r.title, 'v.left': r.left
      })
      wx.pageScrollTo({ scrollTop: 99999, duration: 300 })
    }, err => {
      this.setData({ picked: -1 })
      wx.showToast({ title: (err && err.message) || '没选上', icon: 'none', duration: 2500 })
      this.load()
    })
  },

  goFight() {
    this._back = true
    wx.navigateTo({ url: '/pages/trib/trib?mode=qiyu&key=' + encodeURIComponent(this.key) })
  },

  // 当场接着演的下一幕
  goOn() {
    this.tapSound()
    this.setData({ result: null })
    this.load()
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },

  goMap() {
    this.tapSound()
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/xiu/map/map' }) })
  },

  goBag() { wx.navigateTo({ url: '/pages/bag/bag' }) },
  goTrib() { wx.navigateTo({ url: '/pages/trib/trib' }) }
})
