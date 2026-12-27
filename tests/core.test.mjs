import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
    clamp, lerp, smoothstep, easeOutCubic, hashString, hashInts, mulberry32, rgba, cssColorLuminance,
    parseCssColor, withAlpha, readableOn, luminance,
} from '../src/core/util.mjs';
import {
    buildGlyphTimeline, glyphFillProgress, splitCaptionRows, isCjkText, isSpaceGlyph,
    classifySmartLines, resolveLineIndex, normalizeLyricText,
} from '../src/core/lyrics.mjs';
import { LiveAudio } from '../src/core/audio.mjs';
import { posterGeometry, tickerMetrics } from '../src/core/poster.mjs';
import { demoLines } from '../tools/harness.mjs';
import {
    fallbackWordColorRanges, applyKeywordColors, keywordInkAndDim, keywordSlabColor,
} from '../src/core/keywords.mjs';
import { OFFICIAL_STAGE_BASE64 } from '../src/official/official-wasm.mjs';

test('math helpers clamp, interpolate and ease at their boundaries', () => {
    assert.equal(clamp(-3), 0);
    assert.equal(clamp(3), 1);
    assert.equal(clamp(5, -10, 10), 5);
    assert.equal(lerp(10, 20, 0.25), 12.5);
    assert.equal(smoothstep(0, 1, 0), 0);
    assert.equal(smoothstep(0, 1, 1), 1);
    assert.equal(smoothstep(0, 1, 0.5), 0.5);
    assert.equal(easeOutCubic(0), 0);
    assert.equal(easeOutCubic(1), 1);
    assert.equal(rgba([255, 0, 10], 0.5), 'rgba(255,0,10,0.5)');
    assert.ok(Math.abs(cssColorLuminance('#ffffff') - 1) < 1e-9);
    assert.ok(cssColorLuminance('rgb(0, 0, 0)') < 0.001);
});

test('hashes and seeded PRNG are deterministic and stable across calls', () => {
    assert.equal(hashString('superdeep'), hashString('superdeep'));
    assert.notEqual(hashString('superdeep'), hashString('SuperDeep'));
    assert.equal(hashInts(1, 2, 3), hashInts(1, 2, 3));
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 20; i += 1) assert.equal(a(), b());
    const c = mulberry32(43);
    assert.notEqual(a(), c());
});

test('grapheme timing stays inside each timed word and includes spaces', () => {
    const line = {
        fullText: '星 光', startTime: 1, endTime: 3,
        words: [
            { text: '星 ', startTime: 1, endTime: 2 },
            { text: '光', startTime: 2.2, endTime: 3 },
        ],
    };
    const glyphs = buildGlyphTimeline(line);
    assert.equal(glyphs.map((glyph) => glyph.ch).join(''), '星 光');
    assert.equal(glyphs.length, 3);
    assert.ok(isSpaceGlyph(glyphs[1].ch));
    assert.equal(glyphs[0].start, 1);
    assert.equal(glyphs[0].end, 1.5);
    assert.equal(glyphs[2].start, 2.2);
    assert.equal(glyphs[2].end, 3);
    assert.equal(glyphFillProgress(glyphs[0], 0), 0);
    assert.equal(glyphFillProgress(glyphs[0], 1.25), 0.5);
    assert.equal(glyphFillProgress(glyphs[0], 9), 1);
});

test('word timing without spaces falls back to an even in-word reveal', () => {
    const glyphs = buildGlyphTimeline({
        fullText: 'SuperDeep', startTime: 5, endTime: 8,
        words: [{ text: 'SuperDeep', startTime: 5, endTime: 6.8 }],
    });
    assert.equal(glyphs.length, 9);
    assert.equal(glyphs[0].start, 5);
    assert.ok(Math.abs(glyphs[4].end - 6.0) < 1e-9);
    assert.ok(Math.abs(glyphs[4].start - 5.8) < 1e-9);
    assert.equal(glyphs[8].end, 6.8);
});

test('lines without usable word records are spread over the whole line', () => {
    const glyphs = buildGlyphTimeline({ fullText: 'abc', startTime: 2, endTime: 5, words: [] });
    assert.deepEqual(glyphs.map((glyph) => [glyph.start, glyph.end]), [[2, 3], [3, 4], [4, 5]]);
    assert.deepEqual(buildGlyphTimeline(null), []);
});

