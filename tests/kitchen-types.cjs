/* 词味小馆：验证“听音选单词”和“拼写单”两种题型（强制题型以稳定覆盖）。 */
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
  try {
    if (typeof window.SpeechSynthesisUtterance === 'undefined') {
      window.SpeechSynthesisUtterance = function (text) { this.text = text; };
    }
    const rec = (u) => { if (u && u.text) window.__spoken.push(String(u.text)); };
    if (window.speechSynthesis) {
      window.speechSynthesis.speak = function (u) { rec(u); };
      window.speechSynthesis.getVoices = function () { return []; };
      window.speechSynthesis.cancel = function () {};
    } else {
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: { speak: rec, getVoices: function () { return []; }, cancel: function () {}, pending: false, speaking: false },
      });
    }
  } catch (e) {}
};

async function startShift(page, chapter, mode) {
  // 保证四话都开放、且当天新词已领完（不再弹新词卡）
  await page.evaluate(({ chapter, mode }) => {
    WP.data.state.kitchen.unlocked = 4;
    WP.data.save();
    WP.app.showTab('home');
    const orig = window.__origRng || WP.util.rng;
    window.__origRng = orig;
    WP.util.rng = function (n) {
      let stack = '';
      try { stack = new Error().stack || ''; } catch (e) {}
      if (stack.indexOf('pickType') >= 0) {
        if (mode === 'listen' && n >= 2) return 1;
        // n=3 是题型池，n=4 是“盖锅回想”替换判定；强制普通题型时让它不触发
        if (mode === 'choose' && n >= 2) return n === 4 ? 1 : 0;
        if (mode === 'spell' && n === 3) return 2;
        if (mode === 'spell' && n === 2) return 0;
      }
      return orig.call(WP.util, n);
    };
  }, { chapter, mode });
  await page.click('#go-kitchen');
  await page.waitForSelector('.kitchen-wrap');
  await page.click('.chapter-card[data-ch="' + chapter + '"]');
  await page.waitForSelector('#shift-chapter');
}

async function activeInfo(page) {
  return await page.evaluate(() => {
    const card = document.querySelector('#counter .order.active');
    if (!card) return null;
    const label = card.querySelector('.o-type');
    const promptEl = card.querySelector('.o-prompt');
    let prompt = '';
    if (promptEl) {
      const clone = promptEl.cloneNode(true);
      clone.querySelectorAll('.phon').forEach((x) => x.remove());
      prompt = clone.textContent.trim();
    }
    return {
      order: card.dataset.order,
      typeLabel: label ? label.textContent.trim() : '',
      prompt: prompt,
      opts: Array.from(document.querySelectorAll('#answer-area [data-pick]')).map((b) => ({
        key: b.dataset.pick, text: b.textContent.trim(), order: b.dataset.order,
      })),
      slots: document.querySelectorAll('#answer-area .spell-slots .slot').length,
      tiles: Array.from(document.querySelectorAll('#answer-area [data-tile]')).map((b) => ({
        idx: b.dataset.tile, ch: b.textContent.trim(), disabled: b.disabled,
      })),
    };
  });
}

