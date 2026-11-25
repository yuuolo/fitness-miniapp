const api = require('../../utils/api')
const fmt = require('../../utils/format')
const features = require('../../utils/features')

Page({
  data: {
    id: '',
    loaded: false,
    disabled: false,
    isGame: false,
    features: {},
    competition: null,
    ranking: [],
    myRank: null,
    myEntries: []
  },

  onLoad(query) {
    this.setData({ id: (query || {}).id || '' })
  },

  onShow() {
    features.ensure().then(f => {
      this.setData({ features: f })
      if (f.rank === false) {
        this.setData({ disabled: true, loaded: true })
        return
      }
      this.setData({ disabled: false })
      this.load()
    })
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh())
  },

  load() {
    if (!this.data.id) return Promise.resolve()
    return api.call('competitionDetail', { id: this.data.id }).then(r => {
      const isGame = r.competition.kind === 'game'
      const unit = r.competition.unit
      // 游戏赛的 value 是「竞赛期内新推进的层数」，真正打到第几层在 extra.floor
      const decorate = x => {
        const ex = x.extra || {}
        const floor = Number(ex.floor) || 0
        const kills = Number(ex.kills) || 0
        return Object.assign(x, {
          // 只有带视频的成绩才显示播放入口
          hasVideo: !!x.videoUrl,
          valueText: isGame ? '第 ' + floor + ' 层' : x.value + ' ' + unit,
          subText: isGame
            ? '本次 +' + x.value + ' 层 · ' + kills + ' 杀 · ' + x.recordedText
            : x.recordedText + (x.note ? ' · ' + x.note : '')
        })
      }
      const ranking = (r.ranking || []).map(x => decorate(Object.assign(x, {
        // 「我」标记在这里算好，避免 WXML 里对可能为 null 的对象取属性
        isMe: !!(r.myRank && x.openid === r.myRank.openid)
      })))
      const myEntries = (r.myEntries || []).map(decorate)
      this.setData({
        loaded: true,
        isGame,
        competition: r.competition,
        ranking,
        myRank: r.myRank,
        myEntries
      })
      wx.setNavigationBarTitle({ title: r.competition.title })
    }, err => this.setData({ loaded: true, error: err.message }))
  },

  // 点击成绩上的视频：小程序原生播放器
  playVideo(e) {
    const url = e.currentTarget.dataset.url
    if (!url) return
    wx.previewMedia({ sources: [{ url, type: 'video' }] })
  },

  // 员工入口：给这场竞赛录成绩
  goEntry() {
    wx.navigateTo({
      url: '/pages/staff/competition-entry/competition-entry?id=' + this.data.id
    })
  },

  goManage() {
    wx.navigateTo({
      url: '/pages/staff/competition-edit/competition-edit?id=' + this.data.id
    })
  },

  goGame() {
    wx.navigateTo({ url: '/pages/game/game' })
  }
})
