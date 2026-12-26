/* 1.1.0 新功能：奶油新名称、随机出词、提示卡（厨房与弹弹乐）、提示卡上限。 */
const path = require('path');
const { chromium } = require('playwright-core');

const BASE = process.env.BASE || 'http://127.0.0.1:8765/index.html';
const CHROME = process.env.CHROME ||
  '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome';
const SHOTS = path.join(__dirname, 'shots');
const OLD_NAMES = ['欢闹厨房', '豹豹碰碰', '豹豹碰碰大作战', '绒绒号', '贪饕', '刃叔', '甜品之神', '鲷鱼烧'];

function check(ok, label) {
  if (!ok) throw new Error('检查失败：' + label);
  console.log('  ✓ ' + label);
}

function assertNoOldNames(text, where) {
  OLD_NAMES.forEach((name) => {
    if (text.includes(name)) throw new Error(where + ' 仍出现旧名「' + name + '」');
  });
}

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.error('CONSOLE', m.text()); } });

  try {
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForSelector('#ob-start');
    await page.evaluate(() => {
      window.__spoken = [];
      if (window.speechSynthesis) {
        window.speechSynthesis.speak = function (u) { window.__spoken.push(String(u && u.text || '')); };
      }
    });

    await page.waitForTimeout(350);
    const obText = await page.locator('body').innerText();
    check(obText.includes('词味小馆') && obText.includes('海豹弹弹乐'), '引导页使用新玩法名称');
    assertNoOldNames(obText, '引导页');

    await page.evaluate(() => {
      WP.data.setSelectedLevels(['primary']);
      WP.data.setDailyNew(10);
      WP.data.state.onboarded = true;
      WP.data.save();
      WP.app.showTab('home');
    });
    await page.waitForSelector('.hero');
    const homeText = await page.locator('#screen').innerText();
    check(homeText.includes('词味小馆') && homeText.includes('海豹弹弹乐'), '首页使用新玩法名称');
    check(homeText.includes('同一份记忆'), '首页保留“记忆为主”的定位');
    assertNoOldNames(homeText, '首页');

    // 随机出词：不等于取池子最前面那几个，也不等于按词频从易到难排序的前几个
    const rand = await page.evaluate(() => {
      const D = WP.data;
      const ready = D.getPlayablePool().filter((e) => !D.state.words[e.k]);
      const first = ready.slice(0, 6).map((e) => e.w);
      const byFreq = ready.slice().sort((a, b) => (a.fr || 1e9) - (b.fr || 1e9)).slice(0, 6).map((e) => e.w);
      const picks = [];
      for (let i = 0; i < 4; i++) picks.push(D.pickNewWords(6).map((e) => e.w));
      return { readyCount: ready.length, first, byFreq, picks };
    });
    check(rand.readyCount > 100, '小学词池有足够未学词（' + rand.readyCount + '）');
    check(rand.picks.some((p) => p.join(',') !== rand.first.join(',')), '每日新词不是简单取词池前几个');
    check(rand.picks.some((p) => p.join(',') !== rand.byFreq.join(',')), '每日新词不是按词频从易到难排');
    check(new Set(rand.picks.map((p) => p.join(','))).size >= 2, '多次抽词结果会变化');

    // 每日补到 3 张
    const topup = await page.evaluate(() => {
      const D = WP.data;
      D.state.hints = 0;
      D.state.hintDate = '2000-01-01';
      D.ensureDaily();
      return { hints: D.hintCount(), hintDate: D.state.hintDate };
    });
    check(topup.hints === 3, '每日提示卡补到 3 张');

    // 准备 12 个已学词，进入厨房
    await page.evaluate(() => {
      const D = WP.data;
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const d = String(now.getDate()).padStart(2, '0');
      D.getPlayablePool().slice(0, 12).forEach((e) => D.introWord(e));
      D.state.kitchen.unlocked = 2;
      D.state.hints = 3;
      D.state.hintDate = y + '-' + m + '-' + d;
      D.state.onboarded = true;
      D.save();
      WP.app.showTab('home');
    });
    await page.click('#go-kitchen');
    await page.waitForSelector('.kitchen-wrap');
    check((await page.locator('.kitchen-wrap').innerText()).includes('词味小馆'), '厨房大厅标题正确');
    await page.click('.chapter-card[data-ch="1"]');
    await page.waitForFunction(() => document.querySelector('#nc-next') || document.querySelector('#shift-back'), null, { timeout: 6000 });
    if (await page.locator('#nc-skip').count()) {
      await page.click('#nc-skip');
      await page.waitForSelector('#shift-back', { timeout: 5000 });
    }
    await page.waitForFunction(() => !!document.querySelector('#answer-area .option'), null, { timeout: 8000 });
    await page.waitForTimeout(120);
    const kBefore = await page.evaluate(() => ({ hints: WP.data.hintCount(), opts: document.querySelectorAll('#answer-area .option').length }));
    await page.click('#answer-area .hint-btn');
    await page.waitForSelector('.answer-hint', { timeout: 2000 });
    const kAfter = await page.evaluate(() => ({
      hints: WP.data.hintCount(),
      opts: document.querySelectorAll('#answer-area .option').length,
      hintText: document.querySelector('.answer-hint').innerText,
      disabled: document.querySelector('#answer-area .hint-btn').disabled,
    }));
    check(kAfter.hints === kBefore.hints - 1, '厨房使用提示卡扣 1 张');
    check(kAfter.opts === kBefore.opts - 1, '厨房提示卡排除 1 个错误选项');
    check(kAfter.disabled, '同一单不可重复使用提示卡');
    check(/首字母|掀开锅盖/.test(kAfter.hintText), '厨房提示卡显示字母线索');
    await page.screenshot({ path: path.join(SHOTS, '22-kitchen-hint.png') });

    // 刷新后状态保留，进入海豹弹弹乐
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.hero');
    await page.waitForTimeout(250);
    await page.click('#go-seals');
    await page.waitForSelector('#seals-canvas', { timeout: 6000 });
    await page.waitForFunction(() => {
      const h = document.getElementById('sp-hint');
      return h && h.textContent.includes('选出带答案');
    }, null, { timeout: 6000 });
    const sBefore = await page.evaluate(() => WP.data.hintCount());
    await page.click('#seals-hint-btn');
    await page.waitForFunction(() => {
      const b = document.getElementById('seals-hint-btn');
      return b && b.textContent.includes('本回合已提示');
    }, null, { timeout: 4000 });
    const sAfter = await page.evaluate(() => ({
      hints: WP.data.hintCount(),
      btn: document.getElementById('seals-hint-btn').innerText,
      prompt: document.getElementById('sp-hint').innerText,
      used: document.getElementById('seals-hint-btn').classList.contains('used'),
      disabled: document.getElementById('seals-hint-btn').disabled,
    }));
    check(sAfter.hints === sBefore - 1, '弹弹乐使用提示卡扣 1 张');
    check(sAfter.used && sAfter.disabled && sAfter.btn.includes('本回合已提示'), '弹弹乐提示后本回合禁用');
    check(sAfter.prompt.includes('提示卡'), '弹弹乐提示卡会标出答案海豹');
    check((await page.locator('body').innerText()).includes('海豹弹弹乐'), '弹弹乐界面名称正确');
    await page.screenshot({ path: path.join(SHOTS, '23-seals-hint.png') });

    const cap = await page.evaluate(() => {
      const D = WP.data;
      D.state.hints = 5;
      D.addHints(3);
      return D.hintCount();
    });
    check(cap === 5, '提示卡数量上限为 5 张');
    check(errors.length === 0, '新功能流程无 console/page error');
    console.log('FEATURES PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
