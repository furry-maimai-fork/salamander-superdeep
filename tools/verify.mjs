#!/usr/bin/env node
// Release gate: Folia's manifest checker, self-contained ZIP integrity, checksums, previews and packaged clients.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { MODS } from '../src/metadata.mjs';
import { launchHarness, mountInHarness, demoLines, demoThemes } from './harness.mjs';

const require = createRequire(import.meta.url);
const { PNG } = require('../../folia-major/node_modules/pngjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CHECKER = path.resolve(ROOT, '..', 'folia-major', 'dev', 'folium', 'check.mjs');
const failures = [];
const check = (condition, message) => {
    if (!condition) throw new Error(message);
};
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const walk = (dir, prefix = '') => {
    const output = [];
    for (const name of fs.readdirSync(dir).sort()) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) output.push(...walk(full, `${prefix}${name}/`));
        else output.push(`${prefix}${name}`);
    }
    return output;
};

const sums = fs.readFileSync(path.join(DIST, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/);
const sumMap = new Map(sums.map((line) => {
    const [hash, relative] = line.trim().split(/\s+/);
    return [relative, hash];
}));

for (const meta of MODS) {
    const label = meta.id;
    try {
        const folder = path.join(DIST, 'mods', meta.id);
        const zip = path.join(DIST, 'zips', `${meta.id}-${meta.version ?? '1.0.0'}.zip`);
        check(fs.existsSync(folder) && fs.existsSync(zip), 'packaged folder or ZIP is missing');
        const files = walk(folder);
        const expectedFiles = meta.official
            ? ['mod.json', 'client.mjs', 'preview.jpg', 'README.md', 'lib/official/runtime.mjs', 'lib/official/official-wasm.mjs', 'lib/official/mount.mjs', 'lib/official/PROVENANCE.json']
            : ['mod.json', 'client.mjs', 'preview.jpg', 'README.md', 'LICENSE', 'lib/keywords.mjs', 'lib/poster.mjs', 'lib/hall.mjs', 'lib/city.mjs', 'lib/smart.mjs', 'lib/official/runtime.mjs', 'lib/official/official-wasm.mjs', 'lib/official/dynamic.mjs', 'lib/official/mount.mjs'];
        for (const required of expectedFiles) {
            check(files.includes(required), `package is missing ${required}`);
        }
        const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'mod.json'), 'utf8'));
        check(manifest.folium === 1 && manifest.id === meta.id && manifest.version === (meta.version ?? '1.0.0'), 'manifest identity differs');
        check(manifest.client === 'client.mjs' && manifest.preview === 'preview.jpg' && manifest.folia === '>=0.8.0', 'manifest entries differ');
        check(Array.isArray(manifest.permissions) === false, 'manifests do not need a permissions field');
        check(sumMap.get(`zips/${path.basename(zip)}`) === sha256(zip), 'SHA256SUMS does not match the ZIP');
        const preview = fs.readFileSync(path.join(folder, 'preview.jpg'));
        check(preview.length > 15000 && preview[0] === 0xff && preview[1] === 0xd8, 'preview.jpg is not a populated JPEG');

        // A ZIP is the install unit. Extract it with the system's bsdtar and require byte-identical files.
        const listing = spawnSync('tar', ['-tf', zip], { encoding: 'utf8', timeout: 30000 });
        check(listing.status === 0, `tar could not list the ZIP: ${listing.stderr}`);
        const listed = listing.stdout.trim().split(/\r?\n/).map((value) => value.replace(/\\/g, '/')).sort();
        check(JSON.stringify(listed) === JSON.stringify([...files].sort()), 'ZIP entries differ from the packaged folder');
        const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'superdeep-zip-'));
        try {
            const extracted = spawnSync('tar', ['-xf', zip, '-C', temp], { encoding: 'utf8', timeout: 30000 });
            check(extracted.status === 0, `tar could not extract the ZIP: ${extracted.stderr}`);
            const unpacked = walk(temp);
            check(JSON.stringify(unpacked) === JSON.stringify(files), 'extracted ZIP file list differs');
            for (const relative of files) {
                check(sha256(path.join(temp, relative)) === sha256(path.join(folder, relative)), `extracted bytes differ: ${relative}`);
            }
        } finally {
            fs.rmSync(temp, { recursive: true, force: true });
        }

        if (fs.existsSync(CHECKER)) {
            const checked = spawnSync(process.execPath, [CHECKER, folder], { encoding: 'utf8', timeout: 120000 });
            check(checked.status === 0, `Folia's static checker rejected ${label}: ${checked.stdout}${checked.stderr}`);
            check(/no problem found/.test(checked.stdout), 'Folia checker did not report a clean result');
            check(checked.stdout.includes(meta.name), 'Folia checker read a different manifest name');
        } else {
            console.log('note: sibling folia-major checkout not found; skipped its optional static checker');
        }
        console.log(`PASS ${label}: ${files.length} files, ZIP ${fs.statSync(zip).size} bytes, SHA/Folia check/extracted bytes match`);
    } catch (error) {
        failures.push(`${label}: ${error.message}`);
        console.error(`FAIL ${label}: ${error.message}`);
    }
}

