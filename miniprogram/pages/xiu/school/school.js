// 炼体宗 · 流派页（剑修 · 万剑山 / 阵修 · 藏经阁 / 丹修 · 丹鼎阁 / 符修 · 紫霄峰）
const api = require('../../../utils/api')

const FLAVOR = {
  jian: { title: '万剑山 · 剑阁', line: '剑阁里插满无主的古剑。筑基之后，你可以挑一门流派主修——剑修重近身连击与本命剑意，一剑破万法。' },
  zhen: { title: '藏经阁 · 阵图', line: '架上排着一卷卷残破阵图。阵修不急着硬拼：脚下落阵眼，能回血能控场，斗法守擂时分身自动布阵。' },
  dan:  { title: '炎狱脚下 · 丹鼎阁', line: '紫铜丹炉炉火昼夜不熄。丹修通晓草木药性，既能开炉自炼战丹与凝元丹，战斗中更能随时催动丹火回元或狂体增攻。' },
  fu:   { title: '紫霄峰 · 画符台', line: '云海之巅朱砂笔墨不干。符修以灵墨画就天雷火符、金刚护身符与镇妖定身符，战斗中信手祭出，兼得法术减冷之效。' },
  all:  { title: '宗门流派 · 四脉传承', line: '筑基起可从剑修、阵修、丹修、符修四脉中任选一门主修；随时可转修，修过的流派进度均会保留。' }
}

Page({
  data: {
    focus: '',
    title: '宗门流派',
    line: '',
    loaded: false,
    err: '',
    busy: '',
    realm: 0,
    realmName: '',
    open: false,
    needName: '筑基',
    current: '',
    stones: 0,
    herbs: 0,
    pills: 0,
    schools: [],
    dan: null,
    fu: null
  },

  onLoad(q) {
    const s = q && (q.s === 'jian' || q.s === 'zhen' || q.s === 'dan' || q.s === 'fu') ? q.s : ''
    const f = FLAVOR[s] || FLAVOR.all
    this.setData({ focus: s, title: f.title, line: f.line })
    wx.setNavigationBarTitle({ title: f.title })
  },

  onShow() { this.load() },

  load() {
    api.call('xiuSchool').then(d => {
      const list = (d.schools || []).slice()
      if (this.data.focus) {
        list.sort((a, b) => (a.key === this.data.focus ? -1 : (b.key === this.data.focus ? 1 : 0)))
      }
      this.setData(Object.assign({ loaded: true, err: '' }, d, { schools: list }))
    }).catch(e => this.setData({ loaded: true, err: (e && e.message) || '流派暂未开放' }))
  },

  applyView(d) {
    const list = (d.schools || []).slice()
    if (this.data.focus) {
      list.sort((a, b) => (a.key === this.data.focus ? -1 : (b.key === this.data.focus ? 1 : 0)))
    }
    this.setData(Object.assign({ busy: '' }, d, { schools: list }))
  },

  choose(e) {
    const k = e.currentTarget.dataset.k
    const it = this.data.schools.find(x => x.key === k)
    if (!it || this.data.busy || it.mine || !this.data.open) return
    const act = it.switching ? '转修' : '拜入'
    const costText = it.cost === 0 ? '免费（奇遇师缘免入门费）' : ('消耗 ' + it.cost + ' 灵石')
    wx.showModal({
      title: act + it.name,
      content: (it.switching ? '同时只能主修一门，原来的流派会保留记录。' : '') + '确定' + act + it.name + '？' + costText + '。',
      confirmText: act,
      success: r => {
        if (!r.confirm) return
        this.setData({ busy: k })
        api.call('xiuSchoolJoin', { school: k }).then(d => {
          this.applyView(d)
          wx.showToast({ title: '已' + act + it.name, icon: 'success' })
        }).catch(err => {
          this.setData({ busy: '' })
          wx.showToast({ title: (err && err.message) || '未能入门', icon: 'none' })
        })
      }
    })
  },

  craftDan(e) {
    const key = e.currentTarget.dataset.key
    const r = ((this.data.dan && this.data.dan.recipes) || []).find(x => x.key === key)
    if (!r || this.data.busy || r.weeklyLimitReached) return
    const costParts = []
    if (r.herbs > 0) costParts.push(r.herbs + ' 灵草')
    if (r.stones > 0) costParts.push(r.stones + ' 灵石')
    wx.showModal({
      title: '开炉炼制 · ' + r.name,
      content: '消耗 ' + costParts.join(' + ') + '，炼成 ' + r.name + ' ×' + r.yield + '？',
      confirmText: '开炉',
      success: res => {
        if (!res.confirm) return
        this.setData({ busy: 'dan:' + key })
        api.call('xiuDanCraft', { key }).then(d => {
          this.applyView(d)
          wx.showToast({ title: '炼成 ' + d.crafted + ' ×' + d.yield, icon: 'success' })
        }).catch(err => {
          this.setData({ busy: '' })
          wx.showToast({ title: (err && err.message) || '炼丹失败', icon: 'none' })
        })
      }
    })
  },

  equipDan(e) {
    const key = e.currentTarget.dataset.key
    if (!key || this.data.busy) return
    this.setData({ busy: 'deq:' + key })
    api.call('xiuDanEquip', { key }).then(d => {
      this.applyView(d)
      wx.showToast({ title: '已装配战丹', icon: 'success' })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '装配失败', icon: 'none' })
    })
  },

  craftFu(e) {
    const key = e.currentTarget.dataset.key
    const r = ((this.data.fu && this.data.fu.recipes) || []).find(x => x.key === key)
    if (!r || this.data.busy) return
    const costParts = []
    if (r.stones > 0) costParts.push(r.stones + ' 灵石')
    if (r.herbs > 0) costParts.push(r.herbs + ' 灵草')
    wx.showModal({
      title: '画符制箓 · ' + r.name,
      content: '消耗 ' + costParts.join(' + ') + '，画制 ' + r.name + ' ×' + r.yield + '？',
      confirmText: '画符',
      success: res => {
        if (!res.confirm) return
        this.setData({ busy: 'fu:' + key })
        api.call('xiuFuCraft', { key }).then(d => {
          this.applyView(d)
          wx.showToast({ title: '画成 ' + d.crafted + ' ×' + d.yield, icon: 'success' })
        }).catch(err => {
          this.setData({ busy: '' })
          wx.showToast({ title: (err && err.message) || '制符失败', icon: 'none' })
        })
      }
    })
  },

  equipFu(e) {
    const key = e.currentTarget.dataset.key
    if (!key || this.data.busy) return
    this.setData({ busy: 'feq:' + key })
    api.call('xiuFuEquip', { key }).then(d => {
      this.applyView(d)
      wx.showToast({ title: '已装配本命灵符', icon: 'success' })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '装配失败', icon: 'none' })
    })
  },

  goGongfa() {
    wx.navigateTo({ url: '/pages/xiu/gongfa/gongfa' })
  },

  visitMaster(e) {
    const s = e.currentTarget.dataset.s
    const map = { jian: 'shen', zhen: 'zhouxuanji', dan: 'yaogu', fu: 'xuanwei' }
    const npc = map[s] || 'zhouxuanji'
    wx.navigateTo({ url: '/pages/xiu/legacy/legacy?tab=npc&npc=' + npc })
  }
})
