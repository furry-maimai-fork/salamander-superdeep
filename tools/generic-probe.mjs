// Calls the generic SuperDeep lyric engine (the dynamic API present in the official stage WASM).
// This is a low-level ABI probe: one short line, one glyph key, no filled atlas yet.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const binary = fs.readFileSync(path.resolve(here, '../vendor/generic-stage/stage-generic.wasm'));
export const loadGeneric = () => new WebAssembly.Instance(new WebAssembly.Module(binary), {}).exports;

export function probe({ kind = 1, dir = 0, key = 0, glyphText = '我' } = {}) {
    const app = loadGeneric();
    app.memory.grow(80);
    let cursor = app.memory.buffer.byteLength - 131072;
    const align = () => { cursor = (cursor + 15) & ~15; return cursor; };
    const f32 = (values) => { const p = align(); new Float32Array(app.memory.buffer, p, values.length).set(values); cursor += values.length * 4; return p; };
    const u32 = (values) => { const p = align(); new Uint32Array(app.memory.buffer, p, values.length).set(values); cursor += values.length * 4; return p; };

    const scene = align();
    const dv = new DataView(app.memory.buffer);
    dv.setFloat32(scene + 0, 1280, true); dv.setFloat32(scene + 4, 720, true);
    dv.setFloat32(scene + 8, 100, true); dv.setFloat32(scene + 12, 600, true);
    dv.setInt32(scene + 16, 2048, true); dv.setInt32(scene + 20, 4096, true);
    dv.setInt32(scene + 24, 104, true); dv.setFloat32(scene + 28, 80, true);
    dv.setInt32(scene + 32, 1, true); dv.setInt32(scene + 36, 1, true); dv.setInt32(scene + 40, 1, true);
    dv.setInt32(scene + 44, 0, true); dv.setInt32(scene + 48, 0, true); dv.setInt32(scene + 52, kind, true);
    cursor += 56;
    const lineWordStart = u32([0, 1]);
    const wordGlyphStart = u32([0, 1]);
    const lineTimes = f32([0, 10]);
    const lineFlags = u32([0]);
    const glyphData = f32([key, 1, 0, 10, dir]);
    const stage = app.ls_stage_build(scene, lineWordStart, wordGlyphStart, lineTimes, lineFlags, glyphData, 0, 0);
    console.log('stage', stage, 'usesCity', stage ? app.ls_stage_uses_city(stage) : null);
    if (!stage) return;
    const frame = app.ls_frame_new();
    const slots = u32([0]);
    const out = align();
    new Uint32Array(app.memory.buffer, out, 16).fill(0);
    app.ls_frame_render(frame, stage, slots, 1, 3.0, 0, 1, 0, 0, 1, 0, 0, out);
    const view = new Uint32Array(app.memory.buffer, out, 16);
    console.log('view words', Array.from(view));
    console.log('high_rate', view[8]);
    const commands = view[7] ? Array.from(new Uint32Array(app.memory.buffer, view[6], Math.min(view[7] * 3, 300))) : [];
    console.log('commands', commands);
    console.log('city_pipeline', app.ls_city_pipeline(stage), 'typo_field', app.ls_frame_typo_field(frame));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (process.argv[2] === 'sweep') {
        for (const kind of [0, 1, 2, 3]) for (const dir of [0, 1, 2, 3, 4]) {
            try { console.log('TRY', kind, dir); probe({ kind, dir }); } catch (error) { console.log('FAIL', kind, dir, error.message); }
        }
    } else probe();
}