// The clients that ship in the ZIPs must actually execute and mount in a browser with Folia's contract.
const harness = await launchHarness();
try {
    for (const meta of MODS) {
        try {
            const result = await mountInHarness(harness.page, harness.origin, {
                module: `/salamander-superdeep-mods/dist/mods/${meta.id}/client.mjs`,
                width: 960, height: 540, theme: demoThemes.night, lines: demoLines(),
                song: { title: '夜行线', artist: 'SuperDeep Tribute' }, seed: 'release-gate', time: meta.official ? 33.45 : 1.8,
                staticMode: true, staticLineIndex: meta.id === 'smart' ? 2 : 0,
            });
            check(result.registered.length === 1 && result.registered[0].label['zh-CN'] === meta.name, 'packaged client registered the wrong label');
            check(result.canvas && result.canvas.width === 960 && result.canvas.height === 540, 'packaged client did not mount its canvas');
            // WebGL + transparent overlay: wait for the official background to initialize, then
            // sample the composed window screenshot (a WebGL canvas has no 2D getImageData).
            await harness.page.waitForFunction(({ expected, native }) => {
                const canvases = [...document.querySelectorAll('#host canvas')];
                return canvases.length === expected && canvases[0].width === 960 && canvases[0].height === 540
                    && (!native || Boolean(window.__dynamicProbe?.atlasInfo()));
            }, { expected: 1, native: !meta.official }, { timeout: 60000 });
            await harness.page.waitForTimeout(180);
            const png = PNG.sync.read(await harness.page.locator('#host').screenshot());
            let sum = 0; let squares = 0; let count = 0;
            for (let at = 0; at < png.data.length; at += 4 * 13) {
                const lum = 0.2126 * png.data[at] + 0.7152 * png.data[at + 1] + 0.0722 * png.data[at + 2];
                sum += lum; squares += lum * lum; count += 1;
            }
            const variance = squares / count - (sum / count) ** 2;
            check(variance > 30, `packaged client drew an almost empty frame: ${variance}`);
            console.log(`PASS ${meta.id}: packaged client registers, mounts and paints (sampled luminance variance ${variance.toFixed(1)})`);
        } catch (error) {
            failures.push(`${meta.id} packaged client: ${error.message}`);
            console.error(`FAIL ${meta.id} packaged client: ${error.message}`);
        }
    }
    if (harness.errors.length > 0) failures.push(`browser errors: ${harness.errors.map((error) => error.message).join('; ')}`);
} finally {
    await harness.close();
}

if (failures.length > 0) {
    console.error(`\n${failures.length} verification failure(s):\n- ${failures.join('\n- ')}`);
    process.exit(1);
}
console.log(`\nAll ${MODS.length} independent mods passed the release gate.`);
