#!/usr/bin/env node
// Copies the shared core beside each entry and produces four self-contained mod folders and zip files.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MODS } from '../src/metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist');
const CORE = path.join(ROOT, 'src', 'core');

const rmrf = (target) => fs.rmSync(target, { recursive: true, force: true });
const write = (target, content) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
};

// Minimal deterministic ZIP writer (no third-party packer needed, timestamps fixed for reproducible builds).
const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
    }
    return table;
})();
const crc32 = (buffer) => {
    let crc = 0xffffffff;
    for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
};
const zipDirectory = (sourceDir, zipPath) => {
    const files = [];
    const walk = (dir, prefix) => {
        for (const name of fs.readdirSync(dir).sort()) {
            const full = path.join(dir, name);
            const stat = fs.statSync(full);
            if (stat.isDirectory()) walk(full, `${prefix}${name}/`);
            else files.push({ name: `${prefix}${name}`, data: fs.readFileSync(full) });
        }
    };
    walk(sourceDir, '');
    const local = [];
    const central = [];
    let offset = 0;
    const dosTime = 0;
    const dosDate = (1 << 5) | 1; // 1980-01-01
    for (const file of files) {
        const name = Buffer.from(file.name.replace(/\\/g, '/'), 'utf8');
        const compressed = zlib.deflateRawSync(file.data, { level: 9 });
        const crc = crc32(file.data);
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(0x0800, 6); // UTF-8 names
        header.writeUInt16LE(8, 8);
        header.writeUInt16LE(dosTime, 10);
        header.writeUInt16LE(dosDate, 12);
        header.writeUInt32LE(crc, 14);
        header.writeUInt32LE(compressed.length, 18);
        header.writeUInt32LE(file.data.length, 22);
        header.writeUInt16LE(name.length, 26);
        header.writeUInt16LE(0, 28);
        local.push(header, name, compressed);
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0);
        c.writeUInt16LE(0x0314, 4);
        c.writeUInt16LE(20, 6);
        c.writeUInt16LE(0x0800, 8);
        c.writeUInt16LE(8, 10);
        c.writeUInt16LE(dosTime, 12);
        c.writeUInt16LE(dosDate, 14);
        c.writeUInt32LE(crc, 16);
        c.writeUInt32LE(compressed.length, 20);
        c.writeUInt32LE(file.data.length, 24);
        c.writeUInt16LE(name.length, 28);
        c.writeUInt16LE(0, 30);
        c.writeUInt16LE(0, 32);
        c.writeUInt16LE(0, 34);
        c.writeUInt16LE(0, 36);
        c.writeUInt32LE(0x81a40000, 38); // regular file, rw-r--r--
        c.writeUInt32LE(offset, 42);
        central.push(c, name);
        offset += header.length + name.length + compressed.length;
    }
    const centralSize = central.reduce((sum, b) => sum + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    write(zipPath, Buffer.concat([...local, ...central, end]));
    return { files: files.length, size: fs.statSync(zipPath).size };
};

const licensePath = path.join(ROOT, 'LICENSE');
rmrf(path.join(OUT, 'mods'));
rmrf(path.join(OUT, 'zips'));
fs.mkdirSync(path.join(OUT, 'zips'), { recursive: true });

