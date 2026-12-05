// 炼体者《成就与排行榜》
// 数据源 achBoard（服务端权威：成就进度 + 多维排行榜）；局末上报由引擎 achReport 完成。
const api = require('../../../utils/api')

function fmtDate (ms) {
  if (!ms) return ''
  const d = new Date(ms)
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
}

Page({
  data: {
    tab: 'ach',          // ach = 成就墙 / board = 排行榜
    boardKey: 'floor',
    points: 0,
    totalPoints: 0,
    unlockedCount: 0,
    total: 0,
    stats: {},
    body: {},
    groups: [],
    boards: [],
    curBoard: null,
    loaded: false,
    err: ''
  },

  onShow () { this.load() },
  onPullDownRefresh () {
    this.load().then(() => wx.stopPullDownRefresh()).catch(() => wx.stopPullDownRefresh())
  },

  async load () {
    try {
      const d = await api.call('achBoard', { silent: true })
      const groups = (d.groups || []).map(g => ({
        key: g.key,
        name: g.name,
        done: g.done,
        total: g.total,
        items: (g.items || []).map(it => Object.assign({}, it, { dateText: fmtDate(it.unlockedAt) }))
      }))
      const boards = d.boards || []
      const curBoard = boards.find(b => b.key === this.data.boardKey) || boards[0] || null
      this.setData({
        points: d.points || 0,
        totalPoints: d.totalPoints || 0,
        unlockedCount: d.unlockedCount || 0,
        total: d.total || 0,
        stats: d.stats || {},
        body: d.body || {},
        groups,
        boards,
        curBoard,
        loaded: true,
        err: ''
      })
    } catch (e) {
      this.setData({ loaded: true, err: e.message || '加载失败' })
    }
  },

  tapTab (e) {
    const tab = e.currentTarget.dataset.tab
    if (tab && tab !== this.data.tab) this.setData({ tab })
  },

  tapBoard (e) {
    const key = e.currentTarget.dataset.key
    const curBoard = this.data.boards.find(b => b.key === key) || this.data.curBoard
    this.setData({ boardKey: key, curBoard })
  }
})
