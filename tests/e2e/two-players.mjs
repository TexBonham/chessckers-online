// Two players and a spectator play a short online game against the Firebase emulators.
// Run with: npm run test:e2e (builds with VITE_USE_EMULATORS=1, needs Java for the emulators).
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { failedRequestLog } from './failed-requests.mjs';

const BASE = 'http://localhost:4173/chessckers-online/';
const preview = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' });
const fail = (msg) => { throw new Error(msg); };

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  fail('preview server did not start');
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
const errors = [];
const failedRequests = failedRequestLog();
async function player(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  failedRequests.watch(page, name);
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  return page;
}
const click = (page, sq) => page.click(`rect.cell[data-sq="${sq}"]`, { force: true });
const moves = (page) => page.locator('.move-list li').count();
async function waitFor(desc, fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  fail(`timed out waiting for: ${desc}`);
}

try {
  await waitForServer();
  const ana = await player('ana');
  const ben = await player('ben');
  const zoe = await player('zoe');

  await ana.goto(BASE);
  await ana.fill('.name-form input', 'Ana');
  await ana.click('.name-form button');
  await ana.waitForSelector('[data-action="create"]');
  await ana.click('[data-action="create"]');
  await ana.waitForURL(/#\/game\//);
  const gameUrl = ana.url();
  console.log('created', gameUrl);
  await waitFor('share link for the creator', async () => (await ana.locator('.share input').count()) === 1);

  await ben.goto(BASE);
  await ben.fill('.name-form input', 'Ben');
  await ben.click('.name-form button');
  await ben.waitForSelector('[data-action="join"]');
  for (const width of [1024, 1280, 1600]) {
    await ben.setViewportSize({ width, height: 900 });
    const overlaps = await ben.evaluate(() => {
      const games = document.querySelector('.games').getBoundingClientRect();
      return [...document.querySelectorAll('.lobby-start > .panel')].some((panel) => {
        const r = panel.getBoundingClientRect();
        return r.right > games.left && r.left < games.right && r.bottom > games.top && r.top < games.bottom;
      });
    });
    if (overlaps) {
      fail(`a lobby panel overlaps the games list at ${width}px wide`);
    }
  }
  await ben.setViewportSize({ width: 1280, height: 900 });
  await ben.click('[data-action="join"]');
  await ben.waitForURL(/#\/game\//);
  await waitFor('ana sees the game start', async () => (await ana.locator('.status').textContent())?.includes('Your move'));

  await click(ana, 'e2'); await click(ana, 'e4');
  await waitFor('first move saved', async () => (await moves(ana)) === 1);
  await click(ana, 'd2'); await click(ana, 'd4');
  await waitFor('ben sees both opening moves', async () => (await moves(ben)) === 2);
  await waitFor('ben to move', async () => (await ben.locator('.status').textContent())?.includes('Your move'));

  await click(ben, 'a6'); await click(ben, 'b5');
  await waitFor('ana sees the reply', async () => (await moves(ana)) === 3);

  await zoe.goto(BASE);
  await zoe.fill('.name-form input', 'Zoe');
  await zoe.click('.name-form button');
  await zoe.goto(gameUrl);
  await waitFor('spectator sees the moves', async () => (await moves(zoe)) === 3);
  if ((await zoe.locator('.banner').textContent())?.includes('watching') !== true) fail('spectator banner missing');
  for (const [who, page] of [['ana', ana], ['ben', ben], ['zoe', zoe]]) {
    if ((await page.locator('.warn').count()) !== 0) fail(`${who} sees the integrity warning`);
  }

  // A move by the wrong player is not possible: Ben clicks a chess pawn, nothing happens.
  await click(ben, 'g2'); await click(ben, 'g4');
  await new Promise((r) => setTimeout(r, 800));
  if ((await moves(ana)) !== 3) fail('a player moved the opponent\'s piece');

  ana.on('dialog', (d) => d.accept());
  await ana.click('[data-action="resign"]');
  await waitFor('everyone sees the result', async () =>
    (await ben.locator('.status').textContent())?.includes('Checkers wins by resignation') &&
    (await zoe.locator('.status').textContent())?.includes('Checkers wins by resignation'));

  if (errors.length) fail(`page errors:\n${errors.join('\n')}`);
  console.log('E2E PASSED');
} catch (err) {
  const lines = await failedRequests.report();
  if (lines.length) {
    console.error(`requests that came back with an error status:\n${lines.join('\n')}`);
  }
  throw err;
} finally {
  await browser.close();
  preview.kill();
}
