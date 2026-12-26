/* 词汇豹豹 · 词味小馆（四话经营玩法） */
(function () {
  'use strict';
  const U = WP.util, D = WP.data, S = D.state;
  const K = (WP.kitchen = {});

  const CHAPTERS = (K.CHAPTERS = [
    { id: 1, name: '第一话 · 奶油浓汤', short: '奶油浓汤', icon: 'soup', need: 6, time: 78, patience: 20, spawnGap: 900, types: ['choose'],
      desc: '看中文释义选单词，先和新词混个脸熟', story: '收摊时，奶糖在桌上留了一张便签：慢慢来，好吃的东西都值得等。' },
    { id: 2, name: '第二话 · 焦糖布丁', short: '焦糖布丁', icon: 'pudding', need: 8, time: 82, patience: 18, spawnGap: 850, types: ['choose', 'listen'],
      desc: '加入听音题：听发音选出单词', story: '焦糖嘴上嫌弃布丁太甜，离开前却把盘子擦得干干净净。' },
    { id: 3, name: '第三话 · 酥皮派奇袭', short: '酥皮派', icon: 'pie', need: 10, time: 86, patience: 16, spawnGap: 800, types: ['choose', 'listen', 'spell', 'recall'],
      desc: '拼写单与「盖锅回想」登场：先记 3 秒，再盖锅选词', story: '酥皮派原来是海盐的新点子；她眨眨眼：明天给你们带小费。' },
    { id: 4, name: '第四话 · 午夜茶会', short: '午夜茶会', icon: 'tea', need: 12, time: 90, patience: 15, spawnGap: 750, types: ['choose', 'listen', 'spell', 'recall'],
      desc: '全题型混合，最后一炉加急', story: '午夜茶会的灯一盏盏亮起，常客们把写满单词的餐巾叠成了纸船。' }
  ]);

  const UPGRADES = (K.UPGRADES = [
    { id: 'patience', name: '奶油保温灯', icon: 'lamp', desc: '每级 +3 秒顾客耐心', costs: [30, 70, 140] },
    { id: 'speed', name: '蜂蜜计时器', icon: 'honey', desc: '每级缩短新顾客到店间隔 0.25 秒', costs: [30, 70, 140] },
    { id: 'bonus', name: '黄金烤盘', icon: 'pan', desc: '每级出餐金币 +10%', costs: [40, 90, 160] }
  ]);

  // 常客：给订单带来一点点不同的脾气和惊喜
  const REGULARS = (K.REGULARS = [
    { id: 'naitang', name: '奶糖', tag: '慢吞吞', quote: '慢慢来，我等得及。', patience: 2, coin: 0, penalty: 1,
      avatar: { fur: '#FFF7E8', ring: '#FFC857', band: '#EF7B63', cheek: '#F5A79B' } },
    { id: 'jiaotang', name: '焦糖', tag: '急脾气', quote: '快一点，我要饿扁啦！', patience: -2, coin: 2, penalty: 1,
      avatar: { fur: '#FFD0A6', ring: '#EF7B63', band: '#2E7C74', cheek: '#F19A8E' } },
    { id: 'haiyan', name: '海盐', tag: '小大方', quote: '好吃的话，会给小费哦。', patience: 0, coin: 1, penalty: 1,
      avatar: { fur: '#CDEFE2', ring: '#2E7C74', band: '#FFF3D6', cheek: '#F0A2AE' } },
    { id: 'keke', name: '可可', tag: '好脾气', quote: '没关系，慢慢想。', patience: 1, coin: 0, penalty: 0.4,
      avatar: { fur: '#F6BED0', ring: '#FFC857', band: '#FFF3D6', cheek: '#EF9EAB' } }
  ]);

  const CLEAR_BONUS = [0, 10, 18, 28, 40];
  const TYPE_LABEL = { choose: '看释义选单词', listen: '听音选单词', spell: '拼写单', recall: '盖锅回想' };

  // 火候：连续答对会升级灶火，给金币和提示卡奖励
  const TIERS = [
    { min: 8, name: '爆炒', cls: 'blaze' },
    { min: 5, name: '大火', cls: 'high' },
    { min: 3, name: '中火', cls: 'mid' },
    { min: 1, name: '小火', cls: 'low' },
    { min: 0, name: '文火', cls: 'idle' }
  ];
  function tierIndex(combo) {
    for (let i = 0; i < TIERS.length; i++) {
      if ((combo || 0) >= TIERS[i].min) return i;
    }
    return TIERS.length - 1;
  }
  function tierOf(combo) { return TIERS[tierIndex(combo)]; }

  let game = null;

  function screenEl() { return document.getElementById('screen'); }
  function ovEl() { return document.getElementById('overlay'); }

  function stopTimers() {
    U.cancelSpeak();
    if (!game) return;
    if (game.timer) { clearInterval(game.timer); game.timer = null; }
    (game.timeouts || []).forEach(function (id) { clearTimeout(id); });
    game.timeouts = [];
  }
  function later(fn, ms) {
    if (!game) return;
    const id = setTimeout(function () {
      if (game && !game.ended) fn();
    }, ms);
    game.timeouts.push(id);
    return id;
  }

  /* ======================= 厨房大厅 ======================= */
  function upgradesOf() {
    if (!S.kitchen) S.kitchen = { unlocked: 1, upgrades: {}, clears: {}, served: 0 };
    if (!S.kitchen.upgrades) S.kitchen.upgrades = { patience: 0, speed: 0, bonus: 0 };
    if (!S.kitchen.clears) S.kitchen.clears = {};
    return S.kitchen.upgrades;
  }
  function regularsOf() {
    if (!S.kitchen) upgradesOf();
    if (!S.kitchen.regulars) S.kitchen.regulars = {};
    return S.kitchen.regulars;
  }
  function chapterIcon(ch) {
    if (ch.icon === 'pudding') return U.art('dish-pudding', '', null, '0 0 180 140');
    return U.icon(ch.icon);
  }

  function hubHtml() {
    const unlocked = S.kitchen.unlocked || 1;
    const s = D.summary();
    const chapters = CHAPTERS.map(function (ch) {
      const open = unlocked >= ch.id;
      const cleared = S.kitchen.clears[ch.id] || 0;
      const go = !open ? U.icon('lock') + ' 未解锁' : (cleared ? '再营业 →' : '开始营业 →');
      const desc = ch.desc + ' · 目标 ' + ch.need + ' 份 / ' + ch.time + ' 秒';
      return '<button class="chapter-card' + (open ? '' : ' locked') + '" data-ch="' + ch.id + '">' +
        '<span class="ch-ico" aria-hidden="true">' + chapterIcon(ch) + '</span>' +
        '<span class="ch-main">' +
          '<span class="ch-name" style="display:block">' + U.esc(ch.name) +
            (cleared ? ' <span class="tag">已通关 ×' + cleared + '</span>' : '') + '</span>' +
          '<span class="ch-desc" style="display:block">' + U.esc(desc) + '</span>' +
        '</span>' +
        '<span class="ch-go">' + go + '</span>' +
      '</button>';
    }).join('');

    const reg = regularsOf();
    const regs = REGULARS.map(function (r) {
      const n = reg[r.id] || 0;
      return '<div class="regular-row' + (n ? '' : ' unseen') + '">' +
        '<span class="regular-avatar" aria-hidden="true">' + U.seal(r.avatar) + '</span>' +
        '<div class="regular-main">' +
          '<div class="regular-name">' + (n ? U.esc(r.name) : '？？？') + '<span class="regular-tag">' + U.esc(r.tag) + '</span></div>' +
          '<div class="regular-quote">' + (n ? '“' + U.esc(r.quote) + '”' : '招待一次就能记在小本本上。') + '</div>' +
        '</div>' +
        '<span class="regular-count">' + (n ? '已招待 ×' + n : '还没来过') + '</span>' +
      '</div>';
    }).join('');

    const upg = upgradesOf();
    const ups = UPGRADES.map(function (up) {
      const lv = upg[up.id] || 0;
      const maxed = lv >= up.costs.length;
      const cost = maxed ? 0 : up.costs[lv];
      return '<div class="upgrade-row">' +
        '<div class="up-ico">' + U.icon(up.icon) + '</div>' +
        '<div class="up-main">' +
          '<div class="up-name">' + U.esc(up.name) + '<span class="up-lv">Lv.' + lv + '/' + up.costs.length + '</span></div>' +
          '<div class="up-desc">' + U.esc(up.desc) + '</div>' +
        '</div>' +
        (maxed ? '<span class="tag">已满级</span>'
          : '<button class="btn sm orange up-buy" data-up="' + up.id + '"' + (S.coins < cost ? ' disabled' : '') + '>' + U.art('sp-coin', 'coin-ic', null, '0 0 24 24') + cost + '</button>') +
      '</div>';
    }).join('');

    const clearedAll = Object.keys(S.kitchen.clears || {}).length;

    return '<div class="kitchen-wrap">' +
      '<div class="kitchen-head">' +
        '<button class="back-btn" id="k-back" aria-label="返回首页">←</button>' +
        '<div class="k-title"><b>词味小馆</b><span>四话经营 · 把单词煮成热汤</span></div>' +
        '<div class="k-coin">' + U.art('sp-coin', 'coin-ic', null, '0 0 24 24') + U.formatNumber(S.coins || 0) + '</div>' +
      '</div>' +
      '<div class="card" style="padding:10px 12px">' +
        '<div class="small muted" style="line-height:1.7">今日新词剩余 <b class="hl">' + s.newRemaining + '</b> 个 · 待复习 <b class="hl">' + s.due + '</b> 个 · 已出餐 ' + (S.kitchen.served || 0) + ' 份 · 提示卡 <b class="hl">' + s.hints + '</b> 张</div>' +
        '<div class="hub-hint-note">' + U.icon('card') + '<span>提示卡每天补到 3 张，连对 5 题再奖 1 张，最多留 5 张</span></div>' +
      '</div>' +
      '<div class="section-title"><h2>菜单 · 四话</h2><span class="small muted">营业达标即可通关</span></div>' +
      '<div class="chapter-list">' + chapters + '</div>' +
      '<div class="section-title"><h2>常客小本本</h2><span class="small muted">每桌客人都有小脾气</span></div>' +
      '<div class="card regulars-card">' + regs + '</div>' +
      '<div class="section-title"><h2>后厨设备</h2><span class="small muted">金币升级，永久生效</span></div>' +
      '<div class="card">' + ups + '</div>' +
      '<div class="small muted center" style="margin:14px 0 6px">已通关 ' + clearedAll + ' / ' + CHAPTERS.length + ' 话 · 每局随机新词卡最多 5 个</div>' +
    '</div>';
  }

  function bindHub() {
    const back = document.getElementById('k-back');
    if (back) back.addEventListener('click', function () { U.sfx.tap(); goHome(); });
    Array.from(document.querySelectorAll('.chapter-card')).forEach(function (card) {
      card.addEventListener('click', function () {
        const ch = CHAPTERS[Number(card.dataset.ch) - 1];
        if (!ch) return;
        if ((S.kitchen.unlocked || 1) < ch.id) {
          U.toast('先通关上一话，才能解锁这一话哦', 'bad');
          return;
        }
        U.sfx.tap();
        beginChapter(ch);
      });
    });
    Array.from(document.querySelectorAll('.up-buy')).forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        buyUpgrade(btn.dataset.up);
      });
    });
  }

  function renderHub(keepScroll) {
    const sc = screenEl();
    const top = keepScroll ? sc.scrollTop : 0;
    sc.innerHTML = hubHtml();
    bindHub();
    sc.scrollTop = top;
  }

  function showHub() {
    stopTimers();
    game = null;
    U.closeOverlay();
    U.sfx.tap();
    WP.app.enterMode(function () { goHome(); });
    WP.app.overlayBack = null;
    renderHub(false);
  }
  K.showHub = showHub;

  function goHome() {
    U.closeOverlay();
    stopTimers();
    game = null;
    WP.app.overlayBack = null;
    U.sfx.tap();
    WP.app.showTab('home');
  }

  function buyUpgrade(id) {
    const up = UPGRADES.find(function (x) { return x.id === id; });
    if (!up) return;
    const upg = upgradesOf();
    const lv = upg[up.id] || 0;
    if (lv >= up.costs.length) { U.toast('已经满级啦', 'good'); return; }
    const cost = up.costs[lv];
    if ((S.coins || 0) < cost) { U.toast('金币不够，再营业几局吧', 'bad'); return; }
    S.coins -= cost;
    upg[up.id] = lv + 1;
    D.save();
    U.sfx.coin();
    renderHub(true);
    U.toast(up.name + ' 升到 Lv.' + (lv + 1) + '，' + up.desc.replace('每级 ', ''), 'good');
  }

  /* ======================= 新词词卡 ======================= */
  function formsText(f) {
    if (!f) return '';
    const map = { p: '过去式', d: '过去分词', i: '现在分词', '3': '三单', r: '比较级', t: '最高级', s: '复数', pl: '复数' };
    return String(f).split('/').map(function (seg) {
      const i = seg.indexOf(':');
      if (i < 0) return seg;
      return (map[seg.slice(0, i)] || seg.slice(0, i)) + ' ' + seg.slice(i + 1);
    }).join(' · ');
  }

  function showNewCards(words, chapter) {
    let i = 0;
    function draw() {
      const e = words[i];
      const forms = formsText(e.forms);
      const html = '<div class="new-card">' +
        '<span class="nc-tag">今日新词 · 随机备菜</span>' +
        '<div class="nc-word">' + U.esc(e.w) + '</div>' +
        '<div class="nc-phon">' + (e.p ? '/' + U.esc(e.p) + '/' : '&nbsp;') + '</div>' +
        '<button class="nc-speak" id="nc-speak" aria-label="朗读">' + U.icon('speaker') + '</button>' +
        '<div class="nc-mean">' + U.esc(U.longMeaning(e.t)) + '</div>' +
        (forms ? '<div class="nc-ex">词形：' + U.esc(forms) + '</div>' : '') +
        '<div class="nc-ex" style="text-align:left">小提示：新词随机翻牌，下一单里它就会来找你；记不住时用提示卡。</div>' +
        '<div class="nc-count">' + (i + 1) + ' / ' + words.length + '</div>' +
      '</div>' +
      '<div class="sheet-actions">' +
        '<button class="btn ghost" id="nc-skip">先不学了</button>' +
        '<button class="btn orange" id="nc-next">' + (i + 1 >= words.length ? '开始营业 →' : '下一个 →') + '</button>' +
      '</div>';
      U.overlay(html, { center: true, className: 'intro-word', dismissible: false });
      document.getElementById('nc-speak').addEventListener('click', function () { U.speakTap(e.w); });
      document.getElementById('nc-skip').addEventListener('click', function () {
        U.closeOverlay();
        showHub();
        U.toast('已跳过备菜，今天还可以再来', '', 1300);
      });
      document.getElementById('nc-next').addEventListener('click', function () {
        U.sfx.tap();
        i++;
        if (i < words.length) draw(); else finish();
      });
      U.cancelSpeak();
      if (U.canSpeak() && U.soundOn()) U.scheduleSpeak(e.w, 280);
    }
    function finish() {
      words.forEach(function (e) { D.introWord(e); });
      U.closeOverlay();
      launchShift(chapter, words);
    }
    WP.app.overlayBack = function () {
      U.closeOverlay();
      showHub();
    };
    draw();
  }

  /* ======================= 开始一局 ======================= */
  function beginChapter(ch) {
    if (!ch) return;
    stopTimers();
    game = null;
    U.closeOverlay();
    WP.app.enterMode(function () { interruptShift(); });
    WP.app.overlayBack = null;
    const remaining = D.dailyNewRemaining();
    const newBatch = remaining > 0 ? D.pickNewWords(Math.min(5, remaining)) : [];
    if (newBatch.length) showNewCards(newBatch, ch);
    else launchShift(ch, []);
  }
  K.beginChapter = beginChapter;

  function launchShift(chapter, newWords) {
    let plan = D.buildKitchenPlan(newWords || [], 12);
    if (plan.length < 4) {
      const extra = U.shuffle(D.getPlayablePool()).slice(0, 18);
      const seen = new Set(plan.map(function (e) { return e.k; }));
      extra.forEach(function (e) { if (!seen.has(e.k)) { plan.push(e); seen.add(e.k); } });
    }
    if (!plan.length) {
      U.toast('词库还不够开启营业，先去词库选一个学段', 'bad');
      showHub();
      return;
    }
    const upg = upgradesOf();
    const patienceMs = (chapter.patience + 3 * (upg.patience || 0)) * 1000;
    const spawnDelay = Math.max(280, chapter.spawnGap - 250 * (upg.speed || 0));
    const now = Date.now();
    game = {
      chapter: chapter,
      plan: plan,
      queue: U.shuffle(plan),
      qi: 0,
      orders: [],
      nextId: 1,
      activeId: null,
      served: 0,
      missed: 0,
      wrongCount: 0,
      combo: 0,
      bestCombo: 0,
      coinsEarned: 0,
      hintsUsed: 0,
      hintEarned: 0,
      errors: [],
      patienceMs: patienceMs,
      spawnDelay: spawnDelay,
      timeLeft: chapter.time * 1000,
      deadline: now + chapter.time * 1000,
      lastTick: now,
      nextSpawnAt: now + 350,
      ended: false,
      paused: false,
      pausedAt: 0,
      timer: null,
      timeouts: []
    };

    screenEl().innerHTML =
      '<div class="kitchen-wrap">' +
        '<div class="shift">' +
          '<div class="shift-top">' +
            '<button class="back-btn" id="shift-back" aria-label="返回厨房">←</button>' +
            '<div class="prog">' +
              '<div class="p-label"><span id="shift-chapter">' + U.esc(chapter.name) + '</span><span id="shift-prog-label">出餐 0 / ' + chapter.need + '</span></div>' +
              '<div class="progress-line"><i id="shift-progress" style="width:0%"></i></div>' +
            '</div>' +
            '<div class="time-left" id="shift-time">' + fmtTime(game.timeLeft) + '</div>' +
          '</div>' +
          '<div class="counter" id="counter"></div>' +
          '<div class="answer-area" id="answer-area"></div>' +
          '<div class="shift-bottom" id="shift-bottom"></div>' +
        '</div>' +
      '</div>';
    screenEl().scrollTop = 0;
    bindShift();

    renderOrders();
    renderAnswer();
    updateShiftFooter();
    updateTopUI();
    spawnOrder();
    spawnOrder();
    game.nextSpawnAt = Date.now() + game.spawnDelay;
    game.lastTick = Date.now();
    game.timer = setInterval(tick, 100);
    syncListenAudio(260);
    WP.app.enterMode(function () { interruptShift(); });
  }

  function bindShift() {
    const back = document.getElementById('shift-back');
    if (back) back.addEventListener('click', function () { interruptShift(); });
    const counter = document.getElementById('counter');
    if (counter) {
      counter.addEventListener('click', function (e) {
        if (!game || game.ended) return;
        const snd = e.target.closest ? e.target.closest('[data-sound]') : null;
        if (snd) {
          const o = findOrder(Number(snd.dataset.sound));
          if (o) {
            U.sfx.tap();
            if (game.activeId !== o.id) {
              setActiveOrder(o.id);
              // 切单会给新激活的听音单排一次自动朗读；手动点“再听一次”改为一律立即读一次。
              U.cancelSpeak();
            }
            U.speakTap(o.entry.w);
          }
          return;
        }
        const card = e.target.closest ? e.target.closest('.order[data-order]') : null;
        if (card) setActiveOrder(Number(card.dataset.order));
      });
    }
    const area = document.getElementById('answer-area');
    if (area) {
      area.addEventListener('click', function (e) {
        if (!game || game.ended) return;
        const order = activeOrder();
        if (!order) return;
        const hintBtn = e.target.closest ? e.target.closest('[data-hint]') : null;
        if (hintBtn) { useHint(); return; }
        const pick = e.target.closest ? e.target.closest('[data-pick]') : null;
        if (pick) {
          if (order.id !== Number(pick.dataset.order) || order.locked) return;
          const chosen = D.getEntry(pick.dataset.pick);
          if (!chosen) return;
          if (chosen.k === order.entry.k) {
            pick.classList.add('correct');
            U.sfx.good();
            serveOrder(order);
          } else {
            wrongForOrder(order);
            pick.classList.add('wrong');
            setTimeout(function () { if (pick.isConnected) pick.classList.remove('wrong'); }, 330);
          }
          return;
        }
        const tile = e.target.closest ? e.target.closest('[data-tile]') : null;
        if (tile && order.type === 'spell') {
          handleTile(order, Number(tile.dataset.tile));
          return;
        }
        const tool = e.target.closest ? e.target.closest('[data-spell]') : null;
        if (tool && order.type === 'spell') {
          if (order.locked) return;
          if (tool.dataset.spell === 'back') {
            const t = order.slots.pop();
            if (t) t.used = false;
          } else {
            order.slots.forEach(function (t) { t.used = false; });
            order.slots = [];
          }
          U.sfx.tap();
          renderAnswer();
        }
      });
    }
  }

  /* ======================= 提示卡 ======================= */
  function hintButtonHtml(order) {
    const n = D.hintCount();
    const off = n <= 0 || !order || order.hinted;
    return '<button class="hint-btn' + (off ? ' off' : '') + '" data-hint="1" aria-label="使用提示卡"' + (off ? ' disabled' : '') + '>' +
      U.icon('card') + '<span>提示 <b>×' + n + '</b></span></button>';
  }

  function useHint() {
    if (!game || game.ended) return;
    const order = activeOrder();
    if (!order || order.removed || order.locked) return;
    if (order.hinted) { U.toast('这一单已经用过提示啦', '', 1200); return; }
    if (!D.spendHint()) { U.toast('提示卡用完了，明天补给到 3 张，连对也会奖励哦', 'bad', 1900); return; }
    game.hintsUsed++;
    order.hinted = true;
    const entry = order.entry;
    const first = entry.w.charAt(0).toUpperCase();
    let clue = '首字母 ' + first + ' · ' + entry.w.length + ' 个字母';
    if (!order.clueHidden && order.type === 'recall') {
      order.clueHideAt = Math.max(order.clueHideAt || 0, Date.now() + 3800);
    }
    if (order.clueHidden && order.type === 'recall') {
      order.clueHidden = false;
      order.clueHideAt = Date.now() + 3800;
      clue = '帮你再掀开锅盖 4 秒 · ' + clue;
    }
    if (order.options && order.type !== 'spell') {
      const wrongIdxs = order.options.map(function (e, i) { return e.k === entry.k ? -1 : i; }).filter(function (i) { return i >= 0; });
      if (wrongIdxs.length) {
        order.options.splice(wrongIdxs[U.rng(wrongIdxs.length)], 1);
        clue += ' · 还划掉了一个错误选项';
      }
    }
    order.hintText = clue;
    U.sfx.hint();
    U.fxAt('#answer-area', '提示卡 -1', { tone: 'hint', size: 18 });
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) { /* ignore */ } }
    renderOrders();
    renderAnswer();
  }

  /* ======================= 订单 ======================= */
  function findOrder(id) {
    if (!game) return null;
    return game.orders.find(function (o) { return o.id === id; }) || null;
  }
  function activeOrder() {
    if (!game) return null;
    return findOrder(game.activeId) || game.orders[0] || null;
  }
  function setActiveOrder(id) {
    if (!game || game.ended) return;
    if (!findOrder(id)) return;
    if (game.activeId === id) return;
    game.activeId = id;
    U.sfx.tap();
    Array.from(document.querySelectorAll('#counter .order')).forEach(function (c) {
      c.classList.toggle('active', Number(c.dataset.order) === id);
    });
    renderAnswer();
    syncListenAudio(180);
  }

  /** 自动朗读只跟随“当前正在作答”的听音订单，换单/暂停/离开时立即作废旧朗读 */
  function syncListenAudio(delay) {
    if (!game || game.ended || game.paused) { U.cancelSpeak(); return; }
    const o = activeOrder();
    if (o && !o.removed && !o.locked && o.type === 'listen' && U.canSpeak() && U.soundOn()) {
      U.scheduleSpeak(o.entry.w, delay == null ? 220 : delay);
    } else {
      U.cancelSpeak();
    }
  }

  function spellable(entry) {
    const w = entry.w.toLowerCase();
    return /^[a-z]+$/.test(w) && w.length >= 2 && w.length <= 10;
  }

  function pickType(entry) {
    const types = game.chapter.types || ['choose'];
    const ok = types.filter(function (t) {
      if (t === 'listen') return U.canSpeak() && U.soundOn();
      if (t === 'spell') return spellable(entry);
      if (t === 'recall') return true;
      return t === 'choose';
    });
    if (!ok.length) return 'choose';
    const base = ok.filter(function (t) { return t !== 'recall'; });
    const poolTypes = base.length ? base : ['choose'];
    let type = poolTypes[U.rng(poolTypes.length)];
    // 「盖锅回想」偶尔替换掉「看释义选单词」，第三章起才会出现
    if (ok.indexOf('recall') >= 0 && type === 'choose' && U.rng(4) === 0) type = 'recall';
    return type;
  }

  function cluePromptHtml(o) {
    if (o.type === 'recall' && o.clueHidden) {
      return '<span class="clue-cover">' + U.icon('soup') + '盖上锅盖了 · 靠记忆选</span>';
    }
    if (o.type === 'choose' || o.type === 'recall') return U.esc(U.shortMeaning(o.entry.t, 36));
    if (o.type === 'listen') return '听发音，选出正确单词';
    return U.esc(U.shortMeaning(o.entry.t, 28)) + '<span class="phon">' + o.word.length + ' 个字母</span>';
  }

  function spawnOrder() {
    if (!game || game.ended) return null;
    let entry = null;
    const attempts = Math.max(4, game.plan.length * 2);
    for (let tries = 0; tries < attempts; tries++) {
      if (game.qi >= game.queue.length) {
        game.queue = U.shuffle(game.plan);
        game.qi = 0;
      }
      const cand = game.queue[game.qi++];
      if (!cand) continue;
      if (game.orders.some(function (o) { return o.entry.k === cand.k; })) continue;
      entry = cand;
      break;
    }
    if (!entry) entry = game.queue[(game.qi++) % game.queue.length] || game.plan[0];
    if (!entry) return null;

    const type = pickType(entry);
    const regular = REGULARS[U.rng(REGULARS.length)];
    const patienceMs = Math.max(6000, game.patienceMs + (regular.patience || 0) * 1000);
    const now = Date.now();
    const o = {
      id: game.nextId++,
      entry: entry,
      type: type,
      word: entry.w.toLowerCase(),
      regular: regular,
      patienceMs: patienceMs,
      maxPatience: patienceMs,
      firstWrong: false,
      wrongCount: 0,
      locked: false,
      removed: false,
      justWrong: false,
      hinted: false,
      hintText: '',
      clueHidden: false,
      clueHideAt: type === 'recall' ? now + 3200 : 0
    };
    if (type === 'choose' || type === 'listen' || type === 'recall') {
      const ds = D.getDistractors(entry, 3, []);
      o.options = U.shuffle([entry].concat(ds));
    } else {
      o.tiles = U.shuffle(o.word.split('').map(function (ch, i) { return { ch: ch, i: i, used: false }; }));
      o.slots = [];
    }
    const becameActive = game.activeId == null;
    game.orders.push(o);
    if (becameActive) game.activeId = o.id;
    game.nextSpawnAt = Date.now() + game.spawnDelay;
    renderOrders();
    renderAnswer();
    updateShiftFooter();
    if (becameActive && o.type === 'listen') syncListenAudio(240);
    return o;
  }

  function orderHtml(o) {
    return '<div class="order' + (game.activeId === o.id ? ' active' : '') + '" data-order="' + o.id + '">' +
      '<div class="o-top">' +
        '<span class="o-avatar" aria-hidden="true">' + U.seal(o.regular.avatar) + '</span>' +
        '<span class="o-regular">' + U.esc(o.regular.name) + '</span>' +
        '<span class="o-type">' + TYPE_LABEL[o.type] + '</span>' +
      '</div>' +
      '<div class="o-prompt' + (o.type === 'recall' && o.clueHidden ? ' covered' : '') + '">' + cluePromptHtml(o) + '</div>' +
      (o.type === 'listen' ? '<button class="o-sound" data-sound="' + o.id + '">' + U.icon('speaker') + ' 再听一次</button>' : '') +
      '<div class="o-patience"><i></i></div>' +
    '</div>';
  }

  function renderOrders() {
    if (!game) return;
    const counter = document.getElementById('counter');
    if (!counter) return;
    let html = '<span class="counter-deco" aria-hidden="true">' + U.art('seal-chef', '', null, '0 0 240 240') + '</span>';
    game.orders.forEach(function (o) { html += orderHtml(o); });
    for (let i = game.orders.length; i < 2; i++) {
      html += '<div class="order-empty"><span class="e-ico" aria-hidden="true">' + U.icon('soup') + '</span>下一位常客马上到</div>';
    }
    counter.innerHTML = html;
    updateBars();
  }

  function updateBars() {
    if (!game) return;
    game.orders.forEach(function (o) {
      const card = document.querySelector('#counter .order[data-order="' + o.id + '"]');
      if (!card) return;
      const pct = Math.max(0, Math.min(100, o.patienceMs / o.maxPatience * 100));
      const fill = card.querySelector('.o-patience i');
      if (fill) fill.style.width = pct + '%';
      card.classList.toggle('active', game.activeId === o.id);
      card.classList.toggle('urgent', pct < 25 && !o.justWrong && !game.ended);
    });
  }

  function renderAnswer() {
    if (!game || game.ended) return;
    const area = document.getElementById('answer-area');
    if (!area) return;
    const order = activeOrder();
    if (!order) {
      area.innerHTML = '<div class="answer-head"><span>等常客进店…</span><span></span></div>';
      return;
    }
    const head = '<div class="answer-head"><span>' + TYPE_LABEL[order.type] +
        (order.type === 'recall' && order.clueHidden ? ' · 靠记忆' : '') + '</span><span class="ah-right">' + hintButtonHtml(order) + '</span></div>' +
      (order.hintText ? '<div class="answer-hint">' + U.icon('card') + '<span>' + U.esc(order.hintText) + '</span></div>' : '');
    if (order.type === 'spell') {
      let slots = '';
      for (let i = 0; i < order.word.length; i++) {
        const s = order.slots[i];
        slots += '<span class="slot' + (s ? ' filled' : '') + (order.justWrong && s ? ' bad' : '') + '">' + (s ? U.esc(s.ch) : '') + '</span>';
      }
      const tiles = order.tiles.map(function (t, idx) {
        return '<button class="tile' + (t.used ? ' used' : '') + '" data-tile="' + idx + '"' + (t.used ? ' disabled' : '') + '>' + U.esc(t.ch) + '</button>';
      }).join('');
      area.innerHTML = head +
        '<div class="spell-box">' +
          '<div class="spell-slots">' + slots + '</div>' +
          '<div class="spell-tiles">' + tiles + '</div>' +
          '<div class="spell-tools">' +
            '<button class="btn ghost" data-spell="back">⌫ 退格</button>' +
            '<button class="btn ghost" data-spell="clear">清空</button>' +
          '</div>' +
        '</div>';
    } else {
      const opts = order.options.map(function (e) {
        return '<button class="option" data-pick="' + U.esc(e.k) + '" data-order="' + order.id + '">' + U.esc(e.w) + '</button>';
      }).join('');
      area.innerHTML = head + '<div class="shelf">' + opts + '</div>';
    }
  }

  function handleTile(order, idx) {
    if (!game || game.ended || order.locked || order.removed) return;
    const t = order.tiles[idx];
    if (!t || t.used) return;
    if (order.slots.length >= order.word.length) return;
    t.used = true;
    order.slots.push(t);
    U.sfx.tap();
    if (order.slots.length === order.word.length) {
      const attempt = order.slots.map(function (x) { return x.ch; }).join('');
      if (attempt === order.word) {
        order.locked = true;
        U.sfx.good();
        serveOrder(order);
      } else {
        order.locked = true;
        order.justWrong = true;
        wrongForOrder(order);
        renderAnswer();
        later(function () {
          if (!game || game.ended) return;
          if (!findOrder(order.id)) return;
          order.slots = [];
          order.tiles.forEach(function (x) { x.used = false; });
          order.locked = false;
          order.justWrong = false;
          if (game.activeId === order.id) renderAnswer();
        }, 480);
      }
    } else {
      renderAnswer();
    }
  }

  function wrongForOrder(order) {
    if (!game || !order || order.removed) return;
    const penalty = (order.regular && order.regular.penalty != null ? order.regular.penalty : 1) * 2500;
    order.patienceMs = Math.max(0, order.patienceMs - penalty);
    order.wrongCount++;
    if (!order.firstWrong) {
      order.firstWrong = true;
      game.wrongCount++;
      game.combo = 0;
      D.answerWord(order.entry, false, 'kitchen');
      game.errors.push(order.entry);
    }
    U.sfx.bad();
    const card = document.querySelector('#counter .order[data-order="' + order.id + '"]');
    if (card) {
      card.classList.remove('o-shake');
      void card.offsetWidth;
      card.classList.add('o-shake');
    }
    U.fxAt(card || '#counter', '耐心 -' + (penalty / 1000) + 's', { tone: 'bad', size: 16 });
    updateBars();
    updateShiftFooter();
  }

  function expireOrder(order) {
    if (!game || !order || order.removed) return;
    const wasActive = game.activeId === order.id;
    order.removed = true;
    game.orders = game.orders.filter(function (o) { return o.id !== order.id; });
    game.missed++;
    game.combo = 0;
    if (!order.firstWrong) {
      order.firstWrong = true;
      game.wrongCount++;
      D.answerWord(order.entry, false, 'kitchen');
      game.errors.push(order.entry);
    }
    if (game.activeId === order.id) game.activeId = game.orders.length ? game.orders[0].id : null;
    game.nextSpawnAt = Date.now() + game.spawnDelay;
    U.sfx.bad();
    U.toast('「' + order.entry.w + '」的订单溜走了：' + U.shortMeaning(order.entry.t, 24), 'bad', 1400);
    if (game.ended) return;
    renderOrders();
    renderAnswer();
    updateShiftFooter();
    if (wasActive) syncListenAudio(260);
  }

  function serveOrder(order) {
    if (!game || game.ended || !order || order.removed) return;
    const cardEl = document.querySelector('#counter .order[data-order="' + order.id + '"]');
    order.removed = true;
    D.answerWord(order.entry, true, order.hinted ? 'kitchen-hint' : 'kitchen');
    game.served++;
    const prevTierIdx = tierIndex(game.combo);
    game.combo++;
    if (game.combo > game.bestCombo) game.bestCombo = game.combo;
    const newTierIdx = tierIndex(game.combo);
    const bonusLv = upgradesOf().bonus || 0;
    let reward = 3 + (game.combo >= 3 ? 1 : 0) + (game.combo >= 6 ? 1 : 0) + ((order.regular && order.regular.coin) || 0);
    if (order.hinted) reward -= 1;
    reward = Math.max(1, Math.round(reward * (1 + 0.1 * bonusLv)));
    game.coinsEarned += reward;
    S.coins = (S.coins || 0) + reward;
    const regs = regularsOf();
    regs[order.regular.id] = (regs[order.regular.id] || 0) + 1;
    game.orders = game.orders.filter(function (o) { return o.id !== order.id; });
    game.activeId = game.orders.length ? game.orders[0].id : null;
    game.nextSpawnAt = Date.now() + game.spawnDelay;

    let earnedHint = 0;
    if (game.combo > 0 && game.combo % 5 === 0) {
      earnedHint = D.addHints(1);
      if (earnedHint > 0) game.hintEarned++;
    }
    D.save();
    U.sfx.good();
    U.sfx.coin();
    if (newTierIdx < prevTierIdx && game.combo >= 3) {
      const tier = tierOf(game.combo);
      U.sfx.tier();
      U.fxAt('#shift-bottom', tier.name + '！', { tone: 'fire' });
    }
    U.fxAt(cardEl || '#counter', '+' + reward, { tone: 'coin', size: 24 });
    if (earnedHint > 0) U.fxAt('#shift-bottom', '提示卡 +1', { tone: 'hint', size: 19 });
    if (order.hinted) U.fxAt('#counter', '提示出餐', { tone: 'hint', size: 16 });
    renderOrders();
    renderAnswer();
    updateShiftFooter();
    updateTopUI();
    if (game.served >= game.chapter.need) {
      U.cancelSpeak();
      endShift(true);
      return;
    }
    // 上菜后只把朗读权交给当前激活的听音订单；其他题型不自动朗读，避免声音与界面错位
    syncListenAudio(420);
  }

  /* ======================= 计时与结束 ======================= */
  function fmtTime(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function updateTimeUI() {
    if (!game) return;
    const t = document.getElementById('shift-time');
    if (t) {
      t.textContent = fmtTime(game.timeLeft);
      t.classList.toggle('low', game.timeLeft <= 10000);
    }
  }

  function updateTopUI() {
    if (!game) return;
    const bar = document.getElementById('shift-progress');
    if (bar) bar.style.width = Math.min(100, Math.round(game.served * 100 / game.chapter.need)) + '%';
    const lbl = document.getElementById('shift-prog-label');
    if (lbl) lbl.textContent = '出餐 ' + game.served + ' / ' + game.chapter.need;
    updateTimeUI();
  }

  function updateShiftFooter() {
    if (!game) return;
    const f = document.getElementById('shift-bottom');
    if (!f) return;
    const tier = tierOf(game.combo);
    f.innerHTML = '<span class="fire-tier ' + tier.cls + '">' + U.art('sp-flame', 'fire-ic', null, '0 0 24 24') + tier.name + ' · 连对 ' + game.combo + '</span>' +
      '<span>' + U.art('sp-coin', 'coin-ic', null, '0 0 24 24') + '本局 +' + game.coinsEarned + '</span>' +
      '<span>失误 ' + (game.missed + game.wrongCount) + '</span>';
  }

  function tick() {
    if (!game || game.ended || game.paused) return;
    const now = Date.now();
    const dt = Math.max(0, Math.min(600, now - game.lastTick));
    game.lastTick = now;
    game.timeLeft = Math.max(0, game.deadline - now);
    updateTimeUI();
    if (game.timeLeft <= 0) {
      endShift(game.served >= game.chapter.need);
      return;
    }
    // 「盖锅回想」：给 3 秒看释义，然后盖上锅盖；用提示卡可以再掀开 4 秒
    game.orders.forEach(function (o) {
      if (o.type === 'recall' && !o.clueHidden && o.clueHideAt && now >= o.clueHideAt) {
        o.clueHidden = true;
        const promptEl = document.querySelector('#counter .order[data-order="' + o.id + '"] .o-prompt');
        if (promptEl) {
          promptEl.innerHTML = cluePromptHtml(o);
          promptEl.classList.add('covered');
        }
      }
    });
    updateBars();
    const expired = [];
    game.orders.forEach(function (o) {
      o.patienceMs -= dt;
      if (o.patienceMs <= 0) expired.push(o);
    });
    for (let i = 0; i < expired.length; i++) {
      expireOrder(expired[i]);
      if (!game || game.ended) return;
    }
    if (game.orders.length < 2 && now >= game.nextSpawnAt) {
      spawnOrder();
    }
  }

  function interruptShift() {
    if (!game) { showHub(); return; }
    if (!game.ended) {
      stopTimers();
      S.kitchen.served = (S.kitchen.served || 0) + game.served;
      D.save();
    }
    game = null;
    U.closeOverlay();
    showHub();
    U.toast('已中断本次营业，学过的词仍会按时间回来复习', '', 1600);
  }

  function endShift(win) {
    if (!game || game.ended) return;
    game.ended = true;
    stopTimers();
    const ch = game.chapter;
    D.ensureDaily();
    S.daily.shifts = (S.daily.shifts || 0) + 1;
    S.kitchen.served = (S.kitchen.served || 0) + game.served;
    let firstClear = false;
    if (win) {
      firstClear = !S.kitchen.clears[ch.id];
      S.kitchen.clears[ch.id] = (S.kitchen.clears[ch.id] || 0) + 1;
      const bonus = firstClear ? CLEAR_BONUS[ch.id] : Math.floor(CLEAR_BONUS[ch.id] / 2);
      S.coins += bonus;
      game.coinsEarned += bonus;
      if (ch.id >= (S.kitchen.unlocked || 1) && ch.id < CHAPTERS.length) S.kitchen.unlocked = ch.id + 1;
      if (ch.id === CHAPTERS.length) S.kitchen.unlocked = Math.max(S.kitchen.unlocked || 1, 5);
    }
    D.save();

    const isLast = ch.id === CHAPTERS.length;
    const nextCh = !isLast ? CHAPTERS[ch.id] : null;
    const errs = game.errors.slice(0, 5);
    const seenErr = {};
    const errText = errs.filter(function (e) {
      if (seenErr[e.k]) return false;
      seenErr[e.k] = 1;
      return true;
    }).map(function (e) {
      return e.w + ' ' + U.shortMeaning(e.t, 16);
    }).join('、');

    const title = win ? (isLast ? '四话全部通关！' : '营业达标！') : '时间到，今天先收摊';
    let sub;
    if (win) {
      if (firstClear && ch.story) sub = ch.story;
      else if (isLast) sub = '午夜茶会的最后一桌也上齐了，小馆的灯还亮着。';
      else sub = '第 ' + ch.id + ' 话完成' + (firstClear ? ' · 已解锁下一话' : ' · 再营业一次');
    } else {
      sub = '还差 ' + Math.max(0, ch.need - game.served) + ' 份订单达标，调整一下再来吧';
    }

    const primaryLabel = (win && nextCh) ? ('下一话：' + nextCh.short) : (win ? '再营业一次' : '再试一次');
    const html = '<div class="result-box">' +
      '<div class="r-ico" aria-hidden="true">' + (win ? U.icon('trophy', 'result-ic') : U.seal(REGULARS[3].avatar, 'result-seal')) + '</div>' +
      '<h2>' + title + '</h2>' +
      '<div class="r-sub">' + U.esc(sub) + '</div>' +
      '<div class="result-stats">' +
        '<div class="metric-box"><div class="v">' + game.served + '<small>/' + ch.need + '</small></div><div class="l">出餐</div></div>' +
        '<div class="metric-box"><div class="v">' + (game.missed + game.wrongCount) + '</div><div class="l">失误</div></div>' +
        '<div class="metric-box"><div class="v">+' + game.coinsEarned + '</div><div class="l">金币</div></div>' +
      '</div>' +
      (errText ? '<div class="nc-ex" style="text-align:left;margin-top:12px">本局错词：' + U.esc(errText) + '</div>' : '') +
      (game.hintsUsed ? '<div class="nc-ex" style="text-align:left;margin-top:8px">本局使用提示卡 ' + game.hintsUsed + ' 张</div>' : '') +
      '<div class="sheet-actions" style="margin-top:16px">' +
        '<button class="btn ghost" id="res-hub">回厨房</button>' +
        '<button class="btn ' + (win ? 'orange' : 'primary') + '" id="res-next">' + primaryLabel + '</button>' +
      '</div>' +
    '</div>';
    U.overlay(html, { center: true, dismissible: false });
    if (win) U.confetti(document.querySelector('#overlay .sheet'));
    WP.app.overlayBack = function () { U.closeOverlay(); showHub(); };
    U.sfx[win ? 'win' : 'lose']();

    document.getElementById('res-hub').addEventListener('click', function () {
      U.closeOverlay();
      showHub();
    });
    document.getElementById('res-next').addEventListener('click', function () {
      U.sfx.tap();
      U.closeOverlay();
      const target = (win && nextCh) ? nextCh : ch;
      game = null;
      beginChapter(target);
    });
  }

  /* ======================= 前后台暂停 ======================= */
  function pauseGame() {
    if (!game || game.ended || game.paused) return;
    game.paused = true;
    game.pausedAt = Date.now();
    if (game.timer) { clearInterval(game.timer); game.timer = null; }
    U.cancelSpeak();
  }

  function resumeGame() {
    if (!game || game.ended || !game.paused) return;
    const now = Date.now();
    const delta = Math.max(0, now - game.pausedAt);
    game.deadline += delta;
    game.nextSpawnAt += delta;
    game.orders.forEach(function (o) { if (o.clueHideAt) o.clueHideAt += delta; });
    game.lastTick = now;
    game.paused = false;
    game.pausedAt = 0;
    if (!game.timer) game.timer = setInterval(tick, 100);
    syncListenAudio(240);
  }

  K.pause = pauseGame;
  K.resume = resumeGame;
  K.__game = function () { return game; };
})();
