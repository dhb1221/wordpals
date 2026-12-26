/* 词库页 / 我的页快速冒烟：搜索、词卡、学段切换、每日新词、持久化。 */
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
    window.speechSynthesis.speak = rec;
    window.speechSynthesis.getVoices = () => [];
    window.speechSynthesis.cancel = () => {};
  } catch (e) {}
};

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
      WP.data.getPlayablePool().slice(0, 3).forEach((e) => WP.data.introWord(e));
      WP.data.state.onboarded = true;
      WP.data.save();
      WP.app.showTab('home');
    });

    // 词库页
    await page.click('#tabbar button[data-tab="wordbook"]');
    await page.waitForSelector('#wb-search');
    check(await page.locator('#wb-levels .level-chip').count() === 9, '词库页显示 9 个学段');
    check(await page.locator('#wb-levels .level-chip.on').count() === 1, '初始只选中 1 个学段');
    check((await page.locator('.tab-screen').innerText()).includes('已选 1 个'), '词库页显示已选学段数');

    await page.fill('#wb-search', 'apple');
    await page.waitForTimeout(350);
    check(await page.locator('#wb-list .word-row[data-w="apple"]').count() === 1, '搜索 apple 命中');
    check((await page.locator('#wb-count').innerText()).includes('apple'), '搜索结果标题包含关键词');

    await page.click('#wb-list .word-row[data-w="apple"]');
    await page.waitForSelector('.word-pop');
    const card = await page.locator('.word-pop').innerText();
    check(card.includes('苹果'), '词卡显示中文释义“苹果”');
    check(card.includes('🎉') || card.includes('熟悉度') || card.includes('还没学过'), '词卡显示学习状态');
    await page.click('#wp-play');
    await page.waitForTimeout(80);
    check(await page.evaluate(() => window.__spoken && window.__spoken[window.__spoken.length - 1]) === 'apple', '词卡“听发音”朗读单词');
    await page.screenshot({ path: path.join(__dirname, 'shots', '19-wordbook-card.png') });
    await page.click('#wp-close');
    await page.waitForFunction(() => !document.querySelector('.word-pop'));

    // 学段切换：加 cet4 → 去 primary → 只剩一个时阻止取消 → 恢复只选 primary
    await page.click('#wb-levels .level-chip[data-id="cet4"]');
    await page.waitForSelector('#wb-search');
    check(await page.locator('#wb-levels .level-chip.on').count() === 2, '添加 CET4 后选中 2 个学段');
    await page.click('#wb-levels .level-chip[data-id="primary"]');
    check(await page.locator('#wb-levels .level-chip.on').count() === 1, '取消小学后剩余 CET4');
    await page.click('#wb-levels .level-chip[data-id="cet4"]');
    await page.waitForSelector('.toast');
    check((await page.locator('.toast').innerText()).includes('至少保留一个学段'), '只剩一个学段时不能取消');
    check(await page.locator('#wb-levels .level-chip.on').count() === 1, '阻止取消后仍保留一个学段');
    await page.click('#wb-levels .level-chip[data-id="primary"]');
    await page.click('#wb-levels .level-chip[data-id="cet4"]');
    check(await page.locator('#wb-levels .level-chip.on').count() === 1, '最终恢复只选小学词库');
    await page.screenshot({ path: path.join(__dirname, 'shots', '20-wordbook.png') });
    check(await page.evaluate(() => WP.data.getSelectedLevels().join(',')) === 'primary', '学段选择已写回状态');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('wordpals_state_v1')).profile.levels.join(',')) === 'primary', '学段选择已保存到 localStorage');

    // 我的页
    await page.click('#tabbar button[data-tab="me"]');
    await page.waitForSelector('#daily-new-seg');
    check(await page.locator('.stat-grid .stat-box').count() === 8, '我的页显示 8 个统计项');
    const meText = await page.locator('.tab-screen').innerText();
    check(meText.includes('已学单词') && meText.includes('连续打卡') && meText.includes('重置学习数据'), '我的页包含统计、设置与数据区');
    check(meText.includes('当前版本 1.2.1'), '关于区版本号为 1.2.1');
    check(meText.includes('提示卡') && meText.includes('减弱动效') && meText.includes('词味小馆'), '我的页包含提示卡、动效开关与新玩法说明');
    check(await page.locator('.hint-pill').count() === 1, '我的页显示提示卡数量');
    await page.click('#motion-toggle');
    check(await page.evaluate(() => document.body.classList.contains('reduce-motion')), '减弱动效开关立即生效');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('wordpals_state_v1')).settings.reduceMotion === true), '减弱动效设置已保存');
    await page.click('#motion-toggle');
    check(!(await page.evaluate(() => document.body.classList.contains('reduce-motion'))), '关闭减弱动效后恢复动效');
    await page.click('#daily-new-seg button[data-n="15"]');
    await page.waitForSelector('#daily-new-seg button[data-n="15"].on');
    check(await page.evaluate(() => WP.data.state.profile.dailyNew) === 15, '每日新词设为 15');
    await page.screenshot({ path: path.join(__dirname, 'shots', '21-me.png') });

    // 刷新后持久化
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#tabbar');
    check(!(await page.locator('#ob-start').count()), '刷新后不再出现引导');
    await page.click('#tabbar button[data-tab="me"]');
    await page.waitForSelector('#daily-new-seg');
    check(await page.locator('#daily-new-seg button.on').innerText() === '15', '刷新后每日新词 15 保留');
    await page.click('#me-wordbook');
    await page.waitForSelector('#wb-search');
    check(await page.locator('#wb-levels .level-chip.on').count() === 1, '刷新后学段只选小学');
    check(await page.locator('#wb-levels .level-chip[data-id="primary"].on').count() === 1, '刷新后小学学段仍选中');

    check(errors.length === 0, '词库/我的冒烟测试无 console/page error');
    console.log('TABS PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
