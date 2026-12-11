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
    chatByNpc: {},
    chatLogs: []
  },

  onLoad(q) {
    if (q && (q.tab === 'stele' || q.tab === 'hall' || q.tab === 'npc')) {
      this.setData({ tab: q.tab })
    }
    this.initNpcId = q && q.npc ? String(q.npc) : ''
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
      const list = d.npcs || []
      const wanted = this.initNpcId || (this.data.selNpc && this.data.selNpc.id) || ''
      const sel = (wanted && list.find(x => x.id === wanted)) || list[0]
      if (this.initNpcId && sel && sel.id === this.initNpcId) this.initNpcId = ''
      const chatByNpc = Object.assign({}, this.data.chatByNpc || {}, d.history || {})
      const chatLogs = sel ? (chatByNpc[sel.id] || []) : []
      this.setData({
        npcLoaded: true,
        llmEnabled: !!d.llmEnabled,
        chatLeft: d.left,
        chatLimit: d.limit,
        npcs: list,
        selNpc: sel || null,
        chatByNpc,
        chatLogs
      })
    }).catch(() => {})
  },

  tapTab(e) { this.setData({ tab: e.currentTarget.dataset.t }) },
  toggleForm() { this.setData({ formOpen: !this.data.formOpen }) },
  onName(e) { this.setData({ fName: e.detail.value }) },
  onMotto(e) { this.setData({ fMotto: e.detail.value }) },
  pickElem(e) { this.setData({ fElem: e.currentTarget.dataset.v }) },
  pickForm(e) {
    const v = e.currentTarget.dataset.v
    const patch = { fForm: v }
    if (v === 'ward' && (this.data.fBonus === 'crit' || this.data.fBonus === 'stun')) patch.fBonus = 'heal'
    this.setData(patch)
  },
  pickBonus(e) {
    const v = e.currentTarget.dataset.v
    if (this.data.fForm === 'ward' && (v === 'crit' || v === 'stun')) {
      wx.showToast({ title: '护体诀请搭配气血回涌或护身道盾', icon: 'none' })
      return
    }
    this.setData({ fBonus: v })
  },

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
    const learned = !!e.currentTarget.dataset.learned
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
    if (learned) { run(); return }
    wx.showModal({
      title: '参悟《' + name + '》',
      content: '消耗 ' + this.data.learnCost + ' 灵石参悟前辈道统并在战斗中装备「道」键释放？（以后切回免费）',
      confirmText: '参悟',
      success: r => { if (r.confirm) run() }
    })
  },

  pickNpc(e) {
    const id = e.currentTarget.dataset.id
    const n = (this.data.npcs || []).find(x => x.id === id)
    if (!n) return
    const chatLogs = (this.data.chatByNpc && this.data.chatByNpc[id]) || []
    this.setData({ selNpc: n, chatLogs })
  },

  onChatInput(e) { this.setData({ chatInput: e.detail.value }) },

  sendChat() {
    const npc = this.data.selNpc
    const msg = String(this.data.chatInput || '').trim()
    if (!npc || !msg || this.data.busy) return
    this.setData({ busy: 'chat', chatInput: '' })
    const logs = this.data.chatLogs.concat([{ who: 'me', text: msg }])
    const map1 = Object.assign({}, this.data.chatByNpc, { [npc.id]: logs })
    this.setData({ chatLogs: logs, chatByNpc: map1 })
    api.call('xiuNpcTalk', { npc: npc.id, msg }).then(d => {
      const nextLogs = logs.concat([{ who: 'npc', name: d.npcName, text: d.reply }])
      const map2 = Object.assign({}, this.data.chatByNpc, { [npc.id]: nextLogs })
      this.setData({
        busy: '',
        chatLeft: d.left,
        chatByNpc: map2,
        chatLogs: this.data.selNpc && this.data.selNpc.id === npc.id ? nextLogs : this.data.chatLogs
      })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '前辈正在闭关', icon: 'none' })
    })
  }
})
