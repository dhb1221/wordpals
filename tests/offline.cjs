/* 网页端离线验证：首次在线打开后断网刷新，首页/词味小馆/海豹弹弹乐仍可使用。 */
const { chromium } = require('playwright-core');
const path = require('path');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765/index.html';
const CHROME = process.env.CHROME || '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome';

function check(cond, msg) {
  if (!cond) throw new Error('CHECK FAILED: ' + msg);
  console.log('  ok - ' + msg);
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.error('CONSOLE', m.text()); } });
  const failed = [];
  page.on('requestfailed', (r) => failed.push(r.url() + ' :: ' + (r.failure() || {}).errorText));

  try {
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForSelector('#ob-start');
    await page.evaluate(() => {
      WP.data.setSelectedLevels(['primary']);
      WP.data.setDailyNew(10);
      WP.data.getPlayablePool().slice(0, 12).forEach((e) => WP.data.introWord(e));
      WP.data.state.onboarded = true;
      WP.data.save();
      WP.app.showTab('home');
    });
    // 等 Service Worker 装好并缓存完所有资源
    const sw = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      const keys = await caches.keys();
      const cache = await caches.open(keys[0]);
      const entries = await cache.keys();
      return { active: !!(reg && reg.active), keys, entryCount: entries.length, urls: entries.map((r) => new URL(r.url).pathname) };
    });
    console.log('sw:', JSON.stringify({ active: sw.active, keys: sw.keys, entryCount: sw.entryCount }));
    check(sw.active, 'Service Worker 已激活');
    check(sw.entryCount >= 18, '离线缓存已包含全部页面/脚本/词库/字体/图标（' + sw.entryCount + ' 项）');
    check(sw.urls.includes('/data/wordbank.js') && sw.urls.includes('/js/seals.js') && sw.urls.includes('/js/kitchen.js'), '缓存包含词库和两个玩法脚本');
    check(sw.urls.includes('/css/cream.css') && sw.urls.includes('/fonts/ZCOOLKuaiLe-Regular.ttf') && sw.urls.includes('/img/grain.png'), '缓存包含奶油风样式、字体和纸纹');

    await context.setOffline(true);
    failed.length = 0;
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#go-kitchen', { timeout: 15000 });
    const titleText = await page.locator('.hero h1').innerText();
    check(titleText.includes('单词'), '断网刷新后首页正常显示');
    check(await page.evaluate(() => WP.data.totalCount > 10000), '断网后词库仍已载入');
    await page.screenshot({ path: path.join(__dirname, 'shots', '15-offline-home.png') });

    await page.click('#go-kitchen');
    await page.waitForSelector('.kitchen-wrap', { timeout: 10000 });
    await page.waitForFunction(() => document.getElementById('screen').innerText.includes('词味小馆'));
    check(true, '断网后词味小馆大厅可进入');
    await page.locator('.back-btn').click();
    await page.waitForSelector('#go-seals');
    await page.click('#go-seals');
    await page.waitForSelector('#seals-canvas', { timeout: 10000 });
    await page.waitForTimeout(300);
    const painted = await page.evaluate(() => {
      const c = document.getElementById('seals-canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
      return n;
    });
    check(painted > 1000, '断网后海豹弹弹乐画布正常绘制');
    await page.screenshot({ path: path.join(__dirname, 'shots', '16-offline-seals.png') });
    console.log('offline requestfailed:', failed.slice(0, 8));
    check(errors.length === 0, '离线流程无 console/page error');
    console.log('OFFLINE PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
