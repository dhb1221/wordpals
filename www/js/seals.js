/* 词汇豹豹 · 海豹弹弹乐（3v3 弹射复习） */
(function () {
  'use strict';
  const WP = (window.WP = window.WP || {});
  const U = WP.util;
  const D = WP.data;

  const W = 360, H = 520, R = 24;
  const MAX_HP = 2;
  const WIN_KO = 3;
  const MAX_DRAG = 120;
  const FAST_MS = 6000;
  const WALL = { l: 12, r: W - 12, t: 12, b: H - 12 };
  // 奶油绘本里的弹柱：靠在场边，不挡住中间的三条主要瞄准线。
  const BUMPERS = [{ x: 36, y: 263, r: 8 }, { x: 324, y: 263, r: 8 }];
  const HOMES = {
    player: [[70, 404], [180, 412], [290, 404]],
    enemy: [[70, 124], [180, 112], [290, 124]]
  };
  const HERO_SEAL = { fur: '#FFF7E8', ring: '#FFC857', band: '#EF7B63', cheek: '#F5A79B' };
  const CALM_SEAL = { fur: '#F6BED0', ring: '#FFC857', band: '#FFF3D6', cheek: '#EF9EAB' };

  let game = null;
  let rafId = 0;
  let lastTs = 0;

  /* ---------------- 词与提示 ---------------- */
  function isPlayableWord(e) {
    return !!(e && e.k && e.t && (!D.isGameWord || D.isGameWord(e)));
  }

  function loadPlan() {
    try {
      return (D.getSeenQueue(80) || []).filter(isPlayableWord);
    } catch (err) {
      console.error(err);
      return [];
    }
  }

  function clueSig(e) {
    return String(U.shortMeaning(e.t, 34) || '').toLowerCase();
  }

  function normP(p) {
    return String(p || '').trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  }

  function fmtP(p) {
    const s = normP(p);
    return s ? '/' + s + '/' : '';
  }

  function clueSignature(e) {
    return clueSig(e);
  }

  function refillDeck() {
    if (!game) return;
    let seen = [];
    try { seen = (D.getSeenQueue(80) || []).filter(isPlayableWord); } catch (err) { seen = []; }
    const have = {};
    game.deck.forEach(function (e) { if (e && e.k) have[e.k] = true; });
    const seenKeys = {};
    const pool = [];
    seen.forEach(function (e) {
      if (!seenKeys[e.k] && !have[e.k]) { seenKeys[e.k] = true; pool.push(e); }
    });
    if (!pool.length) return;
    const recent = {};
    (game.recentKeys || []).forEach(function (k) { recent[k] = true; });
    const fresh = U.shuffle(pool.filter(function (e) { return !recent[e.k]; }));
    const old = U.shuffle(pool.filter(function (e) { return recent[e.k]; }));
    game.deck = game.deck.concat(fresh, old);
  }

  function drawThreeWords() {
    if (!game) return null;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (game.deck.length < 3) refillDeck();
      if (game.deck.length < 3) return null;
      const chosen = [];
      const sigs = {};
      for (let i = 0; i < game.deck.length && chosen.length < 3; i++) {
        const e = game.deck[i];
        if (!e || !e.k) continue;
        const sig = clueSignature(e);
        if (sigs[sig]) continue;
        sigs[sig] = true;
        chosen.push(e);
      }
      if (chosen.length === 3) {
        const keys = {};
        chosen.forEach(function (e) { keys[e.k] = true; game.recentKeys.push(e.k); });
        game.recentKeys = game.recentKeys.slice(-18);
        game.deck = game.deck.filter(function (e) { return !keys[e.k]; });
        return chosen;
      }
      if (game.deck.length > 3) game.deck.push(game.deck.shift());
      else refillDeck();
    }
    if (game.deck.length < 3) refillDeck();
    if (game.deck.length < 3) return null;
    const chosen = [];
    const keys = {};
    for (let i = 0; i < game.deck.length && chosen.length < 3; i++) {
      const e = game.deck[i];
      if (!e || !e.k || keys[e.k]) continue;
      keys[e.k] = true;
      chosen.push(e);
    }
    if (chosen.length < 3) return null;
    game.deck = game.deck.filter(function (e) { return !keys[e.k]; });
    chosen.forEach(function (e) { game.recentKeys.push(e.k); });
    game.recentKeys = game.recentKeys.slice(-18);
    return chosen;
  }

  function buildPrompt(options) {
    // 记忆为主：题目只给中文释义，不考音标。
    // 若本轮 3 个词的释义恰好相同，就换一个能区分的词出题。
    const sigCount = {};
    options.forEach(function (e) {
      const s = clueSig(e);
      sigCount[s] = (sigCount[s] || 0) + 1;
    });
    const candidates = options.filter(function (e) { return sigCount[clueSig(e)] === 1; });
    const pool = candidates.length ? candidates : options;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return {
      word: pick, type: 'meaning', label: '中文释义',
      text: U.shortMeaning(pick.t, 40)
    };
  }

  /* ---------------- 游戏状态 ---------------- */
  function makeSeal(team, idx) {
    return {
      id: team + idx, team: team, idx: idx,
      x: HOMES[team][idx][0], y: HOMES[team][idx][1],
      vx: 0, vy: 0, hp: MAX_HP, maxHp: MAX_HP, alive: true,
      word: null, flash: 0
    };
  }

  function newRound() {
    if (!game || game.ended) return;
    const players = game.seals.filter(function (s) { return s.team === 'player' && s.alive; });
    const enemies = game.seals.filter(function (s) { return s.team === 'enemy' && s.alive; });
    if (!players.length || !enemies.length) {
      endBattle(players.length > 0);
      return;
    }
    const setAll = drawThreeWords();
    if (!setAll) {
      game.phase = 'pause';
      game.nextAction = null;
      U.toast('还凑不齐 3 个复习词，先去词味小馆认识几个新词吧', 'bad', 2200);
      paintPrompt();
      paintHintButton();
      return;
    }
    // 每回合出的 3 个候选只分给还活着的己方海豹；对手海豹数不足或多余都不影响题目。
    const set = setAll.slice(0, players.length);
    game.round += 1;
    game.options = set;
    game.prompt = buildPrompt(set);
    game.hintUsedThisRound = false;
    game.promptHint = '';
    game.highlight = null;
    game.seals.forEach(function (s) {
      const home = HOMES[s.team][s.idx];
      s.x = home[0]; s.y = home[1]; s.vx = 0; s.vy = 0; s.flash = 0;
      s.word = null;
    });
    const playerOrder = U.shuffle(set.slice());
    players.forEach(function (s, i) { s.word = playerOrder[i]; });
    const enemyOrder = U.shuffle(setAll.slice());
    enemies.forEach(function (s, i) { s.word = enemyOrder[i % enemyOrder.length]; });
    game.phase = 'aim';
    game.drag = null;
    game.launched = null;
    game.shotCtx = null;
    game.nextAction = null;
    game.promptAt = performance.now();
    game.trail = [];
    paintPrompt();
    paintFooter();
  }

  function newGame(plan) {
    game = {
      deck: U.shuffle((plan || []).slice()), recentKeys: [], options: [], prompt: null,
      seals: [], round: 0, phase: 'aim', ended: false, paused: false, pausedAt: 0,
      resultTimer: null, resultAt: 0, resultWin: false, resultCoins: 0,
      kos: { player: 0, enemy: 0 }, combo: 0, maxCombo: 0,
      correct: 0, wrong: 0, shotCtx: null, launched: null, shotTime: 0,
      pauseUntil: 0, nextAction: null, drag: null, promptAt: 0,
      floaters: [], particles: [], trail: [], highlight: null, timers: [],
      canvas: null, ctx: null, dpr: 1, tapHintShown: false,
      hintsUsed: 0, hintUsedThisRound: false, hintEarned: 0, promptHint: '',
      shake: 0, hitStopUntil: 0, trailClock: 0
    };
    ['player', 'enemy'].forEach(function (team) {
      for (let i = 0; i < 3; i++) game.seals.push(makeSeal(team, i));
    });
    newRound();
  }

  /* ---------------- DOM ---------------- */
  function screenEl() { return document.getElementById('screen'); }
  function byId(id) { return document.getElementById(id); }

  function headHtml() {
    return '<div class="seals-head">' +
      '<button class="back-btn" id="seals-back" aria-label="返回">←</button>' +
      '<div class="s-title"><b>海豹弹弹乐</b>' +
      '<span id="seals-sub">选对海豹 · 拖拽发射 · 先击破 3 只</span></div>' +
      '</div>';
  }

  function lockedHtml(plan) {
    const have = plan ? plan.length : 0;
    const need = Math.max(0, 3 - have);
    return '<div class="seals-wrap">' + headHtml() +
      '<div class="stage locked-stage">' +
      '<div class="stage-cover">' +
      '<div class="cover-box">' +
      '<div class="cover-ico" aria-hidden="true">' + U.seal(HERO_SEAL) + '</div>' +
      '<h3>还差 ' + need + ' 个词就能开弹</h3>' +
      '<p>海豹弹弹乐只复习你见过的单词。先去词味小馆认识几个新词，学会了再来这里检验吧。</p>' +
      '<div class="sheet-actions" style="margin-top:16px">' +
      '<button class="btn ghost" id="seals-back2">回首页</button>' +
      '<button class="btn orange" id="seals-go-kitchen">去词味小馆</button>' +
      '</div>' +
      '</div></div></div>' +
      '<div class="seals-footer"><span>已见过 ' + have + ' 个可复习的词</span><span>目标：3 个</span></div>' +
      '</div>';
  }

  function gameHtml() {
    return '<div class="seals-wrap">' + headHtml() +
      '<div class="seals-prompt" id="seals-prompt">' +
      '<div class="sp-main">' +
      '<div class="sp-tag" id="sp-tag"></div>' +
      '<div class="sp-text" id="sp-text"></div>' +
      '<div class="sp-hint" id="sp-hint"></div>' +
      '</div><div class="sp-turn" id="sp-turn"></div>' +
      '</div>' +
      '<div class="seals-tools">' +
      '<span class="seals-memory">' + U.icon('heart') + '先想中文，再找海豹</span>' +
      '<button class="hint-btn" id="seals-hint-btn" type="button"></button>' +
      '</div>' +
      '<div class="stage">' +
      '<canvas id="seals-canvas" aria-label="海豹弹弹乐场地"></canvas>' +
      '<div class="stage-hint" id="seals-hint">按住己方海豹向后拖拽，松手发射</div>' +
      '</div>' +
      '<div class="seals-footer" id="seals-footer"></div>' +
      '</div>';
  }

  function paintHintButton() {
    const btn = byId('seals-hint-btn');
    if (!btn || !game) return;
    const n = D.hintCount();
    const disabled = game.ended || game.phase !== 'aim' || game.hintUsedThisRound || n <= 0;
    btn.disabled = disabled;
    btn.classList.toggle('used', game.hintUsedThisRound);
    btn.classList.toggle('off', n <= 0 && !game.hintUsedThisRound);
    btn.innerHTML = U.icon('card') + '<span>' + (game.hintUsedThisRound ? '本回合已提示' : '提示卡 <b>×' + n + '</b>') + '</span>';
  }

  function paintPrompt() {
    const tag = byId('sp-tag'), text = byId('sp-text'), hint = byId('sp-hint'), turn = byId('sp-turn');
    const stageHint = byId('seals-hint');
    const sub = byId('seals-sub');
    if (!game || !tag) return;
    if (game.prompt) {
      tag.textContent = game.prompt.label;
      text.textContent = game.prompt.text;
    } else {
      tag.textContent = '';
      text.textContent = '暂无复习词';
    }
    let h = '';
    let sh = '';
    if (game.ended) { h = '本场结束'; sh = '本场结束'; }
    else if (game.phase === 'aim') {
      h = '选出带答案的己方海豹，按住向后拖，松手发射';
      sh = '按住己方海豹向后拖拽，松手发射';
    } else if (game.phase === 'resolve') {
      h = '发射！';
      sh = '发射！';
    } else if (game.phase === 'enemy') {
      h = '对手出手了…';
      sh = '对手出手了…';
    } else if (game.phase === 'pause') {
      h = game.nextAction === 'enemy' ? '准备迎接对手反击…' : '下一回合准备中…';
      sh = '稳住，小心弹回来';
    }
    if (game.promptHint) h += ' · ' + game.promptHint;
    hint.textContent = h;
    if (stageHint) stageHint.textContent = sh;
    if (turn) {
      const mode = game.phase === 'enemy' ? '对手回合' : ('连击 ×' + game.combo);
      turn.innerHTML = '第 ' + game.round + ' 回合<br>' + mode;
    }
    if (sub) sub.textContent = '选对海豹 · 拖拽发射 · 先击破 3 只';
    paintHintButton();
  }

  function paintFooter() {
    const el = byId('seals-footer');
    if (!el || !game) return;
    const coins = (D.state && D.state.seals && D.state.seals.coins) ? D.state.seals.coins : 0;
    el.innerHTML =
      '<span><i class="dot" style="background:#2E7C74"></i>我方击破 ' + game.kos.player + '/' + WIN_KO + '</span>' +
      '<span>' + U.art('sp-coin', 'coin-ic', null, '0 0 24 24') + ' ' + coins + '</span>' +
      '<span><i class="dot" style="background:#EF7B63"></i>对手击破 ' + game.kos.enemy + '/' + WIN_KO + '</span>';
  }

  function bindHeader() {
    const back = byId('seals-back');
    if (back) back.addEventListener('click', function () { U.sfx.tap(); goHome(); });
    const back2 = byId('seals-back2');
    if (back2) back2.addEventListener('click', function () { U.sfx.tap(); goHome(); });
    const kitchenBtn = byId('seals-go-kitchen');
    if (kitchenBtn) kitchenBtn.addEventListener('click', function () {
      U.sfx.tap();
      if (WP.kitchen && WP.kitchen.showHub) WP.kitchen.showHub();
      else goHome();
    });
    const hintBtn = byId('seals-hint-btn');
    if (hintBtn) hintBtn.addEventListener('click', useSealHint);
  }

  function showLocked(plan) {
    destroy();
    U.closeOverlay();
    WP.app.overlayBack = null;
    WP.app.enterMode(function () { goHome(); });
    const sc = screenEl();
    if (!sc) return;
    sc.innerHTML = lockedHtml(plan);
    bindHeader();
  }

  function startCanvas() {
    const canvas = byId('seals-canvas');
    if (!canvas || !game) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    game.canvas = canvas;
    game.ctx = canvas.getContext('2d');
    game.dpr = dpr;
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
  }

  /* ---------------- 提示卡 ---------------- */
  function useSealHint() {
    if (!game || game.ended) return;
    if (game.phase !== 'aim') { U.toast('等这一回合准备好再用提示卡', '', 1200); return; }
    if (game.hintUsedThisRound) { U.toast('这一回合已经用过提示卡啦', '', 1200); return; }
    if (!game.prompt || !game.prompt.word) return;
    const target = game.seals.filter(function (s) {
      return s.team === 'player' && s.alive && s.word && s.word.k === game.prompt.word.k;
    })[0];
    if (!target) { U.toast('这一回合没有可提示的海豹', '', 1200); return; }
    if (!D.spendHint()) { U.toast('提示卡用完了，明天补给到 3 张，连对也会奖励哦', 'bad', 1900); return; }
    game.hintsUsed++;
    game.hintUsedThisRound = true;
    game.promptHint = '提示卡：发光的那只海豹就是答案';
    game.highlight = { id: target.id, until: performance.now() + (U.motionOK() ? 2800 : 999999) };
    U.sfx.hint();
    addFloater(target.x, target.y - R - 28, '提示', '#FFF7E8', 900);
    emitBurst(target.x, target.y, 7, ['#FFF7E8', '#8EDBC5', '#FFD477'], { speed: 150, size: 4 });
    paintPrompt();
  }

  /* ---------------- 输入 ---------------- */
  function canvasPos(ev) {
    const c = game && game.canvas;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: (ev.clientX - r.left) / r.width * W,
      y: (ev.clientY - r.top) / r.height * H
    };
  }

  function sealAt(pos) {
    if (!game) return null;
    let best = null, bestD = 1e9;
    game.seals.forEach(function (s) {
      if (s.team !== 'player' || !s.alive) return;
      const d = Math.hypot(s.x - pos.x, s.y - pos.y);
      if (d <= R + 18 && d < bestD) { best = s; bestD = d; }
    });
    return best;
  }

  function onDown(ev) {
    if (!game || game.ended || game.phase !== 'aim') return;
    const pos = canvasPos(ev);
    const seal = sealAt(pos);
    if (!seal) {
      if (!game.tapHintShown) {
        game.tapHintShown = true;
        U.toast('先按住带答案的己方海豹，再向后拖拽', '', 1700);
      }
      return;
    }
    ev.preventDefault();
    game.drag = {
      id: seal.id, startX: pos.x, startY: pos.y,
      curX: pos.x, curY: pos.y, pointerId: ev.pointerId
    };
    if (ev.pointerId != null && game.canvas && game.canvas.setPointerCapture) {
      try { game.canvas.setPointerCapture(ev.pointerId); } catch (err) { /* ignore */ }
    }
  }

  function onMove(ev) {
    if (!game || !game.drag || game.drag.pointerId !== ev.pointerId) return;
    ev.preventDefault();
    const pos = canvasPos(ev);
    game.drag.curX = pos.x;
    game.drag.curY = pos.y;
  }

  function onUp(ev) {
    if (!game || !game.drag) return;
    if (ev && game.drag.pointerId !== ev.pointerId) return;
    const d = game.drag;
    if (ev && ev.type !== 'pointercancel') {
      const pos = canvasPos(ev);
      d.curX = pos.x; d.curY = pos.y;
    }
    game.drag = null;
    if (ev && ev.type === 'pointercancel') return;
    if (!game || game.ended || game.phase !== 'aim') return;
    const seal = game.seals.filter(function (s) { return s.id === d.id; })[0];
    if (!seal || !seal.alive) return;
    const dx = seal.x - d.curX;
    const dy = seal.y - d.curY;
    const len = Math.hypot(dx, dy);
    if (len < 14) return;
    fireShot(seal, dx, dy, len);
  }

  function fireShot(seal, dx, dy, len) {
    if (!game || !game.prompt || game.phase !== 'aim') return;
    const prompt = game.prompt;
    const correct = !!(seal.word && seal.word.k === prompt.word.k);
    const answerEntry = prompt.word;

    try { D.answerWord(answerEntry, correct, 'seals'); } catch (err) { console.error(err); }

    let damage = 0;
    let speed = 270 + Math.min(1, len / MAX_DRAG) * 510;
    let angle = Math.atan2(dy, dx);

    if (correct) {
      game.correct += 1;
      game.combo += 1;
      if (game.combo > game.maxCombo) game.maxCombo = game.combo;
      const fast = (performance.now() - game.promptAt) <= FAST_MS;
      damage = 1 + (fast ? 1 : 0) + (game.combo >= 2 ? 1 : 0);
      U.sfx.good();
      U.sfx.launch();
      emitBurst(seal.x, seal.y, 8, ['#FFF7E8', '#FFD477', '#8EDBC5'], { speed: 170, size: 4.5 });
      if (game.combo > 0 && game.combo % 3 === 0) {
        const added = D.addHints(1);
        if (added > 0) {
          game.hintEarned++;
          addFloater(seal.x, seal.y - R - 40, '提示卡 +1', '#FFF7E8', 1100);
        }
      }
    } else {
      game.wrong += 1;
      game.combo = 0;
      speed *= 0.55;
      angle += (Math.random() * 2 - 1) * 0.38;
      U.sfx.bad();
      U.toast('点错啦：' + answerEntry.w + ' = ' + U.shortMeaning(answerEntry.t, 24) + '，你射的是 ' + seal.word.w, 'bad', 2300);
      game.shake = Math.max(game.shake, U.motionOK() ? 4 : 0);
    }

    const correctSeal = game.seals.filter(function (s) {
      return s.team === 'player' && s.word && s.word.k === answerEntry.k;
    })[0];
    if (correctSeal) game.highlight = { id: correctSeal.id, until: performance.now() + 1800 };

    game.phase = 'resolve';
    game.shotCtx = {
      sealId: seal.id, team: 'player', damage: damage,
      hit: {}, correct: correct
    };
    game.launched = seal;
    game.shotTime = 0;
    game.trailClock = 0;
    seal.vx = Math.cos(angle) * speed;
    seal.vy = Math.sin(angle) * speed;
    paintPrompt();
  }

  /* ---------------- 物理 ---------------- */
  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function addFloater(x, y, text, color, life) {
    if (!game) return;
    game.floaters.push({
      x: x, y: y, text: text, color: color || '#FFF7E8',
      t0: performance.now(), life: life || 800
    });
  }

  function bumpBumper(s, b) {
    const dx = s.x - b.x, dy = s.y - b.y;
    let d = Math.hypot(dx, dy);
    const minD = R + b.r;
    if (d >= minD) return;
    if (d < 0.001) { d = 0.001; }
    const nx = dx / d, ny = dy / d;
    s.x = b.x + nx * minD;
    s.y = b.y + ny * minD;
    const vn = s.vx * nx + s.vy * ny;
    if (vn < 0) {
      s.vx -= (1 + 0.9) * vn * nx;
      s.vy -= (1 + 0.9) * vn * ny;
    }
  }

  function handleShotHit(a, b) {
    if (!game || !game.shotCtx) return;
    const shot = game.shotCtx;
    if (!shot.damage) return;
    let target = null;
    if (a.id === shot.sealId && b.team !== shot.team) target = b;
    else if (b.id === shot.sealId && a.team !== shot.team) target = a;
    if (!target || !target.alive || shot.hit[target.id]) return;
    shot.hit[target.id] = true;
    applyDamage(target, shot.damage);
  }

  function collideSeals(a, b) {
    if (!a.alive || !b.alive) return;
    let dx = b.x - a.x, dy = b.y - a.y;
    let d = Math.hypot(dx, dy);
    const minD = R * 2;
    if (d >= minD) return;
    if (d < 0.001) { dx = 0.01; dy = 0; d = 0.01; }
    const nx = dx / d, ny = dy / d;
    const overlap = minD - d;
    a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
    b.x += nx * overlap / 2; b.y += ny * overlap / 2;
    const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (rvn < 0) {
      const j = -(1 + 0.94) * rvn / 2;
      a.vx -= j * nx; a.vy -= j * ny;
      b.vx += j * nx; b.vy += j * ny;
    }
    handleShotHit(a, b);
  }

  function stepPhysics(dt) {
    if (!game) return;
    const steps = 2;
    const h = dt / steps;
    for (let k = 0; k < steps; k++) {
      game.seals.forEach(function (s) {
        if (!s.alive) return;
        s.x += s.vx * h;
        s.y += s.vy * h;
        const f = Math.pow(0.9825, h * 60);
        s.vx *= f;
        s.vy *= f;
        if (Math.abs(s.vx) < 1.2) s.vx = 0;
        if (Math.abs(s.vy) < 1.2) s.vy = 0;
        if (s.x < WALL.l + R) { s.x = WALL.l + R; if (s.vx < 0) s.vx = -s.vx * 0.86; }
        if (s.x > WALL.r - R) { s.x = WALL.r - R; if (s.vx > 0) s.vx = -s.vx * 0.86; }
        if (s.y < WALL.t + R) { s.y = WALL.t + R; if (s.vy < 0) s.vy = -s.vy * 0.86; }
        if (s.y > WALL.b - R) { s.y = WALL.b - R; if (s.vy > 0) s.vy = -s.vy * 0.86; }
        for (let i = 0; i < BUMPERS.length; i++) bumpBumper(s, BUMPERS[i]);
      });
      for (let i = 0; i < game.seals.length; i++) {
        for (let j = i + 1; j < game.seals.length; j++) {
          collideSeals(game.seals[i], game.seals[j]);
        }
      }
    }
    game.seals.forEach(function (s) {
      if (s.flash > 0) s.flash = Math.max(0, s.flash - dt);
    });
    // 拖尾：飞起来的曲奇碎星
    if (U.motionOK()) {
      game.trailClock = (game.trailClock || 0) + dt;
      if (game.trailClock >= 0.02) {
        game.trailClock = 0;
        const now = performance.now();
        game.seals.forEach(function (s) {
          if (s.alive && Math.hypot(s.vx, s.vy) > 95) {
            game.trail.push({ x: s.x, y: s.y, team: s.team, t0: now, seed: Math.random() });
          }
        });
        if (game.trail.length > 130) game.trail.splice(0, game.trail.length - 130);
      }
    }
  }

  function applyDamage(target, dmg) {
    if (!game || game.ended || !target || !target.alive) return;
    const now = performance.now();
    target.hp = Math.max(0, target.hp - dmg);
    target.flash = 0.32;
    game.hitStopUntil = U.motionOK() ? now + Math.min(95, 58 + dmg * 8) : 0;
    game.shake = Math.max(game.shake, U.motionOK() ? Math.min(11, 4 + dmg * 2) : 0);
    emitBurst(target.x, target.y, 9 + dmg * 3, ['#FFF7E8', '#FFD477', '#EF7B63', '#8EDBC5'], { speed: 240, size: 5 });
    addFloater(target.x, target.y - R - 16, '-' + dmg, '#FFF1B8', 700);
    if (target.hp > 0) {
      U.sfx.hit();
      return;
    }
    target.alive = false;
    target.vx = 0; target.vy = 0;
    const scorer = target.team === 'enemy' ? 'player' : 'enemy';
    game.kos[scorer] += 1;
    game.shake = Math.max(game.shake, U.motionOK() ? 13 : 0);
    game.hitStopUntil = U.motionOK() ? now + 120 : 0;
    emitBurst(target.x, target.y, 24, ['#FFD477', '#EF7B63', '#FFF7E8', '#8EDBC5'], { speed: 330, size: 6.5 });
    U.sfx.ko();
    U.sfx.coin();
    addFloater(target.x, target.y, scorer === 'player' ? '击破！' : '失守…', scorer === 'player' ? '#FFE98A' : '#FFD9CC', 1100);
    paintFooter();
    if (game.kos.player >= WIN_KO) endBattle(true);
    else if (game.kos.enemy >= WIN_KO) endBattle(false);
  }

  function resolveShot() {
    if (!game || game.ended) return;
    const shot = game.shotCtx;
    game.shotCtx = null;
    game.launched = null;
    game.pauseUntil = performance.now() + 460;
    game.phase = 'pause';
    game.nextAction = (shot && shot.team === 'player') ? 'enemy' : 'new';
    paintPrompt();
  }

  function enemyTurn() {
    if (!game || game.ended) return;
    const enemySeals = game.seals.filter(function (s) { return s.team === 'enemy' && s.alive; });
    const targets = game.seals.filter(function (s) { return s.team === 'player' && s.alive; });
    if (!enemySeals.length || !targets.length) { newRound(); return; }
    const shooter = enemySeals[Math.floor(Math.random() * enemySeals.length)];
    const target = targets[Math.floor(Math.random() * targets.length)];
    let dx = target.x - shooter.x, dy = target.y - shooter.y;
    let angle = Math.atan2(dy, dx) + (Math.random() * 2 - 1) * 0.12;
    const speed = 640 + Math.random() * 80;
    shooter.vx = Math.cos(angle) * speed;
    shooter.vy = Math.sin(angle) * speed;
    game.phase = 'enemy';
    game.shotCtx = { sealId: shooter.id, team: 'enemy', damage: 1, hit: {} };
    game.launched = shooter;
    game.shotTime = 0;
    game.trailClock = 0;
    U.sfx.launch();
    paintPrompt();
  }

  function endBattle(win) {
    if (!game || game.ended) return;
    game.ended = true;
    game.phase = 'over';
    game.drag = null;
    game.highlight = null;
    const g = game;
    const coins = Math.max(0, g.kos.player * 2 + (win ? 6 : 0) - (g.hintsUsed || 0));
    const S = D.state;
    if (S) {
      if (!S.seals) S.seals = { wins: 0, battles: 0, coins: 0, best: 0 };
      S.seals.battles = (S.seals.battles || 0) + 1;
      if (win) S.seals.wins = (S.seals.wins || 0) + 1;
      S.seals.coins = (S.seals.coins || 0) + coins;
      if ((g.kos.player || 0) > (S.seals.best || 0)) S.seals.best = g.kos.player;
      try { D.save(); } catch (err) { console.error(err); }
    }
    paintPrompt();
    paintFooter();
    U.sfx[win ? 'win' : 'lose']();
    stopLoop();
    g.resultWin = win;
    g.resultCoins = coins;
    armResult(g, 650);
  }

  /** 结算前有 650ms 的庆祝停顿；单独记时，保证退后台再回来不会直接吞掉结算界面 */
  function armResult(g, ms) {
    if (g.resultTimer) clearTimeout(g.resultTimer);
    g.resultAt = performance.now() + ms;
    g.resultTimer = setTimeout(function () {
      g.resultTimer = null;
      if (game !== g || g.paused) return;
      g.resultAt = 0;
      showResult(g.resultWin, g.resultCoins);
    }, ms);
    g.timers = [g.resultTimer];
  }

  function resultHtml(win, coins) {
    return '<div class="result-box">' +
      '<div class="r-ico" aria-hidden="true">' + (win ? U.icon('trophy') : U.seal(CALM_SEAL, 'result-seal')) + '</div>' +
      '<h2>' + (win ? '弹弹乐胜利！' : '差一点就弹赢了') + '</h2>' +
      '<div class="r-sub">' + (win ? '先击破 3 只海豹，泳池边掌声响成一片！' : '再战一场，把错词打回来！') + '</div>' +
      '<div class="result-stats">' +
      '<div class="metric-box"><div class="v">' + game.kos.player + '<small>/' + WIN_KO + '</small></div><div class="l">击破</div></div>' +
      '<div class="metric-box"><div class="v">' + game.correct + '</div><div class="l">答对</div></div>' +
      '<div class="metric-box"><div class="v">+' + coins + '</div><div class="l">金币</div></div>' +
      '</div>' +
      '<div class="nc-ex" style="margin-top:10px">最高连击 ×' + game.maxCombo + ' · 答错 ' + game.wrong + ' 次' + (game.hintsUsed ? ' · 提示卡 ×' + game.hintsUsed : '') + '</div>' +
      '<div class="sheet-actions" style="margin-top:14px">' +
      '<button class="btn ghost" id="seals-home">回首页</button>' +
      '<button class="btn primary" id="seals-again">再来一场</button>' +
      '</div>' +
      '</div>';
  }

  function showResult(win, coins) {
    if (!game || !game.ended) return;
    U.overlay(resultHtml(win, coins), { center: true, className: 'seals-result', dismissible: false });
    if (win) U.confetti(document.querySelector('#overlay .sheet'));
    WP.app.overlayBack = function () { goHome(); };
    const again = byId('seals-again');
    if (again) again.addEventListener('click', function () { U.sfx.tap(); show(); });
    const home = byId('seals-home');
    if (home) home.addEventListener('click', function () { U.sfx.tap(); goHome(); });
  }

  /* ---------------- 特效：星星、粒子、拖尾 ---------------- */
  function emitBurst(x, y, count, colors, opts) {
    if (!game || !U.motionOK()) return;
    opts = opts || {};
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = (opts.speed || 220) * (0.35 + Math.random() * 0.75);
      const shapePool = ['star', 'dot', 'strip', 'ring'];
      game.particles.push({
        x: x, y: y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 40,
        g: 360 + Math.random() * 160,
        size: (opts.size || 5) * (0.65 + Math.random() * 0.8),
        color: colors[U.rng(colors.length)],
        shape: shapePool[U.rng(shapePool.length)],
        t0: now,
        life: 380 + Math.random() * 380,
        rot: Math.random() * Math.PI,
        vr: (Math.random() * 2 - 1) * 5
      });
    }
    if (game.particles.length > 220) game.particles.splice(0, game.particles.length - 220);
  }

  function starPath(ctx, cx, cy, outer, inner, points, rot) {
    ctx.beginPath();
    const n = points || 4;
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? inner : outer;
      const a = (rot || 0) + i * Math.PI / n - Math.PI / 2;
      const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  /* ---------------- 绘制 ---------------- */
  function drawArena(ctx) {
    // 奶油纸底
    ctx.save();
    ctx.fillStyle = '#F8EEDB';
    ctx.fillRect(0, 0, W, H);
    // 浅色糖纸格纹
    ctx.globalAlpha = .32;
    ctx.strokeStyle = '#E7D3B6';
    ctx.lineWidth = 1;
    for (let x = -H; x < W + H; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke();
    }
    ctx.restore();

    // 泳池桌面
    const pool = ctx.createLinearGradient(0, 0, 0, H);
    pool.addColorStop(0, '#B5E8DC');
    pool.addColorStop(.5, '#7FCDBD');
    pool.addColorStop(1, '#57A99B');
    roundRectPath(ctx, 8, 8, W - 16, H - 16, 30);
    ctx.fillStyle = pool;
    ctx.fill();

    ctx.save();
    roundRectPath(ctx, 8, 8, W - 16, H - 16, 30);
    ctx.clip();
    // 水面同心圈
    ctx.strokeStyle = 'rgba(255,247,232,.26)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.ellipse(W / 2, H / 2, 62 + i * 40, 44 + i * 35, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 中线虚线
    ctx.setLineDash([3, 10]);
    ctx.strokeStyle = 'rgba(255,247,232,.62)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(WALL.l + 8, H / 2);
    ctx.lineTo(WALL.r - 8, H / 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // 漂在水面上的碎星与圆点
    const deco = [
      [42, 70, '#FFF7E8', 3], [302, 86, '#FFD477', 4], [58, 222, '#FFE6D9', 2.4],
      [304, 300, '#FFF7E8', 3], [86, 472, '#FFD477', 3.6], [276, 454, '#FFF7E8', 2.4],
      [186, 258, '#FFD477', 3.2], [326, 178, '#FFE6D9', 2], [34, 360, '#FFF7E8', 2]
    ];
    deco.forEach(function (d) {
      ctx.fillStyle = d[2];
      ctx.globalAlpha = .68;
      ctx.beginPath(); ctx.arc(d[0], d[1], d[3], 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;
    // 主队与对手的候场水圈
    [['player', 'rgba(255,247,232,.5)'], ['enemy', 'rgba(255,230,217,.5)']].forEach(function (grp) {
      HOMES[grp[0]].forEach(function (h) {
        ctx.beginPath();
        ctx.ellipse(h[0], h[1] + 17, R * 1.05, R * 0.34, 0, 0, Math.PI * 2);
        ctx.setLineDash([4, 6]);
        ctx.strokeStyle = grp[1];
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
      });
    });
    ctx.restore();

    // 桌面描边
    roundRectPath(ctx, 8, 8, W - 16, H - 16, 30);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3F2D26';
    ctx.stroke();

    // 泳圈柱 / 糖霜弹柱
    BUMPERS.forEach(function (b) {
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = '#EF7B63'; ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.clip();
      ctx.strokeStyle = 'rgba(255,247,232,.88)'; ctx.lineWidth = 3;
      for (let i = -b.r * 2; i < b.r * 2; i += 7) {
        ctx.beginPath(); ctx.moveTo(b.x + i, b.y - b.r); ctx.lineTo(b.x + i + b.r * 2, b.y + b.r); ctx.stroke();
      }
      ctx.restore();
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.lineWidth = 2.4; ctx.strokeStyle = '#3F2D26'; ctx.stroke();
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = '#FFD477'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#3F2D26'; ctx.stroke();
    });
  }

  function drawLabel(ctx, s) {
    if (!s.word) return;
    const text = s.word.w;
    let size = 11;
    const fontFor = function (sz) { return '700 ' + sz + 'px "ZCOOL KuaiLe", "Noto Sans SC", "PingFang SC", sans-serif'; };
    ctx.font = fontFor(size);
    let tw = ctx.measureText(text).width;
    while (tw > 96 && size > 7.5) {
      size -= 0.5;
      ctx.font = fontFor(size);
      tw = ctx.measureText(text).width;
    }
    const bw = Math.min(116, Math.max(36, tw + 16));
    const bh = 21;
    const bx = s.x - bw / 2;
    const by = s.y + R + 6;
    ctx.save();
    roundRectPath(ctx, bx, by, bw, bh, 9);
    ctx.fillStyle = s.team === 'player' ? '#FFF7E8' : '#FFF1E3';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#3F2D26';
    ctx.stroke();
    ctx.fillStyle = '#3F2D26';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, s.x, by + bh / 2 + 0.7);
    ctx.restore();
  }

  function drawSeal(ctx, s, now) {
    if (!s.alive) return;
    const isPlayer = s.team === 'player';
    const ring = isPlayer ? '#FFD477' : '#EF7B63';
    const body = isPlayer ? '#FFF7E8' : '#FFE7D6';
    const band = isPlayer ? '#2E7C74' : '#EF7B63';
    const cheek = isPlayer ? '#F5A79B' : '#F19A8E';
    const edge = '#3F2D26';

    let scX = 1, scY = 1, rot = 0;
    if (game && game.drag && game.drag.id === s.id) {
      const d = game.drag;
      const power = Math.min(1, Math.hypot(s.x - d.curX, s.y - d.curY) / MAX_DRAG);
      scX = 1 + 0.13 * power;
      scY = 1 - 0.13 * power;
    } else {
      const sp = Math.hypot(s.vx, s.vy);
      if (sp > 65) {
        rot = Math.atan2(s.vy, s.vx);
        const stretch = Math.min(0.2, sp / 3600);
        scX = 1 + stretch;
        scY = 1 - stretch * 0.55;
      }
    }

    // 地面软影
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#1D3F3D';
    ctx.beginPath();
    ctx.ellipse(s.x, s.y + R * 0.95, R * 0.95, R * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(rot);
    ctx.scale(scX, scY);

    // 背后的小泳圈
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, R * 0.4, R * 1.12, R * 0.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,247,232,.88)';
    ctx.lineWidth = 4;
    for (let i = -R * 2; i < R * 2; i += 10) {
      ctx.beginPath(); ctx.moveTo(i, R * 0.4 - R * 0.6); ctx.lineTo(i + R * 1.1, R * 0.4 + R * 0.6); ctx.stroke();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.ellipse(0, R * 0.4, R * 1.12, R * 0.5, 0, 0, Math.PI * 2);
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = edge;
    ctx.stroke();

    // 小鳍
    ctx.fillStyle = body;
    ctx.strokeStyle = edge;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(-R * 0.9, R * 0.06, R * 0.32, R * 0.48, -0.55, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(R * 0.9, R * 0.06, R * 0.32, R * 0.48, 0.55, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    // 圆滚滚的身体
    const grad = ctx.createRadialGradient(-R * 0.35, -R * 0.45, R * 0.1, 0, -R * 0.08, R * 1.12);
    grad.addColorStop(0, '#FFFEF8');
    grad.addColorStop(0.55, body);
    grad.addColorStop(1, isPlayer ? '#F2E4CF' : '#FBCDB6');
    ctx.beginPath();
    ctx.arc(0, -R * 0.08, R, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = edge;
    ctx.stroke();

    // 额头上的小头带
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, -R * 0.08, R - 1.2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = band;
    ctx.fillRect(-R, -R * 1.02, R * 2, R * 0.36);
    ctx.fillStyle = 'rgba(255,247,232,.3)';
    ctx.fillRect(-R, -R * 0.78, R * 2, R * 0.08);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(-R * 0.45, -R * 0.7, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFD477';
    ctx.fill();

    // 脸
    const hitFace = s.flash > 0.05;
    if (hitFace) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 2.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-10, -5.5); ctx.lineTo(-5.2, -1.4); ctx.moveTo(-5.2, -5.5); ctx.lineTo(-10, -1.4);
      ctx.moveTo(5.2, -5.5); ctx.lineTo(10, -1.4); ctx.moveTo(10, -5.5); ctx.lineTo(5.2, -1.4);
      ctx.stroke();
    } else {
      ctx.fillStyle = edge;
      ctx.beginPath(); ctx.ellipse(-7.8, -3.4, 2.3, 2.9, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(7.8, -3.4, 2.3, 2.9, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFDF6';
      ctx.beginPath(); ctx.arc(-7.2, -4.3, 0.8, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(8.4, -4.3, 0.8, 0, Math.PI * 2); ctx.fill();
    }
    // 腮红
    ctx.fillStyle = cheek;
    ctx.globalAlpha = .72;
    ctx.beginPath(); ctx.ellipse(-13.5, 3.6, 4.4, 2.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(13.5, 3.6, 4.4, 2.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    // 小鼻子
    ctx.fillStyle = '#8A5B4A';
    ctx.beginPath();
    ctx.moveTo(0, 1.8);
    ctx.quadraticCurveTo(-4.2, 1.8, -3, 4.2);
    ctx.quadraticCurveTo(0, 7.2, 3, 4.2);
    ctx.quadraticCurveTo(4.2, 1.8, 0, 1.8);
    ctx.fill();
    // 嘴巴：被弹中时张成小圆
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    if (hitFace) {
      ctx.beginPath();
      ctx.arc(0, 9, 2.7, 0, Math.PI * 2);
      ctx.fillStyle = '#8A5B4A';
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, 6.6);
      ctx.quadraticCurveTo(-2.4, 9.6, -4.5, 7.6);
      ctx.moveTo(0, 6.6);
      ctx.quadraticCurveTo(2.4, 9.6, 4.5, 7.6);
      ctx.stroke();
    }
    // 胡须
    ctx.globalAlpha = .7;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-15, 3); ctx.lineTo(-21, 1.2); ctx.moveTo(-15, 5.2); ctx.lineTo(-21, 6.4);
    ctx.moveTo(15, 3); ctx.lineTo(21, 1.2); ctx.moveTo(15, 5.2); ctx.lineTo(21, 6.4);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // 命中白闪
    if (s.flash > 0) {
      ctx.globalAlpha = Math.min(1, s.flash / 0.32) * 0.7;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, -R * 0.08, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // 血量小珠
    for (let i = 0; i < MAX_HP; i++) {
      const px = s.x + (i - (MAX_HP - 1) / 2) * 10;
      ctx.beginPath();
      ctx.arc(px, s.y - R - 9, 3, 0, Math.PI * 2);
      ctx.fillStyle = i < s.hp ? (isPlayer ? '#2E7C74' : '#EF7B63') : 'rgba(63,45,38,.28)';
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = '#FFF7E8';
      ctx.stroke();
    }

    // 答案提示 / 判定后的高亮光圈
    if (game && game.highlight && game.highlight.id === s.id && now < game.highlight.until) {
      const pulse = 1 + 0.06 * Math.sin(now / 110);
      ctx.save();
      ctx.beginPath();
      ctx.arc(s.x, s.y - 2, (R + 8) * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,247,232,.9)';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s.x, s.y - 2, (R + 8) * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = '#EF7B63';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 拖拽中的圈
    if (game && game.drag && game.drag.id === s.id) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(s.x, s.y, R + 4, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,247,232,.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.restore();
    }

    // 单词纸签
    drawLabel(ctx, s);
  }

  function drawAim(ctx) {
    if (!game || !game.drag || game.phase !== 'aim') return;
    const d = game.drag;
    const s = game.seals.filter(function (x) { return x.id === d.id; })[0];
    if (!s || !s.alive) return;
    const dx = s.x - d.curX, dy = s.y - d.curY;
    const len = Math.hypot(dx, dy);
    if (len < 5) return;
    const ux = dx / len, uy = dy / len;
    const power = Math.min(1, len / MAX_DRAG);
    ctx.save();
    // 回拉皮筋
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = 'rgba(63,45,38,.5)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(d.curX, d.curY);
    ctx.stroke();
    // 瞄准虚线
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = power > 0.78 ? '#FFD477' : '#FFF7E8';
    ctx.lineWidth = 3;
    const aimLen = 36 + power * 82;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x + ux * aimLen, s.y + uy * aimLen);
    ctx.stroke();
    // 箭头
    const ex = s.x + ux * aimLen, ey = s.y + uy * aimLen;
    ctx.setLineDash([]);
    ctx.fillStyle = power > 0.78 ? '#FFD477' : '#FFF7E8';
    ctx.strokeStyle = '#3F2D26';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ex + ux * 9, ey + uy * 9);
    ctx.lineTo(ex - uy * 5.5 - ux * 2, ey + ux * 5.5 - uy * 2);
    ctx.lineTo(ex + uy * 5.5 - ux * 2, ey - ux * 5.5 - uy * 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 曲奇碎星瞄准点
    for (let i = 1; i <= 3; i++) {
      const t = i / 4;
      const px = s.x + ux * aimLen * t, py = s.y + uy * aimLen * t;
      ctx.fillStyle = i === 3 ? '#EF7B63' : 'rgba(255,247,232,.8)';
      ctx.beginPath(); ctx.arc(px, py, i === 3 ? 3 : 1.8, 0, Math.PI * 2); ctx.fill();
    }
    // 蓄力环
    ctx.beginPath();
    ctx.arc(s.x, s.y, R + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * power);
    ctx.strokeStyle = power > 0.8 ? '#FFD477' : '#FFF7E8';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  function drawFloaters(ctx, ts) {
    if (!game) return;
    game.floaters = game.floaters.filter(function (f) { return ts - f.t0 < f.life; });
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 17px "ZCOOL KuaiLe", "Noto Sans SC", "PingFang SC", sans-serif';
    game.floaters.forEach(function (f) {
      const p = Math.min(1, (ts - f.t0) / f.life);
      const pop = 1 + 0.28 * Math.sin(Math.min(1, p * 4) * Math.PI);
      const alpha = p < 0.7 ? 1 : Math.max(0, 1 - (p - 0.7) / 0.3);
      const y = f.y - p * 28;
      ctx.save();
      ctx.translate(f.x, y);
      ctx.scale(pop, pop);
      ctx.globalAlpha = alpha;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(63,45,38,.9)';
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color || '#FFF7E8';
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    });
    ctx.restore();
  }

  function drawParticles(ctx, now) {
    if (!game) return;
    if (!U.motionOK()) { game.particles = []; return; }
    game.particles = game.particles.filter(function (p) { return now - p.t0 < p.life; });
    ctx.save();
    game.particles.forEach(function (p) {
      const age = (now - p.t0) / 1000;
      const pct = (now - p.t0) / p.life;
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age + 0.5 * p.g * age * age;
      const alpha = Math.max(0, 1 - pct);
      const rot = p.rot + p.vr * age;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = 'rgba(63,45,38,.35)';
      ctx.lineWidth = 1;
      if (p.shape === 'star') {
        starPath(ctx, 0, 0, p.size, p.size * 0.42, 4, 0);
        ctx.fill();
      } else if (p.shape === 'strip') {
        ctx.fillRect(-p.size * 0.4, -p.size, p.size * 0.8, p.size * 2);
      } else if (p.shape === 'ring') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.75, 0, Math.PI * 2);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = p.color;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });
    ctx.restore();
  }

  function drawTrail(ctx, now) {
    if (!game) return;
    if (!U.motionOK()) { game.trail = []; return; }
    game.trail = game.trail.filter(function (t) { return now - t.t0 < 380; });
    ctx.save();
    game.trail.forEach(function (t) {
      const pct = (now - t.t0) / 380;
      const alpha = Math.max(0, 1 - pct);
      ctx.globalAlpha = alpha * 0.75;
      ctx.fillStyle = t.team === 'player' ? '#FFF7E8' : '#FFD477';
      if (t.seed > 0.55) {
        starPath(ctx, t.x, t.y, 2.2 + t.seed * 2.8, 1.2, 4, t.seed * 6);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(t.x, t.y, 2.4 + t.seed * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.restore();
  }

  function draw(ts) {
    if (!game || !game.ctx) return;
    const ctx = game.ctx;
    const now = typeof ts === 'number' ? ts : performance.now();
    ctx.setTransform(game.dpr, 0, 0, game.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (game.shake > 0 && U.motionOK()) {
      ctx.translate((Math.random() * 2 - 1) * game.shake, (Math.random() * 2 - 1) * game.shake);
    }
    drawArena(ctx);
    drawTrail(ctx, now);
    game.seals.forEach(function (s) { drawSeal(ctx, s, now); });
    drawParticles(ctx, now);
    drawAim(ctx);
    drawFloaters(ctx, now);
    ctx.restore();
  }

  /* ---------------- 主循环 ---------------- */
  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function startLoop() {
    if (rafId) return;
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }

  function frame(ts) {
    rafId = 0;
    if (!game || game.paused) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.033, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 32);
    if (!game.ended) {
      if ((game.phase === 'resolve' || game.phase === 'enemy') && ts >= (game.hitStopUntil || 0)) {
        game.shotTime += dt;
        stepPhysics(dt);
        if (!game.ended) {
          let moving = game.shotTime < 0.4;
          if (!moving && game.shotTime < 4.4) {
            for (let i = 0; i < game.seals.length; i++) {
              const s = game.seals[i];
              if (s.alive && Math.abs(s.vx) + Math.abs(s.vy) > 10) { moving = true; break; }
            }
          }
          if (!moving) resolveShot();
        }
      } else if (game.phase === 'pause' && performance.now() >= game.pauseUntil) {
        if (game.nextAction === 'enemy') enemyTurn();
        else if (game.nextAction === 'new') newRound();
      }
    }
    draw(ts);
    if (!game || game.ended) { rafId = 0; return; }
    rafId = requestAnimationFrame(frame);
  }

  /* ---------------- 生命周期 ---------------- */
  function destroy() {
    if (game && game.timers) {
      game.timers.forEach(function (t) { clearTimeout(t); });
    }
    if (game && game.resultTimer) clearTimeout(game.resultTimer);
    game = null;
    stopLoop();
  }

  /* ---------------- 前后台暂停 ---------------- */
  function pauseGame() {
    if (!game || game.paused) return;
    const g = game;
    g.paused = true;
    g.pausedAt = performance.now();
    stopLoop();
    if (g.resultTimer) {
      clearTimeout(g.resultTimer);
      g.resultTimer = null;
    }
    U.cancelSpeak();
  }

  function resumeGame() {
    if (!game || !game.paused) return;
    const g = game;
    const now = performance.now();
    const delta = Math.max(0, now - g.pausedAt);
    const remaining = g.resultAt > 0 ? Math.max(0, g.resultAt - g.pausedAt) : 0;
    if (g.promptAt > 0) g.promptAt += delta;
    if (g.pauseUntil > 0) g.pauseUntil += delta;
    if (g.hitStopUntil > 0) g.hitStopUntil += delta;
    if (g.highlight) g.highlight.until += delta;
    [g.floaters, g.particles, g.trail].forEach(function (arr) {
      (arr || []).forEach(function (p) { if (p && p.t0 > 0) p.t0 += delta; });
    });
    g.paused = false;
    g.pausedAt = 0;
    if (g.ended) {
      if (remaining > 0) armResult(g, remaining);
      return;
    }
    startLoop();
  }

  function goHome() {
    destroy();
    U.closeOverlay();
    WP.app.overlayBack = null;
    U.sfx.tap();
    WP.app.showTab('home');
  }

  function show() {
    destroy();
    U.closeOverlay();
    WP.app.overlayBack = null;
    U.sfx.tap();
    const plan = loadPlan();
    if (plan.length < 3) {
      showLocked(plan);
      return;
    }
    const sc = screenEl();
    if (!sc) return;
    WP.app.enterMode(function () { goHome(); });
    sc.innerHTML = gameHtml();
    bindHeader();
    newGame(plan);
    startCanvas();
    startLoop();
  }

  WP.seals = { show: show, pause: pauseGame, resume: resumeGame, __game: function () { return game; } };
})();
