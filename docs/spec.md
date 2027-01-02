# Mutv v2 Specification

## Problem Statement

用户希望用一条命令把一首歌、一份歌词和可选素材变成一支好看、可复现的音乐视频。现有版本能出片，但有以下问题：

- **效果多而难选，质量不齐。** 105 套歌词视觉模板和 131 个动画背景按编号堆叠，多数名字看不出效果，部分抓取自 CSS 的模板存在已知的视觉退化。
- **效果无法自由组合。** 频谱、歌词样式和背景常被绑在同一套模板里，用户不能只换歌词样式而保留其余画面。
- **文字参数不可靠。** 字体、字号、填充色和描边色靠改写 CSS 生效，不同模板的表现不一致。
- **逐字时间不准。** 歌词只有行级时间戳，逐字高亮只能按字符数均分，已有的词级时间数据用不上。
- **阿拉伯语支持不完整。** 字体库含阿拉伯语字体，但语言检测会把阿拉伯语归为英语，用户选不到对应字体。
- **预览切换慢。** 换一套视觉效果要重启预览，调好的参数还要手工抄回命令行。
- **导出链路重且脆弱。** React、Remotion、`<iframe>`、Canvas、WebGL 和 CSS 动画各有时钟，需要逐帧等待和同步。视频背景还要在浏览器里逐帧定位，速度慢，也容易抖动。

## Solution

Mutv v2 用一个确定性的 Three.js + TypeScript 引擎渲染所有画面。用户仍然只需运行一条命令。

- **先选 Theme，再按需覆盖。** 六个 **Theme**（`neon`、`cyberpunk`、`cinema`、`dreamy`、`minimal`、`ktv`）给出完整搭配。**Backdrop**、**Visualizer**、**Lyric Stage**、**Transition**、**Post Effect** 都能单独替换。
- **文字参数处处有效。** 字体、字号、填充色和描边色在全部 8 种 **Lyric Stage** 样式中含义一致，覆盖中、英、日、韩和阿拉伯语。
- **节拍与歌词更准。** **Audio Analysis** 在渲染前算好每一帧的数据。歌词支持行级时间，也支持可选的词级时间。
- **预览即成片。** 本地预览与离线导出共用同一个 `renderAt(frameIndex)`。用户可即时切换各层，再一键复制等效命令。
- **导出更直接。** 画面逐帧送入 `ffmpeg`，不产生临时帧文件。视频 **Backdrop** 由 `ffmpeg` 在同一次编码中合成。
- **旧版可找回。** 清理旧代码前创建 `v1-remotion` 标签。常用媒体参数继续可用。

## User Stories

### CLI 与基本出片

1. As an 命令行用户, I want 只提供音频就能出片, so that 没有歌词的纯音乐也能生成视频。
2. As an 命令行用户, I want 用 `--lyrics` 传入 LRC 或 SRT 并自动识别格式, so that 我不必先转换歌词文件。
3. As an 自动化脚本作者, I want 用 `--lyrics-json` 传入结构化歌词, so that 上游工具的结果可以直接使用。
4. As an 命令行用户, I want 用 `--title`、`--subtitle` 和 `--credit` 设置画面文字, so that 视频带有完整的作品信息。
5. As an 命令行用户, I want 用 `--offset` 整体提前或延后歌词, so that 我能修正歌词与音频的固定偏差。
6. As an 命令行用户, I want 省略 `--output` 时按音频文件名生成输出名, so that 日常出片不必每次指定路径。
7. As an 短视频创作者, I want 用 `--res` 和 `--fps` 指定分辨率与帧率, so that 同一首歌能输出横屏、竖屏和方形版本。
8. As an 命令行用户, I want 用 `--crf` 调整画质与体积, so that 我能按发布平台取舍。
9. As an v1 用户, I want 常用媒体参数保持原名和原默认值, so that 已有脚本只需少量修改。
10. As an 命令行用户, I want `--help` 列出全部参数、可选值和默认值, so that 我不查文档也能使用。

### Theme 与分层覆盖

11. As an 新用户, I want 用 `--theme <name>` 一次选定整套画面, so that 我不懂各层细节也能得到协调的结果。
12. As an 内容创作者, I want 用 `--theme random` 随机选择 **Theme**, so that 批量出片时画面不单调。
13. As an 内容创作者, I want 在日志中看到随机选中的 **Theme** 名称, so that 我能用该名称重现满意的结果。
14. As an 创作者, I want 用 `--backdrop` 只替换 **Backdrop**, so that 其余各层保持 **Theme** 的搭配。
15. As an 创作者, I want 用 `--visualizer` 只替换 **Visualizer**, so that 我能为同一画面选择合适的音频图形。
16. As an 创作者, I want 用 `--lyric-style` 只替换 **Lyric Stage** 样式, so that 歌词表现能贴合歌曲气质。
17. As an 创作者, I want 用 `--transition` 只替换 **Transition**, so that 我能控制图片切换的强弱。
18. As an 创作者, I want 用 `--post` 只替换 **Post Effect**, so that 我能加上或去掉整体质感处理。
19. As an 创作者, I want 任意合法的分层组合都能渲染, so that 我不必记忆哪些效果互不兼容。

### Backdrop

