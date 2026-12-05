const api = require('../../utils/api')
const fmt = require('../../utils/format')
const features = require('../../utils/features')

Page({
  data: {
    challengeBadge: 0,
    subscribeTickets: 0,
    loaded: false, initialized: true, me: null, roleName: '', isStaff: false, blockedText: '', features: {},
    xiuName: ''
  },

  // 自定义 tabBar 的高亮：真机上组件的 pageLifetimes.show 不一定触发，
  // 这里在每个 tab 页 onShow 主动同步一次，保证底部文字颜色跟得上
  syncTabBar() {
    const bar = typeof this.getTabBar === 'function' ? this.getTabBar() : null
    if (bar && typeof bar.refresh === 'function') bar.refresh()
  },

  onShow() {
    // 关掉的功能不再请求，避免每次进页面都吃一次「功能暂未开放」
    features.ensure().then(f => {
      if (f.challenge === false) this.setData({ challengeBadge: 0 })
      else this.loadChallengeBadge()
      // 微信提醒总闸关掉（或没有可提醒的业务）时不再请求票数
      if (f.notify === false || (f.rank === false && f.challenge === false)) this.setData({ subscribeTickets: 0 })
      else this.loadSubscribeTickets()
      if (f.xiuxian === false) this.setData({ xiuName: '' })
      else this.loadXiu()
    })
    this.syncTabBar()
    this.load()
  },

  load() {
    features.ensure().then(f => this.setData({ features: f || {} }))
    return api.call('home', {}, { silent: true }).then(res => {
      if (res.features) features.set(res.features)
      const me = res.me || {}
      this.setData({
        loaded: true,
        initialized: res.initialized,
        me,
        features: res.features || {},
        roleName: fmt.ROLE_NAMES[me.role] || '会员',
        isStaff: !!me.role && me.role !== 'member',
        blockedText: me.blockUntil > Date.now() ? '因缺席次数过多，' + fmt.fullDate(me.blockUntil) + ' 前暂停预约' : ''
      })
    }, err => this.setData({ loaded: true, initialized: false, me: null }))
  },

  // 昵称/头像/手机统一在「完善资料」页里改
  goProfile() {
    wx.navigateTo({ url: '/pages/profile/profile' })
  },



  goFitness() {
    wx.navigateTo({ url: '/pages/fitness/fitness' })
  },

  goRank() {
    wx.navigateTo({ url: '/pages/rank/rank' })
  },

  goCompetitions() {
    wx.navigateTo({ url: '/pages/competitions/competitions' })
  },

  // 算法说明书：评分、排行榜项目、能力图
  // 订阅待发提醒数量
  loadSubscribeTickets() {
    api.call('mySubscriptions', {}, { silent: true }).then(r => {
      const tickets = (r && r.topics) || {}
      const total = Object.keys(tickets).reduce((n, k) => n + (Number(tickets[k]) || 0), 0)
      this.setData({ subscribeTickets: total })
    }, () => {})
  },

  // 挑战待办红点
  loadChallengeBadge() {
    api.call('challengeSummary', {}, { silent: true }).then(r => {
      this.setData({ challengeBadge: (r && r.badge) || 0 })
    }, () => {})
  },

  goSubscribe() {
    wx.navigateTo({ url: '/pages/subscribe/subscribe' })
  },

  goChallenges() {
    wx.navigateTo({ url: '/pages/challenges/list/list' })
  },

  goActivity() {
    wx.navigateTo({ url: '/pages/activity/activity' })
  },

  goManual() {
    wx.navigateTo({ url: '/pages/manual/manual' })
  },

  goGame() {
    wx.navigateTo({ url: '/pages/game/game' })
  },

  // 炼体宗：菜单右侧显示当前境界
  loadXiu() {
    api.call('xiuMe', { lite: true }, { silent: true }).then(r => {
      this.setData({ xiuName: (r && r.status && r.status.fullName) || '' })
    }, () => {})
  },

  goXiu() {
    wx.navigateTo({ url: '/pages/xiu/xiu' })
  },

  goStaff() {
    wx.navigateTo({ url: '/pages/staff/index/index' })
  },

  bootstrap() {
    wx.showModal({
      title: '初始化系统',
      content: '你将成为管理员，并写入示例卡种、娱乐项目和未来 3 天的团课。只能执行一次。',
      success: r => {
        if (!r.confirm) return
        api.call('bootstrap', {}, { loading: '初始化中' }).then(() => {
          wx.showToast({ title: '初始化完成' })
          this.load()
        })
      }
    })
  }
})
