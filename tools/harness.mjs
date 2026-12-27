// Deterministic browser harness for rendering and exercising the mods without a music library.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../../folia-major/node_modules/playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = path.resolve(ROOT, '..');

const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
};

export const startStaticServer = async () => {
    const server = http.createServer((req, res) => {
        try {
            const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
            if (pathname === '/__superdeep__.html') {
                res.writeHead(200, { 'content-type': MIME['.html'] });
                res.end('<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#111;overflow:hidden}#host{position:relative;overflow:hidden;background:#000}</style><div id="host"></div>');
                return;
            }
            const target = path.resolve(WORKSPACE, `.${pathname}`);
            if (!target.startsWith(WORKSPACE)) {
                res.writeHead(403);
                res.end();
                return;
            }
            if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
                res.writeHead(404);
                res.end('not found');
                return;
            }
            res.writeHead(200, {
                'content-type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream',
                'cache-control': 'no-store',
            });
            fs.createReadStream(target).pipe(res);
        } catch (error) {
            res.writeHead(500);
            res.end(String(error));
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    return { server, origin: `http://127.0.0.1:${port}` };
};

export const launchHarness = async ({ deviceScaleFactor = 1 } = {}) => {
    const { server, origin } = await startStaticServer();
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error));
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(new Error(message.text()));
    });
    await page.goto(`${origin}/__superdeep__.html`);
    return {
        page, origin, errors,
        close: async () => {
            await browser.close();
            await new Promise((resolve) => server.close(resolve));
        },
    };
};

/**
 * Dynamic equivalent of a Folia mount. Production mods load from mods/<id>/client.mjs; source
 * modules use src/entries/<id>.mjs. Returns metrics useful for assertions after the first frame.
 */
export const mountInHarness = async (page, origin, options) => {
    return page.evaluate(async ({ origin, options }) => {
        const host = document.getElementById('host');
        try { window.__superdeep?.dispose?.(); } catch { /* an earlier test mount may already be gone */ }
        host.replaceChildren();
        host.style.width = `${options.width}px`;
        host.style.height = `${options.height}px`;
        document.body.style.width = `${options.width}px`;
        document.body.style.height = `${options.height}px`;
        host.style.background = options.theme?.isDaylight ? '#fff' : '#000';
        const moduleUrl = options.module.startsWith('/') ? options.module : `/${options.module}`;
        const mod = await import(`${origin}${moduleUrl}?v=${Date.now()}-${Math.random()}`);
        let definition = null;
        const registered = [];
        let keywordCalls = 0;
        const folium = {
            host: { folia: { version: '0.8.4-harness', name: 'SuperDeep harness' } },
            lyrics: {
                // The real host exposes this helper; the harness mirrors its non-overlapping spans.
                segmentWords(line) {
                    const text = String(line?.fullText ?? '');
                    if (Array.isArray(line?.wordSegments) && line.wordSegments.map((part) => part.segment ?? part.text ?? '').join('') === text) return line.wordSegments.map((part) => ({ ...part }));
                    const segments = [];
                    const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
                    for (const part of segmenter.segment(text)) segments.push({ segment: part.segment, index: part.index, isWordLike: Boolean(part.isWordLike) });
                    return segments;
                },
                buildWordColorRanges(fullText, wordColors) {
                    keywordCalls += 1;
                    const text = String(fullText ?? '');
                    const claimed = new Uint8Array(text.length);
                    const found = [];
                    const entries = (Array.isArray(wordColors) ? wordColors : [])
                        .filter((entry) => entry && typeof entry.word === 'string' && entry.word.length > 0)
                        .map((entry, index) => ({ ...entry, index }))
                        .sort((a, b) => b.word.length - a.word.length || a.index - b.index);
                    for (const entry of entries) {
                        const haystack = text.toLocaleLowerCase();
                        const needle = entry.word.toLocaleLowerCase();
                        let from = 0;
                        let at = haystack.indexOf(needle, from);
                        while (at >= 0) {
                            const end = at + needle.length;
                            let free = true;
                            for (let i = at; i < end; i += 1) if (claimed[i]) free = false;
                            if (free) {
                                for (let i = at; i < end; i += 1) claimed[i] = 1;
                                found.push({ startOffset: at, endOffset: end, color: entry.color, priority: needle.length * 100 - at });
                            }
                            from = at + Math.max(1, needle.length);
                            at = haystack.indexOf(needle, from);
                        }
                    }
                    return found.sort((a, b) => a.startOffset - b.startOffset);
                },
            },
            theme: {
                resolveFontStack: (theme) => theme.fontFamily || '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif',
                resolveFontWeight: (theme, fallback) => theme.fontWeight ?? fallback,
            },
            registries: {
                visualizers: {
                    register(def) { definition = def; registered.push(def); return { dispose() {} }; },
                },
            },
        };
        mod.default(folium);
        if (!definition) throw new Error('activate did not register a visualizer');
        const lines = options.lines;
        const callbacks = { frame: [], lyric: [], change: [], resize: [], dispose: [] };
        const size = { width: options.width, height: options.height };
        const theme = options.theme;
        const bands = { bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 };
        let spectrum = null;
        const settings = { ...(options.settings ?? {}) };
        const ctx = {
            lines, song: options.song ?? null, staticMode: Boolean(options.staticMode),
            staticLineIndex: options.staticLineIndex ?? null, seed: options.seed ?? 'harness-seed',
            isPreview: Boolean(options.staticMode),
            lyricTime: { get: () => options.time },
            getDuration: () => options.duration ?? 240,
            getLineIndex: () => {
                let at = -1;
                for (let i = 0; i < lines.length; i += 1) if (lines[i].startTime <= options.time && options.time < lines[i].endTime) at = i;
                return at;
            },
            isPaused: () => Boolean(options.paused),
            getTheme: () => theme,
            getSubtitleTheme: () => theme,
            getCoverUrl: () => null,
            getDisplay: () => ({ showText: options.showText !== false, lyricsFontScale: options.fontScale ?? 1 }),
            getSettings: () => settings,
            getSurface: () => ({ transparent: false, hostBackground: false }),
            getLayout: () => null,
            audio: {
                getBands: () => bands,
                getPower: () => 0.4,
                getSpectrum: () => spectrum,
            },
            onLyricTime(fn) { callbacks.lyric.push(fn); return () => {}; },
            onChange(fn) { callbacks.change.push(fn); return () => {}; },
            onFrame(fn) { callbacks.frame.push(fn); return () => {}; },
            onResize(fn) { callbacks.resize.push(fn); return () => {}; },
            every(ms, fn) { return () => {}; },
            onDispose(fn) { callbacks.dispose.push(fn); return () => {}; },
        };
        const dispose = definition.mount(host, ctx);
        // A real host reports onResize after layout; the harness does the same.
        callbacks.resize.forEach((fn) => fn(size));
        if (!options.staticMode && callbacks.frame.length > 0) {
            callbacks.frame.forEach((fn) => fn(1000 + options.time * 1000));
        }
        window.__superdeep = {
            host, definition, ctx, callbacks, dispose, settings, bands,
            get keywordCalls() { return keywordCalls; },
            setTime(t) {
                options.time = t;
                callbacks.lyric.forEach((fn) => fn(t));
            },
            setAudio(values) {
                Object.assign(bands, values);
                if (values.spectrum) spectrum = values.spectrum;
            },
            frame(timestamp) { callbacks.frame.forEach((fn) => fn(timestamp)); },
            async settle() { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); },
        };
        await window.__superdeep.settle();
        const canvases = [...host.querySelectorAll('canvas')];
        const canvas = canvases[canvases.length - 1];
        return {
            registered: registered.map((entry) => ({ id: entry.id, label: entry.label, order: entry.order, hostLayers: entry.hostLayers, settings: entry.settings })),
            canvas: canvas ? { width: canvas.width, height: canvas.height, cssWidth: canvas.getBoundingClientRect().width, cssHeight: canvas.getBoundingClientRect().height } : null,
            backgroundCanvas: canvases[0] ? { width: canvases[0].width, height: canvases[0].height } : null,
            canvasCount: canvases.length,
            hostChildren: host.children.length,
        };
    }, { origin, options });
};

