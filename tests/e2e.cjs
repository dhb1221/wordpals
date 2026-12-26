/* 端到端冒烟：引导 → 首页 → 词味小馆第一话 → 回首页 → 海豹弹弹乐 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const assert = require('assert');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765/index.html';
const SHOT_DIR = process.env.SHOT_DIR || path.join(__dirname, 'shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-device-scale-factor=2'],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });

  const shot = async (name) => {
    await page.screenshot({ path: path.join(SHOT_DIR, name + '.png') });
    console.log('shot', name);
  };
  const check = (cond, msg) => assert.ok(cond, msg);

  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('#ob-start', { timeout: 10000 });
  check(await page.locator('.level-chip').count() >= 9, '应显示全部学段');
  console.log('onboarding levels:', await page.locator('.level-chip').count());
  await shot('01-onboarding');

  // 只选小学，避免和默认 gk 混杂，结果可预期
  const gk = page.locator('.level-chip[data-id="gk"]');
  if ((await gk.getAttribute('class') || '').includes('on')) await gk.click();
  const primary = page.locator('.level-chip[data-id="primary"]');
  if (!(await primary.getAttribute('class') || '').includes('on')) await primary.click();
  await page.click('#ob-start');
  await page.waitForSelector('#go-kitchen', { timeout: 10000 });
  check((await page.locator('.hero h1').innerText()).includes('单词'), '首页标题');
  const homeText = await page.locator('#screen').innerText();
  check(homeText.includes('词味小馆') && homeText.includes('海豹弹弹乐'), '首页使用新的玩法名称');
  const homeLayout = await page.evaluate(() => ({
    scrollY: window.scrollY,
    topbarTop: document.getElementById('topbar').getBoundingClientRect().top,
    heroTop: document.querySelector('.hero').getBoundingClientRect().top,
    screenScroll: document.getElementById('screen').scrollTop,
  }));
  check(homeLayout.scrollY === 0, '首页不应把整个页面滚走');
  check(homeLayout.topbarTop >= 0, '顶栏应可见');
  check(homeLayout.heroTop >= 0, '首页主标题应可见');
  console.log('home layout:', JSON.stringify(homeLayout));
  await shot('02-home');

  await page.click('#go-kitchen');
  await page.waitForSelector('.kitchen-wrap', { timeout: 10000 });
  check(await page.locator('.chapter-card').count() === 4, '四个章节');
  await shot('03-kitchen-hub');

  await page.locator('.chapter-card').first().click();
  // 新词卡（最多 5 张），逐个跳过
  let cards = 0;
  for (let i = 0; i < 10; i++) {
    if (await page.locator('#nc-next').isVisible().catch(() => false)) {
      cards++;
      if (cards === 1) await shot('04-new-card');
      await page.click('#nc-next');
      await page.waitForTimeout(80);
    } else break;
  }
  console.log('new cards:', cards);
  await page.waitForSelector('#shift-chapter', { timeout: 10000 });
  await shot('05-shift-start');

  let wrongDone = false;
  let served = 0;
  for (let iter = 0; iter < 80; iter++) {
    if (await page.locator('.result-box').isVisible().catch(() => false)) break;
    const info = await page.evaluate(() => {
      const active = document.querySelector('#counter .order.active') || document.querySelector('#counter .order');
      if (!active) return { noOrder: true };
      if (active !== document.querySelector('#counter .order.active')) active.click();
      const prompt = active.querySelector('.o-prompt').textContent;
      const opts = Array.from(document.querySelectorAll('#answer-area .option')).map((b) => ({
        key: b.dataset.pick, word: b.textContent, meaning: WP.util.shortMeaning((WP.data.getEntry(b.dataset.pick) || {}).t || '', 36),
      }));
      return { noOrder: false, prompt, opts };
    });
    if (info.noOrder) { await page.waitForTimeout(200); continue; }
    if (!info.opts.length) { await page.waitForTimeout(200); continue; }
    const targets = info.opts.filter((o) => o.meaning === info.prompt);
    if (!targets.length) {
      console.log('NO MATCH', info.prompt, info.opts);
      throw new Error('找不到正确答案');
    }
    if (!wrongDone && info.opts.length > 1) {
      const wrong = info.opts.find((o) => o.key !== targets[0].key);
      const before = await page.locator('#shift-bottom').innerText();
      await page.click(`#answer-area .option[data-pick="${wrong.key}"]`);
      await page.waitForTimeout(150);
      wrongDone = true;
      await shot('06-wrong-answer');
      console.log('wrong answer shown; footer was:', before.replace(/\n/g, ' '));
      continue;
    }
    await page.click(`#answer-area .option[data-pick="${targets[0].key}"]`);
    served++;
    await page.waitForTimeout(120);
    if (served === 1) await shot('07-served');
  }

  await page.waitForSelector('.result-box', { timeout: 10000 });
  const resultText = await page.locator('.result-box').innerText();
  console.log('result:\n' + resultText);
  check(resultText.includes('营业达标'), '第一话应通关');
  check(served >= 6, '至少出餐 6 份');
  await shot('08-kitchen-result');

  const after = await page.evaluate(() => ({
    summary: WP.data.summary(),
    kitchen: WP.data.state.kitchen,
    coins: WP.data.state.coins,
    seals: WP.data.state.seals,
  }));
  console.log('after kitchen:', JSON.stringify(after));
  check(after.kitchen.clears['1'] >= 1, '第一话清关记录');
  check(after.coins >= 20, '通关金币');
  check(after.summary.seen >= 5, '新词已记录');

  await page.click('#res-hub');
  await page.waitForSelector('.kitchen-wrap', { timeout: 10000 });
  await shot('09-kitchen-hub-cleared');
  await page.click('#k-back');
  await page.waitForSelector('#go-kitchen', { timeout: 10000 });

  await page.click('#go-seals');
  await page.waitForSelector('#seals-canvas, .stage-cover', { timeout: 10000 });
  await page.waitForTimeout(400);
  console.log('seals screen:', (await page.locator('#screen').innerText()).slice(0, 200).replace(/\n/g, ' | '));
  const canvasInfo = await page.evaluate(() => {
    const c = document.getElementById('seals-canvas');
    if (!c) return { locked: true };
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let painted = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) painted++;
    return { locked: false, width: c.width, height: c.height, painted };
  });
  console.log('seals canvas:', JSON.stringify(canvasInfo));
  check(!canvasInfo.locked, '已学词足够时应进入海豹弹弹乐对战');
  check(canvasInfo.width > 300 && canvasInfo.height > 150, '画布应按 DPR 初始化');
  check(canvasInfo.painted > 1000, '画布应绘制出海豹');
  await shot('10-seals-start');

  console.log('errors:', errors);
  check(errors.length === 0, '页面不应有 console/page error');
  await browser.close();
  console.log('E2E PASS');
})().catch(async (err) => {
  console.error('E2E FAIL:', err.stack || err);
  process.exit(1);
});
