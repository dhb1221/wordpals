/* 词汇豹豹 · 词库页 */
(function () {
  'use strict';
  const WP = (window.WP = window.WP || {});
  const U = WP.util;
  const D = WP.data;
  const W = (WP.wordbook = {});
  let query = '';
  let listEl = null;

  function statusHtml(entry) {
    const st = D.statusOf(entry);
    return '<span class="st ' + st + '">' + D.statusLabel(st) + '</span>';
  }

  function fmtDue(ts) {
    if (!ts) return '—';
    const diff = ts - Date.now();
    if (diff <= 0) return '现在';
    const min = Math.round(diff / 60000);
    if (min < 60) return min + ' 分钟后';
    const h = Math.round(min / 60);
    if (h < 24) return h + ' 小时后';
    return Math.round(h / 24) + ' 天后';
  }

  function levelNames(entry) {
    return entry.lv.map(function (id) { return D.levelName(id); }).join(' · ') || '未分级';
  }

  function formsText(forms) {
    if (!forms) return '';
    if (typeof forms === 'string') return forms;
    if (Array.isArray(forms)) return forms.join('；');
    if (typeof forms === 'object') {
      return Object.keys(forms).map(function (k) { return k + ': ' + forms[k]; }).join('；');
    }
    return '';
  }

  function exText(ex) {
    if (!ex) return '';
    if (typeof ex === 'string') return ex;
    if (Array.isArray(ex)) {
      return ex.map(function (x) {
        if (typeof x === 'string') return x;
        if (x && typeof x === 'object') return [x.en || x.e || x.s || '', x.zh || x.cn || x.t || ''].filter(Boolean).join('\n');
        return String(x);
      }).join('\n\n');
    }
    if (typeof ex === 'object') {
      return [ex.en || ex.e || ex.sentence || '', ex.zh || ex.cn || ex.translation || ''].filter(Boolean).join('\n');
    }
    return String(ex);
  }

  W.openWord = function (entry) {
    if (!entry) return;
    const st = D.getWordState(entry);
    const status = D.statusOf(entry);
    let stateLine = '还没学过，去词味小馆翻翻词卡吧';
    if (st) {
      stateLine = '熟悉度 ' + st.lv + '/5 · 答对 ' + (st.right || 0) + ' 次 · 答错 ' + (st.wrong || 0) + ' 次';
      stateLine += status === 'mastered' ? ' · 已掌握 🎉' : ' · 下次复习：' + fmtDue(st.due);
    }
    const def = entry.d ? String(entry.d).replace(/\n/g, '<br>') : '';
    const forms = formsText(entry.forms);
    const ex = exText(entry.ex);
    const html =
      '<div class="word-pop">' +
        '<div class="w-head">' +
          '<div><div class="w-big">' + U.esc(entry.w) + '</div>' +
          (entry.p ? '<div class="p-big">' + U.esc(entry.p) + '</div>' : '') + '</div>' +
          '<button class="speak-btn" id="wp-speak" aria-label="朗读">' + U.icon('speaker') + '</button>' +
        '</div>' +
        '<div class="chips">' +
          entry.lv.map(function (id) { return '<span class="tag">' + U.esc(D.levelName(id)) + '</span>'; }).join('') +
          '<span class="st ' + status + '">' + D.statusLabel(status) + '</span>' +
        '</div>' +
        '<div class="meaning">' + U.esc(U.longMeaning(entry.t)) + '</div>' +
        (def ? '<div class="extra"><b>英文释义</b><br>' + U.esc(def) + '</div>' : '') +
        (forms ? '<div class="extra"><b>词形变化</b><br>' + U.esc(forms) + '</div>' : '') +
        (ex ? '<div class="extra"><b>例句</b><br>' + U.esc(ex) + '</div>' : '') +
        '<div class="extra small muted" style="margin-top:12px">' + U.esc(stateLine) + '</div>' +
        '<div class="sheet-actions">' +
          '<button class="btn ghost" id="wp-close">关闭</button>' +
          '<button class="btn primary" id="wp-play">听发音</button>' +
        '</div>' +
      '</div>';
    U.overlay(html, { center: true, dismissible: true });
    const speak = function () {
      U.speakTap(entry.w);
    };
    document.getElementById('wp-close').addEventListener('click', U.closeOverlay);
    document.getElementById('wp-speak').addEventListener('click', speak);
    document.getElementById('wp-play').addEventListener('click', speak);
  };

  function listHtml() {
    const q = query.trim().toLowerCase();
    let results;
    let total;
    if (q) {
      results = [];
      for (let i = 0; i < D.allWords.length; i++) {
        const e = D.allWords[i];
        if (e.k === q || e.k.startsWith(q) || e.k.includes(q) || e.t.toLowerCase().includes(q)) results.push(e);
      }
      results.sort(function (a, b) {
        const ra = a.k === q ? 0 : (a.k.startsWith(q) ? 1 : 2);
        const rb = b.k === q ? 0 : (b.k.startsWith(q) ? 1 : 2);
        return ra - rb || (a.fr || 1e9) - (b.fr || 1e9) || a.k.localeCompare(b.k);
      });
      total = results.length;
    } else {
      const pool = D.getPool().pool.slice().sort(function (a, b) {
        return (a.fr || 1e9) - (b.fr || 1e9) || a.k.localeCompare(b.k);
      });
      results = pool;
      total = results.length;
    }
    const shown = results.slice(0, 80);
    if (!shown.length) {
      return '<div class="empty">' + U.icon('search', 'empty-ic') + '没有找到这个单词，换一个关键词试试。</div>';
    }
    let html = shown.map(function (e) {
      return '<div class="word-row" data-w="' + U.esc(e.w) + '">' +
        '<div class="w-main">' +
          '<div><span class="w">' + U.esc(e.w) + '</span>' + (e.p ? '<span class="p">' + U.esc(e.p) + '</span>' : '') + '</div>' +
          '<div class="t">' + U.esc(U.shortMeaning(e.t, 60)) + '</div>' +
        '</div>' + statusHtml(e) + '</div>';
    }).join('');
    if (total > shown.length) {
      html += '<div class="small muted center" style="padding:14px 0">共 ' + total + ' 个结果，当前只显示前 ' + shown.length + ' 个，输入关键词可以缩小范围。</div>';
    }
    return html;
  }

  function refreshList() {
    if (!listEl) return;
    const q = query.trim();
    listEl.innerHTML = listHtml();
    const count = document.getElementById('wb-count');
    if (count) {
      count.textContent = q ? ('“' + q + '” 的搜索结果') : '目标学段词库 · 出词随机，浏览按常用度排列';
    }
  }

  W.render = function () {
    if (WP.app) { WP.app.exitMode(); WP.app.renderDefaultTopbar(); WP.app.refreshTabs('wordbook'); }
    const screen = document.getElementById('screen');
    const sel = new Set(D.getSelectedLevels());
    const levels = D.levels.filter(function (l) { return l.count > 0; });
    // 统计各学段已学
    const seenByLevel = {};
    Object.keys(D.state.words).forEach(function (k) {
      const e = D.getEntry(k);
      if (!e) return;
      e.lv.forEach(function (id) { seenByLevel[id] = (seenByLevel[id] || 0) + 1; });
    });
    const html =
      '<div class="tab-screen">' +
        '<div class="section-title" style="margin-top:12px"><h2>词库与学段</h2><span class="small muted">已选 ' + sel.size + ' 个</span></div>' +
        '<div class="small muted" style="line-height:1.7;margin:0 2px 10px">词库共 ' + U.formatNumber(D.totalCount) + ' 个词条，其中 ' + U.formatNumber(D.gameCount) + ' 个会进入词味小馆与海豹弹弹乐。出词会从已选学段里随机抽取，不按难易排队；学习进度不会丢。</div>' +
        '<div class="level-grid" id="wb-levels">' +
          levels.map(function (l) {
            const on = sel.has(l.id);
            return '<button class="level-chip ' + (on ? 'on' : '') + '" data-id="' + U.esc(l.id) + '">' +
              '<div class="lv-name"><span>' + U.esc(l.name) + '</span>' + (on ? '<span class="lv-check">✓</span>' : '') + '</div>' +
              '<div class="lv-count">' + U.formatNumber(l.count) + ' 词 · 已学 ' + U.formatNumber(seenByLevel[l.id] || 0) + '</div>' +
            '</button>';
          }).join('') +
        '</div>' +
        '<div class="search-box">' +
          '<span>' + U.icon('search') + '</span><input id="wb-search" type="search" inputmode="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="搜索单词或中文释义…" value="' + U.esc(query) + '">' +
        '</div>' +
        '<div class="section-title"><h2 id="wb-count"></h2><span class="small muted">点词查看词卡</span></div>' +
        '<div class="card" id="wb-list" style="padding:6px 14px"></div>' +
      '</div>';
    screen.innerHTML = html;
    screen.scrollTop = 0;
    listEl = document.getElementById('wb-list');
    refreshList();

    const listNode = document.getElementById('wb-list');
    listNode.addEventListener('click', function (e) {
      const row = e.target.closest('.word-row');
      if (!row) return;
      const entry = D.getEntry(row.dataset.w);
      if (entry) { U.sfx.tap(); W.openWord(entry); }
    });
    Array.from(document.querySelectorAll('#wb-levels .level-chip')).forEach(function (chip) {
      chip.addEventListener('click', function () {
        const id = chip.dataset.id;
        const next = new Set(D.getSelectedLevels());
        if (next.has(id)) {
          if (next.size <= 1) { U.toast('至少保留一个学段', 'bad'); return; }
          next.delete(id);
        } else {
          next.add(id);
        }
        D.setSelectedLevels(Array.from(next));
        U.sfx.tap();
        W.render();
      });
    });
    const search = document.getElementById('wb-search');
    search.addEventListener('input', U.debounce(function () {
      query = search.value;
      refreshList();
    }, 150));
  };

  // 保持搜索框输入值（部分 WebView 搜索框会实时触发 render）
  W.computeCounts = function () {
    const c = {};
    Object.keys(D.state.words).forEach(function (k) { c[k] = D.state.words[k]; });
    return c;
  };
})();