20. As an 没有素材的用户, I want 从 8 种程序化 **Backdrop** 中选择, so that 不准备图片或视频也有完整画面。
21. As an 电子音乐创作者, I want 程序化 **Backdrop** 随节拍变化, so that 画面与音乐有明显联系。
22. As an 抒情歌曲创作者, I want 用 `--no-beat` 关闭 **Backdrop** 的节拍反应, so that 背景保持平稳。
23. As an 有封面图的用户, I want 用单张图片作为 **Backdrop**, so that 视频能沿用专辑视觉。
24. As an 摄影作者, I want 传入图片目录并自动生成 slideshow, so that 一组照片能覆盖整首歌。
25. As an 摄影作者, I want 图片按文件名排序并循环到歌曲结束, so that 我能用文件名控制顺序。
26. As an 摄影作者, I want 不同宽高比的图片自动选择缩放和平移方式, so that 图片不会被拉伸变形。
27. As an 摄影作者, I want 用 `--bg-image-intvl` 设置每张图片的停留时间, so that 切换节奏能配合歌曲。
28. As an 有视频素材的用户, I want 视频 **Backdrop** 循环并裁切铺满画面, so that 短素材也能覆盖整首歌且不留黑边。
29. As an 命令行用户, I want 同时指定多个 **Backdrop** 来源时得到明确错误, so that 程序不会替我悄悄选一个。

### Transition

30. As an 抒情歌曲创作者, I want 使用 `soft` 组的淡化、缩放淡化、模糊溶解和擦除, so that 图片切换自然。
31. As an 流行歌曲创作者, I want 使用 `cool` 组的旋涡、涟漪、立方体翻转和径向效果, so that 切换更有设计感。
32. As an 摇滚或电子音乐创作者, I want 使用 `hard` 组的故障、像素化、燃烧和闪白, so that 切换更有冲击力。
33. As an 创作者, I want 指定单个 **Transition** 或整个分组, so that 我能在统一与变化之间选择。
34. As an 批量出片用户, I want 相同输入每次选中相同的 **Transition** 序列, so that 重新渲染不会改变画面。

### Visualizer

35. As an 音乐人, I want 使用 `bars` 或 `ring`, so that 观众能直接看到频率变化。
36. As an 音乐人, I want 使用 `wave`、`particles` 或 `orb`, so that 音频反应可以更抽象。
37. As an 歌词视频作者, I want 选择 `none`, so that 画面只保留背景和歌词。
38. As an 观众, I want **Visualizer** 与声音同步且不随时间漂移, so that 长歌曲末尾仍然对得上节奏。

### Lyric Stage、排版与多语言

39. As an 歌词视频作者, I want 从 8 种 **Lyric Stage** 样式中选择, so that 同一首歌能有滚动、卡拉 OK 或动态排版等表现。
40. As an 卡拉 OK 用户, I want 高亮随演唱进度逐字或逐词推进, so that 我能跟着唱。
41. As an 只有行级歌词的用户, I want 系统自动推算逐字或逐词时间, so that 普通 LRC 和 SRT 也能使用所有样式。
42. As an 有精确时间轴的用户, I want 在 JSON 中提供 `words`, so that 高亮使用真实的词级时间。
43. As an 增强 LRC 用户, I want 行内的 `<mm:ss.xx>` 被识别为词级时间, so that 标记不会显示在画面上。
44. As an 混合歌词用户, I want 同一文件中有些行带词级时间、有些行不带, so that 我可以只精修关键段落。
45. As an 设计者, I want 用 `--font` 指定本地 woff2 字体或 `random`, so that 文字能匹配作品风格。
46. As an 设计者, I want 用 `--font-scale` 统一缩放文字, so that 不同分辨率下都易于阅读。
47. As an 设计者, I want 用 `--font-fg-color` 设置填充色, so that 歌词符合作品配色。
48. As an 设计者, I want 用 `--font-bg-color` 设置描边色, so that 歌词在复杂背景上仍然清楚。
49. As an 设计者, I want 这四个文字参数在全部 8 种样式中都生效, so that 换样式后不必重新试错。
50. As an 中文用户, I want 系统区分简体和繁体并选择对应字体库, so that 字形符合歌词语言。
51. As an 日语或韩语用户, I want 系统自动识别语言, so that 我不必手动指定字体目录。
52. As an 阿拉伯语用户, I want 歌词从右向左排列并正确连字, so that 文字可以正常阅读。
53. As an 阿拉伯语用户, I want 动画不会拆断相连的字母, so that 逐词效果不破坏文字。
54. As an 竖屏创作者, I want 长歌词自动换行并留在安全区域内, so that 文字不会被裁掉。
55. As an 高分辨率用户, I want 歌词在缩放和透视时仍然清晰, so that 1080p 及以上成片没有模糊文字。

### Audio Analysis

56. As an 创作者, I want 常见音频格式都能被分析, so that 我不必先转成 WAV。
57. As an 创作者, I want 节拍强度不受歌曲整体音量影响, so that 安静和响亮的母带都有合适的反应。
58. As an 批量出片用户, I want 同一音频每次得到相同的分析结果, so that 成片可以复现。
59. As an 预览用户, I want 预览与导出使用同一份 **Audio Analysis**, so that 预览中的节拍反应就是成片效果。

### Asset Provider 与署名

