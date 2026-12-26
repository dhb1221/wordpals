/* 声音开关、朗读跟随当前题、切后台暂停/恢复的验证。 */
const { chromium } = require('playwright-core');
const path = require('path');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765/index.html';
const CHROME = process.env.CHROME || '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome';

function check(cond, msg) {
  if (!cond) throw new Error('CHECK FAILED: ' + msg);
  console.log('  ok - ' + msg);
}

const HOOK = () => {
  window.__spoken = [];
  window.__speakCancel = 0;
  try {
    if (typeof window.SpeechSynthesisUtterance === 'undefined') {
      window.SpeechSynthesisUtterance = function (text) { this.text = text; };
    }
    const rec = (u) => { if (u && u.text) window.__spoken.push(String(u.text)); };
    if (window.speechSynthesis) {
      window.speechSynthesis.speak = function (u) { rec(u); };
      window.speechSynthesis.getVoices = function () { return []; };
      window.speechSynthesis.cancel = function () { window.__speakCancel += 1; };
    } else {
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: { speak: rec, getVoices: function () { return []; }, cancel: function () { window.__speakCancel += 1; }, pending: false, speaking: false },
      });
    }
  } catch (e) {}
};

function snap(page) {
  return page.evaluate(() => {
    const g = WP.kitchen.__game();
    if (!g) return null;
    return {
      paused: !!g.paused,
      hasTimer: !!g.timer,
      timeLeft: g.timeLeft,
      deadline: g.deadline,
      activeId: g.activeId,
      spoken: window.__spoken.length,
      orders: g.orders.map((o) => ({ id: o.id, type: o.type, patience: o.patienceMs, word: o.entry.w })),
    };
  });
}

