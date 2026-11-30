// Drives the built page in headless Chromium: checks the main interactions and takes the pictures in docs/.
import { chromium } from 'playwright';
import { preview } from 'vite';
import assert from 'node:assert/strict';

const server = await preview({ preview: { port: 5283, strictPort: true }, logLevel: 'silent' });
const base = 'http://localhost:5283/';
const browser = await chromium.launch();
const problems = [];
const open = async (hash, opt = {}) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...opt });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${hash}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${hash}: ${e.message}`));
  await page.goto(`${base}#${hash}`);
  await page.waitForFunction(() => window.plumbline !== undefined && window.plumbline.store.doc.entities.length >= 0 && document.fonts.check('14px Plumbline'));
  await page.waitForTimeout(400);
  return page;
};
const state = (page) => page.evaluate(() => {
  const s = window.plumbline.store;
  return { dof: s.diag.dof, ok: s.diag.ok, entities: s.doc.entities.length, constraints: s.doc.constraints.length, types: s.doc.entities.map((e) => e.type), conflict: s.diag.conflict.length, message: s.message, t: s.t, name: s.doc.name };
});

try {
  // Every sample opens, solves and runs.
  const keys = ['bracket', 'gasket', 'fairing', 'gears', 'planetary', 'peaucellier', 'walker', 'geneva', 'cam', 'iris', 'spirograph', 'engine', 'coupler'];
  for (const k of keys) {
    const page = await open(k);
    const s = await state(page);
    assert.ok(s.ok, k);
    const ms = await page.evaluate(() => {
      const st = window.plumbline.store;
      if (!st.sys.animated) return 0;
      st.playing = false;
      const t0 = performance.now();
      for (let i = 0; i < 60; i++) st.setTime(st.t + 1 / 240);
      return (performance.now() - t0) / 60;
    });
    console.log(k.padEnd(12), `dof ${s.dof}`, ms ? `${ms.toFixed(2)} ms per step` : '');
    await page.close();
  }

  // Draw a rectangle, dimension it, drag, undo.
  let page = await open('bracket');
  await page.click('#files button:has-text("New")');
  await page.keyboard.press('r');
  await page.mouse.click(400, 300); await page.mouse.move(600, 400); await page.mouse.click(800, 600);
  let s = await state(page);
  assert.deepEqual([s.entities, s.constraints, s.dof], [8, 4, 4]);
  await page.keyboard.press('Escape');
  await page.mouse.click(600, 300); // the top edge
  await page.keyboard.press('d');
  await page.waitForSelector('#edit:not([hidden])');
  await page.fill('#edit', '40 + 2 * 5');
  await page.keyboard.press('Enter');
  s = await state(page);
  assert.equal(s.dof, 3);
  const width = () => page.evaluate(() => { const st = window.plumbline.store; return [...st.sys.measure(st.x).values()][0]; });
  assert.ok(Math.abs(await width() - 50) < 1e-6);
  const ids = await page.evaluate(() => window.plumbline.store.doc.entities.filter((e) => e.type === 'point').map((e) => e.id));
  const at = (id) => page.evaluate((i) => window.plumbline.screen(i), id);
  const [x0, y0] = await at(ids[0]);
  await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x0 + 60, y0 + 40, { steps: 12 }); await page.mouse.up();
  const [x1, y1] = await at(ids[0]);
  assert.ok(Math.hypot(x1 - x0 - 60, y1 - y0 - 40) < 2, `dragged to ${x1 - x0}, ${y1 - y0}`);
  assert.ok(Math.abs(await width() - 50) < 1e-6, 'the dimension held during the drag');
  await page.keyboard.press('Control+z');
  const [x2, y2] = await at(ids[0]);
  assert.ok(Math.hypot(x2 - x0, y2 - y0) < 1e-6, 'undo');
  // Fillet a corner, then select inside for mass properties.
  await page.keyboard.press('f');
  await page.mouse.click(...await at(ids[0]));
  await page.waitForSelector('#edit:not([hidden])', { timeout: 4000 });
  await page.fill('#edit', '6'); await page.keyboard.press('Enter');
  s = await state(page);
  assert.ok(s.ok && s.types.includes('arc') && s.dof === 3, JSON.stringify(s));
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  const [ax, ay] = await at(ids[0]), [cx, cy] = await at(ids[2]);
  await page.mouse.click((ax + cx) / 2, (ay + cy) / 2);
  await page.waitForSelector('text=Enclosed area');
  await page.click('text=Make a part of it');
  assert.equal(await page.evaluate(() => window.plumbline.store.built.filter((b) => b.region.length > 0).length), 1);
  // A line with inferred constraints: from a corner, level.
  await page.keyboard.press('l');
  const [bx, by] = await at(ids[2]);
  await page.mouse.click(bx, by); await page.mouse.move(bx + 120, by + 2); await page.mouse.click(bx + 120, by + 2);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  const last = await page.evaluate(() => window.plumbline.store.doc.constraints.at(-1).type);
  assert.equal(last, 'horizontal');
  // Trim a circle by that rectangle.
  await page.keyboard.press('c');
  await page.mouse.click(cx, (ay + cy) / 2); await page.mouse.click(cx + 50, (ay + cy) / 2 + 3);
  await page.keyboard.press('t');
  await page.mouse.click(cx + 50, (ay + cy) / 2 + 3);
  s = await state(page);
  assert.ok(s.types.filter((t) => t === 'arc').length === 2 && !s.types.includes('circle'), 'trim made an arc');
  // Two gears, resized and meshed from the panel.
  await page.keyboard.press('h');
  await page.mouse.click(300, 700);
  await page.fill('[aria-label=teeth]', '24'); await page.keyboard.press('Enter');
  await page.keyboard.press('h');
  await page.mouse.click(500, 700);
  const gears = await page.evaluate(() => { const st = window.plumbline.store, b = st.doc.entities.filter((e) => e.type === 'body'); st.sel.clear(); for (const g of b) st.sel.add(g.id); st.emit(); return b.map((g) => g.shape.teeth); });
  assert.deepEqual(gears, [24, 20]);
  await page.click('text=Gear mesh');
  s = await state(page);
  assert.ok(s.ok, 'gears meshed');
  await page.waitForTimeout(100);
  const lab = await page.evaluate(() => { const st = window.plumbline.store, c = st.doc.constraints.at(-1); return [c.id, window.plumbline.labels().find((l) => l.id === c.id).at]; });
  await page.mouse.dblclick(...lab[1]);
  await page.waitForSelector('#edit:not([hidden])');
  await page.keyboard.press('Escape');
  if (process.env.PEEK) await page.screenshot({ path: `${process.env.PEEK}/gears-tool.png` });
  // Share link brings the same drawing back.
  await page.click('text=Share link');
  await page.waitForFunction(() => location.hash.startsWith('#d='));
  const hash = await page.evaluate(() => location.hash.slice(1));
  const before = (await state(page)).entities;
  await page.close();
  page = await open(hash);
  assert.equal((await state(page)).entities, before);
  await page.close();

  // Conflict: named, then mended by erasing one of its members from the list.
  page = await open('conflict');
  s = await state(page);
  assert.equal(s.ok, false); assert.equal(s.conflict, 6);
  await page.screenshot({ path: 'docs/conflict.png' });
  await page.click('section .row:nth-of-type(6) .x');
  s = await state(page);
  assert.equal(s.ok, true, 'one erased constraint mends it');
  await page.close();

  // Parameters rebuild the part.
  page = await open('bracket');
  await page.click('text=Parameters');
  const area = () => page.evaluate(() => window.plumbline.store.diag.norm);
  await page.fill('[aria-label="Expression of w"]', '180');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  assert.ok(await area() < 1e-7);
  const w = await page.evaluate(() => { const st = window.plumbline.store, c = st.doc.constraints.find((q) => q.value === 'w'); return st.sys.measure(st.x).get(c.id); });
  assert.ok(Math.abs(w - 180) < 1e-6);
  await page.close();

  // Scrub a mechanism by dragging its joint.
  page = await open('coupler');
  await page.keyboard.press(' ');
  const crank = await page.evaluate(() => window.plumbline.store.doc.entities.find((e) => e.type === 'point' && !e.fixed).id);
  const [gx, gy] = await at(crank), t0 = (await state(page)).t;
  await page.mouse.move(gx, gy); await page.mouse.down(); await page.mouse.move(gx + 40, gy + 10, { steps: 10 }); await page.mouse.up();
  assert.notEqual((await state(page)).t, t0);
  await page.close();

  // Synthesis of a drawn loop in the worker.
  page = await open('coupler');
  await page.keyboard.press(' ');
  await page.keyboard.press('y');
  const loop = (a) => [560 + 170 * Math.cos(a) + 30 * Math.cos(2 * a), 420 + 100 * Math.sin(a) - 22 * Math.sin(2 * a)];
  await page.mouse.move(...loop(0)); await page.mouse.down();
  for (let i = 1; i <= 80; i++) await page.mouse.move(...loop(2 * Math.PI * i / 80));
  await page.mouse.up();
  await page.waitForFunction(() => window.plumbline.store.doc.name === 'Synthesised four-bar', undefined, { timeout: 60000 });
  console.log('synthesis:', (await state(page)).message);
  assert.ok((await state(page)).ok);
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/synthesis.png' });
  await page.close();

  // Pictures.
  for (const [key, file, t] of [['walker', 'mechanism', 0.12], ['gears', 'gears', 0.08], ['fairing', 'fairing', 0]]) {
    page = await open(key);
    await page.evaluate((q) => { const st = window.plumbline.store; st.playing = false; st.setTime(q); }, t);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `docs/${file}.png` });
    await page.close();
  }
  // The hero shows a part with its two bolt holes let loose, so both pencils are on the sheet.
  page = await open('bracket');
  await page.evaluate(() => { const st = window.plumbline.store; st.commit((d) => { d.constraints = d.constraints.filter((c) => c.value !== 'w - 40' && c.value !== 'foot / 2'); }); st.history.clear(); });
  assert.equal((await state(page)).dof, 2);
  await page.mouse.move(700, 80);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'docs/hero.png' });
  await page.close();
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  page = await open('peaucellier', phone);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.evaluate(() => { const st = window.plumbline.store; st.playing = false; st.setTime(0.12); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'docs/mobile.png' });
  await page.tap('#notes');
  await page.waitForTimeout(400);
  if (process.env.PEEK) await page.screenshot({ path: `${process.env.PEEK}/m-notes.png` });
  assert.ok(await page.isVisible('#panel.open'));
  await page.tap('#notes');
  await page.tap('#drawings');
  await page.waitForTimeout(300);
  assert.ok(await page.isVisible('#files'));
  if (process.env.PEEK) await page.screenshot({ path: `${process.env.PEEK}/m-gallery.png` });
  await page.close();
  assert.deepEqual(problems, []);
  console.log('browser checks passed');
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
process.exit(0);
