// Essai du chargement du moteur des portraits dans Chromium (ADR 0024, § 3 ; LISEZMOI.md).
//
// node tools/portrait-control/engine.cjs <adresse> <dossier> [pc|pixel5] [abort|offline|normal]
//
// Une partie Petite de la graine pixelciv, deux groupes apparus en pause (?crowd=60), le panneau
// de débogage ouvert mais caché. Selon le mode :
// - abort : la première requête du bloc portraitEngine-*.js, celle du préchargement au repos, est
//   coupée, puis la route rétablie. Trois fiches s'ouvrent : aucune autre requête, le fond seul, et
//   le panneau dit l'échec. La page rechargée, le moteur se charge.
// - offline : le contexte passe hors ligne dès que le réseau se tait (les fichiers du jeu chargés,
//   le monde en génération), avant le préchargement. Aucune requête, le panneau dit « hors ligne »
//   et trois fiches montrent le fond. Le réseau revenu, le moteur se charge seul, et la fiche
//   ouverte montre son portrait sans autre appui. Passer hors ligne au monde affiché faisait une
//   course sur PC, où le préchargement part avant que Playwright ne coupe le réseau.
// - normal : le témoin, moteur chargé au repos et portraits dessinés.
// Écrit <dossier>/<appareil>-<mode>.json et une capture du portrait de chaque fiche ; sort en
// erreur si l'attendu manque.
//
// Playwright n'est pas une dépendance du projet : le script le prend là où Node le trouve.
//
// Un script CommonJS, hors des programmes TypeScript : Node lui fournit require, process et
// console ; la page, window, document et performance.
/* global require, process, console, window, document, setTimeout, URL */
/* eslint-disable @typescript-eslint/no-require-imports -- un script CommonJS lancé par Node */
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');

const [base, out, device = 'pc', mode = 'abort'] = process.argv.slice(2);
if (base === undefined || out === undefined) {
  console.error('usage : node engine.cjs <adresse> <dossier> [pc|pixel5] [abort|offline|normal]');
  process.exit(2);
}
const touch = device === 'pixel5';
const DEVICES = {
  pc: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  pixel5: devices['Pixel 5'],
};
const address = new URL('?seed=pixelciv&size=small&zoom=4&at=491,97&crowd=60', base).href;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Les fiches reçues du worker, notées dans la page. */
const WATCH = () => {
  window.__inspections = [];
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', (event) => {
        const m = event.data;
        if (m === null || typeof m !== 'object' || m.type !== 'inspection') return;
        window.__inspections.push({
          person: m.person === undefined ? undefined : { id: m.person.id, stage: m.person.stage },
          group: m.group === undefined ? undefined : { id: m.group.id },
        });
      });
    }
  };
};

async function press(locator) {
  if (touch) {
    await locator.evaluate((el) => el.scrollIntoView({ block: 'center' })).catch(() => undefined);
    await locator.tap({ timeout: 30000 });
  } else await locator.click({ timeout: 30000 });
}

async function waitFor(check, timeout) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) return undefined;
    await sleep(250);
  }
}

/** Le panneau de débogage ouvert mais caché : sa ligne « Portraits » se lit, sans recevoir d'appui. */
async function openDebug(page) {
  await page.addStyleTag({ content: 'html.nodebug .debug-panel { display: none !important; }' });
  await page.evaluate(() => document.documentElement.classList.add('nodebug'));
  if (touch) await page.locator('.debug-toggle').tap();
  else await page.keyboard.press('F3');
  await page.waitForSelector('.debug-panel', { state: 'attached' });
}

async function portraitLine(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('.debug-panel .debug-row')];
    const row = rows.find((r) => /Portraits/.test(r.textContent ?? ''));
    return (row?.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
}

/** Couleurs du canevas du portrait, vingt au plus ; -1 sans fiche. */
async function portraitColors(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas.portrait');
    if (canvas === null) return -1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const colors = new Set();
    for (let i = 0; i < data.length && colors.size < 20; i += 4) {
      colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    }
    return colors.size;
  });
}

