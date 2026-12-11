// 炼体宗 · 第四期：蓬莱遗府（道统碑自创/参悟 + 飞升宗门志 + 核心 NPC 访贤对话）
const api = require('../../../utils/api')

Page({
  data: {
    tab: 'stele',      // stele / hall / npc
    loaded: false,
    err: '',
    busy: '',
    isTest: false,
    realmName: '',
    stones: 0,
    canCreate: false,
    createNeedName: '元婴',
    createCost: 100,
    learnCost: 30,
    equippedId: '',
    forms: [],
    bonuses: [],
    elems: ['金', '木', '水', '火', '土'],
    mine: null,
    arts: [],
    hallOfFame: [],
    // 自创表单
    formOpen: false,
    fName: '',
    fElem: '金',
    fForm: 'slash',
    fBonus: 'crit',
    fMotto: '',
    // NPC 对话
    npcLoaded: false,
    llmEnabled: false,
    chatLeft: 10,
    chatLimit: 10,
    npcs: [],
    selNpc: null,
    chatInput: '',
    chatLogs: []
  },

  onLoad(q) {
    if (q && (q.tab === 'stele' || q.tab === 'hall' || q.tab === 'npc')) {
      this.setData({ tab: q.tab })
    }
  },

  onShow() {
    this.loadLegacy()
    this.loadNpcs()
  },

  loadLegacy() {
    api.call('xiuLegacy').then(d => {
      const m = d.mine
      this.setData(Object.assign({ loaded: true, err: '' }, d, m ? {
        fName: m.name, fElem: m.elem, fForm: m.form, fBonus: m.bonus, fMotto: m.motto || ''
      } : {}))
    }).catch(e => {
      this.setData({ loaded: true, err: (e && e.message) || '蓬莱遗府暂未开放' })
    })
  },

  loadNpcs() {
    api.call('xiuNpcChatList', {}, { silent: true }).then(d => {
      const sel = this.data.selNpc ? (d.npcs || []).find(x => x.id === this.data.selNpc.id) : (d.npcs && d.npcs[0])
      this.setData({
        npcLoaded: true,
        llmEnabled: !!d.llmEnabled,
        chatLeft: d.left,
        chatLimit: d.limit,
        npcs: d.npcs || [],
        selNpc: sel || null
      })
    }).catch(() => {})
  },

  tapTab(e) { this.setData({ tab: e.currentTarget.dataset.t }) },
  toggleForm() { this.setData({ formOpen: !this.data.formOpen }) },
  onName(e) { this.setData({ fName: e.detail.value }) },
  onMotto(e) { this.setData({ fMotto: e.detail.value }) },
  pickElem(e) { this.setData({ fElem: e.currentTarget.dataset.v }) },
  pickForm(e) { this.setData({ fForm: e.currentTarget.dataset.v }) },
  pickBonus(e) { this.setData({ fBonus: e.currentTarget.dataset.v }) },

  submitArt() {
    if (this.data.busy) return
    const { fName, fElem, fForm, fBonus, fMotto } = this.data
    if (!String(fName || '').trim()) { wx.showToast({ title: '请为自创仙术取个名号', icon: 'none' }); return }
    this.setData({ busy: 'create' })
    api.call('xiuLegacyCreate', { name: fName, elem: fElem, form: fForm, bonus: fBonus, motto: fMotto }).then(d => {
      this.setData(Object.assign({ busy: '', formOpen: false }, d))
      wx.showToast({ title: d.updated ? '已更新道统碑' : '开山留道统成功！', icon: 'success' })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '铭刻失败', icon: 'none' })
    })
  },

  learnArt(e) {
    const id = e.currentTarget.dataset.id
    const name = e.currentTarget.dataset.name
    const mine = !!e.currentTarget.dataset.mine
    if (!id || this.data.busy) return
    const run = () => {
      this.setData({ busy: 'l:' + id })
      api.call('xiuLegacyLearn', { id }).then(d => {
        this.setData(Object.assign({ busy: '' }, d))
        wx.showToast({ title: '已装备《' + d.artName + '》', icon: 'success' })
      }).catch(err => {
        this.setData({ busy: '' })
        wx.showToast({ title: (err && err.message) || '参悟失败', icon: 'none' })
      })
    }
    if (mine) { run(); return }
    wx.showModal({
      title: '参悟《' + name + '》',
      content: '消耗 ' + this.data.learnCost + ' 灵石参悟前辈道统并在战斗中装备「道」键释放？',
      confirmText: '参悟',
      success: r => { if (r.confirm) run() }
    })
  },

  pickNpc(e) {
    const id = e.currentTarget.dataset.id
    const n = (this.data.npcs || []).find(x => x.id === id)
    if (!n) return
    this.setData({ selNpc: n, chatLogs: [] })
  },

  onChatInput(e) { this.setData({ chatInput: e.detail.value }) },

  sendChat() {
    const npc = this.data.selNpc
    const msg = String(this.data.chatInput || '').trim()
    if (!npc || !msg || this.data.busy) return
    this.setData({ busy: 'chat', chatInput: '' })
    const logs = this.data.chatLogs.concat([{ who: 'me', text: msg }])
    this.setData({ chatLogs: logs })
    api.call('xiuNpcTalk', { npc: npc.id, msg }).then(d => {
      this.setData({
        busy: '',
        chatLeft: d.left,
        chatLogs: this.data.chatLogs.concat([{ who: 'npc', name: d.npcName, text: d.reply }])
      })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '前辈正在闭关', icon: 'none' })
    })
  }
})
