# scene3d · 电影场面复刻单页

three.js 单场景工具：实体主体 + 监控摄像头 + 悬浮监视器，支持多轨道时间线、群演走位、灯光/天空/动作/声音关键帧、在线模型库（网页内压缩）、遮幅多机位、悬浮窗导出。

在线预览：https://aka.doubaocdn.com/s/m0Nrksxubk （单文件自包含，约 1.90 MB）

## 现在能做什么

- **场景**：5 套程序化环境（深空/机房/走廊/沙漠/雪原）+ 5 套天空预设（正午/日落/夜晚/阴天/太空），零贴图。
- **主体**：宇航员 / 士兵 / 机器人 / 马 / 鹦鹉 / 火烈鸟 / 自导入模型；人形 6 套动作、动物 4 档速度、道具 4 种动画。
- **摄像头**：底座 XYZ（贴地 ±9m、高度 0.35–4.2m）、俯仰 ±35°、12–85mm 变焦、f/1.4–f/16 景深；监视器实时画面 + 遮幅 2.39/2.00/1.85。
- **多机位**：A/B/C 三槽，`cut` 轨按时间点切机位，遮幅烧进画面与导出。
- **时间线**：17 条轨道（镜头/切换/主体/角色×N/环境/天空/模型/姿态/灯光/道具/声音），每体一键帧、滑动预演。
- **群演**：最多 12 人，各异/统一两种模式，`SkeletonUtils` 共享几何材质；每人独立位置、朝向、动作关键帧与选中圆环。
- **轻量**：主包 ≤2.0MB、8 人群演 81 drawcall / 4.1 万面 / heap 12MB；自适应 DPR、阴影按需刷新、读回限频。
- **压缩**：导入模型 >1.2MB 自动 weld + 顶点聚类抽面 + 贴图降到 512 + 重打包，结果存 IndexedDB。
- **导出**：悬浮窗画面 → 640×360 代理画布 → MediaRecorder，含遮幅黑边。

## 代码控制（给 AI 用）

页面全局 `SCENE`，所有操作都是 JSON 命令，`SCENE.help()` 返回机器可读清单：

```js
await SCENE.run([
  { op: 'env.set', args: { name: 'desert' } },
  { op: 'crowd.spawn', args: { n: 6, mode: 'varied' } },
  { op: 'timeline.key', args: { track: 'role:c0' } },
]);
```

面板底部「代码控制」可直接粘贴 JSON 或 JS 表达式执行。完整命令表见 `docs/API-代码控制.md`。

## 事件图

```
页面加载 → 起 Renderer / 环境 / 天空 / 摄像头 / 监视器
   │
   ├─ 选主体/导入模型 → compressGlb（超限时）→ IndexedDB → subjects.setKind
   ├─ 生成群演 → crowd.spawn → onChange → timeline.registerRole(role:cN)
   │       └─ 选中角色 → 圆环 + 轨道高亮
   ├─ 手动改角色 → beginManual(role) → 该轨暂停求值
   ├─ 打帧 addKey → 采集 capture(id) → 关键帧写入轨道
   └─ 拖时间线 setTime(t) → evaluate：
          连续量 Hermite/最短弧 → 离散量取 t 前最后一帧 → cut 最后覆盖 cam
          → apply 到 cam / subjects / light / sky / props / crowd.role
```

## 文件地图

```
index.html          面板结构（环境/主体/镜头/模型库/机位/群演/动作/声音/导出/压缩）
style.css           界面样式（右面板、时间线 dock、模型卡片、遮幅）
build.py            esbuild 合并 + 模型/样式/缩略图内联 → dist/3d-scene.html
server.py           本地服务 + /api/log + 页面日志落盘
models.json         内置模型清单（本地 path 或 CDN 直链 + kind）
src/main.js         装配、UI 事件、主循环、时间线 capture/apply、自适应 DPR
src/api.js          代码控制层（SCENE.run / call / help / preset）
src/timeline.js     轨道定义、关键帧求值（标量/向量/Hermite/最短弧/离散）、角色轨动态注册
src/crowd.js        群演克隆、选中圆环、动作模式、capture/apply/nudge
src/cctv.js         监控摄像头（底座 XYZ、视轴、读回渲染目标）
src/feed.js         悬浮窗画面（HUD、遮幅、读回）
src/dof.js          景深（320×180 可分离模糊）
src/sky.js          天空预设
src/props.js        家具合并 + 松树 InstancedMesh + 道具动画
src/collide.js      圆形碰撞体防穿模 + 撞击音
src/poses.js        骨骼识别 + 人形动作模板
src/audio.js        位置音（PannerNode）
src/compress.js     GLB 解析/抽面/贴图压缩/IndexedDB 缓存
src/catalog.js      在线模型库（Khronos 直链）
src/record.js       悬浮窗导出 webm
src/subjects.js     主体加载与归一化
src/envs.js         程序化环境
src/core.js / log.js / perf.js
lib/addons/         SkeletonUtils / BufferGeometryUtils / GLTFExporter / TextureUtils
model/              内置 glb（宇航员 166KB、士兵 518KB、机器人 233KB、mine1、动物三只）
docs/               规划与验收（性能、v2、时间线 v3、多机位、模型资源、电影能力、多角色走位）
tools/run_cases.py  性能用例
thumbs/             模型库缩略图
```

## 跑起来

```bash
python3 server.py 8099      # http://127.0.0.1:8099/
python3 server.py 8099 &    # 调试参数 ?perf=1 暴露 window.__scene / window.__perf
python3 build.py            # → dist/3d-scene.html
```

## 验收

- 性能：`docs/验收报告-20261128.md`（产物 1.69–1.90MB、drawcall 11–81、heap 7.5–12MB、pageerror=0）。
- 时间线 v3：`docs/时间线规划-v3.md`（8 项 PASS）。
- 多机位与遮幅：`docs/多机位与遮幅-规划.md`（8 项 PASS，2.39 遮幅 12.81%）。
- 多角色走位：`docs/多角色走位-规划.md`（8 项 PASS，含实测数值）。

软渲染环境下的绝对帧率不作性能结论，只做相对对比。

## 改动记录（覆盖式）

**2026-11-28 · 多角色独立时间线**
- 每个群演一条 `role:cN` 轨道，插在「主体」轨之后，选中行描边 + 脚下圆环。
- 位置/朝向/动作三类关键帧：位置向量插值、yaw 最短弧、动作取 t 前最后一帧。
- 面板加「待机/走路/惊退/定格」与四向挪位；手动改动触发 `beginManual`，不再被旧帧拉回。
- 修：角色行顺序、`tl.tracks` 未导出、`nudge` 被求值覆盖、清空残留。

**2026-11-28 之前**
- 性能基线 + 6 项优化、v2（天空/打光/家具/树/防穿模/骨骼/动作/位置音/压缩/导出）。
- 灯光 4 量关键帧、9 轨扩展、摄像头底座 XYZ、动作资源库（人形 6 / 动物 3 / 道具 4）。
- 电影场面能力清单、群演复制、多机位 + 遮幅、在线模型库 + 缩略图 + 贴图压缩。

## 版权

内置模型来自 three.js 示例与 Khronos glTF-Sample-Assets（CC-BY 4.0），在线库仅存直链，商用请自行核对授权。
