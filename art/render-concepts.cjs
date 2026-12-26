const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const ROOT = "/sdcard/works/word-game/art";
const URL_BASE = process.env.ART_BASE || "http://127.0.0.1:8899";
const OUT_DIR = path.join(ROOT, "style-concepts/renders");
const CHROME = "/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome";

const jobs = [
  { html: "proposal-storybook.html", png: "scheme-a-storybook.png" },
  { html: "proposal-pop.html", png: "scheme-b-pop.png" },
  { html: "proposal-gummy.html", png: "scheme-c-gummy.png" },
].filter((j) => process.env.ONLY ? process.env.ONLY.split(",").includes(j.html) : true);

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
  });
  let failed = false;

  for (const job of jobs) {
    const htmlPath = path.join(ROOT, "style-concepts", job.html);
    if (!fs.existsSync(htmlPath)) {
      console.log("SKIP missing", job.html);
      continue;
    }
    const context = await browser.newContext({
      viewport: { width: 600, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push("console: " + msg.text());
    });
    page.on("pageerror", (err) => errors.push("pageerror: " + err.message));
    page.on("requestfailed", (req) => {
      errors.push("requestfailed: " + req.url() + " " + (req.failure() ? req.failure().errorText : ""));
    });

    try {
      await page.goto(`${URL_BASE}/style-concepts/${job.html}`, {
        waitUntil: "load",
        timeout: 30000,
      });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(450);
      const info = await page.evaluate(() => {
        const b = document.querySelector(".board");
        const r = b ? b.getBoundingClientRect() : null;
        return {
          title: document.title,
          board: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
          fonts: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family),
          fontsReady: document.fonts.check('16px "ZCOOL KuaiLe"'),
          scroll: {
            w: document.documentElement.scrollWidth,
            h: document.documentElement.scrollHeight,
          },
        };
      });
      console.log("PAGE", job.html, JSON.stringify(info));
      if (errors.length) console.log("PAGE ERRORS", job.html, errors.join(" | "));

      const board = page.locator(".board").first();
      const out = path.join(OUT_DIR, job.png);
      if (await board.count()) {
        await board.screenshot({ path: out });
      } else {
        console.log("WARN no .board selector in", job.html, "- falling back to page screenshot");
        await page.screenshot({ path: out });
      }
      console.log("SHOT", out);
    } catch (error) {
      failed = true;
      console.log("FAIL", job.html, error.message);
    }
    await context.close();
  }

  await browser.close();
  process.exit(failed ? 1 : 0);
})();
