#!/usr/bin/env node
// Render the four switchable looks of the single unified mod from its actual packaged client.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHarness, mountInHarness, demoLines, demoThemes } from './harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'previews');
fs.mkdirSync(OUT, { recursive: true });
for (const name of fs.readdirSync(OUT)) if (name.endsWith('.jpg')) fs.rmSync(path.join(OUT, name));

const lines = demoLines();
const song = { title: '夜行线', artist: 'SuperDeep Tribute', album: null };
const common = { width: 1280, height: 720, lines, song, theme: demoThemes.paper, staticMode: true };
const shots = [
    { style: 'city', time: 4.1, staticLineIndex: 1 },
    { style: 'hall', time: 8.7, staticLineIndex: 2 },
    { style: 'poster', time: 9.3, staticLineIndex: 2 },
    { style: 'smart', time: 13.0, staticLineIndex: 3 },
];

const harness = await launchHarness();
try {
    await harness.page.setViewportSize({ width: 1280, height: 720 });
    for (const shot of shots) {
        await harness.page.evaluate(() => { window.__dynamicProbe = null; window.__dynamicError = null; });
        await mountInHarness(harness.page, harness.origin, {
            module: '/salamander-superdeep-mods/dist/mods/salamander-superdeep/client.mjs',
            ...common, ...shot, settings: { style: shot.style }, seed: `preview-${shot.style}`,
        });
        await harness.page.waitForFunction(() => window.__dynamicProbe?.atlasInfo(), null, { timeout: 60000 });
        await harness.page.waitForTimeout(350);
        const file = path.join(OUT, `${shot.style}.jpg`);
        await harness.page.locator('#host').screenshot({ path: file, type: 'jpeg', quality: 93 });
        console.log(`${shot.style}: ${fs.statSync(file).size} bytes -> previews/${shot.style}.jpg`);
    }
    if (harness.errors.length) throw new Error(harness.errors.map((error) => error.message).join('; '));
    // The single mod advertises one preview image to Folia, so pack one representative frame of
    // every style into that image as a 2×2 gallery. Individual frames remain beside it.
    const labels = { city: '城区', hall: '空间幕布', poster: '平面', smart: '智能转场' };
    const tiles = ['city', 'hall', 'poster', 'smart'].map((name) => {
        const data = fs.readFileSync(path.join(OUT, `${name}.jpg`)).toString('base64');
        return `<figure><img src="data:image/jpeg;base64,${data}"><figcaption><b>${labels[name]}</b><span>${name}</span></figcaption></figure>`;
    }).join('');
    const gallery = harness.page;
    await gallery.setViewportSize({ width: 1280, height: 720 });
    await gallery.setContent(`<!doctype html><meta charset="utf-8"><style>
        *{box-sizing:border-box}html,body{margin:0;width:1280px;height:720px;overflow:hidden;background:#0b0b0c;font-family:"Microsoft YaHei","Segoe UI",sans-serif}
        main{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;width:100%;height:100%;gap:3px;background:#0b0b0c;padding:3px}
        figure{position:relative;margin:0;overflow:hidden;background:#111}
        img{display:block;width:100%;height:100%;object-fit:cover}
        figcaption{position:absolute;left:14px;bottom:13px;display:flex;align-items:center;gap:9px;padding:7px 12px 7px 10px;background:rgba(10,10,12,.86);color:#f5f5f5;font-size:20px;line-height:1;border-left:4px solid #f4f4f4;letter-spacing:.04em}
        figcaption span{font-size:11px;letter-spacing:.16em;text-transform:uppercase;opacity:.55}
    </style><main>${tiles}</main>`);
    const sheet = path.join(OUT, 'superdeep.jpg');
    await gallery.screenshot({ path: sheet, type: 'jpeg', quality: 93 });
    console.log(`superdeep: ${fs.statSync(sheet).size} bytes -> previews/superdeep.jpg (2×2 gallery)`);
} finally {
    await harness.close();
}
