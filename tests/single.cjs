/* 单文件网页版：用 file:// 直接打开也能完整运行（无需服务器、无需联网）。 */
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const CHROME = process.env.CHROME || '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome';
const SINGLE = process.env.SINGLE_FILE || path.join(__dirname, '..', 'wordpals-single.html');

function check(cond, msg) {
  if (!cond) throw new Error('CHECK FAILED: ' + msg);
  console.log('  ok - ' + msg);
}

(async () => {
  check(fs.existsSync(SINGLE), '单文件存在：' + SINGLE);
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await context.newPage();
  const errors = [];
  const external = [];
  const failed = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.error('CONSOLE', m.text()); } });
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('file://') && !u.startsWith('data:')) external.push(u);
  });
  page.on('requestfailed', (r) => failed.push(r.url()));

  try {
    await page.goto(pathToFileURL(SINGLE).href, { waitUntil: 'load' });
    await page.waitForSelector('#ob-start');
    await page.evaluate(async () => { if (document.fonts && document.fonts.ready) await document.fonts.ready; });
    check(await page.evaluate(() => window.WORDPALS_SINGLE_FILE === true), '单文件标记已生效');
    check(await page.evaluate(() => document.querySelectorAll('script[src], link[rel="stylesheet"]').length === 0), '页面不依赖外部 CSS/JS 文件');
    check(await page.evaluate(() => document.querySelectorAll('link[rel="manifest"]').length === 0), '单文件内不请求 manifest');
    check(await page.evaluate(() => !!(window.WP && WP.data && WP.data.totalCount > 10000)), '内联词库已加载（15000+ 词）');
    check(await page.evaluate(() => getComputedStyle(document.body).backgroundColor !== 'rgba(0, 0, 0, 0)' || getComputedStyle(document.body).backgroundImage !== 'none'), '奶油主题样式已应用');
    check(await page.evaluate(() => document.fonts && document.fonts.check('16px "ZCOOL KuaiLe"')), '标题字体已内联加载');
    check(await page.evaluate(() => document.querySelectorAll('svg symbol, svg defs').length > 0), '海豹内联 SVG 雪碧图可用');
    check(!(await page.locator('#ob-start').isHidden()), '引导页可见');

    const setup = await page.evaluate(() => {
      let stored = 'blocked';
      try {
        WP.data.setSelectedLevels(['primary']);
        WP.data.setDailyNew(10);
        WP.data.getPlayablePool().slice(0, 30).forEach((e) => WP.data.introWord(e));
        WP.data.state.onboarded = true;
        WP.data.state.kitchen.unlocked = 4;
        WP.data.save();
        stored = localStorage.getItem('wordpals_state_v1') ? 'yes' : 'no';
        WP.app.showTab('home');
        return { ok: true, stored };
      } catch (e) {
        return { ok: false, error: String(e), stored };
      }
    });
    check(setup.ok, '单文件内可以直接开始（离线初始化成功）' + (setup.stored === 'blocked' ? '；file:// 下 localStorage 被浏览器禁用，本次以内存状态运行' : ''));
    await page.waitForSelector('#go-kitchen');
    check(await page.evaluate(() => !!document.querySelector('#go-seals')), '首页双玩法入口可见');

    await page.click('#go-kitchen');
    await page.waitForSelector('.kitchen-wrap');
    check(await page.locator('.chapter-card').count() >= 4, '词味小馆四话可见');
    await page.click('.chapter-card[data-ch="1"]');
    await page.waitForSelector('#shift-chapter');
    await page.waitForSelector('#answer-area [data-pick]', { timeout: 5000 });
    check(await page.locator('#answer-area [data-pick]').count() >= 2, '厨房内可出题并显示选项');
    await page.screenshot({ path: path.join(__dirname, 'shots', '25-single-kitchen.png') });
    await page.click('#shift-back');
    await page.waitForSelector('.kitchen-wrap', { timeout: 5000 });
    await page.click('#k-back');
    await page.waitForSelector('#go-seals', { timeout: 5000 });

    await page.click('#go-seals');
    await page.waitForSelector('.seals-wrap');
    await page.waitForFunction(() => {
      const c = document.getElementById('seals-canvas');
      return c && c.width > 0 && c.height > 0;
    }, null, { timeout: 5000 });
    check(await page.evaluate(() => {
      const p = document.querySelector('.seals-prompt');
      return !!p && p.textContent.trim().length > 0;
    }), '海豹弹弹乐在单文件内可开局');
    await page.screenshot({ path: path.join(__dirname, 'shots', '25-single-seals.png') });

    const sw = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { supported: false, regs: 0 };
      try { return { supported: true, regs: (await navigator.serviceWorker.getRegistrations()).length }; }
      catch (e) { return { supported: true, regs: 0 }; }
    });
    check(!sw.supported || sw.regs === 0, '单文件版不注册 Service Worker');

    await page.waitForTimeout(400);
    check(external.length === 0, '全程无外部请求：' + (external.join(', ') || '无'));
    check(failed.filter((u) => !u.startsWith('file://') && !u.startsWith('data:')).length === 0, '无失败的外部资源请求');
    check(errors.length === 0, '单文件无 console/page error');
    console.log('SINGLE PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
