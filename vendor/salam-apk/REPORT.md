# SalamPlayer 2.1.1-B4 APK：SuperDeep 原生组件拆解记录

## 输入

- 文件：`D:\下载\SalamPlayer2.1.1-B4.APK`
- 大小：85,548,756 字节
- APK SHA-256：`79b2ee7ffb564b285cf4d80be05ea20bbc4a4acc8f539e21589b5282794b7f5d`
- ZIP 条目：1097
- ABI：只含 `arm64-v8a`

## 关键发现

APK 含 `lib/arm64-v8a/liblyric_stage_native.so`，314,840 字节，是未加密的 AArch64 ELF 共享库。与 GitHub 公开的节选不同，它包含完整编译后的 SuperDeep 字标舞台实现及 GLSL 着色器字符串。

- 提取文件：`liblyric_stage_native.so`
- SHA-256：`2d153dd693e1107de006193c1a8fb99845e093888c7c2862faa2aa6b397a11de`
- GNU build-id：`e102d52320b2d4a7eb8416c96e09f978607ba1b7`
- `.text`：184,992 字节；`.rodata`：27,012 字节
- 依赖 Android NDK/EGL/GLES 3/ALooper/AChoreographer，含 10 段 `#version 300 es` GLSL 字符串
- `.rodata` 可读到 `ls_stage_build`、`ls_stage_free`、`ls_frame_new`、`ls_frame_render`、`ls_frame_set_bands`、`ls_frame_set_invert`、`ls_sdf_build`、`ls_glyph_blur_kernel`、`ls_city_pipeline` 等内部函数名
- `.dynsym` 导出 23 个 JNI 函数，前缀均为 `Java_com_lab_hv_LyricStageNative_`，包括 `nativeCreate`、`nativeSetScene`、`nativeUpdateGlyphs`、`nativeBuildSdf`、`nativeSetSurface`、`nativeSetClock`、`nativeSetBands`、`nativeSetInvert`

同目录的 `lyric-stage-rodata-strings.txt` 是从该库 `.rodata` 提取的 711 条可打印字符串，供后续检索着色器、uniform 和内部入口。

## 对公共仓库缺失项的补足

公开 GitHub 仓库的节选缺少 `scene.rs`、完整 `frame.rs`、`math.rs`、原生库和 JNI 实现；该 APK 的原生库包含这些逻辑对应的已编译机器码。`classes.dex` 仅 10,400 字节，明显是壳/加载入口；完整的 Kotlin/Java 调用层仍需从壳加载的 DEX 或运行时 dump 获取。

## 可复用性边界

- 它是 ARM64 Android ELF，不是 Windows x86_64 DLL，也不是 WebAssembly；Folia 的 Electron 桌面进程不能直接 `require`/加载它。
- 可以继续做 ARM64 反汇编、恢复 GLES 绘制与场景数学，或者把它放进 ARM64 Android 环境当行为参考。需要核对模拟器是否支持该 ABI 以及应用的壳/授权检查。
- 目前已证明能拆出完整的原生渲染组件；尚未把它转成 Folia 可运行的 JS/WASM。
