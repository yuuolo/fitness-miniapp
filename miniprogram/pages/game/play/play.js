// 炼体者 · 战斗页（小程序原生 canvas）
//
// 与 H5 版的关系：战斗/渲染/数值全部来自 engine（迁移自 docs/rogue-game-m1.html），
// 这一层只负责三件事：拿到 canvas node 交给引擎、把引擎推上来的数据渲染成 WXML、把触摸转给引擎。
const createEngine = require('../engine/engine')
const { createHost } = require('../engine/host')
const icons = require('../engine/icons')
const api = require('../../../utils/api')

Page({
  data: {
    safeTop: 20,
    bagH: 600,
    panel: '',      // '' | rooms | bag | dead（1.8.0：进游戏默认建房开打，不再有开始页）
    hud: {},
    toasts: [],
    banner: null,   // 1.8.2：首领大字广播 {t1,t2,kind}，引擎 2.4s 后自动清空
    start: {},
    // 引擎推送：房间状态 / 进行中房间列表 / 待批申请 / 等待批准 / 人数上限
    coop: { phase: 'idle', code: '', members: [], floor: 1, err: '', resume: null, rooms: [], reqs: [], pending: null, autoBoot: false, roomMax: 0, run: false },
    coopRun: false,      // 合作局进行中角标
    coopCnt: 1,          // 并肩人数
    coopArena: '',       // 场地形状（圆形 / 椭圆），合作局由引擎按人数下发
    bag: null,
    bagTab: 'items',   // 2.0：行李包分页 body | items | stash
    bagScrollTop: 0,
    choice: null,   // 1.9.8 训练三选一 {floor, opts:[{i,n,d,r,rn,c,lv}]}
    dead: null,
    // 帧数诊断条：engine 每 60 帧经 HOST.ui 推一次（真机排查卡顿用，默认不显示）
    fcnt: 0,
    // 引擎异常诊断：HOST.ui({ferr}) 推上来，wxml 顶部小字显示（正常为空）
    ferr: ''
  },

  onLoad(query) {
    this.query = query || {}
    // 分享卡片带入的合作房间码（?coop=XXXX）：开始面板显示一键加入
    let pendingCoop = ''
    try {
      pendingCoop = String((query && query.coop) || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)
    } catch (e) { pendingCoop = '' }
    let top = 20
    let winH = 700
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      top = (info.statusBarHeight || 20) + 6
      winH = info.windowHeight || winH
    } catch (e) { /* 用默认值 */ }
    // 2.0：行李包面板高度按真实窗口算（部分环境 100vh ≠ 可视高度），上方让出胶囊、下方留安全区
    const bagH = Math.max(360, winH - (top + 40) - 24)
    this.setData({ safeTop: top, bagH, pendingCoop })
  },

  onReady() {
    this.boot()
  },

  onHide() {
    if (this.engine) this.engine.pause()
  },

  onShow() {
    if (!this.engine) return
    this.engine.resume()
    // 1.8.7：切后台 / 锁屏 / 断网后回到前台，若房间连接已断就静默重连
    // （服务端保留席位 30 分钟，重连走 resumed 免审，不再需要手动点「回到房间」）
    try { this.engine.coopResume() } catch (e) {}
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
        setData: patch => this.relay(patch),
        request: payload => api.call(payload.action, payload.data || {}, { silent: true }),
        wsBase: api.base()
      })

      this.engine = createEngine(host)
      this.engine.start()
    })
  },

  // ---------- HUD 中转：武器技能原型变化 → 重画技能图标 ----------
  // 引擎每帧经 host.flush 推 hud 快照（skType = WEAPONS[].sk.type），
  // 换武器时这里捕捉变化，把 icons.js 的算法图标画进按钮里的小 canvas。
  relay(patch) {
    // 1.8.5：技能原型只在「真正带 hud 快照」的推送里比较。
    // createHost 把 HOST.ui() 也接到 relay，而 ui() 推的是 toasts / banner / panel /
    // fcnt / dead / coop ... 全都不带 hud；旧写法把副手 t2 兜底成 ''，任何一次 ui()
    // 都会把已装备的副手原型误清空，paintIcons() 再用 `|| 'arc'` 兜底画成剑气斩
    // （= 哑铃长剑的图标）。主手判断带 `skType &&` 会跳过，所以只有副手按钮中招。
    const h = patch && patch.hud
    let repaint = false
    if (h) {
      const t1 = h.skType || ''
      if (t1 && t1 !== this._skType) { this._skType = t1; repaint = true }
      const t2 = h.sk2Type || ''
      if (t2 !== this._sk2Type) { this._sk2Type = t2; repaint = true }
    }
    if (repaint) this.paintIcons()
    const wasBag = this.data.panel === 'bag'
    // 2.0：每次打开背包默认停在「包内」（有东西时），否则看「身上」
    if (patch && patch.panel === 'bag' && !wasBag) {
      const b = patch.bag || this.data.bag || {}
      patch = Object.assign({}, patch, { bagTab: (b.items && b.items.length) ? 'items' : 'body', bagScrollTop: 0 })
    }
    this.setData(patch)
    // 1.8.3：换武器时若技能图标因背包遮挡没画成，关背包后再补一次
    if (wasBag && patch && patch.panel === '') this.paintIcons()
    if (patch && patch.panel === 'bag' && this.data.bagTab === 'body') this.startDoll()
    else if (wasBag && patch && patch.panel && patch.panel !== 'bag') this.stopDoll()
  },

  // ---------- 背包人物预览：与游戏同源 hero() 渲染，开包期间呼吸动画 ----------
  startDoll() {
    if (this._dollRAF) return   // 动画已在跑
    const gen = this._dollGen = (this._dollGen || 0) + 1
    const q = wx.createSelectorQuery()
    q.select('#bagDoll').fields({ node: true, size: true })
    q.exec(res => {
      const r = res && res[0]
      if (!r || !r.node || !this.engine) return
      const node = r.node
      const w = r.width || 115, h = r.height || 150
      node.width = w * 2; node.height = h * 2   // 2 倍超采样
      const c = node.getContext('2d')
      c.setTransform(2, 0, 0, 2, 0, 0)
      this._dollCtx = { c, w, h, node }
      const loop = () => {
        if (gen !== this._dollGen || !this._dollCtx || this.data.panel !== 'bag' || this.data.bagTab !== 'body') {
          if (gen === this._dollGen) this._dollRAF = 0
          return
        }
        try { this.engine.renderDollTo(this._dollCtx.c, this._dollCtx.w, this._dollCtx.h, Date.now() / 1000) } catch (e) { /* 绘制失败不影响战斗 */ }
        this._dollRAF = this._dollCtx.node.requestAnimationFrame(loop)
      }
      this._dollRAF = this._dollCtx.node.requestAnimationFrame(loop)
    })
  },
  stopDoll() {
    this._dollGen = (this._dollGen || 0) + 1   // 让旧的动画循环自行退出
    this._dollCtx = null
    this._dollRAF = 0
  },

  // 2.0：行李包切页（身上 / 包内 / 仓库）
  tapBagTab(e) {
    const t = e.currentTarget.dataset.t
    if (!t || t === this.data.bagTab) return
    this.stopDoll()
    // scroll-top 同值不会触发滚动：先给一个微小差值再归零
    this.setData({ bagTab: t, bagScrollTop: this.data.bagScrollTop ? 0 : 0.1 }, () => {
      if (t === 'body') this.startDoll()
    })
  },

  paintIcons() {
    const q = wx.createSelectorQuery()
    q.select('#skIcon').fields({ node: true, size: true })
    q.select('#sk2Icon').fields({ node: true, size: true })
    q.select('#jpIcon').fields({ node: true, size: true })
    q.exec(res => {
      const sk = res && res[0], s2 = res && res[1], jp = res && res[2]
      if (sk && sk.node) this.paintIconNode(sk, c => icons.drawSkillIcon(c, 40, this._skType || 'arc'))
      // 1.8.5：副手没装备时画「空位占位」，绝不再兜底成 arc（剑气斩）让人误以为副手是剑
      if (s2 && s2.node) this.paintIconNode(s2, c => this._sk2Type
        ? icons.drawSkillIcon(c, 40, this._sk2Type)
        : icons.drawOffEmpty(c, 40))
      if (jp && jp.node) this.paintIconNode(jp, c => icons.drawJumpIcon(c, 40))
    })
  },

  paintIconNode(r, draw) {
    try {
      const node = r.node
      const size = Math.max(32, Math.round(r.width || 38))
      node.width = size * 2   // 2 倍超采样，图标线条锐利
      node.height = size * 2
      const c = node.getContext('2d')
      c.setTransform(2, 0, 0, 2, 0, 0)
      c.clearRect(0, 0, size, size)
      draw(c)
    } catch (e) { /* 图标失败不影响战斗 */ }
  },

  // ---------- 触摸 → 摇杆（多点触控：摇杆手指按 identifier 跟踪，与按钮手指并行） ----------
  onTouchStart(e) {
    if (!this.engine) return
    const ch = (e && e.changedTouches) || []
    for (const t of ch) {
      if (this._joyId == null) {
        this._joyId = t.identifier
        this.engine.onPointerDown(t.clientX, t.clientY, t.identifier)
      }
    }
  },
  onTouchMove(e) {
    if (!this.engine || this._joyId == null) return
    for (const t of (e && e.touches) || []) {
      if (t.identifier === this._joyId) { this.engine.onPointerMove(t.clientX, t.clientY, t.identifier); return }
    }
  },
  onTouchEnd(e) {
    if (!this.engine || this._joyId == null) return
    for (const t of (e && e.changedTouches) || []) {
      if (t.identifier === this._joyId) {
        this._joyId = null
        this.engine.onPointerUp(t.identifier)
        return
      }
    }
  },

  // ---------- HUD / 按钮 ----------
  tapSkill() { if (this.engine) this.engine.castSkill() },
  tapSkill2() { if (this.engine) this.engine.castSkill2() },
  tapUnequipOff() { if (this.engine) this.engine.unequipOff() },
  tapJump() { if (this.engine) this.engine.castJump() },
  tapBag() { if (this.engine) this.engine.toggleBag() },
  tapCloseBag() { if (this.engine) this.engine.closeBag() },
  tapClearBag() { if (this.engine) this.engine.clearBag() },
  tapMute() { if (this.engine) this.engine.toggleMute() },
  // 1.8.0：合作即时，没有主动暂停；切后台由引擎静默冻结、回来自动续帧
  tapReboot() {
    if (!this.engine) return
    this.setData({ panel: '' })
    this.engine.coopReboot()
  },
  // ---------- 角色档案 / 成就排行榜 ----------
  tapChar() { wx.navigateTo({ url: '/pages/game/char/char' }) },
  tapAch() { wx.navigateTo({ url: '/pages/game/ach/ach' }) },
  tapHelp() { wx.navigateTo({ url: '/pages/game/help/help' }) },

  // ---------- 合作房间（1.8.0：默认建房 + 房间列表 + 一次性许可） ----------
  tapRooms() { if (this.engine) this.engine.coopOpenRooms() },
  tapCloseRooms() { if (this.engine) this.engine.coopClosePanel() },
  tapRefreshRooms() { if (this.engine) this.engine.coopOpenRooms() },
  tapRequestJoin(e) {
    const code = e.currentTarget.dataset.code
    if (this.engine && code) this.engine.coopRequestJoin(code)
  },
  tapApprove(e) {
    const id = e.currentTarget.dataset.id
    if (this.engine && id) this.engine.coopApprove(id)
  },
  tapReject(e) {
    const id = e.currentTarget.dataset.id
    if (this.engine && id) this.engine.coopReject(id)
  },
  // 房主/队员离线后回来：凭本地保存的房间码原位重进，并直接接着原层开打
  tapCoopRejoin() {
    if (!this.engine || this.data.coop.phase === 'busy') return
    this.engine.coopRejoin()
  },
  // 好友点分享卡片 → 触发转发菜单；房间内分享自动带码
  onShareAppMessage() {
    const code = (this.data.coop && this.data.coop.code) || ''
    return code
      ? { title: '👥 并肩闯关！点卡片申请加入房间 ' + code, path: '/pages/game/play/play?coop=' + code }
      : { title: '炼体者 · 身体数据驱动的地下城', path: '/pages/game/play/play' }
  },
  // 离开房间 = 重新建一间房继续打（游戏始终有房、始终即时）
  tapCoopLeave() {
    if (!this.engine) return
    this.setData({ panel: '' })
    this.engine.coopReboot()
  },

  // ---------- 背包交互 ----------
  tapItem(e) {
    const i = Number(e.currentTarget.dataset.i)
    if (this.engine) this.engine.useBagItem(i)
  },
  tapItemHand(e) {
    const d = e.currentTarget.dataset
    if (this.engine) this.engine.useBagItem(Number(d.i), d.hand)
  },
  tapSlot(e) {
    const k = e.currentTarget.dataset.k
    if (this.engine) this.engine.unequipSlot(k)
  },
  // 1.9.8：训练三选一
  tapPickUp(e) {
    const i = Number(e.currentTarget.dataset.i)
    if (this.engine) this.engine.pickUpgrade(i)
  },
  // 1.9.7：仓库 —— 取出到行李包（再在包里穿戴）/ 丢弃（唯一的真正删除，先确认）
  tapStashTake(e) {
    const i = Number(e.currentTarget.dataset.i)
    if (this.engine) this.engine.stashTake(i)
  },
  tapStashDrop(e) {
    const d = e.currentTarget.dataset
    const i = Number(d.i)
    wx.showModal({
      title: '丢弃这件？',
      content: (d.name || '这件物品') + '\n丢弃后无法找回。',
      confirmText: '丢弃',
      confirmColor: '#E05A4E',
      success: r => { if (r.confirm && this.engine) this.engine.stashDrop(i) }
    })
  },
  // 1.8.8：点已穿的五官标签 → 卸下，回到默认造型
  tapLookSlot(e) {
    const k = e.currentTarget.dataset.k
    if (this.engine) this.engine.unequipLook(k)
  },

  back() {
    wx.navigateBack({ delta: 1 })
  },

  onUnload() {
    // destroy：停帧链并清掉引擎内部的自愈看门狗定时器，避免页面销毁后仍有 setData / 空转 interval
    this.stopDoll()
    if (this.engine) this.engine.destroy()
    this.engine = null
  }
})
