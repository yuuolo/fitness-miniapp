// LV 标徽组件：纯程序化绘制，零图片资源
// 尺寸由宿主 CSS 决定（组件读取 canvas 节点真实尺寸），深色模式自动跟随系统
// 用法：<view class="lv-badge-wrap"><lv-badge level="{{rank.cur.lv}}" /></view>
const { drawBadge } = require('../../utils/lv-badge')

const DPR = (wx.getWindowInfo && wx.getWindowInfo().pixelRatio) || 2

function sysTheme() {
  try {
    const info = (wx.getAppBaseInfo && wx.getAppBaseInfo()) || wx.getSystemInfoSync()
    return info && info.theme === 'dark' ? 'dark' : 'light'
  } catch (e) {
    return 'light'
  }
}

Component({
  properties: {
    level: { type: Number, value: 1 },
    // light | dark | auto：auto 跟随系统（默认）；页面自控主题时可显式传
    theme: { type: String, value: 'auto' }
  },

  lifetimes: {
    attached() {
      this._theme = this.data.theme === 'auto' ? sysTheme() : this.data.theme
      this.initCanvas()
      // 系统深浅色切换时重绘（低版本无此 API，try 兜住）
      try {
        if (wx.onThemeChange) {
          this._onTheme = (res) => {
            if (this.data.theme !== 'auto') return
            this._theme = res.theme === 'dark' ? 'dark' : 'light'
            this.paint()
          }
          wx.onThemeChange(this._onTheme)
        }
      } catch (e) { /* 低版本忽略 */ }
    },
    detached() {
      try {
        if (this._onTheme && wx.offThemeChange) wx.offThemeChange(this._onTheme)
      } catch (e) { /* 忽略 */ }
      this._ctx = null
      this._canvas = null
    }
  },

  observers: {
    level() {
      if (this._ctx) this.paint()
    },
    theme(v) {
      if (v !== 'auto') this._theme = v
      if (this._ctx) this.paint()
    }
  },

  methods: {
    initCanvas() {
      const query = this.createSelectorQuery()
      query.select('#badge').fields({ node: true, size: true })
      query.exec((res) => {
        const item = res && res[0]
        if (!item || !item.node) return
        const canvas = item.node
        // 尺寸以布局真实尺寸为准（rpx 换算后的 px），避免高分屏发虚
        const w = Math.round(item.width || 0)
        const h = Math.round(item.height || 0)
        if (!w || !h) return
        this._size = Math.min(w, h)
        canvas.width = w * DPR
        canvas.height = h * DPR
        this._canvas = canvas
        this._ctx = canvas.getContext('2d')
        this.paint()
      })
    },

    paint() {
      const ctx = this._ctx
      if (!ctx || !this._size) return
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
      ctx.clearRect(0, 0, this._size, this._size)
      drawBadge(ctx, { level: this.data.level, size: this._size, theme: this._theme })
    }
  }
})