export const captureHost = async (page, file) => {
    await page.locator('#host').screenshot({ path: file });
};

export const makeLine = (text, startTime, endTime, extras = {}) => ({
    fullText: text,
    startTime, endTime,
    words: [{ text, startTime, endTime }],
    renderHints: {
        rawDuration: endTime - startTime, timingClass: 'normal',
        renderEndTime: endTime + 0.5, lineTransitionMode: 'normal', wordRevealMode: 'normal',
    },
    ...extras,
});

export const demoLines = () => [
    makeLine('灯火把长街写成一封信', 0.0, 3.4),
    makeLine('晚风沿着屋檐轻轻穿行', 3.5, 7.1),
    makeLine('我们把微光折进眼睛', 7.2, 10.6, { isChorus: true }),
    makeLine('沿着夜色一直走到天明', 10.7, 14.6, { isChorus: true }),
    makeLine('远处的钟声落在水面', 14.8, 18.2),
    makeLine('每一盏灯都记得你的名字', 18.4, 22.2),
    makeLine('我们把微光折进眼睛', 22.5, 25.9, { isChorus: true }),
];

export const demoThemes = {
    night: {
        name: '夜行', backgroundColor: '#050506', primaryColor: '#f4f4f6', accentColor: '#b8c7ff',
        secondaryColor: '#8b8d96', fontStyle: 'sans', fontFamily: '"Microsoft YaHei", "Segoe UI", sans-serif',
        fontWeight: 600, animationIntensity: 'normal', isDaylight: false,
    },
    paper: {
        name: '白纸', backgroundColor: '#ffffff', primaryColor: '#0a0a0a', accentColor: '#111111',
        secondaryColor: '#777777', fontStyle: 'sans', fontFamily: '"Microsoft YaHei", "Segoe UI", sans-serif',
        fontWeight: 600, animationIntensity: 'normal', isDaylight: true,
    },
};
