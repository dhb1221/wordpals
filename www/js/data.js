/* 词汇豹豹 · 词库、记忆状态与队列 */
(function () {
  'use strict';
  const WP = (window.WP = window.WP || {});
  const U = WP.util;
  const D = (WP.data = {});

  const STORE_KEY = 'wordpals_state_v1';
  const LEVEL_NAMES = {
    primary: '小学', zk: '初中', gk: '高中', cet4: '四级', cet6: '六级',
    ky: '考研', toefl: '托福', ielts: '雅思', gre: 'GRE'
  };
  const LEVEL_ORDER = ['primary', 'zk', 'gk', 'cet4', 'cet6', 'ky', 'toefl', 'ielts', 'gre'];
  const LEVEL_ALIASES = {
    elementary: 'primary', xx: 'primary', junior: 'zk', zk: 'zk', middle: 'zk',
    senior: 'gk', gk: 'gk', cet: 'cet4', cet4: 'cet4', cet6: 'cet6',
    kaoyan: 'ky', ky: 'ky', graduate: 'ky', toefl: 'toefl', ielts: 'ielts', gre: 'gre'
  };

  function normLevel(x) {
    if (x == null) return '';
    let s = String(x).trim().toLowerCase();
    if (!s) return '';
    if (LEVEL_ALIASES[s]) return LEVEL_ALIASES[s];
    return s;
  }
  function toLevels(v) {
    if (!v) return [];
    if (typeof v === 'string') {
      return Array.from(new Set(v.split(/[\s,|/;]+/).map(normLevel).filter(Boolean)));
    }
    if (Array.isArray(v)) {
      return Array.from(new Set(v.map(normLevel).filter(Boolean)));
    }
    return [];
  }
  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function stripHtml(s) {
    return String(s == null ? '' : s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/\r/g, '').trim();
  }

  /* ---------------- 读取 window.WORD_BANK ---------------- */
  const rawBank = window.WORD_BANK || {};
  const rawWords = rawBank.words || [];
  let items = [];
  if (Array.isArray(rawWords)) {
    items = rawWords.map(function (it, i) {
      if (it && typeof it === 'object') return it;
      if (typeof it === 'string') return { w: it };
      return null;
    }).filter(Boolean);
  } else if (rawWords && typeof rawWords === 'object') {
    items = Object.keys(rawWords).map(function (k) {
      const v = rawWords[k];
      if (v && typeof v === 'object') {
        if (v.w && String(v.w).toLowerCase() !== k.toLowerCase()) {
          return Object.assign({ w: k }, v);
        }
        return v;
      }
      return { w: k, t: typeof v === 'string' ? v : '' };
    });
  }

  const byKey = new Map();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    let w = String(it.w != null ? it.w : (it.word != null ? it.word : (it[0] != null ? it[0] : ''))).trim();
    if (!w) continue;
    const key = w.toLowerCase();
    let t = it.t != null ? it.t : (it.translation != null ? it.translation : (it.meaning != null ? it.meaning : (it.zh != null ? it.zh : (it[1] != null ? it[1] : ''))));
    t = stripHtml(t);
    if (!t) continue;
    const p = String(it.p != null ? it.p : (it.phonetic != null ? it.phonetic : (it.phon != null ? it.phon : (it[2] != null ? it[2] : '')))).trim();
    const d = stripHtml(it.d != null ? it.d : (it.definition != null ? it.definition : ''));
    const lv = toLevels(it.lv != null ? it.lv : (it.levels != null ? it.levels : (it.tag != null ? it.tag : it.tags)));
    const fr = num(it.fr != null ? it.fr : (it.frq != null ? it.frq : (it.frequency != null ? it.frequency : it.freq)));
    const ex = it.ex != null ? it.ex : (it.example != null ? it.example : (it.examples != null ? it.examples : ''));
    let st = it.st != null ? it.st : (it.status != null ? it.status : null);
    let forms = it.forms != null ? it.forms : (it.exchange != null ? it.exchange : (it.inflections != null ? it.inflections : ''));
    const entry = {
      w: w, k: key, p: p, t: t, d: d, lv: lv, fr: fr, ex: ex,
      col: num(it.collins != null ? it.collins : it.col),
      ox: !!(it.oxford != null ? it.oxford : it.ox),
      forms: forms, st: st
    };
    const old = byKey.get(key);
    if (!old) {
      byKey.set(key, entry);
    } else {
      old.lv = Array.from(new Set(old.lv.concat(entry.lv)));
      if (!old.p && entry.p) old.p = entry.p;
      if (entry.t.length > old.t.length) old.t = entry.t;
      if (entry.d.length > old.d.length) old.d = entry.d;
      if (!old.ex && entry.ex) old.ex = entry.ex;
      if (entry.fr && (!old.fr || entry.fr < old.fr)) old.fr = entry.fr;
      if (entry.col > old.col) old.col = entry.col;
      if (entry.ox) old.ox = true;
      if (!old.forms && entry.forms) old.forms = entry.forms;
    }
  }

  /* ---------------- 等级元数据 ---------------- */
  function declaredLevels(raw) {
    let out = [];
    const lv = raw.levels;
    if (Array.isArray(lv)) {
      lv.forEach(function (x) {
        if (typeof x === 'string') {
          const id = normLevel(x);
          if (id) out.push({ id: id, name: LEVEL_NAMES[id] || x });
        } else if (x && typeof x === 'object') {
          const id = normLevel(x.id != null ? x.id : (x.key != null ? x.key : x.lv));
          if (!id) return;
          out.push({
            id: id,
            name: String(x.name != null ? x.name : (x.label != null ? x.label : (x.zh != null ? x.zh : (LEVEL_NAMES[id] || id)))),
            desc: x.desc != null ? x.desc : (x.description != null ? x.description : '')
          });
        }
      });
    } else if (lv && typeof lv === 'object') {
      Object.keys(lv).forEach(function (k) {
        const id = normLevel(k);
        const v = lv[k];
        if (typeof v === 'string') out.push({ id: id, name: v });
        else if (v && typeof v === 'object') out.push({ id: id, name: v.name || LEVEL_NAMES[id] || id, desc: v.desc || '' });
      });
    }
    return out;
  }
  const levelMap = new Map();
  declaredLevels(rawBank).forEach(function (l) {
    if (!levelMap.has(l.id)) levelMap.set(l.id, l);
  });
  // 补上词条中出现但未声明的等级
  byKey.forEach(function (e) {
    e.lv.forEach(function (id) {
      if (!levelMap.has(id)) levelMap.set(id, { id: id, name: LEVEL_NAMES[id] || id, desc: '' });
    });
  });
  const levels = Array.from(levelMap.values()).filter(function (l) {
    // 若声明了等级却没有词，也保留（UI 显示 0）但排除空名字的脏数据
    return !!l.id;
  });
  levels.sort(function (a, b) {
    let ia = LEVEL_ORDER.indexOf(a.id), ib = LEVEL_ORDER.indexOf(b.id);
    if (ia < 0) ia = 999;
    if (ib < 0) ib = 999;
    return ia - ib || a.name.localeCompare(b.name, 'zh');
  });
  levels.forEach(function (l) { l.count = 0; });

  const byLevel = new Map();
  levels.forEach(function (l) { byLevel.set(l.id, []); });

  let gameCount = 0;
  byKey.forEach(function (e) {
    e.lv.forEach(function (id) {
      if (!byLevel.has(id)) byLevel.set(id, []);
      byLevel.get(id).push(e);
      if (levelMap.has(id)) levelMap.get(id).count++;
    });
    if (isGameWord(e)) gameCount++;
  });
  byLevel.forEach(function (arr) {
    arr.sort(function (a, b) {
      return (a.fr || 1e9) - (b.fr || 1e9) || a.k.localeCompare(b.k);
    });
  });

  function isGameWord(e) {
    if (!e || !e.t) return false;
    if (!/[\u4e00-\u9fff]/.test(e.t)) return false;
    if (!/^[a-z][a-z'-]*$/.test(e.w)) return false;
    if (e.w.length < 2 || e.w.length > 18) return false;
    if (/人名|地名|姓氏|商标|缩写|品牌|化学|药名|植物名|动物名/.test(e.t)) return false;
    return true;
  }

  D.levels = levels;
  D.byKey = byKey;
  D.byLevel = byLevel;
  D.allWords = Array.from(byKey.values());
  D.gameCount = gameCount;
  D.totalCount = byKey.size;
  D.isGameWord = isGameWord;
  D.hasBank = byKey.size > 0;

  D.getEntry = function (wordOrKey) {
    if (!wordOrKey) return null;
    return byKey.get(String(wordOrKey).toLowerCase()) || null;
  };
  D.levelName = function (id) {
    const l = levelMap.get(id);
    return l ? l.name : id;
  };
  D.levelOrder = function (id) {
    const i = LEVEL_ORDER.indexOf(id);
    return i < 0 ? 999 : i;
  };

  /* ---------------- 本地状态 ---------------- */
  function freshState() {
    return {
      v: 1,
      onboarded: false,
      profile: { levels: [], dailyNew: 10 },
      words: {},
      daily: { date: U.todayKey(), newLearned: 0, answered: 0, correct: 0, shifts: 0, battles: 0 },
      coins: 0,
      hints: 3,
      hintDate: U.todayKey(),
      kitchen: { unlocked: 1, upgrades: { patience: 0, speed: 0, bonus: 0 }, clears: {}, served: 0 },
      seals: { wins: 0, battles: 0, coins: 0, best: 0 },
      settings: { reduceMotion: false, sound: true },
      streak: { last: '', days: 0 },
      created: Date.now()
    };
  }
  let state = freshState();
  try {
    const rawState = localStorage.getItem(STORE_KEY);
    if (rawState) {
      const saved = JSON.parse(rawState);
      if (saved && typeof saved === 'object') {
        const base = freshState();
        state = Object.assign(base, saved);
        state.profile = Object.assign(base.profile, saved.profile || {});
        state.words = saved.words && typeof saved.words === 'object' ? saved.words : {};
        state.daily = Object.assign(base.daily, saved.daily || {});
        state.kitchen = Object.assign(base.kitchen, saved.kitchen || {});
        state.kitchen.upgrades = Object.assign({ patience: 0, speed: 0, bonus: 0 }, (saved.kitchen && saved.kitchen.upgrades) || {});
        state.kitchen.clears = (saved.kitchen && saved.kitchen.clears) || {};
        state.seals = Object.assign(base.seals, saved.seals || {});
        state.settings = Object.assign({ reduceMotion: false, sound: true }, saved.settings || {});
        state.streak = Object.assign(base.streak, saved.streak || {});
      }
    }
  } catch (e) { /* storage unavailable: memory only */ }

  D.state = state;

  D.save = function () {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
  };

  D.ensureDaily = function () {
    const today = U.todayKey();
    let changed = false;
    if (!state.daily || state.daily.date !== today) {
      state.daily = { date: today, newLearned: 0, answered: 0, correct: 0, shifts: 0, battles: 0 };
      changed = true;
    }
    if (!Number.isFinite(state.hints)) { state.hints = HINT_DAILY; changed = true; }
    if (state.hintDate !== today) {
      // 每天补充到 3 张，但连对奖励多出来的可以留到 5 张
      state.hints = Math.min(HINT_MAX, Math.max(HINT_DAILY, state.hints || 0));
      state.hintDate = today;
      changed = true;
    }
    if (changed) D.save();
    return state.daily;
  };

  D.resetAll = function () {
    // 原地重置，保持 D.state 及各页面缓存的 S 引用同一个对象
    const fresh = freshState();
    Object.keys(state).forEach(function (k) { delete state[k]; });
    Object.assign(state, fresh);
    D.save();
  };

  /* ---------------- 提示卡 ---------------- */
  const HINT_DAILY = 3;
  const HINT_MAX = 5;
  D.HINT_DAILY = HINT_DAILY;
  D.HINT_MAX = HINT_MAX;
  D.hintCount = function () {
    D.ensureDaily();
    return Math.max(0, Math.min(HINT_MAX, state.hints || 0));
  };
  D.spendHint = function () {
    D.ensureDaily();
    if ((state.hints || 0) <= 0) return false;
    state.hints -= 1;
    D.save();
    return true;
  };
  D.addHints = function (n) {
    D.ensureDaily();
    const before = state.hints || 0;
    state.hints = Math.max(0, Math.min(HINT_MAX, before + (n == null ? 1 : n)));
    if (state.hints !== before) D.save();
    return state.hints - before;
  };

  /* ---------------- 学段选择 ---------------- */
  D.getSelectedLevels = function () {
    const avail = new Set(levels.map(function (l) { return l.id; }));
    let sel = (state.profile.levels || []).filter(function (id) { return avail.has(id); });
    if (!sel.length) {
      const prefs = ['gk', 'cet4', 'zk'];
      for (let i = 0; i < prefs.length; i++) {
        if (avail.has(prefs[i])) { sel = [prefs[i]]; break; }
      }
      if (!sel.length && levels.length) sel = [levels[0].id];
    }
    return sel;
  };
  D.setSelectedLevels = function (ids) {
    const avail = new Set(levels.map(function (l) { return l.id; }));
    state.profile.levels = Array.from(new Set((ids || []).map(normLevel).filter(function (id) { return avail.has(id); })));
    D.save();
  };
  D.setDailyNew = function (n) {
    n = Math.max(2, Math.min(30, Number(n) || 10));
    state.profile.dailyNew = n;
    D.save();
  };
  D.selectedKey = function () { return D.getSelectedLevels().slice().sort().join('|') || 'all'; };

  let poolCache = { key: '', pool: [], playable: [] };
  D.getPool = function () {
    const sel = D.getSelectedLevels();
    const selKey = sel.slice().sort().join('|');
    if (poolCache.key === selKey) return poolCache;
    const seen = new Set();
    const pool = [];
    const playable = [];
    sel.forEach(function (id) {
      const arr = byLevel.get(id) || [];
      for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        if (seen.has(e.k)) continue;
        seen.add(e.k);
        pool.push(e);
        if (isGameWord(e)) playable.push(e);
      }
    });
    playable.sort(function (a, b) {
      return (a.fr || 1e9) - (b.fr || 1e9) || a.k.localeCompare(b.k);
    });
    poolCache = { key: selKey, pool: pool, playable: playable };
    return poolCache;
  };
  D.getPlayablePool = function () { return D.getPool().playable; };

  function playableFilter(pool, limit) {
    const out = [];
    for (let i = 0; i < pool.length; i++) {
      if (isGameWord(pool[i])) {
        out.push(pool[i]);
        if (limit && out.length >= limit) break;
      }
    }
    return out;
  }

  /* ---------------- 单词状态 / SRS ---------------- */
  // lv: 0 刚认识, 1 熟悉, 2 熟练, 3 巩固, 4 已掌握, 5 长期掌握
  const INTERVALS = [0, 4 * 3600 * 1000, 1 * 86400 * 1000, 3 * 86400 * 1000, 7 * 86400 * 1000, 15 * 86400 * 1000];

  D.getWordState = function (wordOrEntry) {
    const key = typeof wordOrEntry === 'string' ? wordOrEntry.toLowerCase() : wordOrEntry.k;
    return state.words[key] || null;
  };
  D.statusOf = function (entry) {
    const st = state.words[entry.k];
    if (!st) return 'new';
    if (st.lv >= 4) return 'mastered';
    return 'learning';
  };
  D.statusLabel = function (s) {
    return s === 'mastered' ? '已掌握' : (s === 'learning' ? '熟悉中' : '生词');
  };

  D.introWord = function (entry) {
    if (!entry) return null;
    D.ensureDaily();
    let st = state.words[entry.k];
    if (!st) {
      st = state.words[entry.k] = {
        lv: 0, due: Date.now(), right: 0, wrong: 0, intro: true,
        introAt: Date.now(), last: 0
      };
      state.daily.newLearned++;
      D.save();
    } else if (st.intro == null) {
      st.intro = true;
    }
    return st;
  };

  function updateStreak() {
    const today = U.todayKey();
    if (state.streak.last === today) return;
    state.streak.days = state.streak.last === U.yesterdayKey() ? (state.streak.days || 0) + 1 : 1;
    state.streak.last = today;
  }

  D.answerWord = function (entry, correct, mode) {
    if (!entry) return null;
    D.ensureDaily();
    const key = entry.k;
    let st = state.words[key];
    if (!st) {
      // 未经过词卡直接答题：按生词记录，但不计入今日新词
      st = state.words[key] = { lv: 0, due: Date.now(), right: 0, wrong: 0, intro: false, introAt: 0, last: 0 };
    }
    const now = Date.now();
    const d = state.daily;
    d.answered++;
    if (correct) {
      d.correct++;
      st.right++;
      st.lv = Math.min(5, (st.lv || 0) + 1);
      st.due = now + INTERVALS[st.lv];
    } else {
      st.wrong++;
      st.lv = Math.max(0, (st.lv || 0) - 1);
      st.due = now + 3 * 60 * 1000;
      st.wrongAt = now;
    }
    st.last = now;
    st.lastMode = mode || '';
    updateStreak();
    D.save();
    return st;
  };

  D.dueCount = function () {
    const now = Date.now();
    let n = 0;
    Object.keys(state.words).forEach(function (k) {
      const st = state.words[k];
      if (st && st.due <= now) n++;
    });
    return n;
  };
  D.seenCount = function () { return Object.keys(state.words).length; };
  D.masteredCount = function () {
    let n = 0;
    Object.keys(state.words).forEach(function (k) { if (state.words[k].lv >= 4) n++; });
    return n;
  };
  D.overallAccuracy = function () {
    let r = 0, wr = 0;
    Object.keys(state.words).forEach(function (k) {
      const st = state.words[k];
      r += st.right || 0;
      wr += st.wrong || 0;
    });
    return r + wr > 0 ? Math.round(r * 100 / (r + wr)) : 0;
  };

  /** 今日要学的新词：在已选学段的未学词里随机抽取，不按难易顺序出词 */
  D.pickNewWords = function (limit) {
    D.ensureDaily();
    const pool = D.getPool().playable;
    const candidates = [];
    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      if (!state.words[e.k]) candidates.push(e);
    }
    return U.shuffle(candidates).slice(0, Math.max(0, Number(limit) || 0));
  };
  D.dailyNewRemaining = function () {
    D.ensureDaily();
    return Math.max(0, (state.profile.dailyNew || 10) - (state.daily.newLearned || 0));
  };

  /** 到期的复习词：每次随机抽取，不再按到期时间排队出题 */
  D.getDueEntries = function (limit) {
    const now = Date.now();
    const arr = [];
    Object.keys(state.words).forEach(function (k) {
      const st = state.words[k];
      if (st && st.due <= now) {
        const e = byKey.get(k);
        if (e) arr.push({ e: e, st: st });
      }
    });
    return U.shuffle(arr).slice(0, limit || 999).map(function (x) { return x.e; });
  };

  /** 用于弹射复习：随机抽取已见词，到期词优先出现，但内部顺序随机 */
  D.getSeenQueue = function (limit) {
    const now = Date.now();
    const due = [];
    const later = [];
    Object.keys(state.words).forEach(function (k) {
      const st = state.words[k];
      const e = byKey.get(k);
      if (st && e) (st.due <= now ? due : later).push(e);
    });
    return U.shuffle(due).concat(U.shuffle(later)).slice(0, limit || 999);
  };

  /** 厨房计划：本局新词 + 到期复习 + 补一些已见词 */
  D.buildKitchenPlan = function (newEntries, dueLimit) {
    const plan = [];
    const seen = new Set();
    (newEntries || []).forEach(function (e) {
      if (e && !seen.has(e.k)) { seen.add(e.k); plan.push(e); }
    });
    D.getDueEntries(dueLimit || 12).forEach(function (e) {
      if (!seen.has(e.k)) { seen.add(e.k); plan.push(e); }
    });
    if (plan.length < 6) {
      D.getSeenQueue(20).forEach(function (e) {
        if (!seen.has(e.k)) { seen.add(e.k); plan.push(e); }
      });
    }
    return U.shuffle(plan);
  };

  function normMeaning(t) {
    return String(t || '')
      .replace(/\b(n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int|interj|aux|abbr)\.\s*/gi, '')
      .replace(/[，。；;,.!！?？:：\s]/g, '')
      .replace(/[a-zA-Z()\[\]{}]/g, '')
      .slice(0, 24);
  }
  D.normMeaning = normMeaning;

  /** 为选词/听力题挑干扰项，优先同学段、长度相近 */
  D.getDistractors = function (target, count, excludeKeys) {
    if (!target) return [];
    const exclude = new Set(excludeKeys || []);
    exclude.add(target.k);
    const tm = normMeaning(target.t);
    const targetLen = target.w.length;
    const preferred = [];
    const fallback = [];
    const pools = [D.getPool().playable, D.allWords.filter(isGameWord)];
    for (let pi = 0; pi < pools.length; pi++) {
      const pool = pools[pi];
      for (let i = 0; i < pool.length; i++) {
        const e = pool[i];
        if (exclude.has(e.k)) continue;
        if (!isGameWord(e)) continue;
        if (normMeaning(e.t) === tm) continue;
        if (pi === 0 && Math.abs(e.w.length - targetLen) <= 4) preferred.push(e);
        else fallback.push(e);
      }
      if (preferred.length >= count) break;
    }
    // 随机取样，避免总是同几个干扰项
    const pickFrom = function (arr, needed) {
      const out = [];
      if (!arr.length || needed <= 0) return out;
      const used = new Set();
      let tries = 0;
      while (out.length < needed && tries < needed * 20) {
        tries++;
        const idx = U.rng(arr.length);
        const e = arr[idx];
        if (used.has(e.k) || exclude.has(e.k)) continue;
        used.add(e.k);
        out.push(e);
      }
      if (out.length < needed) {
        for (let i = 0; i < arr.length && out.length < needed; i++) {
          if (!used.has(arr[i].k) && !exclude.has(arr[i].k)) out.push(arr[i]);
        }
      }
      return out;
    };
    let out = pickFrom(preferred, count);
    if (out.length < count) out = out.concat(pickFrom(fallback, count - out.length));
    return out;
  };

  /** 今日概览 */
  D.summary = function () {
    D.ensureDaily();
    const d = state.daily;
    return {
      daily: d,
      newTarget: state.profile.dailyNew || 10,
      newRemaining: D.dailyNewRemaining(),
      due: D.dueCount(),
      seen: D.seenCount(),
      mastered: D.masteredCount(),
      hints: D.hintCount(),
      accuracy: D.overallAccuracy(),
      streak: state.streak.days || 0,
      selected: D.getSelectedLevels()
    };
  };

  /* ---------------- 启动时数据检查 ---------------- */
  if (!D.hasBank) {
    // 不阻塞其它工具；app.js 会展示明确提示
    console.warn('[WordPals] window.WORD_BANK 为空或格式异常，请检查 data/wordbank.js');
  }
})();
