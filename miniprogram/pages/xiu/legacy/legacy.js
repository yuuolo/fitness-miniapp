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
    // 自创表单：名号和寄语都从词库里选（个人主体过审：不收自由文本）
    formOpen: false,
    nameHeads: [],
    nameTails: [],
    mottos: [],
    mottoOptions: ['不留寄语'],
    fHead: 0,
    fTail: 0,
    fElem: '金',
    fForm: 'slash',
    fBonus: 'crit',
    fMotto: 0,         // mottoOptions 下标：0 = 不留寄语
    // NPC 对话
    npcLoaded: false,
    llmEnabled: false,
    chatLeft: 10,
    chatLimit: 10,
    npcs: [],
    selNpc: null,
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
      const patch = Object.assign({ loaded: true, err: '' }, d, {
        mottoOptions: ['不留寄语'].concat(d.mottos || [])
      })
      if (m) {
        Object.assign(patch, {
          fHead: m.head >= 0 ? m.head : 0,
          fTail: m.tail >= 0 ? m.tail : 0,
          fElem: m.elem, fForm: m.form, fBonus: m.bonus,
          fMotto: m.mottoIdx >= 0 ? m.mottoIdx + 1 : 0
        })
      }
      this.setData(patch)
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
  onHead(e) { this.setData({ fHead: Number(e.detail.value) || 0 }) },
  onTail(e) { this.setData({ fTail: Number(e.detail.value) || 0 }) },
  onMotto(e) { this.setData({ fMotto: Number(e.detail.value) || 0 }) },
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
    const { fHead, fTail, fElem, fForm, fBonus, fMotto } = this.data
    this.setData({ busy: 'create' })
    api.call('xiuLegacyCreate', { head: fHead, tail: fTail, elem: fElem, form: fForm, bonus: fBonus, motto: fMotto - 1 }).then(d => {
      this.setData(Object.assign({ busy: '', formOpen: false }, d, { mottoOptions: ['不留寄语'].concat(d.mottos || []) }))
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

  // 问道：点 NPC 下面的固定问题按钮（不收自由文本）
  askTopic(e) {
    const npc = this.data.selNpc
    const i = Number(e.currentTarget.dataset.i)
    const topic = npc && npc.topics && npc.topics[i]
    if (!npc || !topic || this.data.busy) return
    this.setData({ busy: 'chat' })
    const logs = this.data.chatLogs.concat([{ who: 'me', text: topic }])
    const map1 = Object.assign({}, this.data.chatByNpc, { [npc.id]: logs })
    this.setData({ chatLogs: logs, chatByNpc: map1 })
    api.call('xiuNpcTalk', { npc: npc.id, topic: i }).then(d => {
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