/** La fiche du groupe de la première entrée de la chronique, puis celle de son membre `index`. */
async function openMember(page, index) {
  await page.keyboard.press('Escape');
  if ((await page.locator('.chronicle-entries').count()) === 0) {
    await press(page.getByRole('button', { name: 'Chronique', exact: true }));
  }
  const entries = page.locator('.chronicle-entries li button.sheet-link');
  await entries.first().waitFor({ timeout: 30000 });
  const count = await entries.count();
  for (let e = 0; e < count; e++) {
    const before = await page.evaluate(() => window.__inspections.length);
    await press(entries.nth(e));
    const sheet = (n) => window.__inspections.slice(n).find((x) => x.group ?? x.person);
    const got = await waitFor(() => page.evaluate(sheet, before), 10000);
    if (got?.group === undefined) continue;
    const next = await page.evaluate(() => window.__inspections.length);
    await press(page.locator('.panel.sheet .sheet-links button').nth(index));
    const person = await waitFor(
      () => page.evaluate((n) => window.__inspections.slice(n).find((x) => x.person), next),
      20000,
    );
    // La fiche se rafraîchit chaque seconde : deux rafraîchissements.
    await sleep(2500);
    return person?.person;
  }
  throw new Error('aucune fiche de groupe dans la chronique');
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext(DEVICES[device]);
  await context.addInitScript(WATCH);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const requests = [];
  let cut = mode === 'abort';
  await page.route(/portraitEngine-[^/]*\.js/, (route) => {
    requests.push({ at: Date.now(), aborted: cut });
    if (!cut) return route.continue();
    cut = false;
    return route.abort('failed');
  });
  const result = { device, mode, address, steps: [] };
  const note = async (label, extra = {}) => {
    const step = {
      label,
      requests: requests.length,
      line: await portraitLine(page),
      colors: await portraitColors(page),
      ...extra,
    };
    result.steps.push(step);
    console.log(JSON.stringify(step));
    return step;
  };
  const failures = [];
  const expect = (ok, what) => {
    if (!ok) failures.push(what);
  };

  // Hors ligne : dès que le réseau se tait, avant que le monde ne s'affiche et ne demande le moteur.
  await page.goto(address, { waitUntil: mode === 'offline' ? 'networkidle' : 'load' });
  if (mode === 'offline') await context.setOffline(true);
  result.requestsBeforeOffline = requests.length;
  await page.waitForSelector('.time-date', { timeout: 300000 });
  await openDebug(page);
  // Le préchargement au repos : requestIdleCallback, cinq secondes au plus.
  await sleep(8000);
  const shown = await note('monde affiché, après le préchargement');
  expect(
    shown.requests === (mode === 'offline' ? 0 : 1),
    'une requête du bloc au repos, aucune hors ligne',
  );
  for (let index = 0; index < 3; index++) {
    const person = await openMember(page, index);
    const step = await note(`fiche ${String(index + 1)}`, { person });
    const file = path.join(out, `${device}-${mode}-fiche-${String(index + 1)}.png`);
    await page.locator('canvas.portrait').screenshot({ path: file, scale: 'device' });
    if (mode === 'normal')
      expect(step.colors > 6, `portrait dessiné à la fiche ${String(index + 1)}`);
    else expect(step.colors <= 2, `le fond seul à la fiche ${String(index + 1)}`);
  }
  const last = result.steps.at(-1);
  if (mode === 'abort') {
    expect(last.requests === 1, 'aucune requête après l’échec');
    expect(/échec, recharger la page/.test(last.line), 'le panneau dit l’échec');
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.time-date', { timeout: 300000 });
    await openDebug(page);
    const ready = await waitFor(async () => /prêt/.test(await portraitLine(page)), 60000);
    const step = await note('page rechargée', { ready: ready === true });
    expect(step.ready && step.requests === 2, 'le moteur chargé après le rechargement');
  }
  if (mode === 'offline') {
    expect(last.requests === 0 && /hors ligne/.test(last.line), 'hors ligne : aucune requête');
    await context.setOffline(false);
    const ready = await waitFor(async () => /prêt/.test(await portraitLine(page)), 60000);
    const drawn = await waitFor(async () => (await portraitColors(page)) > 6, 15000);
    const step = await note('réseau revenu, fiche ouverte', {
      ready: ready === true,
      drawn: drawn === true,
    });
    const file = path.join(out, `${device}-${mode}-revenu.png`);
    await page.locator('canvas.portrait').screenshot({ path: file, scale: 'device' });
    expect(
      step.ready && step.drawn && step.requests === 1,
      'le moteur et le portrait, le réseau revenu',
    );
  }
  if (mode === 'normal') expect(last.requests === 1, 'une seule requête du bloc');
  result.errors = errors;
  result.failures = failures;
  fs.writeFileSync(path.join(out, `${device}-${mode}.json`), JSON.stringify(result, null, 1));
  console.log(failures.length === 0 ? 'conforme' : `écarts : ${failures.join(' ; ')}`);
  await context.close();
  await browser.close();
  if (failures.length > 0 || errors.length > 0) process.exit(1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