60. As an 没有素材的用户, I want 用 `--bg-pexels-image` 按歌词自动获取图片, so that 我能得到贴合内容的 slideshow。
61. As an 没有素材的用户, I want 用 `--bg-pexels-video` 按歌词自动获取视频, so that 我不必自己搜索和拼接素材。
62. As an 频繁出片的用户, I want **Asset Provider** 优先使用本地缓存, so that 我能节省 API 配额和下载时间。
63. As an 频繁出片的用户, I want 优先选用使用次数较少的素材, so that 多支视频不会总是重复同一画面。
64. As an 素材使用者, I want 视频最后 1 秒始终在最上层显示 Pexels 署名, so that 成片满足署名要求。
65. As an 素材使用者, I want 成片旁生成完整的署名文件, so that 发布时能附上全部作者和链接。
66. As an API 用户, I want 密钥缺失、鉴权失败、余额不足和限流各有明确提示, so that 我知道应当如何处理。
67. As an 不使用 Pexels 的用户, I want 普通渲染不需要密钥, so that 本地出片不依赖外部服务。

### 本地预览

68. As an 创作者, I want 用 `--html` 打开带音频的实时预览, so that 我能在导出前检查整体效果。
69. As an 创作者, I want 拖动时间轴到任意位置, so that 我能快速检查副歌和结尾。
70. As an 创作者, I want 即时切换 **Theme** 和任意一层, so that 比较效果时不必重启。
71. As an 设计者, I want 即时调整字号和颜色, so that 我能边看边改。
72. As an 短视频创作者, I want 切换画面比例, so that 我能检查横屏、竖屏和方形布局。
73. As an 创作者, I want 一键复制当前设置对应的 CLI 命令, so that 调好的效果能直接导出。

### 离线导出与运行环境

74. As an 命令行用户, I want 系统自动找到 Chrome、Edge 或 Chromium, so that 我不必下载专用浏览器。
75. As an 特殊环境用户, I want 用 `--browser` 或 `BROWSER_EXECUTABLE` 指定浏览器, so that 非标准安装位置也能使用。
76. As an 磁盘空间有限的用户, I want 导出过程不写临时帧文件, so that 长视频不会占满磁盘。
77. As an 视频背景用户, I want 背景视频不经过浏览器逐帧定位, so that 导出更快且没有抖动。
78. As an 视频背景用户, I want 前景带透明通道并一次合成, so that 歌词边缘干净且画面只编码一次。
79. As an 无 GPU 服务器的用户, I want 系统识别软件渲染并关闭高开销的 Bloom, so that 渲染仍能在合理成本内完成。
80. As an 无 GPU 服务器的用户, I want 在降级时看到明确警告, so that 我知道成片为何与预览不同。
81. As an 重视画质的用户, I want 用 `--no-gpu-fallback` 保留 Bloom, so that 我可以接受更慢的速度换取完整效果。
82. As an 批量出片用户, I want 看到渲染进度和最终输出位置, so that 我能判断任务状态。

### 迁移

83. As an v1 用户, I want 旧版保存在 `v1-remotion` 标签中, so that 我随时能回到旧效果。
84. As an v1 用户, I want 使用已移除参数时看到对应的新参数, so that 我知道如何修改脚本。
85. As an v1 用户, I want `--no-bg-anim-beat` 继续等同于 `--no-beat`, so that 该参数不会中断旧脚本。
86. As an 维护者, I want 删除 Remotion、React 和旧适配层, so that 项目只维护一条渲染路径。
87. As an 维护者, I want 每个新效果都是对应层中的独立模块, so that 新增效果无需修改其他层。

### 错误处理与验证

88. As an 命令行用户, I want 未知参数、缺失的参数值和非法名称立即报错, so that 我不会在渲染结束后才发现拼写错误。
89. As an 命令行用户, I want 错误信息列出合法值, so that 我能直接改正命令。
90. As an 自动化脚本作者, I want 任一步失败都返回非零退出码, so that 批处理能发现失败任务。
91. As an 命令行用户, I want 缺少浏览器或 `ffmpeg` 时看到处理办法, so that 我能自行修复环境。
92. As an 维护者, I want 自动验证重复渲染的像素一致, so that 非确定性改动会被及时发现。
93. As an 维护者, I want 自动验证画面不是纯黑, so that 着色器或资源加载失败不会被漏掉。
94. As an 维护者, I want 三条端到端路径都产出可检查的 MP4, so that 我能确认完整导出链路可用。

## Implementation Decisions

### 总体架构

