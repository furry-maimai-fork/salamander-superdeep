import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { launchHarness, mountInHarness, demoLines, demoThemes } from '../tools/harness.mjs';

const require = createRequire(import.meta.url);
const { PNG } = require('../../folia-major/node_modules/pngjs');
let harness;
before(async () => { harness = await launchHarness(); });
after(async () => { if (harness) await harness.close(); });

const MODULE = '/salamander-superdeep-mods/dist/mods/salamander-superdeep/client.mjs';
const snapshot = (overrides = {}) => mountInHarness(harness.page, harness.origin, {
    module: MODULE, width: 1280, height: 720, theme: demoThemes.paper,
    time: 1.5, staticMode: true, staticLineIndex: 0, lines: demoLines(),
    song: { title: '夜行线', artist: 'SuperDeep Tribute' }, seed: 'unified-integration',
    settings: { style: 'city' }, ...overrides,
});
const ready = async (overrides = {}) => {
    await harness.page.evaluate(() => { window.__dynamicProbe = null; window.__dynamicError = null; });
    const result = await snapshot(overrides);
    const w = overrides.width ?? 1280; const h = overrides.height ?? 720;
    await harness.page.waitForFunction(({ w, h }) => {
        const canvases = [...document.querySelectorAll('#host canvas')];
        return canvases.length === 1 && canvases[0].width === w && canvases[0].height === h && Boolean(window.__dynamicProbe?.atlasInfo());
    }, { w, h }, { timeout: 60000 });
    await harness.page.waitForTimeout(300);
    return result;
};
const stats = async () => {
    const png = PNG.sync.read(await harness.page.locator('#host').screenshot());
    let sum = 0; let sq = 0; let n = 0; let hash = 2166136261;
    for (let at = 0; at < png.data.length; at += 4 * 11) {
        const lum = Math.round(0.2126 * png.data[at] + 0.7152 * png.data[at + 1] + 0.0722 * png.data[at + 2]);
        sum += lum; sq += lum * lum; n += 1;
        hash ^= lum + ((png.data[at + 1] & 0xf0) << 2) + ((png.data[at + 2] & 0xf0) << 4);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    const mean = sum / n; return { mean, variance: sq / n - mean * mean, hash: hash >>> 0 };
};

test('unified mod registers exactly one visualizer named Salamander SuperDeep with four style choices', async () => {
    const result = await ready();
    assert.equal(result.registered.length, 1);
    assert.equal(result.registered[0].id, 'superdeep');
    assert.equal(result.registered[0].label['zh-CN'], 'Salamander SuperDeep');
    assert.equal(result.registered[0].order, 460);
    assert.deepEqual(result.registered[0].hostLayers, { background: false, subtitles: true });
    const setting = result.registered[0].settings?.find((item) => item.key === 'style');
    assert.equal(setting.type, 'select'); assert.equal(setting.defaultValue, 'smart');
    assert.deepEqual(setting.options.map((item) => item.value), ['smart', 'city', 'poster', 'hall']);
    assert.equal(result.hostChildren, 1);
    const info = await harness.page.evaluate(() => window.__dynamicProbe.atlasInfo());
    assert.ok(info.nonzero > 100);
});

test('all four styles render distinct native frames through the one entry', async () => {
    const cases = [['smart', 1.5, 0], ['city', 4.1, 1], ['hall', 8.7, 2], ['poster', 9.3, 2]];
    const hashes = [];
    for (const [style, time, staticLineIndex] of cases) {
        await ready({ settings: { style }, time, staticLineIndex });
        const s = await stats();
        assert.ok(s.variance > 25, `${style} variance ${s.variance}`);
        hashes.push(s.hash);
    }
    assert.equal(new Set(hashes).size, 4);
});

test('changing the style sub-setting swaps the native scene in place without changing visualizer', async () => {
    const result = await ready({ settings: { style: 'city' } });
    const before = await stats();
    await harness.page.evaluate(() => {
        window.__dynamicProbe = null;
        window.__superdeep.settings.style = 'smart';
        window.__superdeep.callbacks.change.forEach((fn) => fn());
    });
    await harness.page.waitForFunction(() => Boolean(window.__dynamicProbe?.atlasInfo()), null, { timeout: 60000 });
    await harness.page.waitForTimeout(350);
    const afterStyle = await stats();
    assert.notEqual(before.hash, afterStyle.hash);
    assert.equal(await harness.page.locator('#host canvas').count(), 1);
    assert.equal(result.registered[0].id, 'superdeep');
});

test('theme inversion and host keyword colour still work on native glyphs', async () => {
    await ready({ settings: { style: 'city' }, theme: demoThemes.night, time: 1.5 });
    assert.ok((await stats()).mean < 130);
    await ready({ settings: { style: 'city' }, time: 9.3, staticLineIndex: 2, theme: { ...demoThemes.paper, wordColors: [{ word: '微光', color: '#ff8a00' }] } });
    const png = PNG.sync.read(await harness.page.locator('#host').screenshot());
    let colored = 0;
    for (let i = 0; i < png.data.length; i += 4) {
        const [r, g, b] = [png.data[i], png.data[i + 1], png.data[i + 2]];
        if (r - g > 40 && g - b > 15) colored += 1;
    }
    assert.ok(colored > 1500, `expected host-coloured pixels, got ${colored}`);
});

test('portrait smart renders at actual phone dimensions and disposes cleanly', async () => {
    await ready({ settings: { style: 'smart' }, width: 720, height: 1280, time: 1.5 });
    assert.ok((await stats()).variance > 30);
    assert.equal(await harness.page.evaluate(() => { window.__superdeep.dispose?.(); return window.__superdeep.host.children.length; }), 0);
    assert.deepEqual(harness.errors.map((error) => error.message), []);
});
