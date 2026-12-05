const api = require('../../utils/api')
const subscribe = require('../../utils/subscribe')
const heroAnim = require('../../utils/hero-anim')
const sfx = require('../../utils/sfx')
const fmt = require('../../utils/format')
const features = require('../../utils/features')
// 六边形能力图：取值规则和 SVG 绘制放在 utils 里，和会员比对页共用一套
const radar = require('../../utils/radar')

// tabBar 页面必须用 switchTab，其它用 navigateTo
const TAB_PAGES = [
  '/pages/index/index',
  '/pages/moments/moments',
  '/pages/mine/mine'
]

// 条形图比例：以第一名为 100%，其它按比例算出宽度
// 最小值给 4%，避免最后几名短到看不见
function withPct(list, unit) {
  const top = list.length ? Number(list[0].value) || 0 : 0
  return list.map(it => Object.assign({}, it, {
    pct: top > 0 ? Math.max(4, Math.round(((Number(it.value) || 0) / top) * 100)) : 0,
    unit: it.unit || unit || 'kg'
  }))
}

Page({
  data: {
    loaded: false,
    initialized: true,
    me: null,
    features: {},
    // 管理员在后台配好的首页模块顺序
    layout: [],
    hasBlock: {},
    rankTop: [],
    rankMe: null,
    rankTotal: 0,
    rankName: '卧推',
    rankUnit: 'kg',
    rankNote: '',
    scoreRank: 0,
    competitions: [],
    moments: [],
    // 快捷入口：六边形能力图（排行榜格子）
    radarSvg: '',
    radarScore: null,
    radarEmpty: true,
    radarNote: '',
    // 快捷入口：最近两条动态的缩略图（友圈格子）
    momentThumbs: [],
    // 会员挑战模块
    challengeBadge: 0,
    challengeCounts: {},
    challengeActive: 0,
    challengePreview: [],
    // 欢迎栏里的运动小人（Canvas 动画，姿势每天一个）
    heroPoseKey: '',
    heroPoseName: '',
    heroFigSize: 78,
    figureState: '',
    // 2.0 炼体宗修炼卡
    xiu: null,
    // 快捷入口：秘境格子
    mjTile: null
  },

  // 首页挑战模块：待办数字 + 进行中预览
  loadChallengeSummary() {
    api.call('challengeSummary', {}, { silent: true }).then(r => {
      const preview = ((r && r.preview) || []).map(p => Object.assign({}, p, {
        countdownText: this.countdown(p.deadline)
      }))
      this.setData({
        challengeBadge: (r && r.badge) || 0,
        challengeCounts: r || {},
        challengeActive: (r && r.active) || 0,
        challengePreview: preview
      })
    }, () => {})
  },

  // 倒计时文案（与挑战大厅一致）
  countdown(ts) {
    const left = Number(ts) - Date.now()
    if (!ts || left <= 0) return ''
    const m = Math.floor(left / 60000)
    const h = Math.floor(m / 60)
    if (h > 0) return h + ' 小时 ' + (m % 60) + ' 分'
    return Math.max(1, m) + ' 分钟'
  },

  goChallengeDetail(e) {
    wx.navigateTo({ url: '/pages/challenges/detail/detail?id=' + e.currentTarget.dataset.id })
  },

  // 打开小程序时提示订阅（微信要求必须用户点击才能弹授权，所以是「提示 + 一键订阅」）
  // 只在没有待发提醒时提示，且一天最多提示一次，避免打扰
  promptSubscribe() {
    if (this._prompted) return
    this._prompted = true
    // 「微信提醒」总闸关掉时连提示都不弹
    if (!features.enabled('notify')) return
    api.call('mySubscriptions', {}, { silent: true }).then(r => {
      const topics = (r && r.topics) || {}
      const total = Object.keys(topics).reduce((n, k) => n + (Number(topics[k]) || 0), 0)
      if (total > 0) return
      const today = new Date().toISOString().slice(0, 10)
      let last = ''
      try { last = wx.getStorageSync('subscribePromptDate') || '' } catch (e) {}
      if (last === today) return
      wx.showModal({
        title: '开启微信提醒？',
        content: '友圈有新视频、竞赛有变化、排行榜更新时，会推送到你的微信。',
        confirmText: '一键订阅',
        cancelText: '以后再说',
        success: res => {
          if (!res.confirm) return
          try { wx.setStorageSync('subscribePromptDate', today) } catch (e) {}
          subscribe.subscribeAllContent().then(r2 => {
            const accepted = (r2 && r2.accepted) || []
            if (!accepted.length) {
              wx.showToast({ title: '订阅没成功，可到「我的-微信提醒」再试', icon: 'none' })
              return
            }
            wx.showToast({ title: '已订阅，有新内容会通知你' })
            this.loadSubscribeTickets && this.loadSubscribeTickets()
          })
        }
      })
    }, () => {})
  },

  goChallenges() {
    wx.navigateTo({ url: '/pages/challenges/list/list' })
  },

  onShow() {
    // 会员挑战关掉时不再请求待办汇总（服务端同样会拦，这里省掉一次 400）
    features.ensure().then(f => {
      if (f.challenge === false) {
        this.setData({ challengeBadge: 0, challengeCounts: {}, challengeActive: 0, challengePreview: [] })
      } else {
        this.loadChallengeSummary()
      }
      // 竞赛与挑战都关了，就没有可订阅的内容，别再弹授权
      if (!(f.rank === false && f.challenge === false)) this.promptSubscribe()
    })
    if (this.data.heroPoseKey && !this.heroAnimOn) this.startHeroAnim()
    this.syncTabBar()
    this.load()
  },

  // 自定义 tabBar 的高亮：真机上组件的 pageLifetimes.show 不一定触发，
  // 这里在每个 tab 页 onShow 主动同步一次，保证底部文字颜色跟得上
  syncTabBar() {
    const bar = typeof this.getTabBar === 'function' ? this.getTabBar() : null
    if (bar && typeof bar.refresh === 'function') bar.refresh()
  },

  // 今天的日期（北京时间），用来给「每天一个动作」做种子
  todayStr() {
    const d = new Date(Date.now() + 8 * 3600e3)
    const p = n => (n < 10 ? '0' + n : '' + n)
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate())
  },

  // 欢迎栏小人：Canvas 逐帧动画，动作每天固定一个
  startHeroAnim() {
    this.stopHeroAnim()
    if (!this.data.heroPoseKey) return
    const query = this.createSelectorQuery
      ? this.createSelectorQuery()
      : wx.createSelectorQuery()
    query.select('#heroFig').fields({ node: true, size: true }).exec(res => {
      const hit = res && res[0]
      if (!hit || !hit.node) return
      const canvas = hit.node
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      const dpr = info.pixelRatio || 2
      const size = hit.width || this.data.heroFigSize
      canvas.width = Math.round(size * dpr)
      canvas.height = Math.round(size * dpr)
      const ctx = canvas.getContext('2d')
      const gender = (this.data.me && this.data.me.gender) || 'male'
      // 每个动作可以有自己的循环时长（硬拉要留出顶部停顿）
      const periodOf = () => (heroAnim.cycleOf ? heroAnim.cycleOf(this.data.heroPoseKey) : 2200)
      this.heroAnimOn = true
      let start = 0
      this.heroFrames = 0
      const step = ts => {
        if (!this.heroAnimOn) return
        if (!start) start = ts
        const period = periodOf()
        const phase = ((ts - start) % period) / period
        this.heroFrames++
        heroAnim.drawCanvas(ctx, this.data.heroPoseKey, gender, phase, size, dpr)
        if (canvas.requestAnimationFrame) canvas.requestAnimationFrame(step)
      }
      if (canvas.requestAnimationFrame) {
        canvas.requestAnimationFrame(step)
      } else {
        // 兜底：老版本没有 requestAnimationFrame 时用定时器
        this.heroTimer = setInterval(() => {
          if (!this.heroAnimOn) return
          const ts = Date.now()
          if (!start) start = ts
          const period = periodOf()
          heroAnim.drawCanvas(ctx, this.data.heroPoseKey, gender, ((ts - start) % period) / period, size, dpr)
        }, 40)
      }
    })
  },

  // 点小人：先切成跑步姿势往右跑掉，再换个动作从左边跑回来
  tapFigure() {
    if (this.figureBusy || !this.data.heroPoseKey) return
    this.figureBusy = true
    this.clearFigureTimers()

    // 记住点之前的动作，换动作时避开它（否则可能换回同一个）
    this.prevFigureKey = this.data.heroPoseKey
    // 1) 变成跑步姿势，同时容器往右滑出（0.9s）
    sfx.playRunAway()
    this.setData({ heroPoseKey: 'run', heroPoseName: '跑步', figureState: 'run' })

    this.figureTimers.push(setTimeout(() => {
      // 2) 瞬间移到左侧画面外，并换一个动作
      const next = this.pickOtherPose()
      this.setData({
        figureState: 'reenter',
        heroPoseKey: next.key,
        heroPoseName: next.name
      })
      this.figureTimers.push(setTimeout(() => {
        // 3) 从左边滑回原位，配一声「啵」
        sfx.playAppear()
        this.setData({ figureState: '' })
        this.figureTimers.push(setTimeout(() => { this.figureBusy = false }, 600))
      }, 80))
    }, 900))
  },

  // 换一个和当前不同的动作
  pickOtherPose() {
    const cur = this.data.heroPoseKey
    const prev = this.prevFigureKey
    const list = heroAnim.POSES.filter(p => p.key !== cur && p.key !== prev)
    const pool = list.length ? list : heroAnim.POSES
    return pool[Math.floor(Math.random() * pool.length)]
  },

  clearFigureTimers() {
    (this.figureTimers || []).forEach(t => clearTimeout(t))
    this.figureTimers = []
  },

  stopHeroAnim() {
    this.heroAnimOn = false
    this.clearFigureTimers()
    this.figureBusy = false
    if (this.heroTimer) {
      clearInterval(this.heroTimer)
      this.heroTimer = null
    }
  },

  onHide() {
    this.stopHeroAnim()
  },

  onUnload() {
    this.stopHeroAnim()
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh())
  },

  load() {
    return api.call('home', {}, { silent: !this.data.loaded }).then(res => {
      // 后端在 home 里顺带返回功能开关，顺便同步给 tabBar 等订阅者
      if (res.features) features.set(res.features)

      const blocks = res.layout || []
      // 快速判断「首页有没有这个模块」，用来决定要不要额外请求数据
      const hasBlock = {}
      blocks.forEach(b => { hasBlock[b.type] = true })

      // 欢迎栏的小人：每个人的动作各不相同，同一个人一天内固定
      const seed = (res.me && (res.me._id || res.me.phone || res.me.nickName)) || ''
      const fig = heroAnim.poseOfDay(seed, this.todayStr())

      this.setData({
        loaded: true,
        initialized: res.initialized,
        me: res.me,
        features: res.features || {},
        layout: blocks,
        hasBlock,
        heroPoseKey: fig.key,
        heroPoseName: fig.name
      })
      this.startHeroAnim()

      this.loadExtras(hasBlock, res.features || {})

      // 头像 / 昵称 / 手机号没填完：直接强制跳到完善资料（页面栈只留那一页）
      if (res.me && !res.me.profileReady) this.promptProfile()
    })
  },

  // 按布局里实际出现的模块，只拉需要的附加数据
  loadExtras(hasBlock, feat) {
    if (hasBlock.xiu && feat.xiuxian !== false) this.loadXiu()
    if (hasBlock.rank && feat.rank !== false) this.loadRank()
    else this.setData({ rankTop: [], rankMe: null, rankTotal: 0 })

    if (hasBlock.competitions && feat.rank !== false) this.loadCompetitions()
    if (hasBlock.moments && feat.moments !== false) this.loadMoments()
    // 快捷入口里的能力图（排行榜格子）
    if (hasBlock.quick && feat.fitness !== false) {
      this.loadRadar()
      if (feat.rank !== false) this.loadScoreRank()
    }
    // 快捷入口里的友圈缩略图：即使没有「友圈预览」模块也要拉
    if (hasBlock.quick && feat.moments !== false && !hasBlock.moments) this.loadMoments()
    // 快捷入口里的秘境格子（2.0 取代原「炼体者 / 无尽试炼」肉鸽格子）
    if (hasBlock.quick && feat.xiuxian !== false) this.loadMijingTile()
  },

  loadMijingTile() {
    return api.call('xiuMijing', {}, { silent: true }).then(r => {
      const open = (r.chapters || []).filter(c => c.unlocked)
      const stars = (r.chapters || []).reduce((a, c) => a + (c.stars || 0), 0)
      this.setData({ mjTile: { left: r.attempts ? r.attempts.left : 0, open: open.length, stars, next: open.length ? open[open.length - 1].name : '' } })
    }, () => {})
  },


  // 炼体宗修炼卡：境界、再练几次突破、本周名次（lite：不带明细）
  loadXiu() {
    return api.call('xiuMe', { lite: true }, { silent: true }).then(r => {
      const st = r.status || {}
      const wk = r.week || {}
      this.setData({
        xiu: {
          fullName: st.fullName || '',
          pct: st.pct || 0,
          hint: st.hint || '',
          portrait: st.art && st.art.portrait ? api.base() + st.art.portrait : '',
          weekGain: wk.gain || 0,
          weekRank: wk.rank || 0,
          levelUp: !!r.levelUp,
          first: !!(r.levelUp && r.levelUp.first)
        }
      })
    }, () => {})
  },

  goXiu() {
    wx.navigateTo({ url: '/pages/xiu/xiu' })
  },

  // 快捷入口：拉自己的身体数据，算六边形能力图
  // 综合评分榜里我的名次（给快捷入口显示）
  loadScoreRank() {
    return api.call('leaderboard', { lift: 'score' }, { silent: true }).then(r => {
      const me = r.me
      this.setData({ scoreRank: me ? me.rank : 0, scoreTop: (r.top || []).slice(0, 3) })
    }, () => {})
  },

  loadRadar() {
    return api.call('myFitness', {}, { silent: true }).then(f => {
      const r = radar.axesOf(f)
      this.setData({
        radarEmpty: r.empty,
        radarScore: r.empty ? null : Math.round(r.score),
        radarSvg: r.empty ? '' : radar.toSvg([{ values: r.values, color: radar.COLOR_ME }]),
        radarValues: r.values,
        // 缺体重时力量轴按绝对重量估算，界面上要说明一句
        radarNote: r.estimated ? '缺体重，力量按绝对重量估算' : ''
      })
    }, () => {})
  },

  // 首页展示排行榜前 5，并算出条形图比例
  // 排行榜预览：不指定项目，服务端会挑「最近有成绩更新」的那一项
  loadRank() {
    return api.call('leaderboard', { period: 'week' }, { silent: true }).then(r => {
      this.setData({
        rankTop: withPct((r.top || []).slice(0, 5), r.unit),
        rankMe: r.me,
        rankTotal: r.total,
        rankName: r.liftName || '力量',
      rankUnit: r.unit || 'kg',
      rankNote: r.autoPicked ? '最近有更新' : ''
      })
    }, () => {})
  },

  loadCompetitions() {
    return api.call('competitionList', {}, { silent: true }).then(r => {
      const list = (r.list || [])
        .filter(c => c.status === 'active' || c.status === 'upcoming')
        .slice(0, 3)
      this.setData({ competitions: list })
    }, () => {})
  },

  loadMoments() {
    return api.call('momentList', {}, { silent: true }).then(r => {
      const raw = r.list || []
      // 友圈预览：作者名/时间/首图（服务端字段是 authorName / time / media）
      const list = raw.slice(0, 3).map(m => {
        const first = (m.media || [])[0] || null
        return {
          _id: m._id,
          authorName: m.authorName || '会员',
          content: (m.content || '').slice(0, 40),
          image: first ? (first.thumb || first.fileID || '') : '',
          isVideo: !!(first && first.type === 'video'),
          timeText: m.time || ''
        }
      })

      // 快捷入口缩略图：最近两条有图片或视频的动态
      const momentThumbs = []
      for (const m of raw) {
        const first = (m.media || [])[0]
        if (!first) continue
        momentThumbs.push({
          src: first.thumb || first.fileID || '',
          video: first.type === 'video'
        })
        if (momentThumbs.length >= 2) break
      }

      this.setData({ moments: list, momentThumbs })
    }, () => {})
  },

  promptProfile() {
    // 资料是硬性门槛：头像、昵称、手机号缺一项都不让继续用
    // reLaunch 之后页面栈只有资料页，左上角没有返回按钮，跳不过去
    setTimeout(() => api.gotoProfile(true, '/pages/index/index'), 200)
  },

  // ---------- 跳转 ----------

  navTo(url) {
    if (!url) return
    const clean = url.split('?')[0]
    if (TAB_PAGES.indexOf(clean) >= 0) wx.switchTab({ url: clean })
    else wx.navigateTo({ url })
  },

  // 自定义快捷入口 / 通用链接
  goLink(e) {
    this.navTo(e.currentTarget.dataset.page)
  },


  goProfile() {
    wx.navigateTo({ url: '/pages/profile/profile' })
  },



  goMoments() {
    wx.switchTab({ url: '/pages/moments/moments' })
  },


  // 快捷入口的「排行榜」= 综合评分榜；预览模块的「查看全部」= 当前力量榜
  goRank() {
    wx.navigateTo({ url: '/pages/rank/rank?lift=score' })
  },

  goRankLift() {
    wx.navigateTo({ url: '/pages/rank/rank' })
  },

  goMijingTile() {
    wx.navigateTo({ url: '/pages/mijing/mijing' })
  },


  goCompetitions() {
    wx.navigateTo({ url: '/pages/competitions/competitions' })
  },

  goCompetition(e) {
    wx.navigateTo({ url: '/pages/competition-detail/competition-detail?id=' + e.currentTarget.dataset.id })
  },

  goMine() {
    wx.switchTab({ url: '/pages/mine/mine' })
  }
})
