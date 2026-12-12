// 炼体宗 · 宗门任务（告示栏）：每周一换，3 项练功 + 3 项修心（不用锻炼也能做）；做满领灵石灵草，凑够几项领宗门宝箱。
// 进度服务端从已有记录里数（xiuTasks），这里只负责展示和领奖（xiuTaskClaim）；教练可以发「长老亲发」（xiuTaskElder）。
const api = require('../../../utils/api')

function abs(path) {
  if (!path) return ''
  if (/^https?:\/\//.test(path)) return path
  return api.base() + path
}
function rewardText(t) {
  return t.stones + ' 灵石' + (t.herbs ? ' · ' + t.herbs + ' 灵草' : '')
}
function boardView(r) {
  const tasks = (r.tasks || []).map(t => Object.assign({}, t, {
    pct: Math.round(Math.min(1, t.progress / t.target) * 100),
    reward: rewardText(t)
  }))
  return {
    week: r.week, daysLeft: r.daysLeft, flavor: r.flavor, resting: r.resting,
    train: tasks.filter(t => t.cat === '练' && !t.elder),
    calm: tasks.filter(t => t.cat === '心' && !t.elder),
    elder: tasks.find(t => t.elder) || null,
    chest: r.chest, unclaimed: r.unclaimed,
    canPublish: !!r.canPublish, kinds: r.kinds || []
  }
}

Page({
  data: {
    loaded: false,
    err: '',
    b: null,
    busy: '',
    got: null,          // 刚领到的东西（弹层）
    pub: null,          // 教练发长老任务的表单 { ki, target, note }（note 是 noteOptions 下标）
    noteOptions: ['不写寄语']
  },

  onShow() { this.load() },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh()) },

  load() {
    return api.call('xiuTasks', {}, { silent: true }).then(r => {
      this.setData({ loaded: true, err: '', b: boardView(r) })
    }, e => this.setData({ loaded: true, err: (e && e.message) || '告示栏没加载出来' }))
  },

  claim(e) {
    const key = e.currentTarget.dataset.k
    if (this.data.busy) return
    this.setData({ busy: key })
    api.call('xiuTaskClaim', { key }, { silent: true }).then(r => {
      const g = r.got || {}
      const lines = []
      if (g.stones) lines.push('灵石 +' + g.stones)
      if (g.herbs) lines.push('灵草 +' + g.herbs)
      this.setData({
        busy: '', b: boardView(r),
        got: { title: key === 'chest' ? '宗门宝箱' : '领到了', lines, item: g.item ? Object.assign({}, g.item, { icon: abs(g.item.icon) }) : null }
      })
      try { wx.vibrateShort({ type: 'light' }) } catch (er) {}
    }, err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '没领到', icon: 'none' })
    })
  },
  closeGot() { this.setData({ got: null }) },
  noop() {},

  // ---- 教练：长老亲发 ----
  openPub() {
    const b = this.data.b
    const ks = b.kinds
    let ki = 0
    if (b.elder) ki = Math.max(0, ks.findIndex(k => k.title === b.elder.title))
    // 寄语从预设句子里选：noteOptions 第 0 项是「不写寄语」
    const notes = b.elderNotes || []
    const noteOptions = ['不写寄语'].concat(notes)
    const ni = b.elder ? notes.indexOf(b.elder.note) + 1 : 0
    this.setData({ noteOptions, pub: { ki, target: b.elder ? b.elder.target : ks[ki].targets[0], note: Math.max(0, ni) } })
  },
  closePub() { this.setData({ pub: null }) },
  pubKind(e) {
    const ki = Number(e.detail.value)
    const k = this.data.b.kinds[ki]
    this.setData({ 'pub.ki': ki, 'pub.target': k.targets[0] })
  },
  pubStep(e) {
    const d = Number(e.currentTarget.dataset.d)
    const t = Math.max(1, Math.min(7, this.data.pub.target + d))
    this.setData({ 'pub.target': t })
  },
  pubNote(e) { this.setData({ 'pub.note': Number(e.detail.value) || 0 }) },
  pubSend() {
    const p = this.data.pub
    const k = this.data.b.kinds[p.ki]
    this.setData({ busy: 'pub' })
    api.call('xiuTaskElder', { kind: k.kind, target: p.target, note: p.note - 1 }, { silent: true }).then(() => {
      this.setData({ busy: '', pub: null })
      wx.showToast({ title: '已贴上告示栏', icon: 'none' })
      this.load()
    }, err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '没发出去', icon: 'none' })
    })
  },
  pubClear() {
    wx.showModal({
      title: '撤下长老任务？', content: '本周全宗都看不到这条了（已领的奖励不收回）。',
      success: r => {
        if (!r.confirm) return
        api.call('xiuTaskElder', { clear: true }, { silent: true }).then(() => { this.setData({ pub: null }); this.load() },
          err => wx.showToast({ title: (err && err.message) || '没撤下来', icon: 'none' }))
      }
    })
  }
})
