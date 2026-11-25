// 肉鸽小游戏《炼体者》入口页
//
// 链路：小程序签 5 分钟一次性 game_token → 拼出带票地址 → 生成二维码
//       用户长按识别 → 微信内置浏览器打开 H5 → H5 用票换 2 小时 game_session
//
// 为什么是二维码：本号是个人主体，微信不允许配置业务域名，web-view 永久不可用
// （官方限制，与配置无关）。长按识别二维码是在微信内打开 H5 的唯一合规路径。
// 若将来主体变更为企业/个体户，把 CAN_WEBVIEW 改成 true 即可恢复页内直开。
const api = require('../../utils/api')

const CAN_WEBVIEW = false

Page({
  data: {
    stage: 'intro',       // intro → play（仅 CAN_WEBVIEW 时用）
    canWebview: CAN_WEBVIEW,
    showQr: false,        // H5 备用入口默认折叠
    url: '',
    qrSrc: '',
    tokenLeft: 0,         // 票据剩余秒数
    expired: false,
    err: '',
    busy: false
  },

  onLoad() {
    this.mint()
  },

  onShow() {
    // 票 5 分钟一次性：离开页面超过 4 分钟再回来，重新签一张，避免长按识别后提示过期
    if (this.data.stage === 'intro' && this.data.url && Date.now() - (this._mintAt || 0) > 240e3) {
      this.mint()
    } else if (this.data.stage === 'intro' && this.data.url) {
      this.tick()
    }
  },

  onUnload() {
    if (this._timer) clearInterval(this._timer)
  },

  mint() {
    if (this.data.busy) return
    this.setData({ busy: true, err: '', expired: false })
    api.call('gameTokenMint', {}, { silent: true }).then(r => {
      if (!r || !r.url || !r.token) throw new Error('游戏地址未配置')
      this._mintAt = Date.now()
      this._ttl = Number(r.ttl) || 300
      this.setData({
        url: r.url,
        // 二维码由服务端按同一份 gameUrl 生成，v 参数只用来打断图片缓存
        qrSrc: api.base() + '/api/game/qr?t=' + encodeURIComponent(r.token) + '&v=' + this._mintAt,
        busy: false,
        tokenLeft: this._ttl
      })
      if (this._timer) clearInterval(this._timer)
      this._timer = setInterval(() => this.tick(), 1000)
    }).catch(e => {
      this.setData({ busy: false, err: e.message || '暂时无法进入游戏' })
    })
  },

  tick() {
    if (!this._mintAt) return
    const left = Math.max(0, this._ttl - Math.round((Date.now() - this._mintAt) / 1000))
    if (left === this.data.tokenLeft) return
    this.setData({ tokenLeft: left, expired: left === 0 })
    if (left === 0 && this._timer) { clearInterval(this._timer); this._timer = null }
  },

  retry() {
    this.mint()
  },

  // 原生战斗页（推荐入口）：直接用小程序登录态，不需要票
  goPlay() {
    wx.navigateTo({ url: '/pages/game/play/play' })
  },

  toggleQr() {
    this.setData({ showQr: !this.data.showQr })
    if (!this.data.showQr && !this.data.qrSrc) this.mint()
  },

  // 仅 CAN_WEBVIEW 时有意义：主体变更后再用
  enter() {
    if (!this.data.url) { this.mint(); return }
    if (this.data.tokenLeft <= 0) {
      wx.showToast({ title: '票据已过期，正在重新签发', icon: 'none' })
      this.mint()
      return
    }
    // 会话密钥在地址栏里只出现一次（H5 换完立即 replaceState 抹掉）
    this.setData({ stage: 'play' })
  },

  back() {
    wx.navigateBack({ delta: 1 })
  },

  onWebError(e) {
    console.error('web-view error', e && e.detail)
    this.setData({ stage: 'intro', err: '页面加载失败：个人主体无法使用 web-view' })
  },

  copyUrl() {
    if (!this.data.url) return
    wx.setClipboardData({
      data: this.data.url,
      success: () => wx.showToast({ title: '链接已复制（5 分钟内有效）', icon: 'none' })
    })
  },

  // 长按二维码本身由微信提供「识别图中二维码」，这里只补一个手动入口
  previewQr() {
    if (!this.data.qrSrc) return
    wx.previewImage({
      urls: [this.data.qrSrc],
      success: () => wx.showToast({ title: '长按图片可识别二维码', icon: 'none' })
    })
  }
})
