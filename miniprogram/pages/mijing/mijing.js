// 炼体宗 · 秘境：章节列表（解锁境界、星数、今日次数）
const api = require('../../utils/api')

const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a', 五行: '#c9b8ff' }

Page({
  data: { d: null },

  onShow() { this.load() },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh()) },

  load() {
    return api.call('xiuMijing', {}, { silent: !!this.data.d }).then(r => {
      const base = api.base()
      r.chapters = (r.chapters || []).map(c => Object.assign(c, { color: ELEM_COLOR[c.elem], bgUrl: base + c.bg, starArr: [1, 2, 3].map(i => i <= c.stars) }))
      r.more = (r.more || []).map(c => Object.assign(c, { color: ELEM_COLOR[c.elem] }))
      this.setData({ d: r })
    }, () => {})
  },

  open(e) {
    const n = Number(e.currentTarget.dataset.n)
    const c = this.data.d && this.data.d.chapters.find(x => x.n === n)
    if (!c) return
    if (!c.unlocked) { wx.showToast({ title: c.unlockName + '才能进这一章', icon: 'none' }); return }
    wx.navigateTo({ url: '/pages/trib/trib?mode=mijing&chapter=' + n })
  },

  goSpells() { wx.navigateTo({ url: '/pages/spells/spells' }) }
})
