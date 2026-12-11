// 炼体宗 · 轻量 WebSocket 客户端（山门同屏 / 实时切磋 / 后续卡牌与组队秘境共用）
// 特性：20 秒心跳保活、断线自动退避重连、页面隐藏/卸载一键断开不泄露句柄。

function createHubClient (url, handlers) {
  const H = handlers || {}
  let sock = null
  let closed = false
  let opened = false
  let retry = 0
  let pingTimer = null
  let retryTimer = null
  const queue = []

  function clearTimers () {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null }
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
  }

  function flush () {
    while (opened && sock && queue.length) {
      const raw = queue.shift()
      try { sock.send({ data: raw }) } catch (e) { break }
    }
  }

  function scheduleRetry () {
    if (closed || retryTimer) return
    const wait = Math.min(8000, 1500 * Math.pow(1.6, retry))
    retry++
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (!closed) connect()
    }, wait)
  }

  function connect () {
    if (closed || !url) return
    clearTimers()
    opened = false
    try {
      const s = wx.connectSocket({ url })
      sock = s
      s.onOpen(() => {
        if (closed || sock !== s) { try { s.close({}) } catch (e) {} return }
        opened = true
        retry = 0
        flush()
        pingTimer = setInterval(() => {
          if (opened && sock === s) {
            try { s.send({ data: JSON.stringify({ t: 'ping' }) }) } catch (e) {}
          }
        }, 20000)
        if (H.onOpen) H.onOpen()
      })
      s.onMessage(res => {
        if (closed || sock !== s) return
        let msg = null
        try { msg = JSON.parse(res && res.data) } catch (e) { return }
        if (msg && H.onMessage) H.onMessage(msg)
      })
      s.onError(() => {
        if (closed || sock !== s) return
        opened = false
        if (H.onError) H.onError()
      })
      s.onClose(() => {
        if (sock === s) {
          sock = null
          opened = false
          clearTimers()
          if (H.onClose) H.onClose()
          if (!closed) scheduleRetry()
        }
      })
    } catch (e) {
      scheduleRetry()
    }
  }

  connect()

  return {
    send (obj) {
      if (closed) return
      let raw
      try { raw = JSON.stringify(obj) } catch (e) { return }
      if (opened && sock) {
        try { sock.send({ data: raw }) } catch (e) {}
      } else if (queue.length < 16) {
        queue.push(raw)
      }
    },
    isOpen () { return opened },
    close () {
      closed = true
      opened = false
      queue.length = 0
      clearTimers()
      if (sock) {
        const s = sock
        sock = null
        try { s.close({ code: 1000, reason: 'leave' }) } catch (e) {}
      }
    }
  }
}

module.exports = { createHubClient }