async function waitAnswer(page) {
  await page.waitForFunction(() => {
    if (document.querySelector('.kitchen-result, .result-box')) return true;
    const card = document.querySelector('#counter .order.active');
    if (!card) return false;
    return document.querySelectorAll('#answer-area [data-pick]').length > 0 ||
      document.querySelectorAll('#answer-area [data-tile]').length > 0;
  }, null, { timeout: 8000 });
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
      WP.data.getPlayablePool().slice(0, 16).forEach((e) => WP.data.introWord(e));
      WP.data.state.onboarded = true;
      WP.data.state.kitchen.unlocked = 4;
      WP.data.save();
      WP.app.showTab('home');
    });
    check(await page.evaluate(() => WP.util.canSpeak()), '测试环境朗读能力可用');

    const seen = { listen: 0, spell: 0, choose: 0 };

    // 第二话：强制听音题
    target: for (const spec of [
      { chapter: 2, mode: 'listen', want: 'listen', shot: '17-kitchen-listen' },
      { chapter: 3, mode: 'spell', want: 'spell', shot: '18-kitchen-spell' },
      { chapter: 4, mode: 'choose', want: 'choose', shot: null },
    ]) {
      console.log('chapter', spec.chapter, 'mode', spec.mode);
      await startShift(page, spec.chapter, spec.mode);
      let solvedWant = false;
      let steps = 0;
      while (steps < 16 && !solvedWant) {
        await waitAnswer(page);
        if (await page.evaluate(() => !!document.querySelector('.kitchen-result, .result-box'))) break;
        const info = await activeInfo(page);
        if (!info) { await page.waitForTimeout(120); continue; }
        steps += 1;
        if (info.typeLabel.includes('听音')) {
          const soundSel = '#counter .order.active .o-sound';
          check(await page.locator(soundSel).count() === 1, '听音题有“再听一次”按钮');
          await page.locator(soundSel).click();
          await page.waitForTimeout(80);
          const spoken = await page.evaluate(() => window.__spoken.length ? window.__spoken[window.__spoken.length - 1] : '');
          const hit = info.opts.find((o) => o.text.toLowerCase() === spoken.toLowerCase());
          if (!hit) {
            console.log('spoken:', spoken, 'opts:', info.opts.map((o) => o.text));
            throw new Error('听音题的朗读词不在选项中');
          }
          if (spec.shot && seen.listen === 0) {
            await page.screenshot({ path: path.join(__dirname, 'shots', spec.shot + '.png') });
          }
          await page.click('#answer-area [data-pick="' + hit.key + '"]');
          seen.listen += 1;
          await page.waitForTimeout(160);
          check(!(await page.locator('#counter .order[data-order="' + info.order + '"]').count()), '答对听音题后订单完成');
          if (spec.want === 'listen') solvedWant = true;
        } else if (info.typeLabel.includes('拼写')) {
          if (!(info.slots > 0 && info.tiles.length > 0)) throw new Error('拼写题缺少字母格或字母');
          const target = await page.evaluate(({ prompt, slots, tiles }) => {
            const pool = WP.data.allWords;
            const counts = {};
            tiles.forEach((t) => { counts[t.ch] = (counts[t.ch] || 0) + 1; });
            const fits = (w) => {
              const left = Object.assign({}, counts);
              for (const ch of w.toLowerCase()) {
                if (!left[ch]) return false;
                left[ch] -= 1;
              }
              return Object.keys(left).every((k) => left[k] === 0);
            };
            const hit = pool.find((e) => e.w.length === slots && WP.util.shortMeaning(e.t, 28) === prompt && fits(e.w));
            return hit ? hit.w : null;
          }, { prompt: info.prompt, slots: info.slots, tiles: info.tiles });
          if (!target) {
            console.log('spell prompt:', info.prompt, 'slots', info.slots, 'tiles', info.tiles.map((t) => t.ch).join(''));
            throw new Error('无法由题目和字母格还原拼写单词');
          }
          console.log('  spell target', target, 'tiles', info.tiles.map((t) => t.ch).join(''));
          if (spec.shot && seen.spell === 0) {
            await page.screenshot({ path: path.join(__dirname, 'shots', spec.shot + '.png') });
          }
          for (const ch of target) {
            const idx = await page.evaluate((ch) => {
              const btn = Array.from(document.querySelectorAll('#answer-area [data-tile]')).find((b) => !b.disabled && b.textContent.trim() === ch);
              return btn ? btn.getAttribute('data-tile') : null;
            }, ch);
            if (idx == null) throw new Error('找不到字母 ' + ch);
            await page.click('#answer-area [data-tile="' + idx + '"]');
            await page.waitForTimeout(45);
          }
          await page.waitForTimeout(200);
          seen.spell += 1;
          check(!(await page.locator('#counter .order[data-order="' + info.order + '"]').count()), '拼对单词后订单完成');
          if (spec.want === 'spell') solvedWant = true;
        } else {
          const key = await page.evaluate(({ prompt, keys }) => {
            for (const k of keys) {
              const e = WP.data.getEntry(k);
              if (e && WP.util.shortMeaning(e.t, 36) === prompt) return k;
            }
            return null;
          }, { prompt: info.prompt, keys: info.opts.map((o) => o.key) });
          if (!key) throw new Error('看释义题找不到正确选项');
          if (spec.shot && seen.choose === 0) {
            await page.screenshot({ path: path.join(__dirname, 'shots', spec.shot + '-choose.png') });
          }
          await page.click('#answer-area [data-pick="' + key + '"]');
          seen.choose += 1;
          await page.waitForTimeout(160);
          if (spec.want === 'choose') solvedWant = true;
        }
      }
      if (!solvedWant) throw new Error('第 ' + spec.chapter + ' 话未覆盖目标题型 ' + spec.want);
      console.log('  covered', spec.want, 'counts so far', JSON.stringify(seen));
      await page.click('#shift-back');
      await page.waitForSelector('.kitchen-wrap', { timeout: 5000 });
    }

    check(seen.listen >= 1, '覆盖听音选单词');
    check(seen.spell >= 1, '覆盖拼写单');
    check(seen.choose >= 1, '覆盖看释义选单词');
    check(errors.length === 0, '词味小馆全题型无 console/page error');
    console.log('KITCHEN TYPES PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
