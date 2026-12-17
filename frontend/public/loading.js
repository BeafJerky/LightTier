/**
 * 首屏开屏动画（经典 / 精致 / 海报三套，按 splash-style 选择）
 *
 * 运行在应用脚本之前：只依赖 DOM 与 WAAPI，不引入任何打包产物。
 * 偏好键与 shared/lib/splashPrefs.ts 保持一致（裸字符串，不做 JSON 编码）。
 * 对外暴露 window.__ltSplash = { ready, exit, startedAt, style } 供 app/loadingScreen.ts 使用。
 */
;(function () {
  'use strict'

  var STYLE_KEY = 'splash-style'
  var PACING_KEY = 'splash-pacing'
  var root = document.getElementById('app-loading')
  if (!root) return

  var fallback = root.querySelector('.app-loading-wrap')
  var style = readStyle()
  // 旧 WebView 不支持 conic-gradient 时退回经典版，避免选中了却不生效
  try {
    var supportsConic = !!(window.CSS && CSS.supports && CSS.supports('background', 'conic-gradient(red, blue)'))
    if (!supportsConic && style !== 'classic') style = 'classic'
  } catch (e) {
    style = 'classic'
  }
  var pacing = readPacing()
  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  var rate = pacing === 'fast' ? 1.6 : 1
  var startedAt = Date.now()
  var anims = []
  var exiting = null
  var readyResolve
  var ready = new Promise(function (resolve) {
    readyResolve = resolve
  })
  var title = (document.title || 'LightTier').trim() || 'LightTier'
  // 首屏无法加载 i18n：按已持久化的界面语言给出海报脚注（平台中立，勿写“桌面端”）
  var caption = 'EASYTIER NETWORK MANAGER'
  try {
    var langRaw = window.localStorage.getItem('lang')
    if (!langRaw || langRaw.indexOf('en') === -1) caption = 'EASYTIER 组网管理器'
  } catch (e) {
    caption = 'EASYTIER 组网管理器'
  }

  var T = {
    drawStart: 40,
    drawDur: 400,
    wordStart: 140,
    wordStagger: 18,
    wordDur: 320,
    wordOutStart: 880,
    wordOutStagger: 14,
    wordOutDur: 280,
    splitStart: 1050,
    splitDur: 360,
    spinStart: 1410,
    spinDur: 700,
    expandStart: 2110,
    expandDur: 680,
    settleEnd: 2950,
    total: 2950
  }
  var P = {
    riseStart: 40,
    riseDur: 420,
    riseStagger: 32,
    fallStart: 780,
    fallDur: 420,
    fallStagger: 26,
    flipStart: 780,
    flipDur: 430,
    pairInStart: 1060,
    stampStart: 1230,
    splitStart: 1230,
    splitDur: 340,
    spinStart: 1570,
    spinDur: 620,
    expandStart: 2190,
    expandDur: 620,
    settleEnd: 2950,
    total: 2950
  }
  var EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
  var EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
  var EASE_SPIN = 'cubic-bezier(0.45, 0, 0.25, 1)'
  var EASE_EXPAND = 'cubic-bezier(0.4, 0, 0.2, 1)'
  var EASE_SPLIT = 'cubic-bezier(0.33, 0, 0.2, 1)'
  var EASE_FLIP = 'cubic-bezier(0.22, 1.18, 0.36, 1)'

  function readStyle() {
    try {
      var value = window.localStorage.getItem(STYLE_KEY)
      return value === 'classic' || value === 'refined' || value === 'poster' ? value : 'refined'
    } catch (e) {
      return 'refined'
    }
  }

  function readPacing() {
    try {
      var value = window.localStorage.getItem(PACING_KEY)
      return value === 'full' || value === 'fast' || value === 'off' ? value : 'full'
    } catch (e) {
      return 'full'
    }
  }

  function q(sel) {
    return root.querySelector(sel)
  }

  function qa(sel) {
    return Array.prototype.slice.call(root.querySelectorAll(sel))
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms)
    })
  }

  function add(el, keyframes, options) {
    if (!el) return null
    var opts = Object.assign({ fill: 'both' }, options)
    var anim = el.animate(keyframes, opts)
    anims.push(anim)
    return anim
  }

  // 移除开屏层前必须取消动画：脱离 DOM 的无限 WebAnimations 仍会持续驱动合成器出帧
  function dispose() {
    anims.forEach(function (anim) {
      try {
        anim.cancel()
      } catch (e) {}
    })
    anims.length = 0
    if (typeof root.getAnimations === 'function') {
      root.getAnimations({ subtree: true }).forEach(function (anim) {
        try {
          anim.cancel()
        } catch (e) {}
      })
    }
  }

  function esc(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    })
  }

  function mark(id, glintId, pathId) {
    return (
      '<svg class="lt-mark" viewBox="46 32 162 192" aria-hidden="true">' +
      '<defs><linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="46" y1="32" x2="208" y2="224">' +
      '<stop offset="0" stop-color="#f4a0b6"/><stop offset="0.45" stop-color="#e894c4"/><stop offset="1" stop-color="#b083dc"/>' +
      '</linearGradient></defs>' +
      '<path' + (pathId ? ' id="' + pathId + '"' : '') + ' d="M70 56 L70 200 L184 200" fill="none" stroke="url(#' + id + ')" stroke-width="48" stroke-linecap="round" stroke-linejoin="round"/>' +
      (glintId
        ? '<path id="' + glintId + '" class="lt-glint" d="M70 56 L70 200 L184 200" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="48 214" opacity="0"/>'
        : '') +
      '</svg>'
    )
  }

  function pairHtml(glints) {
    return (
      '<div class="lt-pair">' +
      '<div class="lt-slot lt-a"><div class="lt-scale"><div class="lt-tilt">' + mark('lt-gA', glints ? 'lt-glintA' : '', 'lt-pathA') + '</div></div></div>' +
      '<div class="lt-slot lt-b"><div class="lt-scale"><div class="lt-tilt">' + mark('lt-gB', glints ? 'lt-glintB' : '', 'lt-pathB') + '</div></div></div>' +
      '</div>'
    )
  }

  function wordHtml(text) {
    var html = ''
    var chars = Array.prototype.slice.call(String(text))
    for (var i = 0; i < chars.length; i++) {
      html += '<span>' + esc(chars[i]) + '</span>'
    }
    return '<div class="lt-word" aria-hidden="true">' + html + '</div>'
  }

  function storyHtml(refined) {
    return (
      '<div class="lt-amb"></div>' +
      (refined
        ? '<div class="lt-dotgrid"></div>' +
          '<div class="lt-ring"></div><div class="lt-ring far"></div>' +
          '<div class="lt-motes"></div>'
        : '') +
      '<div class="lt-orbit"></div>' +
      (refined ? '<div class="lt-sats"><i></i><i></i></div><div class="lt-burst"></div>' : '') +
      '<div class="lt-ripple"></div>' +
      (refined ? '<div class="lt-ripple far"></div>' : '') +
      pairHtml(refined) +
      wordHtml(title) +
      (refined
        ? '<div class="lt-underline"></div>' +
          '<div class="lt-flight lt-fa"></div><div class="lt-flight lt-fb"></div>' +
          '<div class="lt-pulse lt-pa"></div><div class="lt-pulse lt-pb"></div>'
        : '')
    )
  }

  function posterHtml() {
    return (
      '<div class="lt-grain"></div>' +
      '<div class="lt-amb"></div>' +
      '<div class="lt-wash"></div>' +
      '<div class="lt-type">' +
      '<div class="lt-line"><span class="lt-mark-slot">' + mark('lt-gC', '') + '</span>' +
      '<span class="lt-ch">I</span><span class="lt-ch">G</span><span class="lt-ch">H</span><span class="lt-ch">T</span></div>' +
      '<div class="lt-line"><span class="lt-ch">T</span><span class="lt-ch">I</span><span class="lt-ch">E</span><span class="lt-ch">R</span></div>' +
      '<div class="lt-rule"></div>' +
      '<div class="lt-caption">' + esc(caption) + '</div>' +
      '</div>' +
      pairHtml(true) +
      '<div class="lt-orbit"></div>' +
      '<div class="lt-beam lt-ba"></div><div class="lt-beam lt-bb"></div>' +
      '<div class="lt-stamp"></div>'
    )
  }

  function geometry() {
    var rect = root.getBoundingClientRect()
    var margin = Math.max(20, Math.min(rect.width, rect.height) * 0.035)
    // Android edge-to-edge：原生注入状态栏/手势条高度（CSS px），桌面端为 0
    var safeTop = 0
    var safeBottom = 0
    var safeLeft = 0
    var safeRight = 0
    try {
      var rootStyle = window.getComputedStyle(document.documentElement)
      safeTop = parseFloat(rootStyle.getPropertyValue('--lt-safe-area-top')) || 0
      safeBottom = parseFloat(rootStyle.getPropertyValue('--lt-safe-area-bottom')) || 0
      safeLeft = parseFloat(rootStyle.getPropertyValue('--lt-safe-area-left')) || 0
      safeRight = parseFloat(rootStyle.getPropertyValue('--lt-safe-area-right')) || 0
    } catch (e) {}
    var topInset = margin + safeTop
    var bottomInset = margin + safeBottom
    var leftInset = margin + safeLeft
    var rightInset = margin + safeRight
    var strokeFinal = 13
    var visualH = (144 + strokeFinal) * (88 / 192)
    var visualW = (114 + strokeFinal) * (74 / 162)
    var availableH = rect.height - topInset - bottomInset - 24
    var bracketH = Math.min(
      Math.max(Math.min(rect.width, rect.height) * 0.28, 96),
      Math.min(220, rect.height * 0.36, availableH)
    )
    var targetScale = bracketH / visualH
    var bracketW = visualW * targetScale
    return {
      rect: rect,
      targetScale: targetScale,
      cornerA: {
        x: leftInset + bracketW / 2 - rect.width / 2,
        y: rect.height / 2 - bottomInset - bracketH / 2
      },
      cornerB: {
        x: rect.width / 2 - rightInset - bracketW / 2,
        y: topInset + bracketH / 2 - rect.height / 2
      },
      orbitA: { x: -34 * Math.SQRT1_2, y: 34 * Math.SQRT1_2 },
      orbitB: { x: 34 * Math.SQRT1_2, y: -34 * Math.SQRT1_2 }
    }
  }

  function runOutro(g, splitStart, splitDur, spinStart, spinDur, expandStart, expandDur, settleEnd) {
    var orbitA = g.orbitA
    var orbitB = g.orbitB
    var cornerA = g.cornerA
    var cornerB = g.cornerB
    var slotA = q('.lt-a')
    var slotB = q('.lt-b')
    var scaleA = q('.lt-a .lt-scale')
    var scaleB = q('.lt-b .lt-scale')

    add(q('.lt-a'), [
      { transform: 'translate(0px, 0px)' },
      { transform: 'translate(' + orbitA.x * 1.12 + 'px, ' + orbitA.y * 1.12 + 'px)' },
      { transform: 'translate(' + orbitA.x + 'px, ' + orbitA.y + 'px)' }
    ], { duration: splitDur, delay: splitStart, easing: EASE_SPLIT })
    add(q('.lt-b'), [
      { transform: 'translate(0px, 0px)' },
      { transform: 'translate(' + orbitB.x * 1.12 + 'px, ' + orbitB.y * 1.12 + 'px)' },
      { transform: 'translate(' + orbitB.x + 'px, ' + orbitB.y + 'px)' }
    ], { duration: splitDur, delay: splitStart, easing: EASE_SPLIT })
    add(scaleB, [
      { opacity: 0, transform: 'scale(0.78)', filter: 'blur(5px)' },
      { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' }
    ], { duration: 300, delay: splitStart + 30, easing: EASE_OUT })

    add(q('.lt-pair'), [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
      duration: spinDur,
      delay: spinStart,
      easing: EASE_SPIN
    })
    add(q('.lt-orbit'), [{ opacity: 0 }, { opacity: 1 }], {
      duration: 220,
      delay: spinStart,
      easing: EASE_OUT
    })
    add(q('.lt-orbit'), [{ transform: 'rotate(0deg)' }, { transform: 'rotate(-150deg)' }], {
      duration: spinDur + 180,
      delay: spinStart,
      easing: 'linear'
    })
    add(q('.lt-orbit'), [{ opacity: 1 }, { opacity: 0 }], {
      duration: 300,
      delay: expandStart + 180,
      easing: EASE_IN,
      fill: 'forwards'
    })

    add(slotA, [
      { transform: 'translate(' + orbitA.x + 'px, ' + orbitA.y + 'px)' },
      { transform: 'translate(' + cornerA.x + 'px, ' + cornerA.y + 'px)' }
    ], { duration: expandDur, delay: expandStart, easing: EASE_EXPAND, fill: 'forwards' })
    add(slotB, [
      { transform: 'translate(' + orbitB.x + 'px, ' + orbitB.y + 'px)' },
      { transform: 'translate(' + cornerB.x + 'px, ' + cornerB.y + 'px)' }
    ], { duration: expandDur, delay: expandStart, easing: EASE_EXPAND, fill: 'forwards' })

    var scaleKeys = [
      { transform: 'scale(1)' },
      { transform: 'scale(' + g.targetScale * 1.035 + ')', offset: 0.82 },
      { transform: 'scale(' + g.targetScale + ')' }
    ]
    add(scaleA, scaleKeys, { duration: expandDur, delay: expandStart, easing: EASE_EXPAND, fill: 'forwards' })
    add(scaleB, scaleKeys, { duration: expandDur, delay: expandStart, easing: EASE_EXPAND, fill: 'forwards' })

    for (var i = 0; i < 2; i++) {
      var path = q(i === 0 ? '#lt-pathA' : '#lt-pathB')
      add(path, [{ strokeWidth: '48px' }, { strokeWidth: '13px' }], {
        duration: expandDur,
        delay: expandStart,
        easing: EASE_EXPAND,
        fill: 'forwards'
      })
    }

    add(scaleA, [{ opacity: 1 }, { opacity: 0.88, offset: 0.5 }, { opacity: 1 }], {
      duration: 2800,
      delay: settleEnd,
      easing: 'ease-in-out',
      iterations: Infinity,
      fill: 'forwards'
    })
    add(scaleB, [{ opacity: 1 }, { opacity: 0.88, offset: 0.5 }, { opacity: 1 }], {
      duration: 2800,
      delay: settleEnd,
      easing: 'ease-in-out',
      iterations: Infinity,
      fill: 'forwards'
    })

    var glints = qa('.lt-glint')
    glints.forEach(function (glint) {
      add(glint, [{ opacity: 0 }, { opacity: 1 }], {
        duration: 380,
        delay: settleEnd,
        easing: EASE_OUT,
        fill: 'forwards'
      })
      add(glint, [{ strokeDashoffset: 0 }, { strokeDashoffset: -262 }], {
        duration: 3600,
        delay: settleEnd,
        easing: 'linear',
        iterations: Infinity,
        fill: 'forwards'
      })
    })
  }

  function runStory(refined) {
    var g = geometry()
    var pathA = q('#lt-pathA')
    var len = pathA.getTotalLength()
    pathA.style.strokeDasharray = String(len)
    pathA.style.strokeDashoffset = String(len)
    add(pathA, [{ strokeDashoffset: len }, { strokeDashoffset: 0 }], {
      duration: T.drawDur,
      delay: T.drawStart,
      easing: EASE_OUT
    })
    add(q('.lt-a .lt-scale'), [{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'scale(1)' }], {
      duration: 460,
      delay: T.drawStart,
      easing: EASE_OUT
    })
    q('.lt-b .lt-scale').style.opacity = '0'

    qa('.lt-word span').forEach(function (span, i) {
      add(span, [
        { opacity: 0, transform: 'translateY(10px)', filter: 'blur(3px)' },
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' }
      ], { duration: T.wordDur, delay: T.wordStart + i * T.wordStagger, easing: EASE_OUT })
      add(span, [
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' },
        { opacity: 0, transform: 'translateY(-7px)', filter: 'blur(4px)' }
      ], { duration: T.wordOutDur, delay: T.wordOutStart + i * T.wordOutStagger, easing: EASE_IN, fill: 'forwards' })
    })
    add(q('.lt-word'), [{ letterSpacing: '0.08em' }, { letterSpacing: '0.02em' }], {
      duration: 900,
      delay: T.wordStart,
      easing: EASE_OUT
    })
    add(q('.lt-amb'), [{ opacity: 0 }, { opacity: 0.8 }], { duration: 900, delay: 60, easing: EASE_OUT })
    add(q('.lt-amb'), [{ opacity: 0.8 }, { opacity: 0 }], {
      duration: 480,
      delay: T.expandStart + 120,
      easing: EASE_IN,
      fill: 'forwards'
    })

    add(q('.lt-ripple'), [
      { transform: 'scale(0.32)', opacity: 0.38 },
      { transform: 'scale(2.5)', opacity: 0 }
    ], { duration: 560, delay: T.splitStart + 60, easing: EASE_OUT, fill: 'forwards' })

    if (refined) {
      add(q('.lt-dotgrid'), [{ opacity: 0 }, { opacity: 0.55 }], { duration: 700, delay: 180, easing: EASE_OUT })
      add(q('.lt-dotgrid'), [{ opacity: 0.55 }, { opacity: 0 }], {
        duration: 360,
        delay: T.expandStart + 40,
        easing: EASE_IN,
        fill: 'forwards'
      })
      add(q('.lt-dotgrid'), [
        { transform: 'translate(-50%, -50%) scale(0.92)' },
        { transform: 'translate(-50%, -50%) scale(1.1)' }
      ], { duration: T.spinDur + 700, delay: 380, easing: 'linear', fill: 'forwards' })

      add(q('.lt-ring:not(.far)'), [{ opacity: 0 }, { opacity: 1 }, { opacity: 0.8 }], {
        duration: 1400,
        delay: 220,
        easing: EASE_OUT
      })
      add(q('.lt-ring:not(.far)'), [{ transform: 'scale(0.9)' }, { transform: 'scale(1.08)' }], {
        duration: T.spinDur + 900,
        delay: 300,
        easing: 'linear'
      })
      add(q('.lt-ring:not(.far)'), [{ opacity: 0.8 }, { opacity: 0 }], {
        duration: 420,
        delay: T.spinStart + 140,
        easing: EASE_IN,
        fill: 'forwards'
      })
      add(q('.lt-ring.far'), [{ opacity: 0 }, { opacity: 1 }, { opacity: 0.8 }], {
        duration: 1600,
        delay: 320,
        easing: EASE_OUT
      })
      add(q('.lt-ring.far'), [{ transform: 'scale(0.94)' }, { transform: 'scale(1.12)' }], {
        duration: T.spinDur + 1200,
        delay: 400,
        easing: 'linear'
      })
      add(q('.lt-ring.far'), [{ opacity: 0.8 }, { opacity: 0 }], {
        duration: 420,
        delay: T.spinStart + 220,
        easing: EASE_IN,
        fill: 'forwards'
      })

      add(q('.lt-sats'), [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: T.spinStart + 60, easing: EASE_OUT })
      add(q('.lt-sats'), [{ transform: 'rotate(0deg)' }, { transform: 'rotate(-150deg)' }], {
        duration: T.spinDur + 240,
        delay: T.spinStart + 60,
        easing: 'linear'
      })
      add(q('.lt-sats'), [{ opacity: 1 }, { opacity: 0 }], {
        duration: 300,
        delay: T.expandStart + 160,
        easing: EASE_IN,
        fill: 'forwards'
      })

      var burst = q('.lt-burst')
      for (var i = 0; i < 14; i++) {
        var dot = document.createElement('i')
        var angle = (Math.PI * 2 * i) / 14 - Math.PI / 2
        var dist = 28 + (i % 4) * 14
        dot.style.opacity = '0'
        burst.appendChild(dot)
        add(dot, [
          { opacity: 0.9, transform: 'translate(0px, 0px) scale(1)' },
          {
            opacity: 0,
            transform: 'translate(' + Math.cos(angle) * dist + 'px, ' + Math.sin(angle) * dist + 'px) scale(0.5)'
          }
        ], { duration: 520, delay: T.splitStart + 60 + i * 8, easing: EASE_OUT, fill: 'forwards' })
      }

      add(q('.lt-ripple.far'), [
        { transform: 'scale(0.5)', opacity: 0.3 },
        { transform: 'scale(3.2)', opacity: 0 }
      ], { duration: 680, delay: T.splitStart + 180, easing: EASE_OUT, fill: 'forwards' })

      add(q('.lt-underline'), [
        { opacity: 0, transform: 'translateY(92px) scaleX(0)' },
        { opacity: 0.85, transform: 'translateY(92px) scaleX(1)' }
      ], { duration: 420, delay: 240, easing: EASE_OUT })
      add(q('.lt-underline'), [{ opacity: 0.85 }, { opacity: 0 }], {
        duration: 260,
        delay: T.wordOutStart + 40,
        easing: EASE_IN,
        fill: 'forwards'
      })

      setupFlight(q('.lt-fa'), g.orbitA, g.cornerA, T)
      setupFlight(q('.lt-fb'), g.orbitB, g.cornerB, T)
      setupPulse(q('.lt-pa'), g.cornerA, T.expandStart + 560)
      setupPulse(q('.lt-pb'), g.cornerB, T.expandStart + 560)

      var motes = q('.lt-motes')
      for (var m = 0; m < 9; m++) {
        var mote = document.createElement('i')
        mote.className = 'lt-mote'
        var mAngle = (Math.PI * 2 * m) / 9 + 0.5
        var mDist = 92 + (m % 4) * 28
        mote.style.left = 'calc(50% + ' + Math.cos(mAngle) * mDist + 'px)'
        mote.style.top = 'calc(50% + ' + Math.sin(mAngle) * mDist + 'px)'
        motes.appendChild(mote)
        add(mote, [
          { opacity: 0, transform: 'translateY(0px)' },
          { opacity: 0.55, offset: 0.35 },
          { opacity: 0, transform: 'translateY(-24px)' }
        ], { duration: 1500, delay: 260 + m * 100, easing: 'ease-in-out', fill: 'forwards' })
      }
    }

    runOutro(g, T.splitStart, T.splitDur, T.spinStart, T.spinDur, T.expandStart, T.expandDur, T.settleEnd)
    return T.total
  }

  function setupFlight(el, from, to, timing) {
    if (!el) return
    var dx = to.x - from.x
    var dy = to.y - from.y
    var length = Math.hypot(dx, dy)
    var angle = (Math.atan2(dy, dx) * 180) / Math.PI
    el.style.left = 'calc(50% + ' + from.x + 'px)'
    el.style.top = 'calc(50% + ' + from.y + 'px)'
    el.style.width = length + 'px'
    el.style.transform = 'rotate(' + angle + 'deg)'
    add(el, [{ opacity: 0 }, { opacity: 0.75, offset: 0.35 }, { opacity: 0 }], {
      duration: timing.expandDur - 60,
      delay: timing.expandStart + 60,
      easing: 'linear',
      fill: 'forwards'
    })
  }

  function setupPulse(el, center, delay) {
    if (!el) return
    el.style.left = 'calc(50% + ' + center.x + 'px)'
    el.style.top = 'calc(50% + ' + center.y + 'px)'
    add(el, [
      { opacity: 0.55, transform: 'scale(0.55)' },
      { opacity: 0, transform: 'scale(1.3)' }
    ], { duration: 560, delay: delay, easing: EASE_OUT, fill: 'forwards' })
  }

  function alignPosterMark() {
    // 把内嵌 L 的底边压到文字基线上、顶边对齐大写高度（字体未加载时也成立）
    var line = q('.lt-line')
    var slot = q('.lt-mark-slot')
    var mark = slot && slot.querySelector('.lt-mark')
    var span = q('.lt-ch')
    if (!line || !slot || !mark || !span) return
    var cs = window.getComputedStyle(line)
    var size = parseFloat(cs.fontSize) || 60
    var lh = parseFloat(cs.lineHeight) || size * 0.9
    var cap = size * 0.72
    var asc = size * 0.78
    var desc = size * 0.22
    try {
      var canvas = document.createElement('canvas')
      var ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.font = (cs.fontWeight || '700') + ' ' + size + 'px ' + cs.fontFamily
        var metrics = ctx.measureText('H')
        if (metrics.actualBoundingBoxAscent) cap = metrics.actualBoundingBoxAscent
        if (metrics.fontBoundingBoxAscent) asc = metrics.fontBoundingBoxAscent
        if (metrics.fontBoundingBoxDescent) desc = metrics.fontBoundingBoxDescent
      }
    } catch (e) {
      /* 量不到字体时按经验比例 */
    }
    var spanRect = span.getBoundingClientRect()
    var baseline = spanRect.top + (lh - (asc + desc)) / 2 + asc
    mark.style.height = cap + 'px'
    var markRect = mark.getBoundingClientRect()
    slot.style.transform = 'translateY(' + (baseline - markRect.bottom) + 'px)'
  }

  function runPoster() {
    var g = geometry()
    alignPosterMark()
    var chars = qa('.lt-ch')
    chars.forEach(function (ch, i) {
      add(ch, [
        { opacity: 0, transform: 'translateY(0.55em)', filter: 'blur(8px)' },
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' }
      ], { duration: P.riseDur, delay: P.riseStart + i * P.riseStagger, easing: EASE_OUT })
    })
    add(q('.lt-mark-slot .lt-mark'), [
      { opacity: 0, transform: 'translateY(22%) scale(0.92)' },
      { opacity: 1, transform: 'translateY(0) scale(1)' }
    ], { duration: P.riseDur + 80, delay: P.riseStart, easing: EASE_OUT })

    add(q('.lt-rule'), [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
      duration: 380,
      delay: 240,
      easing: EASE_OUT
    })
    add(q('.lt-caption'), [
      { opacity: 0, transform: 'translateY(6px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], { duration: 320, delay: 320, easing: EASE_OUT })
    add(q('.lt-amb'), [{ opacity: 0 }, { opacity: 0.8 }], { duration: 900, delay: 80, easing: EASE_OUT })
    add(q('.lt-amb'), [{ opacity: 0.8 }, { opacity: 0 }], {
      duration: 480,
      delay: P.expandStart + 120,
      easing: EASE_IN,
      fill: 'forwards'
    })

    var rect = g.rect

    chars.forEach(function (ch, i) {
      var dir = i % 2 === 0 ? -1 : 1
      add(ch, [
        { opacity: 1, transform: 'translateY(0) rotate(0deg)', filter: 'blur(0px)' },
        { opacity: 0, transform: 'translateY(0.75em) rotate(' + 8 * dir + 'deg)', filter: 'blur(8px)' }
      ], { duration: P.fallDur, delay: P.fallStart + i * P.fallStagger, easing: EASE_IN, fill: 'forwards' })
    })

    var slotRect = q('.lt-mark-slot').getBoundingClientRect()
    var flipScale = 88 / slotRect.height
    var dx = rect.width / 2 - (slotRect.left + slotRect.width / 2)
    var dy = rect.height / 2 - (slotRect.top + slotRect.height / 2)
    add(q('.lt-mark-slot .lt-mark'), [
      { transform: 'translate(0px, 0px) scale(1)' },
      { transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + flipScale + ')' }
    ], { duration: P.flipDur, delay: P.flipStart, easing: EASE_FLIP, fill: 'forwards' })
    add(q('.lt-mark-slot .lt-mark'), [{ opacity: 1 }, { opacity: 0 }], {
      duration: 160,
      delay: P.pairInStart,
      easing: EASE_IN,
      fill: 'forwards'
    })
    add(q('.lt-a .lt-scale'), [{ opacity: 0, transform: 'scale(1.08)' }, { opacity: 1, transform: 'scale(1)' }], {
      duration: 180,
      delay: P.pairInStart,
      easing: EASE_OUT
    })
    q('.lt-b .lt-scale').style.opacity = '0'

    add(q('.lt-type'), [{ opacity: 1 }, { opacity: 0 }], {
      duration: 200,
      delay: P.pairInStart + 120,
      easing: EASE_IN,
      fill: 'forwards'
    })
    add(q('.lt-rule'), [{ opacity: 1 }, { opacity: 0 }], { duration: 220, delay: 1000, easing: EASE_IN, fill: 'forwards' })
    add(q('.lt-caption'), [{ opacity: 1 }, { opacity: 0 }], { duration: 220, delay: 1000, easing: EASE_IN, fill: 'forwards' })

    add(q('.lt-stamp'), [
      { opacity: 0.7, transform: 'scale(0.72)' },
      { opacity: 0, transform: 'scale(1.38)' }
    ], { duration: 460, delay: P.stampStart, easing: EASE_OUT, fill: 'forwards' })

    add(q('.lt-pair'), [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
      duration: P.spinDur,
      delay: P.spinStart,
      easing: EASE_SPIN
    })

    setupBeam(q('.lt-ba'), g.orbitA, g.cornerA, P)
    setupBeam(q('.lt-bb'), g.orbitB, g.cornerB, P)
    add(q('.lt-wash'), [{ opacity: 0 }, { opacity: 0.85, offset: 0.5 }, { opacity: 0 }], {
      duration: P.expandDur + 240,
      delay: P.expandStart,
      easing: EASE_OUT,
      fill: 'forwards'
    })

    runPosterOutro(g)
    return P.total
  }

  function setupBeam(el, from, to, timing) {
    if (!el) return
    var dx = to.x - from.x
    var dy = to.y - from.y
    var length = Math.hypot(dx, dy)
    var angle = (Math.atan2(dy, dx) * 180) / Math.PI
    el.style.left = 'calc(50% + ' + from.x + 'px)'
    el.style.top = 'calc(50% + ' + from.y + 'px)'
    el.style.width = length + 'px'
    el.style.transform = 'rotate(' + angle + 'deg) scaleX(0)'
    add(el, [
      { opacity: 0.95, transform: 'rotate(' + angle + 'deg) scaleX(0)' },
      { opacity: 0.95, offset: 0.82, transform: 'rotate(' + angle + 'deg) scaleX(1)' },
      { opacity: 0, transform: 'rotate(' + angle + 'deg) scaleX(1)' }
    ], { duration: timing.expandDur, delay: timing.expandStart + 40, easing: EASE_EXPAND, fill: 'forwards' })
  }

  function runPosterOutro(g) {
    // 海报版已经先旋转过整组；这里只做裂变后半段与展开
    add(q('.lt-a'), [
      { transform: 'translate(0px, 0px)' },
      { transform: 'translate(' + g.orbitA.x * 1.12 + 'px, ' + g.orbitA.y * 1.12 + 'px)' },
      { transform: 'translate(' + g.orbitA.x + 'px, ' + g.orbitA.y + 'px)' }
    ], { duration: P.splitDur, delay: P.splitStart, easing: EASE_SPLIT })
    add(q('.lt-b'), [
      { transform: 'translate(0px, 0px)' },
      { transform: 'translate(' + g.orbitB.x * 1.12 + 'px, ' + g.orbitB.y * 1.12 + 'px)' },
      { transform: 'translate(' + g.orbitB.x + 'px, ' + g.orbitB.y + 'px)' }
    ], { duration: P.splitDur, delay: P.splitStart, easing: EASE_SPLIT })
    add(q('.lt-b .lt-scale'), [
      { opacity: 0, transform: 'scale(0.8)', filter: 'blur(4px)' },
      { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' }
    ], { duration: 280, delay: P.splitStart + 30, easing: EASE_OUT })

    add(q('.lt-orbit'), [{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: P.spinStart, easing: EASE_OUT })
    add(q('.lt-orbit'), [{ transform: 'rotate(0deg)' }, { transform: 'rotate(-150deg)' }], {
      duration: P.spinDur + 180,
      delay: P.spinStart,
      easing: 'linear'
    })
    add(q('.lt-orbit'), [{ opacity: 1 }, { opacity: 0 }], {
      duration: 300,
      delay: P.expandStart + 180,
      easing: EASE_IN,
      fill: 'forwards'
    })

    add(q('.lt-a'), [
      { transform: 'translate(' + g.orbitA.x + 'px, ' + g.orbitA.y + 'px)' },
      { transform: 'translate(' + g.cornerA.x + 'px, ' + g.cornerA.y + 'px)' }
    ], { duration: P.expandDur, delay: P.expandStart, easing: EASE_EXPAND, fill: 'forwards' })
    add(q('.lt-b'), [
      { transform: 'translate(' + g.orbitB.x + 'px, ' + g.orbitB.y + 'px)' },
      { transform: 'translate(' + g.cornerB.x + 'px, ' + g.cornerB.y + 'px)' }
    ], { duration: P.expandDur, delay: P.expandStart, easing: EASE_EXPAND, fill: 'forwards' })

    var scaleKeys = [
      { transform: 'scale(1)' },
      { transform: 'scale(' + g.targetScale * 1.035 + ')', offset: 0.82 },
      { transform: 'scale(' + g.targetScale + ')' }
    ]
    add(q('.lt-a .lt-scale'), scaleKeys, { duration: P.expandDur, delay: P.expandStart, easing: EASE_EXPAND, fill: 'forwards' })
    add(q('.lt-b .lt-scale'), scaleKeys, { duration: P.expandDur, delay: P.expandStart, easing: EASE_EXPAND, fill: 'forwards' })
    for (var i = 0; i < 2; i++) {
      add(q(i === 0 ? '#lt-pathA' : '#lt-pathB'), [{ strokeWidth: '48px' }, { strokeWidth: '13px' }], {
        duration: P.expandDur,
        delay: P.expandStart,
        easing: EASE_EXPAND,
        fill: 'forwards'
      })
    }

    add(q('.lt-a .lt-scale'), [{ opacity: 1 }, { opacity: 0.88, offset: 0.5 }, { opacity: 1 }], {
      duration: 2800,
      delay: P.settleEnd,
      easing: 'ease-in-out',
      iterations: Infinity,
      fill: 'forwards'
    })
    add(q('.lt-b .lt-scale'), [{ opacity: 1 }, { opacity: 0.88, offset: 0.5 }, { opacity: 1 }], {
      duration: 2800,
      delay: P.settleEnd,
      easing: 'ease-in-out',
      iterations: Infinity,
      fill: 'forwards'
    })
    qa('.lt-glint').forEach(function (glint) {
      add(glint, [{ opacity: 0 }, { opacity: 1 }], { duration: 380, delay: P.settleEnd, easing: EASE_OUT, fill: 'forwards' })
      add(glint, [{ strokeDashoffset: 0 }, { strokeDashoffset: -262 }], {
        duration: 3600,
        delay: P.settleEnd,
        easing: 'linear',
        iterations: Infinity,
        fill: 'forwards'
      })
    })
  }

  function runStatic() {
    q('.lt-b .lt-scale').style.opacity = '0'
    q('.lt-b .lt-tilt').style.transform = 'rotate(180deg)'
    var scaleA = q('.lt-a .lt-scale')
    if (scaleA) scaleA.style.opacity = '1'
    if (style === 'poster') {
      alignPosterMark()
      q('.lt-type').style.opacity = '1'
      qa('.lt-ch').forEach(function (ch) {
        ch.style.opacity = '1'
        ch.style.transform = 'none'
        ch.style.filter = 'none'
      })
      var clone = q('.lt-mark-slot .lt-mark')
      if (clone) clone.style.opacity = '1'
      q('.lt-rule').style.transform = 'scaleX(1)'
      q('.lt-caption').style.opacity = '1'
      if (scaleA) scaleA.style.opacity = '0'
    } else {
      q('.lt-word').style.opacity = '1'
      qa('.lt-word span').forEach(function (span) {
        span.style.opacity = '1'
        span.style.transform = 'none'
      })
      q('.lt-amb').style.opacity = '0.45'
    }
  }

  function exit() {
    if (exiting) return exiting
    var splash = q('.lt-splash')
    if (!splash) {
      exiting = Promise.resolve()
      return exiting
    }
    if (reduced) {
      root.style.transition = 'opacity 200ms ease-in'
      root.style.opacity = '0'
      exiting = wait(220).then(function () {
        dispose()
      })
      return exiting
    }
    if (style === 'poster') {
      // 幕帘裁切必须作用在整层（含底色），只裁舞台会露出同色底、看不到应用
      var edge = document.createElement('div')
      edge.className = 'lt-wipe-edge'
      document.body.appendChild(edge)
      root.style.clipPath = 'inset(0 0 0 0)'
      root.animate(
        [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(100% 0 0 0)' }],
        { duration: 560, easing: 'cubic-bezier(0.7, 0, 0.3, 1)', fill: 'forwards' }
      )
      edge.animate(
        [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(' + window.innerHeight + 'px)', opacity: 1 }],
        { duration: 560, easing: 'cubic-bezier(0.7, 0, 0.3, 1)', fill: 'forwards' }
      )
      exiting = wait(590).then(function () {
        if (edge.parentNode) edge.parentNode.removeChild(edge)
        dispose()
      })
      return exiting
    }
    // 经典 / 精致：整层淡出（与 CSS 的 is-leaving 过渡一致）
    root.classList.add('is-leaving')
    exiting = wait(420).then(function () {
      dispose()
    })
    return exiting
  }

  function start() {
    var splash = document.createElement('div')
    splash.className = 'lt-splash lt-' + style + (reduced ? ' lt-static' : '')
    splash.innerHTML = style === 'poster' ? posterHtml() : storyHtml(style === 'refined')
    root.appendChild(splash)
    if (fallback) fallback.style.display = 'none'

    var total = 0
    if (reduced) {
      runStatic()
    } else if (style === 'poster') {
      total = runPoster()
    } else {
      total = runStory(style === 'refined')
    }

    if (!reduced) {
      anims.forEach(function (anim) {
        anim.playbackRate = rate
      })
      setTimeout(readyResolve, Math.round(total / rate) + 80)
    } else {
      readyResolve()
    }
  }

  try {
    start()
  } catch (e) {
    // 动效异常时保留 CSS 兜底（旧版品牌 + 双环），不让首屏空白
    if (fallback) fallback.style.display = ''
    var broken = q('.lt-splash')
    if (broken) broken.parentNode.removeChild(broken)
    readyResolve()
    exiting = null
  }

  window.__ltSplash = {
    ready: ready,
    exit: exit,
    dispose: dispose,
    startedAt: startedAt,
    style: style
  }
})()