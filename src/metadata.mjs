// One independently installable Folia mod. All visual styles live in its settings.

export const STYLE_DEFINITIONS = [
    { value: 'smart', zh: '智能转场', en: 'Smart cuts', native: 0 },
    { value: 'city', zh: '城区', en: 'City', native: 1 },
    { value: 'poster', zh: '平面', en: 'Poster', native: 2 },
    { value: 'hall', zh: '空间幕布', en: 'Hall', native: 3 },
];

export const MODS = [
    {
        id: 'salamander-superdeep', entry: 'superdeep', visualizerId: 'superdeep', order: 460,
        name: 'Salamander SuperDeep',
        title: { 'zh-CN': 'Salamander SuperDeep', en: 'Salamander SuperDeep' },
        description: 'SuperDeep mod 是来自 Huber_HaYu 开发的 SalamPlayer 中内置的沉浸渲染引擎，全框架利用Rust作为渲染核心，做到低功耗、高性能的沉浸歌词渲染。GitHub:https://github.com/HuberHaYu/Salamander-Music-官方网站: player.huberhayu.com',
        settings: ['style'],
        short: '一个入口 · 四种原生样式：智能转场 / 城区 / 平面 / 空间幕布',
        usage: '视觉样式列表中只显示「Salamander SuperDeep」。进入该模组的设置，在「样式」里选择智能转场、城区、平面或空间幕布；切换立即重建原生场景，保留 Folia 当前歌词、逐字时间、字体和关键词颜色。',
    },
];