for (const meta of MODS) {
    const entrySource = path.join(ROOT, 'src', 'entries', `${meta.entry}.mjs`);
    if (!fs.existsSync(entrySource)) {
        console.warn(`skip ${meta.id}: entry not written yet`);
        continue;
    }
    const folder = path.join(OUT, 'mods', meta.id);
    write(path.join(folder, 'client.mjs'), fs.readFileSync(entrySource, 'utf8')
        .replaceAll("'../core/", "'./lib/")
        .replaceAll("'../metadata.mjs'", "'./lib/metadata.mjs'")
        .replaceAll("'../official/", "'./lib/official/"));
    if (meta.official) {
        for (const name of ['runtime.mjs', 'official-wasm.mjs', 'generic-wasm.mjs', 'generic-driver.mjs', 'generic-lyrics.mjs', 'mount.mjs']) {
            write(path.join(folder, 'lib', 'official', name), fs.readFileSync(path.join(ROOT, 'src', 'official', name)));
        }
        write(path.join(folder, 'lib', 'official', 'PROVENANCE.json'), fs.readFileSync(path.join(ROOT, 'src', 'official', 'PROVENANCE.json')));
    } else {
        for (const name of fs.readdirSync(CORE)) {
            if (name.endsWith('.mjs')) write(path.join(folder, 'lib', name), fs.readFileSync(path.join(CORE, name)));
        }
        write(path.join(folder, 'lib', 'metadata.mjs'), fs.readFileSync(path.join(ROOT, 'src', 'metadata.mjs')));
        // The four lyric-reactive styles now use the official film (with its wordmark commands hidden)
        // as their background, then paint real Folia lyrics over it in a transparent overlay.
        for (const name of ['runtime.mjs', 'official-wasm.mjs', 'generic-wasm.mjs', 'generic-driver.mjs', 'generic-lyrics.mjs', 'mount.mjs']) {
            write(path.join(folder, 'lib', 'official', name), fs.readFileSync(path.join(ROOT, 'src', 'official', name)));
        }
        write(path.join(folder, 'lib', 'official', 'dynamic.mjs'), fs.readFileSync(path.join(ROOT, 'src', 'official', 'dynamic.mjs'), 'utf8').replaceAll("'../core/", "'../"));
        write(path.join(folder, 'lib', 'official', 'PROVENANCE.json'), fs.readFileSync(path.join(ROOT, 'src', 'official', 'PROVENANCE.json')));
    }
    const manifest = {
        folium: 1,
        id: meta.id,
        name: meta.name,
        version: meta.version ?? '1.0.0',
        author: 'SuperDeep Tribute',
        description: meta.description,
        client: 'client.mjs',
        preview: 'preview.jpg',
        folia: '>=0.8.0',
    };
    write(path.join(folder, 'mod.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    write(path.join(folder, 'README.md'), meta.official ? readmeFor(meta) : fs.readFileSync(path.join(ROOT, 'README.md')));
    if (!meta.official && fs.existsSync(licensePath)) fs.copyFileSync(licensePath, path.join(folder, 'LICENSE'));
    const preview = path.join(ROOT, 'previews', `${meta.entry}.jpg`);
    if (fs.existsSync(preview)) fs.copyFileSync(preview, path.join(folder, 'preview.jpg'));
    if (meta.entry === 'superdeep') {
        for (const style of ['city', 'hall', 'poster', 'smart']) {
            const frame = path.join(ROOT, 'previews', `${style}.jpg`);
            if (fs.existsSync(frame)) {
                fs.mkdirSync(path.join(folder, 'previews'), { recursive: true });
                fs.copyFileSync(frame, path.join(folder, 'previews', `${style}.jpg`));
            }
        }
        const authorization = path.join(ROOT, 'UPSTREAM-AUTHORIZATION.md');
        const authorizationShot = path.join(ROOT, 'upstream-authorization-huberhayu.jpg');
        if (fs.existsSync(authorization)) {
            fs.copyFileSync(authorization, path.join(folder, 'UPSTREAM-AUTHORIZATION.md'));
            if (fs.existsSync(authorizationShot)) {
                fs.copyFileSync(authorizationShot, path.join(folder, 'upstream-authorization-huberhayu.jpg'));
            }
        }
    }
    const version = meta.version ?? '1.0.0';
    const archive = zipDirectory(folder, path.join(OUT, 'zips', `${meta.id}-${version}.zip`));
    console.log(`${meta.id}: ${archive.files} files, ${archive.size} bytes -> ${path.relative(ROOT, path.join(OUT, 'zips', `${meta.id}-${version}.zip`))}`);
}

write(path.join(OUT, 'MODS.json'), `${JSON.stringify(MODS.map(({ id, name, visualizerId, description, short }) => ({ id, name, visualizerId, description, short })), null, 2)}\n`);
write(path.join(OUT, 'SHA256SUMS.txt'), fs.readdirSync(path.join(OUT, 'zips')).filter((name) => name.endsWith('.zip')).sort().map((name) => {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(OUT, 'zips', name))).digest('hex');
    return `${hash}  zips/${name}`;
}).join('\n') + '\n');

