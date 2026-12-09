// 炼体宗 · 斗法台：排名、挑战同门的分身（AI 代打）、防守记录、道号
const api = require('../../utils/api')

const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a' }
const BEATS = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' }

Page({
  data: { d: null, tab: 'fight' },

  onShow() { this.load() },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh()) },

  load() {
    return api.call('xiuDuel', {}, { silent: !!this.data.d }).then(r => {
      const my = r.me && r.me.elem
      const tag = x => Object.assign(x, {
        color: ELEM_COLOR[x.elem] || '#888',
        initial: (x.name || '?').slice(0, 1),
        // 我的本命五行克它 / 它克我
        edge: my && x.elem ? (BEATS[my] === x.elem ? 'good' : (BEATS[x.elem] === my ? 'bad' : '')) : ''
      })
      r.opponents = (r.opponents || []).map(tag)
      r.top = (r.top || []).map(tag)
      if (r.me) tag(r.me)
      this.setData({ d: r })
    }, () => {})
  },

  tapTab(e) { this.setData({ tab: e.currentTarget.dataset.t }) },

  challenge(e) {
    const pid = e.currentTarget.dataset.pid
    const d = this.data.d
    if (!d || !pid) return
    if (d.attempts.left <= 0) { wx.showToast({ title: d.attempts.checkedIn ? '今天的斗法次数用完了' : '次数用完了：教练代记修炼再送一次', icon: 'none' }); return }
    wx.navigateTo({ url: '/pages/trib/trib?mode=duel&target=' + pid })
  },

  editName() {
    const d = this.data.d
    if (!d || !d.me) { wx.showToast({ title: '先打一次卡、有了修为才能上斗法台', icon: 'none' }); return }
    wx.showModal({
      title: '道号',
      editable: true,
      placeholderText: '2~8 个字，留空用昵称',
      content: d.me.daohao || '',
      success: r => {
        if (!r.confirm) return
        api.call('xiuDaohao', { daohao: (r.content || '').trim() }, { loading: '保存中' }).then(() => {
          wx.showToast({ title: '已保存' })
          this.load()
        })
      }
    })
  },

  goSpells() { wx.navigateTo({ url: '/pages/spells/spells' }) }
})