- v2 只有一个画面引擎，使用 Three.js 与 TypeScript。预览和导出加载同一个页面、同一份配置、同一套图层代码。
- 引擎的核心契约是 `renderAt(frameIndex)`。初始化完成后，程序化 **Backdrop**、单图、slideshow、**Visualizer**、**Lyric Stage** 与 **Post Effect** 的输出只取决于已解析的配置和帧号，不取决于调用顺序、墙上时钟或上一帧状态（视频 **Backdrop** 在预览中的 `<video>` 解码同步由预览宿主负责，见下文）。
- 引擎 PRNG 种子为编译期常量，严禁按进程或运行生成 `Math.random()` 种子。所有随机效果由该常量种子、图层和元素序号得出；图层内禁止使用 `Math.random()` 和实时时间。
- 粒子等效果用帧号直接求值，不做逐帧累积模拟，因此拖动时间轴与顺序播放得到相同画面。
- 显式字体（`FontFace.load()` + `document.fonts.add()` + `await document.fonts.ready`）、图片和 **Audio Analysis** 全部就绪后，页面才初始化图层并发出就绪信号。
- 统一时间基准来自解码后的 44.1 kHz 单声道 PCM：时长 `D = totalSamples / 44100`，总帧数 `N = Math.ceil(D * fps)`，第 `i` 帧时间 `t = i / fps`，FFT 中心采样 `Math.round(i * 44100 / fps)`，预览帧号 `Math.min(Math.floor(audio.currentTime * fps), N - 1)`，末尾 1 秒署名窗口为 `[Math.max(0, D - 1), D)`。
- 色彩与 alpha 契约：渲染器固定 `premultipliedAlpha: true` 与 `setPixelRatio(1)`；Canvas2D 输入按 sRGB 解释，Three.js 在线性空间合成，最终经 `gl.readPixels` 读回自底向上的 sRGB premultiplied RGBA8 像素；导出交由 `ffmpeg` 执行 `vflip` 与 `overlay=shortest=1:alpha=premultiplied`。
- 合成顺序固定为：**Backdrop** → **Visualizer** → **Lyric Stage** → **Post Effect** → **Asset Provider** 署名。引擎拥有场景、相机与离屏渲染目标；普通视觉层各自挂载到独立 `THREE.Group` 并实现 `dispose()`，不把 **Transition** 着色器或 **Post Effect** 管线硬塞进场景层接口。
- Node 包配置迁移为 `"type": "module"`。效果目录拆为两层：零依赖纯数据清单（供 Node CLI、Vite 预览、`node --test` 共用）与浏览器 Three.js 工厂映射（单元测试校验二者 1:1 对齐）。
- 预览与离线导出共用同一个监听 `127.0.0.1` 的本地 HTTP 服务，将白名单内的本地音视频、图片、字体和缓存路径映射为 HTTP URL（避免 `file://` 污染 `gl.readPixels`），导出结束时关闭该服务。

### 模块划分

| 模块 | 职责 | 处理方式 |
| --- | --- | --- |
| CLI 与配置解析 | 解析参数、合并 **Theme**、校验输入、生成完整配置 | 改造现有 CLI，解析部分为纯函数 |
| 歌词 | 解析 LRC、SRT、JSON 和增强 LRC，补全逐字或逐词时间 | 从现有渲染入口抽出，扩展词级时间 |
| **Audio Analysis** | PCM 解码、FFT、逐帧曲线 | 新建，复用现有 `beatLevels` |
| 语言与字体 | 检测语言、选择字体库 | 复用 `langDetect`，增加阿拉伯语 |
| 引擎与各层目录 | 实现 `renderAt` 和全部效果 | 新建 |
| 导出 | 启动浏览器、读取画面、驱动 `ffmpeg` | 新建，沿用现有系统浏览器搜索思路 |
| 预览 | 播放、拖动、切换和复制命令 | 新建 |
| **Asset Provider** | 获取、缓存素材并返回署名 | 复用现有 Pexels 模块 |

现有按图片与画面宽高比决定缩放、平移方式的纯函数继续用于 slideshow。

### 关键数据契约

以下类型是本规格定下的契约，只列出关键字段：

```ts
type Word = { start: number; end: number; text: string };
type LyricLine = { start: number; end: number; text: string; words?: Word[] };

type AudioFrame = {
  bass: number; mid: number; treb: number; // 相对长期均值，基线约为 1
  energy: number;                          // 三个频段相对值的平均
  beat: number;                            // 0..1，由 bass 超出基线的部分得出
  spectrum: number[];                      // 固定长度，0..1
};

type TextStyle = {
  fontFamily: string;
  fontUrl?: string; // 显式 --font 经本地 HTTP 服务映射的 .woff2 URL
  fontScale: number;
  fgColor?: string; // 缺省时取 Theme.palette.fill
  bgColor?: string; // 描边色，缺省时取 Theme.palette.stroke
};

type Theme = {
  backdrop: string; visualizer: string; lyricStyle: string;
  transition: string; post: string;
  palette: { fill: string; stroke: string; accents: string[] };
};

interface SceneLayer<TCtx = BaseLayerContext> {
  init(ctx: TCtx): Promise<void>;
  renderAt(frameIndex: number): void;
  dispose(): void;
}
```

各视觉家族接收按职责裁剪的上下文：基础上下文 `BaseLayerContext` 提供画布尺寸、帧率、音频时长 `durationSec`、相机引用、专属挂载节点 `group: THREE.Group`、配色和 **Audio Analysis**；媒体 **Backdrop** 额外接收图片/视频与 **Transition** 配置及预览视频传输回调；**Lyric Stage** 额外接收歌词、`title`、`subtitle`、`credit` 与 `TextStyle`。各层之间不直接引用。**Transition** 着色器与 **Post Effect** 后处理管线作为独立契约由引擎编排；来自 **Asset Provider** 的结构化署名（`{provider, authors}`）由引擎自身在 **Post Effect** 之后的独立正交场景中于末尾 1 秒固定样式绘制。

