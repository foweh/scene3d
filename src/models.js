// 主体清单：本地模型 + 从网上导入的模型（CDN 直链，按需加载）
// build.py 会把带 local 字段的条目换成 base64，打包进单文件
export const MODELS = [
  { key: 'astronaut', label: '宇航员', kind: 'human', local: 'astronaut.glb', url: './model/astronaut.glb' },
  { key: 'soldier', label: '士兵', kind: 'human', local: 'soldier.glb', url: './model/soldier.glb' },
  { key: 'robot', label: '机器人', kind: 'human', local: 'robot.glb', url: './model/robot.glb' },
  { key: 'mine1', label: '我的模型', kind: 'human', url: 'https://aka.doubaocdn.com/s/UkAWNEKW5h' },
  { key: 'horse', label: '马', kind: 'animal', url: 'https://aka.doubaocdn.com/s/xWqRb3Oplw' },
  { key: 'parrot', label: '鹦鹉', kind: 'animal', url: 'https://aka.doubaocdn.com/s/DkYesGEPRY' },
  { key: 'flamingo', label: '火烈鸟', kind: 'animal', url: 'https://aka.doubaocdn.com/s/SzbJAoJgOI' },
];