function sameOrders(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || Math.abs(a[i].patience - b[i].patience) > 1.5) return false;
  }
  return true;
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  await context.addInitScript(HOOK);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.error('CONSOLE', m.text()); } });

  try {
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForSelector('#ob-start');
    await page.evaluate(() => {
      WP.data.setSelectedLevels(['primary']);
      WP.data.setDailyNew(10);
      WP.data.getPlayablePool().slice(0, 30).forEach((e) => WP.data.introWord(e));
      WP.data.state.onboarded = true;
      WP.data.state.kitchen.unlocked = 4;
      WP.data.state.settings.sound = true;
      WP.data.save();
      if (WP.app.applySoundSetting) WP.app.applySoundSetting();
      WP.app.showTab('home');
    });
    check(await page.evaluate(() => WP.util.canSpeak()), '测试环境朗读能力可用');
    check(await page.evaluate(() => typeof window.WPAppPause === 'function' && typeof window.WPAppResume === 'function'), '网页暴露后台暂停/恢复钩子（供安卓 WebView 调用）');

    // 强制第二章所有订单都为听音题，便于观察朗读跟随当前订单。
    await page.evaluate(() => {
      const orig = WP.util.rng;
      window.__origRng = orig;
      WP.util.rng = function (n) {
        let stack = '';
        try { stack = new Error().stack || ''; } catch (e) {}
        if (stack.indexOf('pickType') >= 0 && n >= 2) return 1;
        return orig.call(WP.util, n);
      };
    });

    await page.click('#go-kitchen');
    await page.waitForSelector('.kitchen-wrap');
    await page.click('.chapter-card[data-ch="2"]');
    await page.waitForSelector('#shift-chapter');
    await page.waitForFunction(() => {
      const g = WP.kitchen.__game();
      return g && g.orders.filter((o) => o.type === 'listen').length >= 2;
    }, null, { timeout: 5000 });
    await page.waitForFunction(() => window.__spoken.length >= 1, null, { timeout: 2000 });

    const first = await page.evaluate(() => {
      const g = WP.kitchen.__game();
      const active = g.orders.find((o) => o.id === g.activeId);
      return { spoken: window.__spoken.slice(), activeId: g.activeId, activeWord: active && active.entry.w, types: g.orders.map((o) => o.type) };
    });
    check(first.types.length >= 2 && first.types.every((t) => t === 'listen'), '第二章可进入听音题（强制题型）');
    check(first.spoken.length === 1 && first.spoken[0].toLowerCase() === String(first.activeWord).toLowerCase(), '开张时只朗读当前激活的听音题一次');

    const other = await page.evaluate(() => {
      const g = WP.kitchen.__game();
      const o = g.orders.find((x) => x.id !== g.activeId && x.type === 'listen');
      return o ? { id: o.id, word: o.entry.w } : null;
    });
    check(!!other, '存在第二个听音订单可切换');
    await page.click('#counter .order[data-order="' + other.id + '"]');
    await page.waitForFunction((w) => window.__spoken.length >= 2 && window.__spoken[window.__spoken.length - 1].toLowerCase() === String(w).toLowerCase(), other.word, { timeout: 2500 });
    const afterSwitch = await page.evaluate(() => ({ spoken: window.__spoken.slice() }));
    check(afterSwitch.spoken.length === 2, '切到另一张听音单时，只自动朗读新当前题');
    const quietAt = afterSwitch.spoken.length;
    await page.waitForTimeout(600);
    check((await page.evaluate(() => window.__spoken.length)) === quietAt, '切换后旧题的朗读排期已取消，不会串读或补读');

    // 再听一次：当前激活订单。
    const beforeActiveTap = await page.evaluate(() => window.__spoken.length);
    const currentWord = await page.evaluate(() => {
      const g = WP.kitchen.__game();
      const o = g.orders.find((x) => x.id === g.activeId);
      return o && o.entry.w;
    });
    await page.click('#counter .order.active .o-sound');
    await page.waitForFunction((n) => window.__spoken.length >= n + 1, beforeActiveTap, { timeout: 1500 });
    const afterActiveTap = await page.evaluate(() => window.__spoken.slice());
    check(afterActiveTap.length === beforeActiveTap + 1 && afterActiveTap[afterActiveTap.length - 1].toLowerCase() === String(currentWord).toLowerCase(), '点击当前题的“再听一次”立即朗读一次');
    await page.waitForTimeout(450);
    check((await page.evaluate(() => window.__spoken.length)) === beforeActiveTap + 1, '“再听一次”没有额外排期，不会读两遍');

    // 点另一张（未激活）听音单上的“再听一次”：激活 + 立即读一次，不能旧排期 + 手动一次双读。
    const secondOther = await page.evaluate(() => {
      const g = WP.kitchen.__game();
      const o = g.orders.find((x) => x.id !== g.activeId && x.type === 'listen');
      return o ? { id: o.id, word: o.entry.w } : null;
    });
    check(!!secondOther, '存在未激活的听音订单');
    const beforeOtherTap = await page.evaluate(() => window.__spoken.length);
    await page.click('#counter .order[data-order="' + secondOther.id + '"] .o-sound');
    await page.waitForFunction((w) => window.__spoken.length >= 2 && window.__spoken[window.__spoken.length - 1].toLowerCase() === String(w).toLowerCase(), secondOther.word, { timeout: 1500 });
    await page.waitForTimeout(450);
    const afterOtherTap = await page.evaluate(() => ({ spoken: window.__spoken.slice(), activeId: WP.kitchen.__game().activeId }));
    check(afterOtherTap.activeId === secondOther.id, '点未激活听音单的“再听一次”会切换当前题');
    check(afterOtherTap.spoken.length === beforeOtherTap + 1, '点未激活听音单的“再听一次”只朗读一次，不重复');

    // 后台暂停：模拟 visibilitychange 进入 hidden。
    const pausedSnap = await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      const g = WP.kitchen.__game();
      return {
        paused: !!g.paused, hasTimer: !!g.timer, timeLeft: g.timeLeft, deadline: g.deadline,
        activeId: g.activeId, spoken: window.__spoken.length,
        orders: g.orders.map((o) => ({ id: o.id, type: o.type, patience: o.patienceMs, word: o.entry.w })),
      };
    });
    check(pausedSnap.paused === true && pausedSnap.hasTimer === false, '切到后台时厨房暂停并停掉计时器');
    await page.waitForTimeout(1200);
    const duringSnap = await snap(page);
    check(duringSnap.paused === true && duringSnap.timeLeft === pausedSnap.timeLeft, '后台期间总倒计时不走');
    check(Math.abs(duringSnap.deadline - pausedSnap.deadline) < 1, '后台期间截止时间不流逝');
    check(sameOrders(duringSnap.orders, pausedSnap.orders), '后台期间顾客耐心不减少、不新增订单');
    check(duringSnap.spoken === pausedSnap.spoken, '后台期间不继续朗读');

    const activeWordBeforeResume = await page.evaluate(() => {
      const g = WP.kitchen.__game();
      const o = g.orders.find((x) => x.id === g.activeId);
      return o && o.entry.w;
    });
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(750);
    const resumedSnap = await snap(page);
    check(resumedSnap.paused === false && resumedSnap.hasTimer === true, '回到前台后厨房恢复计时');
    check(resumedSnap.timeLeft < pausedSnap.timeLeft - 250 && resumedSnap.timeLeft > pausedSnap.timeLeft - 2000, '恢复后倒计时继续，且没有补扣后台时间');
    const resumedOrder = resumedSnap.orders.find((o) => o.id === pausedSnap.activeId);
    const pausedOrder = pausedSnap.orders.find((o) => o.id === pausedSnap.activeId);
    check(!!resumedOrder && !!pausedOrder && pausedOrder.patience - resumedOrder.patience >= 250 && pausedOrder.patience - resumedOrder.patience < 1600, '恢复后顾客耐心继续减少，且后台时间未计入');
    const resumedSpeech = await page.evaluate(() => window.__spoken.slice());
    check(resumedSpeech.length === pausedSnap.spoken + 1 && resumedSpeech[resumedSpeech.length - 1].toLowerCase() === String(activeWordBeforeResume).toLowerCase(), '恢复前台后会重新朗读当前听音题，且只读一次');

    await page.click('#shift-back');
    await page.waitForSelector('.kitchen-wrap', { timeout: 5000 });
    await page.click('#k-back');
    await page.waitForSelector('#go-seals', { timeout: 5000 });

    // 我的：关声音，状态持久化。
    await page.click('#tabbar button[data-tab="me"]');
    await page.waitForSelector('#sound-toggle');
    check((await page.locator('#sound-toggle').getAttribute('aria-checked')) === 'true', '声音默认开启');
    await page.click('#sound-toggle');
    await page.waitForFunction(() => {
      const b = document.querySelector('#sound-toggle');
      return b && b.getAttribute('aria-checked') === 'false' && document.body.classList.contains('sound-off');
    });
    check(await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('wordpals_state_v1') || '{}');
      return WP.data.state.settings.sound === false && raw.settings && raw.settings.sound === false;
    }), '关闭声音后状态和 localStorage 都持久化');
    await page.screenshot({ path: path.join(__dirname, 'shots', '24-sound-off.png') });

    // 静音时单词卡点朗读：不发声，给出明确提示。
    await page.click('#tabbar button[data-tab="wordbook"]');
    await page.waitForSelector('#wb-search');
    await page.fill('#wb-search', 'apple');
    await page.waitForSelector('#wb-list .word-row[data-w="apple"]');
    await page.click('#wb-list .word-row[data-w="apple"]');
    await page.waitForSelector('.word-pop');
    const spokenBeforeMute = await page.evaluate(() => window.__spoken.length);
    await page.click('#wp-play');
    await page.waitForFunction(() => {
      const t = document.getElementById('toast');
      return t && !t.classList.contains('hidden') && /声音已关闭/.test(t.textContent);
    }, null, { timeout: 2000 });
    await page.waitForTimeout(250);
    check((await page.evaluate(() => window.__spoken.length)) === spokenBeforeMute, '静音时在单词卡点朗读不会发声');
    await page.click('#wp-close');
    await page.waitForFunction(() => !document.querySelector('.word-pop'));

    // 静音时厨房不生成听音题（即使随机数原本想选听音）。
    await page.click('#tabbar button[data-tab="home"]');
    await page.click('#go-kitchen');
    await page.waitForSelector('.kitchen-wrap');
    await page.click('.chapter-card[data-ch="2"]');
    await page.waitForSelector('#shift-chapter');
    await page.waitForFunction(() => {
      const g = WP.kitchen.__game();
      return g && g.orders.length >= 1;
    }, null, { timeout: 2500 });
    await page.waitForTimeout(650);
    const mutedTypes = await page.evaluate(() => WP.kitchen.__game().orders.map((o) => o.type));
    check(mutedTypes.length >= 1 && mutedTypes.every((t) => t !== 'listen'), '静音时第二章不会出听音题');
    await page.click('#shift-back');
    await page.waitForSelector('.kitchen-wrap', { timeout: 5000 });
    await page.click('#k-back');
    await page.waitForSelector('#go-seals', { timeout: 5000 });

    // 重新打开声音。
    await page.click('#tabbar button[data-tab="me"]');
    await page.waitForSelector('#sound-toggle');
    await page.click('#sound-toggle');
    await page.waitForFunction(() => {
      const b = document.querySelector('#sound-toggle');
      return b && b.getAttribute('aria-checked') === 'true' && !document.body.classList.contains('sound-off');
    });
    check(await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('wordpals_state_v1') || '{}');
      return WP.data.state.settings.sound === true && raw.settings && raw.settings.sound === true;
    }), '重新打开声音后状态持久化');
    check(errors.length === 0, '声音/暂停流程无 console/page error');
    console.log('SOUND PAUSE PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