test('caption splitting balances Chinese phrases and respects Latin word boundaries', () => {
    const cjk = buildGlyphTimeline({ fullText: '足以照亮整片星云', startTime: 0, endTime: 4, words: [] });
    const rows = splitCaptionRows(cjk);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].map((glyph) => glyph.ch).join(''), '足以照亮');
    assert.equal(rows[1].map((glyph) => glyph.ch).join(''), '整片星云');
    assert.deepEqual(rows.flat().map((glyph) => glyph.ch), [...'足以照亮整片星云']);

    const latin = buildGlyphTimeline({ fullText: 'we are the champions', startTime: 0, endTime: 4, words: [] });
    const latinRows = splitCaptionRows(latin);
    assert.equal(latinRows.length, 2);
    assert.equal(latinRows[0].map((glyph) => glyph.ch).join(''), 'we are the');
    assert.equal(latinRows[1].map((glyph) => glyph.ch).join(''), 'champions');
    for (const row of latinRows) {
        assert.ok(!isSpaceGlyph(row[0].ch));
        assert.ok(!isSpaceGlyph(row[row.length - 1].ch));
    }
    const single = buildGlyphTimeline({ fullText: 'SuperDeep', startTime: 0, endTime: 2, words: [] });
    assert.equal(splitCaptionRows(single).length, 1);
    assert.equal(splitCaptionRows([]).length, 1);
});

test('CJK detection accepts kana and hangul but not plain Latin lyrics', () => {
    assert.equal(isCjkText('夜行线'), true);
    assert.equal(isCjkText('夜行线 line'), true);
    assert.equal(isCjkText('夜行 line'), false);
    assert.equal(isCjkText('SuperDeep 2026'), false);
    assert.equal(isCjkText('   '), false);
    assert.equal(isSpaceGlyph(' '), true);
    assert.equal(isSpaceGlyph('光'), false);
});

test('active line resolution holds the last line during gaps and keeps -1 before start', () => {
    const lines = [
        { fullText: 'one', startTime: 2, endTime: 4 },
        { fullText: 'two', startTime: 6, endTime: 8 },
    ];
    const makeCtx = (hostIndex) => ({ lines, staticMode: false, getLineIndex: () => hostIndex });
    assert.equal(resolveLineIndex(makeCtx(-1), 1), -1);
    assert.equal(resolveLineIndex(makeCtx(0), 3), 0);
    assert.equal(resolveLineIndex(makeCtx(-1), 5), 0);
    assert.equal(resolveLineIndex(makeCtx(1), 7), 1);
    assert.equal(resolveLineIndex({ lines, staticMode: true, staticLineIndex: 1, getLineIndex: () => -1 }, 1), 1);
    assert.equal(resolveLineIndex({ lines: [], getLineIndex: () => -1 }, 1), -1);
});

test('Smart Cuts classification: explicit flags, repeats, title and fallback', () => {
    assert.equal(normalizeLyricText('  We are，the Champions! '), 'wearethechampions');
    const lines = [
        { fullText: 'Night Train', startTime: 0, endTime: 2 },
        { fullText: 'first verse', startTime: 2, endTime: 4 },
        { fullText: 'Hold the light', startTime: 4, endTime: 6, isChorus: true },
        { fullText: 'ordinary line', startTime: 6, endTime: 8 },
        { fullText: 'hold the light!', startTime: 8, endTime: 10 },
    ];
    const kinds = classifySmartLines(lines, { title: 'Night Train' });
    assert.equal(kinds[0].hall, true);
    assert.equal(kinds[0].title, true);
    assert.equal(kinds[1].hall, false);
    assert.equal(kinds[2].hall, true);
    assert.equal(kinds[4].hall, true);
    assert.equal(kinds[4].chorus, true);
    assert.equal(kinds[3].hall, false);
});

