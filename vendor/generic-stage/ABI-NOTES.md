# Generic stage WASM ABI notes (verified)

`stage-generic.wasm` is the official deployed WASM containing both the fixed 144 s exports (`render`, `resize`, …) and the lyric-reactive engine exports (`ls_stage_build`, `ls_frame_render`, …). No imports. `ls_stage_build` was called successfully from Node in `tools/generic-probe.mjs`.

## ls_stage_build (8 i32 args → i32 stage pointer)

`ls_stage_build(paramsPtr, lineWordStartPtr, wordGlyphStartPtr, lineTimesPtr, lineFlagsPtr, glyphDataPtr, beatsPtr, barsPtr)`

`paramsPtr` is the C struct from public `lib.excerpt.rs` (56 bytes):

| offset | type | field |
| --- | --- | --- |
| 0 | f32 | width |
| 4 | f32 | height |
| 8 | f32 | safeTop |
| 12 | f32 | safeBottom |
| 16 | i32 | atlasWidth |
| 20 | i32 | atlasHeight |
| 24 | i32 | atlasCell |
| 28 | f32 | atlasEmPx |
| 32 | i32 | lineCount |
| 36 | i32 | wordCount |
| 40 | i32 | glyphCount |
| 44 | i32 | beatCount |
| 48 | i32 | barCount |
| 52 | i32 | sceneKind |

Arrays: `lineWordStart` i32[lineCount+1], `wordGlyphStart` i32[wordCount+1], `lineTimes` f32[2*lineCount], `lineFlags` i32[lineCount], `glyphData` f32[5*glyphCount] = (key, advance em, start s, end s, direction category), beats/bars f32 arrays or 0/0. Atlas params used: 2048×4096, cell104, em80. Initial memory 1,114,112 bytes; `.grow()` before placing scratch inputs. Must write i32 fields as ints, not float bit patterns.

First successful probe: one line, one word, one glyph, slot table `[0]`, city kind. Returned stage 6357288. `ls_frame_render` then produced non-empty buffers (`shapeVertCount 36958`, `shapeIndexCount 69906`, `glyphVertCount 12`, `cmdCount 3`, highRate 1).

## ls_frame_render (13 args → writes LsFrameView)

`ls_frame_render(framePtr, stagePtr, slotsPtr, slotCount, t, pulse, fade, maskProgress, maskStart, maskEnd, maskLeft, maskRight, outPtr)`

`outPtr` receives 9 i32 words (36 bytes):
`shapeVertsPtr, shapeVertCount, shapeIndicesPtr, shapeIndexCount, glyphVertsPtr, glyphVertCount, cmdsPtr, cmdCount, highRate`.

The official browser runtime's WebGL draw loop already consumes the same ShapeV/GlyphV/command layouts. Next: expose this view to that loop, render the returned commands instead of `app.render(seconds,…)` fixed output, and fill the glyph atlas.

## Glyph atlas

`ls_sdf_build(ptr,w,h,stride,cell,spread)` is available in WASM. Public `sdf.rs` is complete: input antialiased alpha mask bytes, output SDF per 104×104 cell. `slots[key] = cell index or -1`. A key is the integer stored in glyphData's first float. Direction category validity was probed but not yet distinguished (all values built for a single glyph; rendering fidelity needs the real enum).

## End-to-end proof (dynamic path)

`src/official/generic-driver.mjs` now drives `ls_stage_build`, `ls_frame_render` and `ls_sdf_build` inside the browser. `src/official/runtime.mjs` has an opt-in `dynamic:true` branch which uploads the returned LsFrameView into the original official WebGL programs instead of calling fixed `app.render`.

Rasterizing the real Chinese glyph 我 at 600 weight / 80px in a 104×104 cell and calling Rust `ls_sdf_build` yielded 81 partial SDF boundary pixels. Important: the Rust function allocates scratch buffers and may grow WASM memory, detaching previous JS typed-array views; refresh the Uint8Array from `app.memory.buffer` after the call. After uploading that RGBA atlas, the 1280×720 screenshot visibly showed 我 as an official SDF glyph in the dynamically generated city. No JS/WebGL errors. Probe-only files: `tools/generic-probe.mjs`, `src/official/generic-driver.mjs`.
