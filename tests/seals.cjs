/* 海豹弹弹乐端到端测试：选对海豹、拖拽发射、击破 3 只、结算、错答。 */
const { chromium } = require('playwright-core');
const path = require('path');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765/index.html';
const SHOT_DIR = process.env.SHOT_DIR || path.join(__dirname, 'shots');
const CHROME = process.env.CHROME || '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome';

function check(cond, msg) {
  if (!cond) throw new Error('CHECK FAILED: ' + msg);
  console.log('  ok - ' + msg);
}

// 把画布上的海豹标签（fillText）截下来，测试据此确定海豹位置和场上单词。
const FILL_HOOK = () => {
  window.__fillLog = [];
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
    try {
      window.__fillLog.push({ text: String(text), x, y, ts: performance.now() });
      if (window.__fillLog.length > 1500) window.__fillLog.splice(0, 600);
    } catch (e) {}
    return orig.apply(this, arguments);
  };
};

async function readLabels(page) {
  return await page.evaluate(() => {
    const now = performance.now();
    const labels = {};
    for (const e of (window.__fillLog || [])) {
      if (now - e.ts > 160) continue;
      if (!WP.data.getEntry(e.text)) continue;
      const team = e.y > 300 ? 'player' : 'enemy';
      labels[team + ':' + e.text] = { word: e.text, x: e.x, y: e.y - 40.5, team };
    }
    return Object.values(labels);
  });
}

async function waitAim(page, timeout = 9000) {
  await page.waitForFunction(() => {
    if (document.querySelector('.result-box')) return true;
    const hint = document.getElementById('sp-hint');
    return hint && hint.textContent.includes('选出带答案');
  }, null, { timeout });
  await page.waitForTimeout(140);
}

async function gameOver(page) {
  return await page.evaluate(() => !!document.querySelector('.result-box'));
}

async function readDaily(page) {
  return await page.evaluate(() => {
    const s = WP.data.state.daily;
    return { answered: s.answered, correct: s.correct, date: s.date };
  });
}

async function readSeals(page) {
  return await page.evaluate(() => JSON.parse(JSON.stringify(WP.data.state.seals)));
}

async function playShot(page, label, target, shotName) {
  const box = await page.locator('#seals-canvas').boundingBox();
  const sx = box.x + label.x / 360 * box.width;
  const sy = box.y + label.y / 520 * box.height;
  let dx = target.x - label.x, dy = target.y - label.y;
  const dist = Math.hypot(dx, dy) || 1;
  dx /= dist; dy /= dist;
  const pull = 55; // 约 50% 力度，足够打到对面
  const ex = box.x + (label.x - dx * pull) / 360 * box.width;
  const ey = box.y + (label.y - dy * pull) / 520 * box.height;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move((sx + ex) / 2, (sy + ey) / 2, { steps: 3 });
  await page.mouse.move(ex, ey, { steps: 4 });
  await page.mouse.up();
  if (shotName) {
    await page.waitForTimeout(260);
    await page.screenshot({ path: path.join(SHOT_DIR, shotName + '.png') });
  }
}

function pickTarget(player, enemies) {
  // 避开中间的泳圈柱；实在没有干净直线就选离柱子最远的。
  const bumpers = [{ x: 36, y: 263 }, { x: 324, y: 263 }];
  const segDist = (p, q, b) => {
    const vx = q.x - p.x, vy = q.y - p.y, wx = b.x - p.x, wy = b.y - p.y;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
    return Math.hypot(b.x - (p.x + vx * t), b.y - (p.y + vy * t));
  };
  let best = null, bestClear = -1;
  for (const e of enemies) {
    let clear = Infinity;
    for (const b of bumpers) clear = Math.min(clear, segDist(player, e, b));
    if (clear > bestClear) { bestClear = clear; best = e; }
  }
  return { target: best, clear: bestClear };
}