test('Smart Cuts classification has a conservative fallback for completely unflagged lyrics', () => {
    const lines = Array.from({ length: 6 }, (_, i) => ({ fullText: `line ${'abcdef'[i]}`, startTime: i * 2, endTime: i * 2 + 1.5 }));
    const kinds = classifySmartLines(lines, { title: 'unrelated title' });
    assert.equal(kinds[0].hall, false);
    assert.equal(kinds[1].hall, false);
    assert.equal(kinds[2].hall, false);
    assert.equal(kinds[3].hall, true);
    assert.equal(kinds[4].hall, true);
    assert.equal(kinds[5].hall, true);
    assert.equal(kinds[3].inferred, true);
    const tiny = classifySmartLines(lines.slice(0, 2), { title: 'unrelated' });
    assert.ok(tiny.every((kind) => !kind.hall));
});

test('audio envelope detects bass onsets and decays after the hit', () => {
    const audio = new LiveAudio('unit-test');
    const bands = { bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 };
    const ctx = { audio: { getBands: () => bands, getSpectrum: () => null } };
    bands.bass = 0.5;
    audio.update(ctx, 1000, 0.1, false);
    assert.equal(audio.pulse, 1);
    bands.bass = 0.05;
    audio.update(ctx, 1016, 0.116, false);
    assert.ok(audio.pulse > 0.8 && audio.pulse < 1);
    let last = audio.pulse;
    for (let i = 1; i <= 10; i += 1) {
        audio.update(ctx, 1016 + i * 16, 0.116 + i * 0.016, false);
        assert.ok(audio.pulse <= last);
        last = audio.pulse;
    }
    assert.ok(audio.pulse < 0.35);
});

test('spectrum energies stay normalized and respond to live FFT data', () => {
    const audio = new LiveAudio('poster');
    const bands = { bass: 0.3, lowMid: 0.2, mid: 0.2, vocal: 0.2, treble: 0.2 };
    const ctx = { audio: { getBands: () => bands, getSpectrum: () => null } };
    audio.update(ctx, 0, 1.2, false);
    const fallback = Array.from(audio.energies(ctx, 1.2, 22));
    assert.equal(fallback.length, 22);
    for (const value of fallback) assert.ok(value >= 0.04 && value <= 1);
    const spectrum = new Uint8Array(512);
    for (let i = 0; i < spectrum.length; i += 1) spectrum[i] = (i * 17) % 256;
    const liveCtx = { audio: { getBands: () => bands, getSpectrum: () => spectrum } };
    audio.update(liveCtx, 32, 1.232, false);
    const live = Array.from(audio.energies(liveCtx, 1.232, 22));
    assert.ok(live.some((value, i) => Math.abs(value - fallback[i]) > 0.02));
    for (const value of live) assert.ok(value >= 0 && value <= 1);
});

test('poster geometry remains centred and fits any stage and the ticker stays inside it', () => {
    for (const [width, height] of [[600, 300], [720, 860], [1280, 720], [1920, 1080]]) {
        const geometry = posterGeometry(width, height);
        assert.ok(geometry.pageW <= width * 0.88 + 1e-6);
        assert.ok(geometry.pageH <= height * 0.90 + 1e-6);
        assert.ok(Math.abs(geometry.ox - (width - geometry.pageW) / 2) < 1e-6);
    }
    const line = demoLines()[2];
    const metrics = tickerMetrics({ width: 1280, height: 720 }, line, { fontScale: 1, weight: 600 });
    assert.ok(metrics.height >= 38);
    assert.ok(metrics.centerY - metrics.height / 2 > 0);
    assert.ok(metrics.centerY + metrics.height / 2 < 720);
});

test('host keyword colours map onto graphemes through buildWordColorRanges', () => {
    const line = { fullText: '我们把微光折进眼睛', startTime: 0, endTime: 4, words: [] };
    const glyphs = buildGlyphTimeline(line);
    let calls = 0;
    const folium = {
        lyrics: {
            buildWordColorRanges(text, colors) {
                calls += 1;
                assert.equal(text, line.fullText);
                assert.equal(colors[0].color, '#ffb020');
                return [{ startOffset: 3, endOffset: 5, color: '#ffb020', priority: 199 }];
            },
        },
    };
    const theme = { wordColors: [{ word: '微光', color: '#ffb020' }] };
    applyKeywordColors(folium, { getTheme: () => theme }, line, glyphs);
    assert.equal(calls, 1);
    assert.equal(glyphs[3].ch, '微');
    assert.equal(glyphs[4].ch, '光');
    assert.equal(glyphs[3].color, '#ffb020');
    assert.equal(glyphs[4].color, '#ffb020');
    assert.equal(glyphs[2].color, undefined);
    assert.equal(glyphs[5].color, undefined);
});

