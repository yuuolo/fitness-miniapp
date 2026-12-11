// 战斗音效库：整个小程序共用一个 WebAudioContext，每个音效下载（落盘缓存）、解码一次后常驻，之后每一仗都复用。
//
// 为什么：
// 1. 以前每进一次战斗页就新建约 50 个 InnerAudioContext，或一次性无节流发 ~80 个 wx.request 和贴图抢带宽；
// 2. 现在走 xiu-assets 的本地磁盘缓存 + 独立低并发队列（并发上限 2），二次进入直接读本地闪存，绝不阻塞贴图加载。
const { loadAudioBuffer } = require('../../utils/xiu-assets')

let ctx = null
const bufs = {}      // key -> AudioBuffer（解码好）| 'loading'
const failed = {}

function audioCtx() {
  if (ctx) return ctx
  try { if (wx.createWebAudioContext) ctx = wx.createWebAudioContext() } catch (e) { ctx = null }
  return ctx
}

// 预加载：[[key, url], ...]；按传入优先级顺序入队，已解码或正在加载的不重复下
function preload(list) {
  const c = audioCtx()
  if (!c || !list || !list.length) return
  list.forEach(pair => {
    const key = pair[0]
    const url = pair[1]
    if (!key || !url || bufs[key] || (failed[key] || 0) > 2) return
    bufs[key] = 'loading'
    loadAudioBuffer(url).then(ab => {
      try {
        c.decodeAudioData(
          ab,
          buf => { bufs[key] = buf; delete failed[key] },
          () => { delete bufs[key]; failed[key] = (failed[key] || 0) + 1 }
        )
      } catch (e) {
        delete bufs[key]
        failed[key] = (failed[key] || 0) + 1
      }
    }).catch(() => {
      delete bufs[key]
      failed[key] = (failed[key] || 0) + 1
    })
  })
}

// 播一声：音量 vol（0~1）、播放速度 rate（顺带变音高）；还没解码好就不响
function play(key, vol, rate) {
  const c = ctx
  const b = bufs[key]
  if (!c || !b || b === 'loading') return false
  try {
    const src = c.createBufferSource()
    src.buffer = b
    if (rate && src.playbackRate) src.playbackRate.value = rate
    const g = c.createGain()
    g.gain.value = Math.max(0, Math.min(1, vol))
    src.connect(g)
    g.connect(c.destination)
    src.start()
    return true
  } catch (e) { return false }
}

// 播一声并返回可提前停止的句柄（用于蓄力音效：松手或被打断时立刻掐断）
function playStoppable(key, vol, rate) {
  const c = ctx
  const b = bufs[key]
  if (!c || !b || b === 'loading') return null
  try {
    const src = c.createBufferSource()
    src.buffer = b
    if (rate && src.playbackRate) src.playbackRate.value = rate
    const g = c.createGain()
    g.gain.value = Math.max(0, Math.min(1, vol))
    src.connect(g)
    g.connect(c.destination)
    src.start()
    return () => { try { src.stop() } catch (e) {} }
  } catch (e) { return null }
}

// 战斗页隐藏 / 退出时挂起（不销毁，下一仗直接用）；回来时恢复
function suspend() { try { if (ctx && ctx.suspend) ctx.suspend() } catch (e) {} }
function resume() { try { if (ctx && ctx.resume) ctx.resume() } catch (e) {} }

module.exports = { preload, play, playStoppable, suspend, resume }