### Theme 与效果目录

首批目录固定如下：

- **Backdrop**：`nebula`、`cyber-grid`、`starfield`、`fluid-mesh`、`bokeh`、`tunnel`、`aurora`、`gradient`，以及媒体类型 `image`（单图 Ken Burns 与多图 slideshow 共用）、`video`。
- **Visualizer**：`bars`、`ring`、`wave`、`particles`、`orb`、`none`。
- **Lyric Stage**：`scroll`、`karaoke`、`cinema`、`neon`、`float-3d`、`glitch`、`kinetic`、`typewriter`。
- **Post Effect**：`none`、`bloom`、`film`、`crt`。
- **Transition**：
  - `soft`：`fade`、`zoom-fade`、`blur-dissolve`、`wipe`
  - `cool`：`swirl`、`ripple`、`cube-flip`、`radial`
  - `hard`：`glitch-cut`、`pixelize`、`burn`、`flash`

**Theme** 的初始搭配：

| Theme | Backdrop | Visualizer | Lyric Stage | Transition | Post Effect |
| --- | --- | --- | --- | --- | --- |
| `neon` | `nebula` | `bars` | `neon` | `cool` | `bloom` |
| `cyberpunk` | `cyber-grid` | `ring` | `glitch` | `hard` | `crt` |
| `cinema` | `bokeh` | `none` | `cinema` | `soft` | `film` |
| `dreamy` | `aurora` | `particles` | `float-3d` | `soft` | `bloom` |
| `minimal` | `gradient` | `wave` | `scroll` | `soft` | `none` |
| `ktv` | `starfield` | `orb` | `karaoke` | `soft` | `none` |

- 优先级为：显式分层参数或媒体参数 > **Theme** 默认值。
- 未指定 `--theme` 时使用 `neon`。
- `--theme random` 与 `--font random` 都在 Node 侧只解析一次。日志、导出配置与预览复制的 CLI 命令都使用选中的具体名称。

### CLI 契约

| 参数 | 默认值 | 行为 |
| --- | --- | --- |
| `--audio` | 必填 | 音频文件 |
| `--lyrics` / `--lyrics-json` | 无 | 两者都给出时，`--lyrics` 优先，与现状一致 |
| `--title` | `Music Video` | 合并为单行，超过 50 个字符时截断 |
| `--subtitle` / `--credit` | 空 | 画面文字 |
| `--offset` | `-0.5` | 秒；正值延后，负值提前 |
| `--output` | 输出目录中的音频同名 MP4 | 输出文件 |
| `--crf` | `24` | H.264 质量参数 |
| `--res` / `--fps` | `1080x720` / `24` | 宽高须为正偶数，帧率须为正整数 |
| `--theme` | `neon` | **Theme** 名称或 `random` |
| `--backdrop` | 来自 **Theme** | 程序化 **Backdrop** 名称 |
| `--visualizer` / `--lyric-style` / `--post` | 来自 **Theme** | 对应层的名称 |
| `--transition` | 来自 **Theme** | 单个名称或 `soft`、`cool`、`hard` |
| `--bg-image` | 无 | 单图，或包含图片的目录 |
| `--bg-image-intvl` | `5` | 每张图片的停留秒数，须为正数 |
| `--bg-image-trans` | 无 | 兼容参数，只接受三个分组名；同时给出时 `--transition` 优先 |
| `--bg-video` | 无 | 视频文件 |
| `--bg-pexels-image` / `--bg-pexels-video` | 关 | 通过 **Asset Provider** 获取素材 |
| `--no-beat` | 关 | 关闭节拍调制；`--no-bg-anim-beat` 为兼容别名 |
| `--font` | 无 | 当前语言字体库中的字体名，或 `random` |
| `--font-scale` | `1` | 限制在 0.1–10；非正数警告并回退为 1 |
| `--font-fg-color` / `--font-bg-color` | 来自 **Theme** | `R:G:B` 或颜色名；非法值警告并忽略 |
| `--browser` | 自动查找 | 浏览器可执行文件 |
| `--no-gpu-fallback` | 关 | 软件渲染时仍保留 Bloom |
| `--html` | 关 | 启动预览，不导出 |

- `--backdrop`、`--bg-image`、`--bg-video`、`--bg-pexels-image` 和 `--bg-pexels-video` 互斥。
- 图片目录接受 jpg、jpeg、png、webp 和 gif。目录只有一张图时按 `image` 处理，没有图片时报错。
- v2 对未知参数和缺失的参数值报错。现有 CLI 会静默忽略这类输入。
- 旧参数 `--preset`、`--bg-anim`、`--debug-bg-anim` 和 `--debug-preset` 已移除。使用时给出替代参数并退出，不做旧效果名映射。
- `--no-beat` 让 **Backdrop**、**Lyric Stage** 和 **Post Effect** 收到中性节拍值。**Visualizer** 继续反映音频，用户可用 `--visualizer none` 关闭它。

### 歌词与时间