test('keyword colours still work without the host helper and prefer longer overlapping words', () => {
    const ranges = fallbackWordColorRanges('Hold the LIGHT, light!', [
        { word: 'light', color: '#22d3ee' },
        { word: 'LIGHT', color: '#ff3366' },
    ]);
    assert.equal(ranges.length, 2);
    assert.equal(ranges[0].color, '#22d3ee');
    assert.equal(ranges[1].color, '#22d3ee');
    const overlap = fallbackWordColorRanges('微光里的一束光', [
        { word: '光', color: '#00ffff' },
        { word: '微光', color: '#ff66cc' },
    ]);
    assert.equal(overlap[0].color, '#ff66cc');
    assert.equal(overlap[0].startOffset, 0);
    assert.equal(overlap[0].endOffset, 2);
    assert.equal(overlap[1].startOffset, 6);
    assert.equal(overlap[1].color, '#00ffff');
    const glyphs = buildGlyphTimeline({ fullText: '微光里的一束光', startTime: 0, endTime: 3, words: [] });
    applyKeywordColors({}, { getTheme: () => ({ wordColors: [{ word: '微光', color: '#ff66cc' }, { word: '光', color: '#00ffff' }] }) }, { fullText: '微光里的一束光' }, glyphs);
    assert.equal(glyphs[0].color, '#ff66cc');
    assert.equal(glyphs[1].color, '#ff66cc');
    assert.equal(glyphs[6].color, '#00ffff');
    assert.equal(glyphs[3].color, undefined);
});

test('keyword colour helpers keep host colours readable without replacing monochrome fallbacks', () => {
    assert.deepEqual(parseCssColor('#22d3ee'), [34, 211, 238]);
    assert.deepEqual(parseCssColor('#f0a'), [255, 0, 170]);
    assert.deepEqual(parseCssColor('rgb(12, 34, 56)'), [12, 34, 56]);
    assert.equal(parseCssColor('not-a-colour'), null);
    assert.equal(withAlpha('#22d3ee', 0.5), 'rgba(34,211,238,0.5)');
    const dark = { paper: [2, 2, 3], ink: [244, 244, 246], dark: true };
    const light = { paper: [255, 255, 255], ink: [8, 8, 10], dark: false };
    const orange = keywordInkAndDim('#ffb020', dark);
    assert.equal(orange.ink, 'rgb(255,176,32)');
    assert.ok(orange.dim.includes('0.66'));
    // Dark keyword colours are lifted on the night page, while light ones are lowered on paper.
    const lifted = readableOn('#102050', dark.paper);
    assert.ok(luminance(...parseCssColor(lifted)) >= 0.23);
    const lowered = readableOn('#fff080', light.paper);
    assert.ok(luminance(...parseCssColor(lowered)) <= 0.76);
    const slab = keywordSlabColor('#22d3ee', { slab: [255, 255, 255] });
    assert.ok(luminance(...parseCssColor(slab)) <= 0.71);
});

test('vendored official stage payload is the byte-exact player.huberhayu.com WASM', () => {
    const binary = Buffer.from(OFFICIAL_STAGE_BASE64, 'base64');
    assert.equal(binary.length, 466005);
    assert.equal(crypto.createHash('sha256').update(binary).digest('hex'), '061f709b08f6aa3ea246d663e5337fa7c4f9ef05e647fe786e2306609abdc27d');
    const module = new WebAssembly.Module(binary);
    const exports = WebAssembly.Module.exports(module).map((entry) => entry.name);
    for (const name of ['memory', 'render', 'resize', 'duration', 'city', 'field', 'blur_taps']) assert.ok(exports.includes(name), `official WASM export ${name} missing`);
    const instance = new WebAssembly.Instance(module, {});
    assert.equal(instance.exports.duration(0), 144);
});
