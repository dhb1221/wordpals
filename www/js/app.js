/* 词汇豹豹 · 导航与首页 / 我的 */
(function () {
  'use strict';
  const WP = (window.WP = window.WP || {});
  const U = WP.util;
  const D = WP.data;
  const App = (WP.app = {});
  const S = D.state;
  const APP_VERSION = '1.2.1';

  const TABS = [
    { id: 'home', icon: 'home', label: '今日' },
    { id: 'wordbook', icon: 'book', label: '词库' },
    { id: 'me', icon: 'seal', label: '我的' }
  ];

  const TIPS = [
    '生词先在词味小馆翻词卡；答错会降一级，几分钟后再回来找你。',
    '两间小屋共用同一份单词记忆：在词味小馆答对的词，海豹弹弹乐里也会更早变绿。',
    '出词是随机的，今天可能先遇到难词。别怕，提示卡和词卡都在手边。',
    '连对 5 题，灶火会升一格，还会多奖励一张提示卡；每天补给到 3 张，最多攒 5 张。',
    '「盖锅回想」会在第三话出现：释义先给你看三秒，然后盖上锅盖，靠记忆选出单词。',
    '海盐常客会给小费，焦糖常客脾气急但金币多，可可脾气好，答错也不怎么掉耐心。',
    '下午三点是小馆的奶油浓汤时间，海豹们会把碗舔得亮晶晶。'
  ];

  App.currentTab = 'home';
  App.modeBack = null;
  App.overlayBack = null;

  function screenEl() { return document.getElementById('screen'); }
  function topbarEl() { return document.getElementById('topbar'); }
  function tabbarEl() { return document.getElementById('tabbar'); }

  App.applyMotionSetting = function () {
    const off = !!(S.settings && S.settings.reduceMotion);
    if (document.body) document.body.classList.toggle('reduce-motion', off);
  };
  App.applySoundSetting = function () {
    const on = !(S.settings && S.settings.sound === false);
    if (document.body) document.body.classList.toggle('sound-off', !on);
    if (!on) U.cancelSpeak();
  };

  /* 应用退到后台时，网页版由 visibilitychange / 安卓壳层 onPause 调用；计时与朗读都停住 */
  let bgPaused = false;
  App.pauseForBackground = function () {
    if (bgPaused) return;
    bgPaused = true;
    U.cancelSpeak();
    try { if (WP.kitchen && WP.kitchen.pause) WP.kitchen.pause(); } catch (e) { console.error(e); }
    try { if (WP.seals && WP.seals.pause) WP.seals.pause(); } catch (e2) { console.error(e2); }
  };
  App.resumeFromBackground = function () {
    if (!bgPaused) return;
    bgPaused = false;
    try { if (WP.kitchen && WP.kitchen.resume) WP.kitchen.resume(); } catch (e) { console.error(e); }
    try { if (WP.seals && WP.seals.resume) WP.seals.resume(); } catch (e2) { console.error(e2); }
  };

  App.setTopbar = function (html) {
    topbarEl().innerHTML = html;
    topbarEl().classList.remove('hidden');
  };
  App.refreshTabs = function (tab) {
    App.currentTab = tab;
    tabbarEl().innerHTML = TABS.map(function (t) {
      return '<button data-tab="' + t.id + '" class="' + (t.id === tab ? 'active' : '') + '">' +
        U.icon(t.icon, 't-ico') + '<span>' + t.label + '</span></button>';
    }).join('');
    tabbarEl().classList.remove('hidden');
    Array.from(tabbarEl().querySelectorAll('button[data-tab]')).forEach(function (b) {
      b.addEventListener('click', function () {
        U.sfx.tap();
        App.showTab(b.dataset.tab);
      });
    });
  };
  App.renderDefaultTopbar = function () {
    App.setTopbar(
      '<div class="brand"><span class="brand-seal">' + U.art('seal-face', '', null, '0 0 120 112') + '</span><span>词汇豹豹</span></div>' +
      '<div class="spacer"></div>' +
      '<div class="coin-pill">' + U.art('sp-coin', 'coin-ic', null, '0 0 24 24') + U.formatNumber(S.coins || 0) + '</div>'
    );
  };

  App.enterMode = function (onBack) {
    App.modeBack = onBack || null;
    topbarEl().classList.add('hidden');
    tabbarEl().classList.add('hidden');
    screenEl().classList.add('mode');
    screenEl().scrollTop = 0;
  };
  App.exitMode = function () {
    App.modeBack = null;
    screenEl().classList.remove('mode');
    screenEl().scrollTop = 0;
  };

  /** Android 返回键 / 浏览器后退统一入口：先处理弹层，再处理模式页 */
  App.handleBack = function () {
    const overlay = document.getElementById('overlay');
    if (overlay && !overlay.classList.contains('hidden')) {
      if (overlay.dataset.dismissible !== '0') {
        U.closeOverlay();
        return true;
      }
      const fn = App.overlayBack;
      App.overlayBack = null;
      if (typeof fn === 'function') {
        try { fn(); } catch (e) { console.error(e); }
      }
      return true;
    }
    if (typeof App.modeBack === 'function') {
      App.modeBack();
      return true;
    }
    return false;
  };

  App.showTab = function (tab) {
    if (App.currentTab === tab && document.querySelector('#screen .tab-screen')) {
      screenEl().scrollTop = 0;
      return;
    }
    if (tab === 'home') { App.renderHome(); }
    else if (tab === 'wordbook') { WP.wordbook.render(); }
    else if (tab === 'me') { App.renderMe(); }
  };

  /* ---------------- 首页 ---------------- */
  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return '夜深了';
    if (h < 11) return '早上好';
    if (h < 14) return '中午好';
    if (h < 18) return '下午好';
    return '晚上好';
  }
  function dailyTip() {
    const d = new Date();
    return TIPS[(d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate()) % TIPS.length];
  }

  function star(name, cls) {
    return '<span class="hero-star ' + cls + '">' + U.art('sp-star', '', null, '0 0 24 24') + '</span>';
  }

  App.renderHome = function () {
    App.exitMode();
    App.renderDefaultTopbar();
    App.refreshTabs('home');
    const s = D.summary();
    const d = s.daily;
    const acc = d.answered > 0 ? Math.round(d.correct * 100 / d.answered) : null;
    const newPct = s.newTarget > 0 ? Math.min(100, Math.round(d.newLearned * 100 / s.newTarget)) : 0;
    const chapterNames = (WP.kitchen && WP.kitchen.CHAPTERS) ? WP.kitchen.CHAPTERS.map(function (c) { return c.name; }) : [];
    const unlocked = Math.min(S.kitchen.unlocked || 1, Math.max(1, chapterNames.length));
    const kStatus = S.kitchen.unlocked > 4 ? '四话已全部通关' : ('第 ' + unlocked + ' 话待营业');

    const html =
      '<div class="tab-screen">' +
        '<section class="hero">' +
          '<div class="hero-copy">' +
            '<span class="hero-kicker">奶油绘本小馆 · 今日营业</span>' +
            '<h1>' + greeting() + '，<br>把今天的单词<br><span class="accent">煮成热乎乎的故事</span></h1>' +
            '<p>词味小馆 × 海豹弹弹乐<br>同一份记忆，两种玩法。</p>' +
          '</div>' +
          '<div class="hero-art" aria-hidden="true">' +
            '<span class="blob"></span>' +
            '<span class="hero-tag tag-a">butter<small>黄油</small></span>' +
            '<span class="hero-tag tag-b">laugh<small>笑</small></span>' +
            '<svg class="hero-seal chef" viewBox="0 0 240 240"><use href="#seal-chef"></use></svg>' +
            '<svg class="hero-seal fighter" viewBox="0 0 220 220"><use href="#seal-fighter"></use></svg>' +
            star('sp-star', 'hs1') + star('sp-star', 'hs2') + star('sp-star', 'hs3') +
          '</div>' +
        '</section>' +
        '<section class="card daily-card">' +
          '<div class="daily-head">' +
            '<h2>今日营业簿</h2>' +
            '<span class="streak">' + U.art('sp-flame', 'streak-ic', null, '0 0 24 24') + ' 连续 ' + s.streak + ' 天</span>' +
          '</div>' +
          '<div class="daily-metrics">' +
            '<div class="metric-box"><div class="v">' + d.newLearned + '<small>/' + s.newTarget + '</small></div><div class="l">今日新词</div></div>' +
            '<div class="metric-box"><div class="v">' + s.due + '</div><div class="l">到期复习</div></div>' +
            '<div class="metric-box"><div class="v">' + (acc == null ? '—' : acc + '<small>%</small>') + '</div><div class="l">今日正确率</div></div>' +
          '</div>' +
          '<div class="progress-line"><i style="width:' + newPct + '%"></i></div>' +
          '<div class="small muted" style="margin-top:8px">已学 ' + s.seen + ' 词 · 已掌握 ' + s.mastered + ' 词 · 提示卡 ' + s.hints + ' 张' + (s.newRemaining === 0 ? ' · 今日新词已完成' : '') + '</div>' +
        '</section>' +

        '<div class="section-title"><h2>去玩点什么</h2><span class="small muted">选一间小屋坐坐</span></div>' +
        '<div class="mode-grid">' +
          '<button class="mode-card kitchen" id="go-kitchen">' +
            '<span class="m-tag">WORD BISTRO</span>' +
            '<h3>词味小馆</h3>' +
            '<p>四话经营。翻开随机新词卡，把释义、听音与拼写煮成一桌热乎乎的菜。</p>' +
            '<span class="m-cta">' + kStatus + ' →</span>' +
            '<span class="m-art" aria-hidden="true">' + U.art('seal-chef', '', null, '0 0 240 240') + '</span>' +
            '<span class="m-dish" aria-hidden="true">' + U.art('dish-pudding', '', null, '0 0 180 140') + '</span>' +
          '</button>' +
          '<button class="mode-card seals" id="go-seals">' +
            (s.due > 0 ? '<span class="badge-dot">' + s.due + ' 个词该复习了</span>' : '') +
            '<span class="m-tag">SEAL BOUNCE</span>' +
            '<h3>海豹弹弹乐</h3>' +
            '<p>看释义选出带答案的海豹，拖拽蓄力一弹，把复习词撞进记忆里。</p>' +
            '<span class="m-cta">' + (S.seals.battles ? ('已对战 ' + S.seals.battles + ' 场 · 胜 ' + S.seals.wins + ' 场') : '开始第一场对战') + ' →</span>' +
            '<span class="m-art" aria-hidden="true">' + U.art('seal-fighter', '', null, '0 0 220 220') + '</span>' +
          '</button>' +
        '</div>' +
        '<div class="quick-row">' +
          '<button class="btn sm ghost" id="home-wordbook">' + U.icon('book') + ' 调整学段词库</button>' +
          '<button class="btn sm ghost" id="home-me">' + U.icon('seal') + ' 学习记录</button>' +
        '</div>' +
        '<div class="card note-card">' +
          '<div class="note-title">' + U.icon('heart') + '<span>小馆纸条</span></div>' +
          '<p>' + U.esc(dailyTip()) + '</p>' +
          '<div class="hint-note">' + U.icon('card') + '<span>今日提示卡 ' + s.hints + ' 张 · 连对 5 题再奖励 1 张</span></div>' +
        '</div>' +
      '</div>';

    const screen = screenEl();
    screen.innerHTML = html;
    screen.scrollTop = 0;
    document.getElementById('go-kitchen').addEventListener('click', function () { U.sfx.tap(); WP.kitchen.showHub(); });
    document.getElementById('go-seals').addEventListener('click', function () { U.sfx.tap(); WP.seals.show(); });
    document.getElementById('home-wordbook').addEventListener('click', function () { U.sfx.tap(); App.showTab('wordbook'); });
    document.getElementById('home-me').addEventListener('click', function () { U.sfx.tap(); App.showTab('me'); });
  };

  /* ---------------- 我的 ---------------- */
  App.renderMe = function () {
    App.exitMode();
    App.renderDefaultTopbar();
    App.refreshTabs('me');
    const s = D.summary();
    const d = s.daily;
    const sel = D.getSelectedLevels().map(function (id) { return D.levelName(id); }).join('、');
    const html =
      '<div class="tab-screen">' +
        '<div class="section-title" style="margin-top:12px"><h2>学习记录</h2></div>' +
        '<div class="stat-grid">' +
          '<div class="stat-box"><div class="sv">' + s.seen + '</div><div class="sl">已学单词</div></div>' +
          '<div class="stat-box"><div class="sv" style="color:var(--teal)">' + s.mastered + '</div><div class="sl">已掌握单词</div></div>' +
          '<div class="stat-box"><div class="sv">' + (s.seen ? Math.round(s.mastered * 100 / s.seen) : 0) + '%</div><div class="sl">词库掌握率</div></div>' +
          '<div class="stat-box"><div class="sv">' + (S.streak.days || 0) + ' 天</div><div class="sl">连续打卡</div></div>' +
          '<div class="stat-box"><div class="sv">' + (d.correct || 0) + '<small class="muted">/' + (d.answered || 0) + '</small></div><div class="sl">今日答对 / 答题</div></div>' +
          '<div class="stat-box"><div class="sv">' + (d.newLearned || 0) + '<small class="muted">/' + s.newTarget + '</small></div><div class="sl">今日新词</div></div>' +
          '<div class="stat-box"><div class="sv">' + (S.kitchen.served || 0) + '</div><div class="sl">累计出餐</div></div>' +
          '<div class="stat-box"><div class="sv">' + (S.seals.wins || 0) + '<small class="muted">/' + (S.seals.battles || 0) + '</small></div><div class="sl">弹弹乐胜场 / 场次</div></div>' +
        '</div>' +

        '<div class="section-title"><h2>学习设置</h2></div>' +
        '<div class="card">' +
          '<div class="setting-row">' +
            '<div><div class="sr-label">每日新词</div><div class="sr-desc">新词卡备菜数量，建议 10 个</div></div>' +
            '<div class="seg" id="daily-new-seg">' +
              [6, 10, 15, 20].map(function (n) {
                return '<button data-n="' + n + '" class="' + (s.newTarget === n ? 'on' : '') + '">' + n + '</button>';
              }).join('') +
            '</div>' +
          '</div>' +
          '<div class="setting-row">' +
            '<div><div class="sr-label">目标学段</div><div class="sr-desc">' + U.esc(sel) + '</div></div>' +
            '<button class="btn sm ghost" id="me-wordbook">去词库修改</button>' +
          '</div>' +
          '<div class="setting-row">' +
            '<div><div class="sr-label">提示卡</div><div class="sr-desc">每天补到 3 张（最多留 5 张）；连对 5 题再奖 1 张</div></div>' +
            '<span class="hint-pill">' + U.icon('card') + ' ×' + s.hints + '</span>' +
          '</div>' +
          '<div class="setting-row">' +
            '<div><div class="sr-label">声音</div><div class="sr-desc">发音、自动朗读和游戏音效的总开关；关闭后不出听音题</div></div>' +
            '<button class="switch' + (!(S.settings && S.settings.sound === false) ? ' on' : '') + '" id="sound-toggle" role="switch" aria-checked="' + (!(S.settings && S.settings.sound === false) ? 'true' : 'false') + '" aria-label="声音"><i></i></button>' +
          '</div>' +
          '<div class="setting-row">' +
            '<div><div class="sr-label">减弱动效</div><div class="sr-desc">关闭弹跳、震屏与彩纸，答题节奏更安静</div></div>' +
            '<button class="switch' + (S.settings && S.settings.reduceMotion ? ' on' : '') + '" id="motion-toggle" role="switch" aria-checked="' + (S.settings && S.settings.reduceMotion ? 'true' : 'false') + '" aria-label="减弱动效"><i></i></button>' +
          '</div>' +
        '</div>' +

        '<div class="section-title"><h2>关于</h2></div>' +
        '<div class="card">' +
          '<div class="small muted" style="line-height:1.8">' +
            '<b>词汇豹豹 · WordPals</b> 是一个把英语单词记忆做进「词味小馆」和「海豹弹弹乐」两种玩法里的竖屏小游戏。<br>' +
            '词库基于开源 ECDICT（MIT）整理，覆盖小学、初中、高中、四六级、考研、托福、雅思、GRE，共 ' + U.formatNumber(D.totalCount) + ' 个词条，其中 ' + U.formatNumber(D.gameCount) + ' 个可用于游戏。<br>' +
            '所有学习数据只保存在这台设备上。当前版本 ' + APP_VERSION + '。' +
          '</div>' +
        '</div>' +

        '<div class="section-title"><h2>数据</h2></div>' +
        '<div class="card">' +
          '<div class="setting-row">' +
            '<div><div class="sr-label">重置学习数据</div><div class="sr-desc">清空词卡进度、金币和记录，不可恢复</div></div>' +
            '<button class="btn sm coral" id="reset-btn">重置</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const screen = screenEl();
    screen.innerHTML = html;
    screen.scrollTop = 0;
    document.getElementById('me-wordbook').addEventListener('click', function () { App.showTab('wordbook'); });
    Array.from(document.querySelectorAll('#daily-new-seg button')).forEach(function (b) {
      b.addEventListener('click', function () {
        D.setDailyNew(Number(b.dataset.n));
        U.sfx.tap();
        App.renderMe();
        U.toast('每日新词已设为 ' + S.profile.dailyNew + ' 个', 'good');
      });
    });
    const motionBtn = document.getElementById('motion-toggle');
    if (motionBtn) {
      motionBtn.addEventListener('click', function () {
        if (!S.settings) S.settings = { reduceMotion: false };
        S.settings.reduceMotion = !S.settings.reduceMotion;
        D.save();
        App.applyMotionSetting();
        U.sfx.tap();
        U.toast(S.settings.reduceMotion ? '已减弱动效' : '动效已恢复', 'good');
        App.renderMe();
      });
    }
    const soundBtn = document.getElementById('sound-toggle');
    if (soundBtn) {
      soundBtn.addEventListener('click', function () {
        if (!S.settings) S.settings = { reduceMotion: false, sound: true };
        const nextOn = S.settings.sound === false;
        S.settings.sound = nextOn;
        App.applySoundSetting();
        D.save();
        if (nextOn) U.sfx.tap();
        U.toast(nextOn ? '声音已开启' : '声音已关闭', 'good');
        App.renderMe();
      });
    }
    document.getElementById('reset-btn').addEventListener('click', function () {
      U.overlay(
        '<h3>确定要重置吗？</h3>' +
        '<div class="sheet-sub">所有单词进度、提示卡、金币和对战记录都会被清空，而且无法恢复。</div>' +
        '<div class="sheet-actions"><button class="btn ghost" id="reset-cancel">再想想</button><button class="btn coral" id="reset-ok">重置全部</button></div>',
        { center: true }
      );
      document.getElementById('reset-cancel').addEventListener('click', U.closeOverlay);
      document.getElementById('reset-ok').addEventListener('click', function () {
        D.resetAll();
        App.applyMotionSetting();
        App.applySoundSetting();
        U.closeOverlay();
        U.toast('已重置', 'good');
        App.renderMe();
      });
    });
  };

  /* ---------------- 首次进入：选学段 ---------------- */
  App.showOnboarding = function () {
    topbarEl().classList.add('hidden');
    tabbarEl().classList.add('hidden');
    screenEl().classList.remove('mode');
    screenEl().scrollTop = 0;
    const available = D.levels.filter(function (l) { return l.count > 0; });
    const selected = new Set(D.getSelectedLevels());
    let dailyNew = S.profile.dailyNew || 10;
    const html =
      '<div class="onboard">' +
        '<div class="ob-art" aria-hidden="true">' +
          '<span class="ob-blob"></span>' +
          '<svg class="ob-seal chef" viewBox="0 0 240 240"><use href="#seal-chef"></use></svg>' +
          '<svg class="ob-seal fighter" viewBox="0 0 220 220"><use href="#seal-fighter"></use></svg>' +
        '</div>' +
        '<h1>欢迎来到<br><span>词汇豹豹</span></h1>' +
        '<div class="ob-sub">把背单词变成一场海豹与奶油小馆的冒险。<br>先选你要攻克的学段，之后随时可以在词库里修改。</div>' +
        '<div class="pick-title">① 选择学段（可多选）</div>' +
        '<div class="level-grid" id="ob-levels">' +
          available.map(function (l) {
            const on = selected.has(l.id);
            return '<button class="level-chip ' + (on ? 'on' : '') + '" data-id="' + U.esc(l.id) + '">' +
              '<div class="lv-name"><span>' + U.esc(l.name) + '</span>' + (on ? '<span class="lv-check">✓</span>' : '') + '</div>' +
              '<div class="lv-count">' + U.formatNumber(l.count) + ' 词</div>' +
            '</button>';
          }).join('') +
        '</div>' +
        '<div class="pick-title">② 每天学几个新词</div>' +
        '<div class="seg" id="ob-daily" style="gap:8px">' +
          [6, 10, 15, 20].map(function (n) {
            return '<button data-n="' + n + '" style="flex:1;padding:10px 8px;border-radius:13px" class="' + (dailyNew === n ? 'on' : '') + '">' + n + ' 个</button>';
          }).join('') +
        '</div>' +
        '<div class="card ob-card">' +
          '<div class="ob-row"><span class="ob-ico">' + U.icon('soup') + '</span><div><b>词味小馆</b><p>翻随机新词卡，经营四话小馆；看释义、听音、拼写和盖锅回想，一步步把词记住。</p></div></div>' +
          '<div class="ob-row"><span class="ob-ico">' + U.icon('seal') + '</span><div><b>海豹弹弹乐</b><p>把复习词变成海豹，看释义选对海豹再拖拽弹射，答对就撞飞对手。</p></div></div>' +
          '<div class="ob-row"><span class="ob-ico hint">' + U.icon('card') + '</span><div><b>提示卡</b><p>每天补给 3 张，最多留 5 张；连对还能再赚。实在想不起时用它，不会直接替你答完。</p></div></div>' +
        '</div>' +
        '<div class="sheet-actions" style="margin-top:16px"><button class="btn primary block" id="ob-start" style="padding:14px">开始今天的营业 →</button></div>' +
        '<div class="small muted center" style="margin-top:12px">词库覆盖小学到 GRE · 所有数据保存在本机</div>' +
      '</div>';
    const screen = screenEl();
    screen.innerHTML = html;

    Array.from(document.querySelectorAll('#ob-levels .level-chip')).forEach(function (chip) {
      chip.addEventListener('click', function () {
        const id = chip.dataset.id;
        if (selected.has(id)) selected.delete(id); else selected.add(id);
        U.sfx.tap();
        chip.classList.toggle('on', selected.has(id));
        const nm = chip.querySelector('.lv-name');
        const old = nm.querySelector('.lv-check');
        if (selected.has(id) && !old) {
          const span = document.createElement('span');
          span.className = 'lv-check';
          span.textContent = '✓';
          nm.appendChild(span);
        } else if (!selected.has(id) && old) {
          old.remove();
        }
      });
    });
    Array.from(document.querySelectorAll('#ob-daily button')).forEach(function (b) {
      b.addEventListener('click', function () {
        dailyNew = Number(b.dataset.n);
        Array.from(document.querySelectorAll('#ob-daily button')).forEach(function (x) {
          x.classList.toggle('on', Number(x.dataset.n) === dailyNew);
        });
        U.sfx.tap();
      });
    });
    document.getElementById('ob-start').addEventListener('click', function () {
      if (!selected.size) { U.toast('至少选一个学段哦', 'bad'); return; }
      D.setSelectedLevels(Array.from(selected));
      D.setDailyNew(dailyNew);
      S.onboarded = true;
      D.save();
      U.sfx.win();
      U.confetti(document.getElementById('screen'));
      App.showTab('home');
    });
  };

  /* ---------------- 初始化 ---------------- */
  function showBankError() {
    topbarEl().classList.add('hidden');
    tabbarEl().classList.add('hidden');
    screenEl().classList.remove('mode');
    screenEl().innerHTML =
      '<div class="onboard">' +
        '<div class="ob-art">' + U.seal({ fur: '#FFF7E8', ring: '#FFC857', band: '#EF7B63' }, 'ob-single') + '</div>' +
        '<h1>词库还没装好</h1>' +
        '<div class="ob-sub">没有读到 window.WORD_BANK。请确认 <code>data/wordbank.js</code> 与 index.html 在同一目录，并且文件内容以 <code>window.WORD_BANK =</code> 开头。</div>' +
        '<button class="btn primary block" onclick="location.reload()">重新加载</button>' +
      '</div>';
  }

  App.init = function () {
    App.applyMotionSetting();
    App.applySoundSetting();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) App.pauseForBackground();
      else App.resumeFromBackground();
    });
    window.addEventListener('pagehide', function () { App.pauseForBackground(); });
    window.addEventListener('pageshow', function () {
      if (!document.hidden) App.resumeFromBackground();
    });
    const overlay = document.getElementById('overlay');
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay && overlay.dataset.dismissible !== '0') U.closeOverlay();
    });
    if (!window.WORDPALS_SINGLE_FILE && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      try {
        navigator.serviceWorker.register('sw.js').catch(function (e) {
          console.warn('[WordPals] Service Worker 注册失败', e);
        });
      } catch (e2) { /* ignore */ }
    }
    if (!D.hasBank || !D.levels.some(function (l) { return l.count > 0; })) {
      showBankError();
      return;
    }
    if (!S.onboarded) {
      App.showOnboarding();
    } else {
      App.showTab('home');
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    try { App.init(); } catch (e) {
      console.error(e);
      const sc = document.getElementById('screen');
      if (sc) sc.innerHTML = '<div class="empty"><span class="big">' + U.icon('seal', 'empty-ic') + '</span>启动出错了：' + U.esc(e && e.message) + '</div>';
    }
  });

  // 供 Android 壳层的返回键调用：返回 true 表示页面已处理
  window.WPBack = function () {
    try { return App.handleBack(); } catch (e) { console.error(e); return false; }
  };

  // 供 Android 壳层的 onPause / onResume 调用：与网页版 visibilitychange 共用同一套暂停逻辑
  window.WPAppPause = function () {
    try { App.pauseForBackground(); } catch (e) { console.error(e); }
  };
  window.WPAppResume = function () {
    try { App.resumeFromBackground(); } catch (e) { console.error(e); }
  };
})();
