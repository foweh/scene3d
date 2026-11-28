# 代码控制（给 AI 用的 API）

页面加载后全局有 `SCENE` 对象，所有能力都收成 JSON 命令。AI 不必看 UI，读一遍 `SCENE.help()` 就能驱动整个场景。

```js
// 单条
SCENE.call('env.set', { name: 'desert' })

// 一串（按顺序执行，返回每条的结果与成败）
await SCENE.run([
  { op: 'env.set', args: { name: 'snow' } },
  { op: 'sky.set', args: { name: 'sunset', keyI: 1.7, keyAz: 245, keyElev: 28 } },
  { op: 'crowd.spawn', args: { n: 6, mode: 'varied' } },
])

// 机器可读清单
SCENE.help()   // [{ op, desc, args, async }]
SCENE.preset('夜袭小巷')
```

面板「代码控制」里也能直接输入：JSON 数组按命令跑，其它内容按 JS 表达式跑（`1+1`、`SCENE.call('state')` 都行）。

## 命令表

| op | 参数 | 作用 |
|---|---|---|
| `state` | — | 读环境/天空/灯光/主体/动作/机位/遮幅/群演/时间线 |
| `env.set` | `name`: space/server/corridor/desert/snow | 换环境 |
| `sky.set` | `name`: noon/sunset/night/overcast/space；`keyI` 0.3–2.2、`hemiI` 0.2–2.0、`keyAz` 0–360、`keyElev` 5–85 | 换天空 + 打光 |
| `light.set` | 同上四量 | 只改打光 |
| `props.set` | `furniture`、`trees`: bool；`anim`: still/sway/bob/spin | 家具/树/道具动画 |
| `cam.setBase` | `x` ±9、`y` 0.35–4.2、`z` ±9 | 摄像头底座贴地挪位 |
| `cam.set` | `az` 度、`h` 高、`r` 距、`focal` 12–85、`fstop` 1.4–16、`mode` free/orbit、`follow` bool | 机位参数 |
| `cam.orbit` | `seconds`、`dir` 1/-1 | 绕主体转一圈 |
| `shots.save` / `shots.go` / `shots.list` | `slot`: A/B/C | 存/切/列机位 |
| `bars.set` | `ratio` 2.39/2.00/1.85/16:9、`on` bool | 电影遮幅（返回黑边占比） |
| `subject.set` | `key`、`kind`: human/animal | 换主体，自动等加载完成 |
| `pose.set` | `name`: still/wave/walk/raise/nod/bow | 人形动作，返回识别到的骨骼 |
| `subject.anim` | `speed`、`paused` | 动物/主体动画速度与定格 |
| `crowd.spawn` | `n` 1–12、`mode` varied/same、`anchor` | 生成群演 |
| `crowd.clear` / `crowd.list` / `crowd.select` | `id` c0… | 清空/列表/选中（圆环+轨道高亮） |
| `crowd.move` | `id`、`dx`、`dz`、`dyaw` | 平移转身（相对量） |
| `crowd.mode` | `id`、`mode` idle/walk/startled/freeze | 群演动作 |
| `timeline.setTime` | `t` 秒 | 拖播放头并立即求值 |
| `timeline.key` | `track`: cam/cut/subj/env/sky/model/pose/light/props/sound/role:c0 | 当前时间打一帧 |
| `timeline.tracks` / `clear` / `play` / `pause` | — | 轨道与帧数、清空、回放、暂停 |
| `sound.set` | `on`、`volume` 0–1 | 位置音开关与总音量 |
| `sound.burst` | `x/y/z`、`freq`、`dur`、`vol` | 世界坐标放一声短响 |
| `export.start` / `export.stop` | — | 录悬浮窗 640×360 webm |
| `perf.summary` | — | drawcall / 三角面 / heap |
| `log` | `text`、`level` | 写运行日志 |

异步命令（`subject.set`、`crowd.spawn`、`timeline.key` 等）在 `help()` 里带 `async: true`，必须 `await SCENE.run([...])`。

## 复刻一段戏的写法

```js
await SCENE.run([
  { op: 'bars.set', args: { ratio: '2.39', on: true } },
  { op: 'env.set', args: { name: 'corridor' } },
  { op: 'sky.set', args: { name: 'night', keyI: 1.3, hemiI: 0.4, keyAz: 210, keyElev: 60 } },
  { op: 'subject.set', args: { key: 'soldier' } },
  { op: 'pose.set', args: { name: 'walk' } },
  { op: 'crowd.spawn', args: { n: 8, mode: 'varied' } },
  { op: 'timeline.key', args: { track: 'cam' } },
  { op: 'timeline.key', args: { track: 'role:c0' } },
  { op: 'timeline.setTime', args: { t: 3 } },
  { op: 'crowd.move', args: { id: 'c0', dx: 1.2, dz: -0.6, dyaw: 0.4 } },
  { op: 'cam.set', args: { focal: 35, az: 180, r: 3.0 } },
  { op: 'timeline.key', args: { track: 'role:c0' } },
  { op: 'timeline.key', args: { track: 'cam' } },
  { op: 'timeline.setTime', args: { t: 1.5 } },
])
```

## 约束（跟页面一致的硬线）

- 群演 ≤12；主包 ≤2.0MB；单模型抽面后建议 ≤12000 顶点。
- 关键帧只对变化量：位置/朝向在 `role:cN`，动作也在同一轨；镜头在 `cam`，切机位在 `cut`（`cut` 最后覆盖）。
- 手动改完角色状态后 `timeline.beginManual` 会挂起该轨求值，`timeline.key` 采集完自动解除。
- 导出必须从悬浮窗画面走（`export.start`），不要直接录主画布。