- `--lyrics-json` 顶层契约为 `LyricLine[]`；行与可选 `words` 的时间均为相对音频起点的绝对秒数，使用半开区间 `[start, end)`。
- 保留现有解析规则：LRC 每行的结束时间取下一条时间戳，末行持续 5 秒，空文本行可作为上一行的结束标记。LRC 无结果时再按 SRT 解析。
- 增强 LRC 的每个词持续到下一个词开始，最后一个词持续到行尾。时间标记不进入显示文本。
- 某行有 `words` 时直接使用。没有时按字符数在该行时长内均分；中日韩按字推进，其他文字按词推进，词的时长按字符数加权。
- 词级时间补全后再统一应用一次 `--offset`；偏移后完全落在 `[0, D)` 之外的行或词直接裁剪丢弃。
- 字符切分以用户可见的字形为单位，避免拆开组合字符。

### Lyric Stage 与文字渲染

- 每行或每个动画片段先绘制到离屏 Canvas2D，再作为 Three.js 纹理使用。纹理按目标分辨率和样式的最大缩放倍数提高像素密度。
- 若存在 `fontUrl`，页面必须在任何 `init()`、Canvas2D 测量或纹理烘焙之前执行 `new FontFace(...).load()`、`document.fonts.add()` 并 `await document.fonts.ready`；显式 `--font` 加载失败时直接报错退出，不静默回退。
- 所有样式通过同一个文字绘制入口取得纹理，并由该入口按「CLI `--font-fg-color`/`--font-bg-color` > `Theme.palette.fill`/`Theme.palette.stroke`」统一解析配色。样式只负责布局、时间和运动，不得自行处理字体或写死颜色。
- 标题、副标题和底部文字使用同一入口。
- 按最终字体测量文本并在安全区域宽度内自动换行（中日韩按字形换行，空格分词与阿拉伯语按词换行）。
- 语言检测沿用现有顺序和返回值 `ja`、`kr`、`zh_TW`、`zh_CN`、`en`，并在回退到 `en` 前增加 `ar`。
- 指定 `--font` 时，按检测结果选择字体库；对应目录不存在时回退到 `en`。指定字体不存在时列出可选字体。
- 未指定 `--font` 时，使用该语言对应的系统字体栈，不依赖未随仓库分发的字体库。Linux 上现有的 CJK 字体检查与自动安装继续保留。
- 阿拉伯语设置 `ctx.direction = 'rtl'` 与原生连字；逐词/卡拉 OK 高亮遮罩基于整行排版结果计算位置，避免拆段绘制破坏双向排版和连字。

### Audio Analysis

- Node 调用 `ffmpeg`，把音频解码为 44.1 kHz 单声道 f32le PCM，并以此确定 `D = totalSamples / 44100`、`N = Math.ceil(D * fps)`。
- FFT 使用纯 JavaScript Radix-2 实现，窗口为 2048 个采样并加 Hann 窗。窗口中心对齐 `Math.round(i * 44100 / fps)`，越界部分补零。
- 频段求和与平滑直接复用 `bandSums` 和 `createBeatState`，从第 0 帧起顺序计算一次。画面缩放、亮度和饱和度的节拍系数复用 `beatStyle`。
- `spectrum` 输出 64 个对数分布的频段。
- 结果在渲染前全部算完，随配置交给页面。预览不使用浏览器实时音频分析。
- 现有的虚拟时间积分只服务于旧版 `<iframe>` 时钟，v2 不再使用。

### Backdrop 与 Transition

- 程序化场景、单图和 slideshow 都在 Three.js 中单次渲染。
- slideshow 每张图停留 `--bg-image-intvl` 秒，再用 1 秒切换，循环到歌曲结束。
- 选择分组时，每次切换从该组确定性地选出一个 **Transition**。选择只取决于切换序号。
- 视频 **Backdrop** 静音、循环，并按铺满方式裁切。
  - 预览（`--html`）按 ADR 0004 在单场景中用 `THREE.VideoTexture` 播放；`<video>` 的播放、暂停与跳转同步由预览宿主负责（在 `seeked` 后触发 `renderAt`），不进入无状态的 `renderAt(frameIndex)`。
  - 离线导出时引擎进入 `transparentBackdrop` 模式，只渲染前景并交由 `ffmpeg` 单遍叠加。

### 离线导出

- 使用 `playwright-core` 启动本机浏览器，全程只使用一个页面，通过共享 `127.0.0.1` HTTP 服务加载页面与本地素材。
- 浏览器查找顺序沿用现状：`BROWSER_EXECUTABLE`、`--browser`、系统 Chrome、Edge、Chromium。显式指定的路径无效时直接报错。v2 不再查找 Remotion 浏览器缓存，也不自动下载浏览器。
- 启动后立即探测 WebGL2 上下文；若创建失败，使用显式 Chromium 软件渲染参数重启一次。通过 `UNMASKED_RENDERER_WEBGL` 或已触发软件渲染重启标记识别 SwiftShader/软件渲染，命中时将 `bloom` 降为 `none` 并打印警告（`film` 与 `crt` 不受影响）。`--no-gpu-fallback` 仅关闭 `bloom` 自动降级。
- 导出循环每次用单次页面调用完成 `renderAt(i)` 与 `gl.readPixels` 打包的 RGBA8 读回，通过二进制流写入 `ffmpeg` 标准输入（`-f rawvideo -pix_fmt rgba -s WxH -r fps -i pipe:0`），严格遵守 Node `drain` 背压；写满恰好 `N` 帧后关闭 stdin EOF 并等待 `ffmpeg` 以退出码 0 结束。
- 输出为 H.264、yuv420p、faststart 的 MP4。音轨只映射目标音频，沿用现有的 AAC 128k 编码。`--offset` 仅作用于歌词，不影响音画同步。
- 视频 **Backdrop**（含 `--bg-video` 与 `--bg-pexels-video`）在同一个 `ffmpeg` 进程中完成循环（`-stream_loop -1`）、PTS 归零（`setpts=PTS-STARTPTS`）、帧率归一化、铺满裁切、前景 `vflip` 以及 `overlay=shortest=1:alpha=premultiplied` 叠加，确保可靠终止且零临时视频文件。
- `transparentBackdrop` 模式下，全部 4 种 **Post Effect** 必须保持空白像素 `alpha === 0`：`bloom` 使用保留 alpha 的 premultiplied 合成（禁止直接使用会写出 `alpha = 1.0` 的默认 `UnrealBloomPass`），`film` 与 `crt` 按前景 alpha 遮罩后应用；且只作用于前景。

