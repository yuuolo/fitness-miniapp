// 炼体者 · 战斗页（小程序原生 canvas）
//
// 与 H5 版的关系：战斗/渲染/数值全部来自 engine（迁移自 docs/rogue-game-m1.html），
// 这一层只负责三件事：拿到 canvas node 交给引擎、把引擎推上来的数据渲染成 WXML、把触摸转给引擎。
const createEngine = require('../engine/engine')
const { createHost } = require('../engine/host')
const api = require('../../../utils/api')

Page({
  data: {
    safeTop: 20,
    panel: 'start',      // start | '' | bag | dead
    hud: {},
    toasts: [],
    start: {},
    bag: null,
    dead: null,
    talents: [],
    // 帧数诊断条：engine 每 60 帧经 HOST.ui 推一次（真机排查卡顿用，默认不显示）
    fcnt: 0
  },

  onLoad(query) {
    this.query = query || {}
    let top = 20
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      top = (info.statusBarHeight || 20) + 6
    } catch (e) { /* 用默认值 */ }
    this.setData({ safeTop: top })
  },

  onReady() {
    this.boot()
  },

  onHide() {
    if (this.engine) this.engine.pause()
  },

  onShow() {
    if (this.engine) this.engine.resume()
  },

  boot() {
    const q = wx.createSelectorQuery()
    q.select('#stage').fields({ node: true, size: true }).exec(res => {
      const r = res && res[0]
      if (!r || !r.node) {
        wx.showToast({ title: '画布初始化失败', icon: 'none' })
        return
      }
      const canvas = r.node
      let dpr = 2
      try {
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
        dpr = Math.min(2, info.pixelRatio || 2)
      } catch (e) { /* 默认 2 */ }

      const ctx = canvas.getContext('2d')
      canvas.width = r.width * dpr
      canvas.height = r.height * dpr

      const host = createHost({
        canvas,
        ctx,
        dpr,
        width: r.width,
        height: r.height,
        query: this.query,
        setData: patch => this.setData(patch),
        request: payload => api.call(payload.action, payload.data || {}, { silent: true })
      })

      this.engine = createEngine(host)
      this.engine.start()
    })
  },

  // ---------- 触摸 → 摇杆 ----------
  onTouchStart(e) {
    if (!this.engine || !e.touches || !e.touches.length) return
    const t = e.touches[0]
    this.engine.onPointerDown(t.clientX, t.clientY)
  },
  onTouchMove(e) {
    if (!this.engine || !e.touches || !e.touches.length) return
    const t = e.touches[0]
    this.engine.onPointerMove(t.clientX, t.clientY)
  },
  onTouchEnd() {
    if (this.engine) this.engine.onPointerUp()
  },

  // ---------- HUD / 按钮 ----------
  tapSkill() { if (this.engine) this.engine.castSkill() },
  tapJump() { if (this.engine) this.engine.castJump() },
  tapBag() { if (this.engine) this.engine.toggleBag() },
  tapCloseBag() { if (this.engine) this.engine.closeBag() },

  tapStart() {
    if (!this.engine) return
    this.setData({ panel: '' })
    this.engine.startRun()
  },
  tapResume() {
    if (!this.engine) return
    this.setData({ panel: '' })
    this.engine.resumeRun()
  },

  // ---------- 背包交互 ----------
  tapItem(e) {
    const i = Number(e.currentTarget.dataset.i)
    if (this.engine) this.engine.useBagItem(i)
  },
  tapSlot(e) {
    const k = e.currentTarget.dataset.k
    if (this.engine) this.engine.unequipSlot(k)
  },

  // ---------- 结算：天赋加点 ----------
  tapTalent(e) {
    const k = e.currentTarget.dataset.k
    if (this.engine) this.engine.buyTalent(k)
  },

  back() {
    wx.navigateBack({ delta: 1 })
  },

  onUnload() {
    // destroy：停帧链并清掉引擎内部的自愈看门狗定时器，避免页面销毁后仍有 setData / 空转 interval
    if (this.engine) this.engine.destroy()
    this.engine = null
  }
})