export function readmeFor(meta) {
    if (meta.official) {
        return [
            `# ${meta.name}`,
            '',
            `> ${meta.short}`,
            '',
            meta.description,
            '',
            '## 这是什么',
            '',
            '这个 Mod 直接嵌入 https://player.huberhayu.com/ 首页正在播放的官方 SuperDeep 演示，而不是用 Canvas 2D 重画相似效果。',
            '',
            '- 官方 `runtime/stage-061f709b08f6aa3ea246.wasm`（466005 字节）原样嵌入 `lib/official/official-wasm.mjs`；',
            '- 官方网页的 WebGL 2 管线、字形距离场着色器、城市立面着色器、模糊场与绘制代码来自同一页面内联模块，保存在 `lib/official/runtime.mjs`；',
            '- 官方内嵌的 104×104 字形 SDF 图集也在其中；没有替换文字或场景数据。',
            '',
            '官方演示是一段固定的 144 秒品牌影片（开头字标、城市、海报、地铁、点阵幕布、均衡器竖条等），文字是内嵌的「SalamPlayer」。它不读取当前歌曲的歌词，也不会按 `theme.wordColors` 给内嵌字标着色；Folia 的宿主字幕仍可显示正在播放的真实歌词。',
            '',
            '## 安装与使用',
            '',
            '1. Folia「设置 → 模组」打开「社区模组」和模组总开关。',
            '2. 在模组面板从 ZIP 安装，启用并确认；未签名会显示「未验证」。',
            '3. 在歌词样式 / 歌词动画中选择 **' + meta.name + '**。',
            '',
            '需要支持 WebGL 2 与 WebAssembly 的 Folia。演示时钟跟随 Folia 的歌词时钟：暂停就停住，拖进度就跳转，到 144 秒末尾循环；主题的深 / 浅色会切换官方渲染器自己的反色路径。静态预览使用同一时钟的固定帧。',
            '',
            '## 来源与许可',
            '',
            '官方来源：<https://player.huberhayu.com/>；公开部署仓库 <https://github.com/HuberHaYu/player>（commit `5e7fa6112e994c1c2cfa9374c956437266c8470f`）。本包只打包 SuperDeep 舞台，不包含官网导航、购买按钮、雨景、音频处理或其它演示。来源和哈希在 `lib/official/PROVENANCE.json`。',
            '',
            '官方演示的代码、着色器、字形图集和 WASM 是其权利人作品；本包按用户要求直接复用官方演示，不对这些官方资源另行授予许可。Folia 挂载胶水为本项目编写。',
            '',
        ].join('\n');
    }
    return [
        `# ${meta.name}`,
        '',
        `> ${meta.short}`,
        '',
        meta.description,
        '',
        '## 效果',
        '',
        meta.usage,
        '',
        '## 安装',
        '',
        '1. 在 Folia 的「设置 → 模组」打开「社区模组」与模组总开关。',
        '2. 打开模组面板，选择「从 zip 安装」，安装本模组对应的压缩包；也可以把解压后的文件夹放进 Folia 的用户模组目录。',
        '3. 启用并确认本模组，然后到歌词样式 / 歌词动画中选择 **' + meta.name + '**。',
        '',
        '本模组只注册一个歌词动画样式，不联网、不读写文件、不申请权限。它与另外三个动态歌词版及 `superdeep-official` 互不依赖，可同时安装。',
        '',
        '## 操作',
        '',
        '- 歌词按 Folia 提供的逐词 / 逐字时间推进；没有逐字时间时会在词内均分。',
        '- 背景运行官网原版 WebGL2/WASM 演示的对应镜头，但只隐藏官方烘焙的字标绘制命令；原片几何、点阵、均衡器、海报框线、列车内景仍由官方代码逐帧渲染。',
        '- 透明的前景 Canvas 2D 用 Folia 当前歌曲的真实歌词替换字标：逐词时间、汉字/西文、长句自适应；当前句按 Folia 歌词时钟逐字实心扫亮，未唱字空心或淡显。',
        '- 支持宿主字体栈、字重、歌词字号、深色 / 浅色反色、`showText`、静态预览；视频导出时同样走这条挂载。',
        '- 支持 `theme.wordColors`：通过宿主的 `folium.lyrics.buildWordColorRanges` 把关键词颜色画到真实歌词的已唱/未唱字、旧句及海报反色字幕带；对比度不足时只调整明度。',
        '- 官方背景的镜头、点阵和均衡器是官网原片的固定时间线，随 Folia 歌词时钟循环；它们不是实时 FFT，也不会更换成当前歌曲专属的城市。文字是当前歌曲的真实歌词。',
        '',
        '## 来源',
        '',
        '官方背景来自 [player.huberhayu.com](https://player.huberhayu.com/) 公开的 SuperDeep 演示及 [HuberHaYu/player](https://github.com/HuberHaYu/player) 部署（commit `5e7fa6112e994c1c2cfa9374c956437266c8470f`）：`stage.wasm` 原样嵌入，页面内联的 WebGL 管线和内嵌字形图集保存在 `lib/official/`，并为动态歌词增加了只隐藏烘焙字标的开关与透明前景层。官方代码、着色器和 WASM 的权利归原权利人；本项目的歌词叠加层、挂载胶水和测试以 GPL-3.0 发布，详见 [LICENSE](LICENSE) 与 `lib/official/PROVENANCE.json`。',
        '',
        '本模组自身同样以 GPL-3.0 发布，详见 [LICENSE](LICENSE)。',
        '',
    ].join('\n');
}