### Asset Provider

- Pexels 保持独立于引擎。它接收歌词、时长和画面规格，返回本地素材与署名列表。引擎不知道素材来自哪里。
- 彻底移除往 Remotion `public/` 目录复制素材的行为。
- 保留现有行为：关键词生成、按语言搜索、宽高比筛选、按关键词缓存、最少使用优先，以及针对 401、402 和 429 的错误提示。
- `--bg-pexels-video` 返回有序的本地缓存片段路径列表与署名信息，由最终的导出 `ffmpeg` 进程直接完成片段拼接与透明前景叠加，遵守 ADR 0004 不产生中间拼接视频。
- 屏幕署名使用现有文案：包含 `Pexels.com`，作者去重，超过 4 位时省略。它在 `[Math.max(0, D - 1), D)` 显示于右下角。
- 署名使用固定的可读样式，不受 `--font-scale` 和颜色参数影响，避免被缩小或隐藏。
- 导出成功后，在成片旁写入完整署名文件。

### 本地预览

- 预览是使用 Vite 的纯 TypeScript 页面，不引入 UI 框架，只监听 `127.0.0.1` 并复用共享本地 HTTP 素材映射。
- 播放时以 `Math.min(Math.floor(audio.currentTime * fps), N - 1)` 换算帧号，再调用 `renderAt`。暂停和拖动使用同一路径；含视频 **Backdrop** 时由预览宿主等待 `<video>` `seeked` 后再触发 `renderAt`。
- 页面可切换 **Theme**、所有层、字号、颜色和画面比例。变更只重建受影响的层并在重建前调用旧层 `dispose()`，不重启服务。
- 切换 **Theme** 会更新各层默认值，但保留用户已手动覆盖的层。
- 复制的命令包含当前有效设置（含已解析的具体 `--theme` 与 `--font`），并正确处理路径和文字中的空格与引号。

### 迁移

1. 在当前 Remotion 版本上创建 `v1-remotion` 标签，并确认它指向清理前的提交。
2. 抽出并复用歌词解析、语言检测、节拍计算、图片缩放规则和 Pexels 模块。
3. 完成 v2 引擎、预览和导出，并通过全部验证。
4. 原地删除旧歌词模板、旧动画背景、Remotion 与 React 代码、`<iframe>` 适配、PostCSS 颜色覆盖、`animbgInject`、`studioControl`、`convert-effects`，以及只服务于它们的测试和依赖。
5. 更新安装、使用和项目说明。

### 实现约束

- 保持直接、精简。不建插件系统、通用事件总线或多套渲染后端。
- 只校验用户输入、文件、外部服务和子进程结果。内部调用不增加重复检查。
- 效果目录使用简单的名称到模块映射。CLI、预览和测试共用这份目录。

## Testing Decisions

### 好测试的标准

- 只验证外部行为：给定输入后的配置、歌词时间、分析数据、像素或 MP4。
- 不检查私有函数调用、Three.js 对象结构或着色器源码。
- 测试不访问真实网络，不依赖本地字体库或 API 密钥。
- 测试音频、图片和视频由 `ffmpeg` 在临时目录生成。

### 测试接缝

优先使用最高层的接缝，只保留以下四处：

1. **CLI 进程**：输入命令，检查退出码、错误信息和 MP4。
2. **`renderAt(frameIndex)`**：在无头浏览器中读取像素。
3. **Node 纯函数**：配置解析、歌词、**Audio Analysis** 和语言检测。
4. **Asset Provider 现有注入点**：替换 Pexels 客户端、请求、下载和子进程。

### 单元测试

使用现有的 `node --test`，不引入其他测试框架。

- **效果目录对齐**：纯数据效果目录与浏览器 Three.js 工厂映射的键集合 1:1 一致。
- **歌词**：LRC、SRT、JSON（绝对秒数 `[start, end)`）、增强 LRC、混合词级时间、末行时长、偏移只应用一次并裁剪越界项、空行和自动补时。
- **Audio Analysis**：已知频率落入正确频段；静音不产生 `NaN`；相同 PCM 得到完全相同的逐帧结果；帧数正确。
- **CLI 与 Theme**：默认值、覆盖优先级、`random` 解析、来源互斥、兼容别名、已移除参数提示，以及未知或缺值参数。
- **语言检测**：保留现有用例，增加阿拉伯语。
- **Pexels**：保留现有用例，包括缓存命中、错误提示、署名和最后 1 秒边界。

