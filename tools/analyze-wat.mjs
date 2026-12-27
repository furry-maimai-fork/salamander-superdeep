import fs from 'node:fs';
const lines = fs.readFileSync('vendor/generic-stage/stage-generic.wat', 'utf8').split('\n');
const st = lines.findIndex((x) => x.includes('(func $ls_stage_build '));
let en = st + 1;
while (en < lines.length && !lines[en].startsWith('  (func ')) en += 1;
const text = lines.slice(st, en).join('\n');
console.log('lines', st + 1, en, 'instructions', en - st);
for (let i = 0; i < 8; i += 1) console.log(`p${i}`, (text.match(new RegExp(`local\\.get \\$p${i}\\b`, 'g')) ?? []).length);
for (const m of text.matchAll(/local\.get \$p([1-7])[\s\S]{0,130}/g)) console.log(m[1], m[0].replace(/\s+/g, ' ').slice(0, 120));
if (process.argv[2] === 'context') {
    for (let i = st; i < en; i += 1) {
        if (/local\.get \$p[1-7]\b/.test(lines[i])) {
            console.log('\n---', i + 1);
            console.log(lines.slice(Math.max(st, i - 7), i + 8).map((line) => line.trim()).join('\n'));
        }
    }
}
