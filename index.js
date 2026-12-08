#!/usr/bin/env node
// Удаляет все репосты в TikTok через твой Google Chrome.
import { chromium } from 'playwright-core';
import readline from 'node:readline/promises';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const yes = args.includes('-y') || args.includes('--yes');
const user = args.find(a => !a.startsWith('-'))?.replace(/^@/, '');

if (!user || args.includes('-h') || args.includes('--help')) {
  console.log(`Использование: node index.js <ник> [-y]

  <ник>   твой ник в TikTok, например  node index.js myname
  -y      не спрашивать подтверждение

При первом запуске откроется Chrome: войди в TikTok, вход запомнится.`);
  process.exit(args.includes("-h") || args.includes("--help") ? 0 : 1);
}

const PROFILE_DIR = path.join(os.homedir(), '.tiktok-repost-cleaner');
const PROFILE_URL = `https://www.tiktok.com/@${user}`;
const REMOVE_LABEL = /удалить|remove|undo|отменить/i;
const MAX_ROUNDS = 10;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ctx;
let total = 0;

process.on('SIGINT', async () => {
  console.log(`\n\nОстановлено. Удалено: ${total}`);
  await ctx?.close().catch(() => {});
  process.exit(130);
});

try {
  ctx = await chromium.launchPersistentContext(PROFILE_DIR, { channel: 'chrome', headless: false, viewport: null });
} catch (e) {
  console.error('Не удалось запустить Google Chrome. Установлен ли он?\n' + e.message);
  process.exit(1);
}
const page = ctx.pages()[0] ?? await ctx.newPage();

const loggedIn = async () =>
  (await ctx.cookies('https://www.tiktok.com')).some(c => c.name === 'sessionid' && c.value);

async function ensureLogin() {
  if (await loggedIn()) return;
  await page.goto('https://www.tiktok.com/login', { waitUntil: 'domcontentloaded' });
  console.log('Войди в TikTok в открывшемся окне Chrome.');
  while (!(await loggedIn())) {
    await rl.question('Когда войдёшь, нажми Enter... ');
    if (!(await loggedIn())) console.log('Вход пока не виден, попробуй ещё раз.');
  }
  console.log('Вход есть ✓');
}

// Открывает вкладку «Репосты» и возвращает, сколько в ней видео.
async function openReposts() {
  await page.goto(PROFILE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-e2e="user-post-item"], [data-e2e="repost-tab"], [data-e2e="user-title"]', { timeout: 20000 }).catch(() => {});
  await sleep(2500);
  const tab = page.locator('[data-e2e="repost-tab"]');
  if (!(await tab.count())) return 0;
  await tab.first().click();
  await page.waitForSelector('[data-e2e="user-repost-item"]', { timeout: 10000 }).catch(() => {});
  let count = 0;
  for (let i = 0; i < 40; i++) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(1200);
    const n = await page.locator('[data-e2e="user-repost-item"]').count();
    if (n === count) break;
    count = n;
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  return count;
}

// Идёт по видео из вкладки «Репосты» и снимает репост с каждого.
async function removePass() {
  await page.locator('[data-e2e="user-repost-item"] a').first().evaluate(a => a.click());
  await page.waitForSelector('a[data-e2e="video-share-repost"]', { state: 'visible', timeout: 15000 });
  let removed = 0;
  for (;;) {
    await sleep(1800);
    const removedNow = await page.evaluate(re => {
      const btn = [...document.querySelectorAll('a[data-e2e="video-share-repost"]')]
        .find(a => a.offsetParent && new RegExp(re, 'i').test(a.getAttribute('aria-label') || ''));
      if (btn) btn.click();
      return !!btn;
    }, REMOVE_LABEL.source);
    if (removedNow) { removed++; total++; await sleep(1200); }
    process.stdout.write(`\rУдалено: ${total}   `);
    const hasNext = await page.evaluate(() => {
      const next = document.querySelector('button[data-e2e="arrow-right"]');
      if (!next || next.disabled) return false;
      next.click();
      return true;
    });
    if (!hasNext) break;
  }
  process.stdout.write('\n');
  return removed;
}

try {
  await ensureLogin();
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    console.log(round === 1 ? 'Ищу репосты...' : 'Проверяю, остались ли репосты...');
    const found = await openReposts();
    if (!found) {
      console.log(round === 1 ? 'Репостов нет 🎉' : `✅ Готово! Удалено всего: ${total}. Репостов больше нет.`);
      break;
    }
    if (round === 1) {
      console.log(`Нашёл ~${found} (может оказаться больше: TikTok показывает список не целиком).`);
      if (!yes) {
        const a = await rl.question('Вернуть репосты потом нельзя. Удалить все? [y/N] ');
        if (!/^(y|yes|д|да)$/i.test(a.trim())) { console.log('Отменено.'); break; }
      }
      console.log('Удаляю. Не закрывай окно Chrome. Остановить: Ctrl+C');
    } else {
      console.log(`Осталось ещё ~${found}, проход ${round}.`);
    }
    if ((await removePass()) === 0) {
      console.log('В этом проходе ничего не удалилось. Возможно, TikTok поменял сайт.');
      break;
    }
    if (round === MAX_ROUNDS) console.log(`Сделал ${MAX_ROUNDS} проходов, удалено ${total}. Запусти ещё раз, если что-то осталось.`);
  }
} catch (e) {
  console.error(`\nОшибка: ${e.message}\nУдалено до ошибки: ${total}`);
  process.exitCode = 1;
} finally {
  rl.close();
  await ctx.close().catch(() => {});
}