### 现有参考

- `langDetect` 测试是文本输入到语言结果的直接参考。
- `beatLevels` 测试已覆盖频段边界、收敛、突增和确定性。随虚拟时间逻辑移除的用例一并删除。
- 现有歌词计时测试覆盖均分、当前行、偏移和空文本，应迁移到新歌词模块。
- `pexelsBg` 测试展示了临时目录和依赖注入的用法。
- 现有仓库没有 LRC 或 SRT 解析测试，也没有端到端渲染测试，这两部分需要新增。

### 无头渲染测试

- **像素确定性**：在同一环境中用两个全新页面渲染同一组帧（程序化、单图、slideshow 模式；实时 `<video>` 解码预览排除在外），逐字节比较像素。
- **顺序无关**：先跳到后面的帧再回到目标帧，结果须与直接渲染一致。
- **非黑帧**：8 种程序化 **Backdrop** 在取样帧上都须有足够的非黑像素和亮度变化。
- **文字参数**：8 种 **Lyric Stage** 样式分别改变字体、字号、填充色和描边色，每次改变都须影响歌词像素；显式 `--font` 使用固定小型测试字体验证就绪前加载。
- **透明输出**：`transparentBackdrop` 模式下分别测试全部 4 种 **Post Effect**（`none`、`bloom`、`film`、`crt`），空白区域必须保持 `alpha === 0`，前景歌词区域 `alpha > 0`。
- **署名**：以 `D` 计算的末尾 1 秒首帧显示署名，前一帧不显示。

### 端到端冒烟测试

用几秒长的素材真实导出三支 MP4：

1. 程序化 **Backdrop**。
2. 多图 slideshow，至少经过一次 GLSL **Transition**。
3. 视频 **Backdrop**，使用透明前景管道叠加。

每支成片都用 `ffprobe` 检查：

- 视频为 H.264、yuv420p，宽高和帧率正确。
- 帧数等于 `ceil(音频秒数 × fps)`。
- 存在 AAC 音轨，音视频时长相差不超过一帧加编码器填充量。

第三支还须抽帧确认背景视频和前景歌词同时可见。

## Out of Scope

- 逐一移植 236 个旧模板，或为旧效果名提供别名。
- 在 v2 中继续运行 Remotion、React 或 Butterchurn。
- 纯浏览器导出、WebCodecs 导出或无浏览器的 Node WebGL 渲染。
- 视频 **Backdrop** 导出时，让 **Post Effect** 扭曲或处理背景像素。
- 跨 GPU、驱动、浏览器版本或操作系统的逐字节一致。
- 自动语音识别、歌词对齐、翻译或罗马音生成。
- 图形化时间轴编辑、关键帧编辑和多轨剪辑。
- 除 Pexels 外的其他 **Asset Provider**。
- 第三方效果插件、在线效果市场和用户自定义 **Theme** 文件。
- 云端渲染、分布式渲染和多页面并行导出。
- H.264 MP4 以外的输出格式。
- 分发字体库，或新增繁体中文（香港）的自动识别。

## Further Notes

### 本规格补定的默认值

已定决策没有规定以下细节，本规格选取了最直接的方案，实施前可单独调整：

- 默认 **Theme** 为 `neon`，以及六个 **Theme** 的具体搭配。
- FFT 窗口、采样率、频段数量，以及 `energy` 和 `beat` 的计算方式。
- `--no-beat` 不关闭 **Visualizer**。
- `--transition` 同时接受单个名称和分组名。
- Pexels 署名不受用户文字样式影响。
- 未指定 `--font` 时使用系统字体，因此不同机器上的字形可能不同。需要跨机器一致时应指定字体。

### 与现状的差异

- 项目说明把现有 42 种图片切换称为 gl-transitions，但当前代码实际使用 animate.css 入场动画。v2 的 12 种 GLSL **Transition** 是新实现，不是移植。
- 当前切换动画按首次访问顺序取随机数，种子也每次变化。v2 改为按切换序号确定，以支持任意跳帧。
- Pexels 会按使用次数轮换素材，所以两次执行同一条 Pexels 命令可能选到不同素材。确定性保证从素材选定之后开始。

### 风险

- **视频 Backdrop 的预览与导出差异**：按 ADR 0004，预览在单场景中渲染 `THREE.VideoTexture`（**Post Effect** 可能作用于整幅画面），导出则在 `transparentBackdrop` 模式下只对前景应用 **Post Effect** 后由 `ffmpeg` 单遍叠加。二者差异属于有意的权衡，不视为回归。
- **逐帧读回的开销**：高分辨率下，从浏览器读取 RGBA 像素可能成为瓶颈。应先用冒烟测试测量，再决定是否优化。
- **Pexels 视频拼接**：`--bg-pexels-video` 改为返回有序本地缓存片段路径并由最终 `ffmpeg` 进程直接拼接与叠加，与 ADR 0004 零中间视频文件要求严格一致。
- **文档尚未入库**：当前工作区中的 `docs` 目录未被 Git 跟踪。ADR 与本规格应在清理旧代码前提交。
