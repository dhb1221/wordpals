/* 词汇豹豹 · 通用工具 */
(function () {
  'use strict';
  const WP = (window.WP = window.WP || {});
  const U = (WP.util = {});

  U.$ = function (sel, root) { return (root || document).querySelector(sel); };
  U.$$ = function (sel, root) { return Array.from((root || document).querySelectorAll(sel)); };

  U.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  U.rng = function (n) { return Math.floor(Math.random() * n); };

  U.shuffle = function (arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = U.rng(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  U.sample = function (arr, n) { return U.shuffle(arr).slice(0, n); };

  /** Inline SVG helpers：图标与角色插画都来自 index.html 里的 symbol sprite */
  U.icon = function (name, cls, label) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24"' +
      (label ? ' role="img" aria-label="' + U.esc(label) + '"' : ' aria-hidden="true"') +
      '><use href="#ic-' + name + '"></use></svg>';
  };
  U.art = function (id, cls, label, viewBox) {
    return '<svg class="art' + (cls ? ' ' + cls : '') + '" viewBox="' + (viewBox || '0 0 150 150') + '"' +
      (label ? ' role="img" aria-label="' + U.esc(label) + '"' : ' aria-hidden="true"') +
      '><use href="#' + id + '"></use></svg>';
  };
  U.seal = function (palette, cls) {
    const p = palette || {};
    const vars = [
      '--fur:' + (p.fur || '#FFF7E8'),
      '--ring:' + (p.ring || '#FFC857'),
      '--band:' + (p.band || '#EF7B63'),
      '--cheek:' + (p.cheek || '#F5A79B'),
      '--belly:' + (p.belly || '#FFFDF6'),
      '--line:' + (p.line || '#3F2D26')
    ].join(';');
    return '<svg class="art seal-svg' + (cls ? ' ' + cls : '') + '" viewBox="0 0 150 150" aria-hidden="true" style="' + vars + '"><use href="#seal-float"></use></svg>';
  };
  U.motionOK = function () {
    return !(document.body && document.body.classList.contains('reduce-motion'));
  };

  /* ---------------- 小特效：浮动文字 / 彩纸 ---------------- */
  let fxLayer = null;
  function ensureFxLayer() {
    if (fxLayer && fxLayer.isConnected) return fxLayer;
    fxLayer = document.createElement('div');
    fxLayer.id = 'fx-layer';
    fxLayer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(fxLayer);
    return fxLayer;
  }
  /** 在某个元素（选择器或节点）上方冒出一条文字；没有目标则落在屏幕中间 */
  U.fxAt = function (target, text, opts) {
    opts = opts || {};
    if (!U.motionOK() && !opts.force) return;
    let el = null;
    if (typeof target === 'string') el = document.querySelector(target);
    else if (target && target.nodeType) el = target;
    let x = window.innerWidth / 2, y = window.innerHeight * 0.45;
    if (el && el.getBoundingClientRect) {
      const r = el.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height * 0.35;
    }
    const layer = ensureFxLayer();
    const span = document.createElement('span');
    span.className = 'fx-text ' + (opts.tone || '');
    span.textContent = text;
    span.style.left = x + 'px';
    span.style.top = y + 'px';
    if (opts.size) span.style.fontSize = opts.size + 'px';
    layer.appendChild(span);
    setTimeout(function () { if (span.isConnected) span.remove(); }, opts.ms || 1100);
  };
  const CONFETTI_COLORS = ['#EF7B63', '#FFD477', '#8EDBC5', '#2E7C74', '#F5A79B', '#FFF7E8'];
  U.confetti = function (root, count) {
    if (!U.motionOK()) return;
    const host = root && root.nodeType ? root : (root ? document.querySelector(root) : document.getElementById('overlay'));
    if (!host) return;
    if (!host.style.position) host.style.position = 'relative';
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    layer.setAttribute('aria-hidden', 'true');
    const n = count || 26;
    for (let i = 0; i < n; i++) {
      const bit = document.createElement('i');
      bit.className = 'confetti-piece';
      bit.style.left = (U.rng(100)) + '%';
      bit.style.background = CONFETTI_COLORS[U.rng(CONFETTI_COLORS.length)];
      bit.style.animationDelay = (Math.random() * 0.35).toFixed(2) + 's';
      bit.style.animationDuration = (1.1 + Math.random() * 0.9).toFixed(2) + 's';
      bit.style.setProperty('--spin', (U.rng(720) - 360) + 'deg');
      bit.style.setProperty('--drift', (U.rng(90) - 45) + 'px');
      layer.appendChild(bit);
    }
    host.appendChild(layer);
    setTimeout(function () { if (layer.isConnected) layer.remove(); }, 2400);
  };

  U.todayKey = function (ts) {
    const d = ts == null ? new Date() : new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  };

  U.yesterdayKey = function () {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return U.todayKey(d.getTime());
  };

  U.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

  /** Short, single-line Chinese meaning for prompts and labels. */
  U.shortMeaning = function (t, max) {
    max = max || 42;
    let s = String(t == null ? '' : t)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\\n|\r/g, '\n')
      .replace(/[ \t]+/g, ' ');
    const parts = s.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    s = parts[0] || s.trim();
    if (s.length > max) s = s.slice(0, max - 1).trim() + '…';
    return s;
  };

  /** Longer meaning for word cards: keep a few lines, cap length. */
  U.longMeaning = function (t) {
    let s = String(t == null ? '' : t).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    s = s.replace(/\r/g, '');
    if (s.length > 520) s = s.slice(0, 518) + '…';
    return s.trim();
  };

  U.cssEscape = function (s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  };

  /* ---------------- TTS ---------------- */
  let lastSpoken = 0;
  let speakTimer = null;
  let speakAudio = null;
  let speakToken = 0;
  function hasSynth() {
    return 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined' &&
      !!window.speechSynthesis;
  }
  function hasRemoteAudio() {
    return typeof window.Audio !== 'undefined' && navigator.onLine !== false;
  }
  U.canSpeak = function () {
    return !!(window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') ||
      hasSynth() || hasRemoteAudio();
  };
  U.soundOn = function () {
    return !(window.WP && WP.data && WP.data.state && WP.data.state.settings &&
      WP.data.state.settings.sound === false);
  };
  U.cancelSpeak = function () {
    speakToken += 1;
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    try {
      if (window.AndroidTTS && typeof window.AndroidTTS.stop === 'function') window.AndroidTTS.stop();
    } catch (e) {}
    try {
      if ('speechSynthesis' in window && window.speechSynthesis &&
        typeof window.speechSynthesis.cancel === 'function') {
        window.speechSynthesis.cancel();
      }
    } catch (e2) {}
    if (speakAudio) {
      try {
        speakAudio.pause();
        speakAudio.removeAttribute('src');
        speakAudio.load();
      } catch (e3) {}
      speakAudio = null;
    }
    lastSpoken = 0;
  };
  U.stopSpeak = U.cancelSpeak;
  U.scheduleSpeak = function (text, ms) {
    // 自动朗读只保留最新的一个，卡片或题目一换，旧的排期立刻作废。
    U.cancelSpeak();
    if (!U.soundOn()) return false;
    speakTimer = setTimeout(function () {
      speakTimer = null;
      if (U.soundOn()) U.speak(text);
    }, Math.max(0, Number(ms) || 0));
    return true;
  };
  function speakWithSynth(clean) {
    if (!hasSynth()) return false;
    try {
      const synth = window.speechSynthesis;
      // 避免中文语音引擎读英文词
      try { synth.cancel(); } catch (e2) {}
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'en-US';
      u.rate = 0.9;
      u.pitch = 1.05;
      try {
        const voices = synth.getVoices ? synth.getVoices() : [];
        const en = voices.find(function (v) { return /^en[-_]/i.test(v.lang); });
        if (en) u.voice = en;
      } catch (e3) {}
      synth.speak(u);
      return true;
    } catch (e4) { return false; }
  }

  function speakWithRemote(clean, token, isTap) {
    if (typeof window.Audio === 'undefined' || navigator.onLine === false) return false;
    try {
      const a = new Audio();
      speakAudio = a;
      let failed = false;
      const onFail = function () {
        if (failed || token !== speakToken) return;
        failed = true;
        if (speakAudio === a) speakAudio = null;
        if (!speakWithSynth(clean) && isTap) {
          U.toast('朗读加载失败，请检查网络，或安装安卓版', 'bad');
        }
      };
      a.addEventListener('error', onFail);
      a.addEventListener('ended', function () {
        if (speakAudio === a) speakAudio = null;
      });
      // 部分安卓 WebView 没有 speechSynthesis，用在线词典发音兜底。
      a.src = 'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(clean) + '&type=2';
      const p = a.play();
      if (p && typeof p.catch === 'function') p.catch(onFail);
      return true;
    } catch (e5) { return false; }
  }

  U.speak = function (text, isTap) {
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    if (!U.soundOn()) return false;
    const clean = String(text || '').replace(/[^a-zA-Z' -]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    U.cancelSpeak();
    const token = speakToken;
    try {
      if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
        window.AndroidTTS.speak(clean);
        lastSpoken = Date.now();
        return true;
      }
    } catch (e) { /* fall through */ }
    if (speakWithSynth(clean)) {
      lastSpoken = Date.now();
      return true;
    }
    if (speakWithRemote(clean, token, isTap)) {
      lastSpoken = Date.now();
      return true;
    }
    return false;
  };

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  U.toast = function (msg, kind, ms) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, ms || 1500);
  };

  /** 用户主动点朗读时的统一入口：静音和无引擎时给出明确提示 */
  U.speakTap = function (text) {
    if (!U.soundOn()) {
      U.toast('声音已关闭，可在「我的」里打开', '', 1600);
      return false;
    }
    if (!U.speak(text, true)) {
      U.toast(navigator.onLine === false ? '当前离线，且这台设备没有可用的朗读引擎' : '这台设备暂时没有可用的朗读引擎', 'bad');
      return false;
    }
    return true;
  };

  /* ---------------- tiny synth SFX ---------------- */
  let ac = null;
  function ctx() {
    try {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ac = new AC();
      }
      if (ac.state === 'suspended') ac.resume();
      return ac;
    } catch (e) { return null; }
  }
  function tone(freq, start, dur, type, vol) {
    if (!U.soundOn()) return;
    const a = ctx();
    if (!a) return;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, a.currentTime + start);
    g.gain.exponentialRampToValueAtTime(vol || 0.06, a.currentTime + start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
    o.connect(g); g.connect(a.destination);
    o.start(a.currentTime + start);
    o.stop(a.currentTime + start + dur + 0.03);
  }
  U.sfx = {
    good: function () { tone(660, 0, 0.09, 'sine', 0.07); tone(880, 0.07, 0.14, 'sine', 0.06); },
    bad: function () { tone(220, 0, 0.14, 'triangle', 0.06); tone(170, 0.1, 0.18, 'triangle', 0.05); },
    tap: function () { tone(520, 0, 0.05, 'sine', 0.035); },
    coin: function () { tone(1040, 0, 0.06, 'square', 0.025); tone(1300, 0.05, 0.09, 'square', 0.02); },
    win: function () { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, i * 0.12, 0.2, 'triangle', 0.06); }); },
    lose: function () { [392, 330, 262].forEach(function (f, i) { tone(f, i * 0.15, 0.24, 'sine', 0.06); }); },
    launch: function () { tone(300, 0, 0.16, 'triangle', 0.05); tone(520, 0.05, 0.1, 'sine', 0.04); },
    hit: function () { tone(150, 0, 0.14, 'square', 0.05); tone(90, 0.04, 0.2, 'triangle', 0.06); },
    ko: function () { tone(196, 0, 0.2, 'triangle', 0.07); tone(392, 0.08, 0.22, 'sine', 0.05); tone(784, 0.12, 0.3, 'sine', 0.04); },
    tier: function () { [660, 784, 990].forEach(function (f, i) { tone(f, i * 0.07, 0.12, 'sine', 0.045); }); },
    hint: function () { tone(740, 0, 0.07, 'sine', 0.045); tone(980, 0.06, 0.12, 'sine', 0.04); }
  };

  /* ---------------- overlay helpers ---------------- */
  U.overlay = function (html, opts) {
    opts = opts || {};
    const el = document.getElementById('overlay');
    el.className = 'overlay' + (opts.center ? ' modal-center' : '') + (opts.className ? ' ' + opts.className : '');
    el.dataset.dismissible = opts.dismissible === false ? '0' : '1';
    el.innerHTML = '<div class="sheet">' + html + '</div>';
    el.classList.remove('hidden');
  };
  U.closeOverlay = function () {
    const el = document.getElementById('overlay');
    if (!el) return;
    U.cancelSpeak();
    el.classList.add('hidden');
    el.innerHTML = '';
  };

  U.onOverlayClick = function (fn) {
    const el = document.getElementById('overlay');
    if (el) el.addEventListener('click', fn);
  };

  U.debounce = function (fn, ms) {
    let t = null;
    return function () {
      const args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms || 180);
    };
  };

  U.formatNumber = function (n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
    return String(n);
  };
})();
