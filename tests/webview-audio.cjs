/* 模拟没有 speechSynthesis 的安卓 WebView：网页版改用在线词典发音兜底。 */
const { chromium } = require('playwright-core');
const path = require('path');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765/index.html';
const CHROME = process.env.CHROME || '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome';

function check(cond, msg) {
  if (!cond) throw new Error('CHECK FAILED: ' + msg);
  console.log('  ok - ' + msg);
}

const HOOK = () => {
  // 去掉浏览器 TTS，模拟不支持 Web Speech 的安卓 WebView。
  try {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => undefined });
    window.SpeechSynthesisUtterance = undefined;
  } catch (e) {}
  window.__audioPlays = [];
  const OrigAudio = window.Audio;
  window.Audio = function (src) {
    const el = document.createElement('audio');
    el.__failOnPlay = false;
    el.__playCalls = 0;
    el.play = function () {
      el.__playCalls += 1;
      window.__audioPlays.push({ src: el.src, word: el.src, audio: el });
      if (el.__failOnPlay) {
        return Promise.reject(new Error('simulated audio failure'));
      }
      return Promise.resolve();
    };
    if (src) el.src = src;
    return el;
  };
  window.Audio.prototype = OrigAudio.prototype;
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
      WP.data.state.onboarded = true;
      WP.data.state.settings.sound = true;
      WP.data.save();
      WP.app.showTab('wordbook');
    });
    check(await page.evaluate(() => WP.util.canSpeak()), '无 Web Speech 时仍判定为可朗读（在线发音兜底）');
    await page.waitForSelector('#wb-search');
    await page.fill('#wb-search', 'mercy');
    await page.waitForSelector('#wb-list .word-row[data-w="mercy"]');
    await page.click('#wb-list .word-row[data-w="mercy"]');
    await page.waitForSelector('.word-pop');
    await page.click('#wp-play');
    await page.waitForFunction(() => window.__audioPlays.length >= 1, null, { timeout: 2000 });
    const first = await page.evaluate(() => ({
      src: window.__audioPlays[0].src,
      toast: (document.getElementById('toast') || {}).textContent || '',
      hidden: (document.getElementById('toast') || {}).classList ? document.getElementById('toast').classList.contains('hidden') : true,
    }));
    check(/dict\.youdao\.com\/dictvoice\?audio=mercy&type=2/.test(first.src), '点击朗读时调用在线发音地址：' + first.src);
    check(first.hidden || !/朗读引擎|声音已关闭/.test(first.toast), '不会弹出“没有朗读引擎”的错误提示');

    // 音频加载失败时，若仍无 TTS，给出明确提示。
    await page.evaluate(() => {
      const pop = document.querySelector('.word-pop');
      if (!pop) throw new Error('word pop missing');
    });
    await page.click('#wp-close');
    await page.waitForFunction(() => !document.querySelector('.word-pop'));
    await page.click('#wb-list .word-row[data-w="mercy"]');
    await page.waitForSelector('.word-pop');
    await page.evaluate(() => {
      const old = window.Audio;
      window.Audio = function (src) {
        const el = old(src);
        el.__failOnPlay = true;
        return el;
      };
    });
    await page.click('#wp-play');
    await page.waitForFunction(() => {
      const t = document.getElementById('toast');
      return t && !t.classList.contains('hidden') && /朗读加载失败/.test(t.textContent);
    }, null, { timeout: 2500 });
    check(true, '在线发音失败且无 TTS 时会提示朗读加载失败');
    check(errors.length === 0, 'WebView 发音兜底流程无 console/page error');
    console.log('WEBVIEW AUDIO PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