(async () => {
  const browser = await chromium.launch({
    headless: true, executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, locale: 'zh-CN'
  });
  await context.addInitScript(FILL_HOOK);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.error('CONSOLE', m.text()); } });

  try {
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForSelector('#ob-start');
    // 准备好 12 个“已学”词后进入海豹弹弹乐
    await page.evaluate(() => {
      WP.data.setSelectedLevels(['primary']);
      WP.data.setDailyNew(10);
      WP.data.getPlayablePool().slice(0, 12).forEach((e) => WP.data.introWord(e));
      WP.data.state.onboarded = true;
      WP.app.showTab('home');
    });
    await page.click('#go-seals');
    await page.waitForSelector('#seals-canvas');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOT_DIR, '11-seals-aim.png') });

    let battle = 0;
    let solved = false;
    while (battle < 3 && !solved) {
      battle += 1;
      console.log('battle', battle);
      if (battle > 1) {
        // 上一场输/平后点“再来一场”
        await page.click('#seals-again');
        await page.waitForSelector('#seals-canvas');
        await page.waitForTimeout(200);
      }
      await waitAim(page);
      let rounds = 0;
      while (rounds < 12) {
        if (await gameOver(page)) break;
        await waitAim(page);
        if (await gameOver(page)) break;
        rounds += 1;
        const labels = await readLabels(page);
        const players = labels.filter((x) => x.team === 'player');
        const enemies = labels.filter((x) => x.team === 'enemy');
        if (players.length < 1 || enemies.length < 1) throw new Error('场上没有海豹标签: ' + JSON.stringify(labels));

        const info = await page.evaluate((entries) => {
          const tag = document.getElementById('sp-tag').textContent;
          const text = document.getElementById('sp-text').textContent;
          return { tag, text, entries };
        }, players.map((p) => p.word));
        const entries = await page.evaluate((ws) => ws.map((w) => {
          const e = WP.data.getEntry(w);
          return { w, p: e ? e.p : '', t: e ? e.t : '', short: e ? WP.util.shortMeaning(e.t, 40) : '' };
        }), players.map((p) => p.word));
        let correctWord = null;
        if (info.tag === '音标') {
          const want = info.text.replace(/\//g, '').trim().toLowerCase();
          const hit = entries.find((e) => String(e.p || '').trim().toLowerCase() === want);
          if (hit) correctWord = hit.w;
        } else {
          const hit = entries.find((e) => e.short === info.text);
          if (hit) correctWord = hit.w;
        }
        if (!correctWord) {
          console.log('prompt:', info.tag, info.text, 'entries:', entries);
          throw new Error('无法从场上单词找到题目答案');
        }
        const label = players.find((p) => p.word === correctWord);
        const { target, clear } = pickTarget(label, enemies);
        const before = await readDaily(page);
        const footerBefore = await page.locator('#seals-footer').innerText();
        const beforeKo = parseInt((footerBefore.match(/我方击破 (\d+)/) || [])[1] || '0', 10);
        console.log('round', rounds, 'prompt', info.tag, info.text, '->', correctWord, 'target', target.word,
          'clear', clear.toFixed(1), 'myKO', beforeKo);
        await playShot(page, label, target, rounds === 1 ? '12-seals-shot-' + battle : null);

        await waitAim(page);
        if (await gameOver(page)) break;
        const after = await readDaily(page);
        const footerAfter = await page.locator('#seals-footer').innerText();
        const afterKo = parseInt((footerAfter.match(/我方击破 (\d+)/) || [])[1] || '0', 10);
        check(after.answered === before.answered + 1, '每次发射都记一次作答 (round ' + rounds + ')');
        check(after.correct === before.correct + 1, '选对己方海豹应记为答对 (round ' + rounds + ')');
        console.log('  ko', beforeKo, '->', afterKo);
        if (afterKo === beforeKo) console.log('  (这发没打中，继续下一回合)');
        // 如果已经输了，waitAim 会因结果弹层返回
      }
      if (await gameOver(page)) {
        const resultText = await page.locator('.result-box').innerText();
        console.log('result:', resultText.replace(/\n/g, ' | '));
        const seals = await readSeals(page);
        console.log('seals state:', JSON.stringify(seals));
        if (resultText.includes('弹弹乐胜利')) {
          solved = true;
          await page.screenshot({ path: path.join(SHOT_DIR, '13-seals-result.png') });
          const winSeals = seals;
          check(winSeals.battles >= battle, '结算计入场次');
          check(winSeals.wins >= 1, '胜利计入胜场');
          check(winSeals.coins > 0, '胜利获得金币');
          // 再来一场，验证错答和拖拽答案
          await page.click('#seals-again');
          await page.waitForSelector('#seals-canvas');
          await waitAim(page);
          const labels = await readLabels(page);
          const players = labels.filter((x) => x.team === 'player');
          const enemies = labels.filter((x) => x.team === 'enemy');
          const prompt = await page.evaluate(() => ({
            tag: document.getElementById('sp-tag').textContent,
            text: document.getElementById('sp-text').textContent
          }));
          const entries = await page.evaluate((ws) => ws.map((w) => {
            const e = WP.data.getEntry(w);
          return { w, p: e ? e.p : '', t: e ? e.t : '', short: e ? WP.util.shortMeaning(e.t, 40) : '' };
          }), players.map((p) => p.word));
          const correct = (() => {
            if (prompt.tag === '音标') {
              const want = prompt.text.replace(/\//g, '').trim().toLowerCase();
              return (entries.find((e) => String(e.p || '').trim().toLowerCase() === want) || {}).w;
            }
            return (entries.find((e) => e.short === prompt.text) || {}).w;
          })();
          const wrongLabel = players.find((p) => p.word !== correct);
          check(!!wrongLabel, '应存在一个错误海豹');
          const { target } = pickTarget(wrongLabel, enemies);
          const before = await readDaily(page);
          await playShot(page, wrongLabel, target, null);
          await page.waitForTimeout(400);
          const toast = await page.locator('.toast').count ? await page.locator('.toast').last().innerText() : '';
          console.log('wrong toast:', toast);
          const after = await readDaily(page);
          check(after.answered === before.answered + 1, '错答也记录一次作答');
          check(after.correct === before.correct, '错答不增加答对');
          check(toast.includes('点错啦'), '错答应给出正确词提示');
          await page.waitForTimeout(300);
          await page.screenshot({ path: path.join(SHOT_DIR, '14-seals-wrong.png') });
          await page.click('#seals-back');
          await waitAimOrHome(page);
        } else {
          // 输了，收尾重试
          await page.screenshot({ path: path.join(SHOT_DIR, '13-seals-lose.png') });
        }
      }
    }
    if (!solved) throw new Error('三场内未能击败对手，测试无法进入结算验证');
    check(errors.length === 0, '页面无 console/page error');
    console.log('SEALS PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });

async function waitAimOrHome(page) {
  await page.waitForFunction(() => !!document.querySelector('.kitchen-wrap, .hero'), null, { timeout: 8000 });
}
