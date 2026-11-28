// 代码控制层：把页面能力收成一组可被 AI 直接调用的 JSON 命令
// 用法：SCENE.run([{ op: 'env.set', args: { name: 'desert' } }, { op: 'crowd.spawn', args: { n: 6 } }])
// 所有 op 的参数与说明都能从 SCENE.help() 里拿到（机器可读，AI 读一遍即可用）

export function createAPI(d) {
  const { core, sky, props, poses, crowd, audio, tl, subjects, recorder, syncBars, applyEnvironment, applySky, applyAction, getEnv, getAction, goShot, saveShot, shots, log } = d;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const role = (id) => (String(id || '').startsWith('role:') ? String(id).slice(5) : String(id || ''));

  const OPS = {
    'state': {
      desc: '读当前状态：环境/天空/灯光/主体/动作/机位/群演/时间线',
      fn: () => ({
        env: getEnv(), sky: sky.name(), light: sky.now(),
        subject: subjects.currentKey(), kind: subjects.kind(), action: getAction(),
        cam: { mode: d.getCamMode(), base: d.cctv.baseInfo(), focal: d.cctv.st.focal, fstop: d.cctv.st.fstop },
        bars: d.getBars(), crowd: crowd.info(), timeline: { time: tl.time(), duration: tl.duration(), tracks: tl.keyCounts() },
      }),
    },
    'env.set': {
      desc: '切换环境：space/server/corridor/desert/snow',
      args: { name: 'space|server|corridor|desert|snow' },
      fn: ({ name }) => { applyEnvironment(name); tl.invalidate('env'); return { env: getEnv() }; },
    },
    'sky.set': {
      desc: '切天空预设，并可同时改打光四量',
      args: { name: 'noon|sunset|night|overcast|space', keyI: '0.3-2.2', hemiI: '0.2-2.0', keyAz: '0-360', keyElev: '5-85' },
      fn: ({ name, keyI, hemiI, keyAz, keyElev }) => {
        if (name) applySky(name);
        sky.applyLight({ keyI, hemiI, keyAz, keyElev });
        tl.invalidate('sky'); tl.invalidate('light');
        return { sky: sky.name(), light: sky.now() };
      },
    },
    'light.set': {
      desc: '只改打光：主光强度/环境光强度/方位角/高度角（会立刻看到）',
      args: { keyI: '0.3-2.2', hemiI: '0.2-2.0', keyAz: '0-360', keyElev: '5-85' },
      fn: ({ keyI, hemiI, keyAz, keyElev }) => { sky.applyLight({ keyI, hemiI, keyAz, keyElev }); tl.invalidate('light'); return sky.now(); },
    },
    'props.set': {
      desc: '开关家具/树，或换道具动画 still|sway|bob|spin',
      args: { furniture: 'bool', trees: 'bool', anim: 'still|sway|bob|spin' },
      fn: ({ furniture, trees, anim }) => {
        if (furniture !== undefined) { props.showFurniture(!!furniture); d.syncSwitch('furn', !!furniture); }
        if (trees !== undefined) { props.showTrees(!!trees); d.syncSwitch('tree', !!trees); }
        if (anim) props.setAnim(anim);
        tl.invalidate('props');
        return { furniture: props.furniture.visible, trees: props.trees.visible, anim: props.anim() };
      },
    },
    'cam.setBase': {
      desc: '摄像头底座挪位（贴地）：x/z ±9，y 0.35-4.2',
      args: { x: 'num', y: 'num', z: 'num' },
      fn: ({ x, y, z }) => { d.cctv.setBase(x, y, z); tl.invalidate('cam'); return d.cctv.baseInfo(); },
    },
    'cam.set': {
      desc: '机位：方位角/高度/距离/焦距/光圈/模式',
      args: { az: 'deg', h: 'm', r: 'm', focal: '12-85', fstop: '1.4-16', mode: 'free|orbit', follow: 'bool' },
      fn: ({ az, h, r, focal, fstop, mode, follow }) => {
        if (az !== undefined || h !== undefined || r !== undefined) {
          if (az !== undefined) d.cctv.st.az = az * Math.PI / 180;
          if (h !== undefined) d.cctv.st.h = clamp(h, 0.35, 4.2);
          if (r !== undefined) d.cctv.st.r = clamp(r, 0.6, 9);
          d.cctv.st.free = false;
          d.cctv.applyPolar();
        }
        if (focal !== undefined) d.cctv.st.focal = clamp(focal, 12, 85), d.cctv.applyFocal();
        if (fstop !== undefined) { d.cctv.st.fstop = clamp(fstop, 1.4, 16); d.cctv.bokeh.setFstop(d.cctv.st.fstop); }
        if (follow !== undefined) d.setFollow(!!follow);
        if (mode) d.setCamMode(mode);
        tl.invalidate('cam');
        return { cam: d.camState() };
      },
    },
    'cam.orbit': {
      desc: '镜头绕主体转一圈：秒数 + 方向',
      args: { seconds: 'num', dir: '1|-1' },
      fn: ({ seconds = 4, dir = 1 }) => d.orbit(seconds, dir),
    },
    'shots.save': { desc: '把当前机位存到 A/B/C 槽', args: { slot: 'A|B|C' }, fn: ({ slot }) => { saveShot(String(slot).toUpperCase()); return shots(); } },
    'shots.go': { desc: '切到 A/B/C 机位（无过渡）', args: { slot: 'A|B|C' }, fn: ({ slot }) => { goShot(String(slot).toUpperCase()); tl.invalidate('cut'); return { cam: d.camState() }; } },
    'shots.list': { desc: '三个机位槽的内容', fn: () => shots() },
    'bars.set': {
      desc: '电影遮幅：ratio 2.39|2.00|1.85|16:9，on 开关',
      args: { ratio: 'str', on: 'bool' },
      fn: ({ ratio, on }) => { d.setBars(ratio, on); return { bars: d.getBars(), fraction: syncBars() }; },
    },
    'subject.set': {
      desc: '换主体模型：astronaut/soldier/robot/mine1/horse/parrot/flamingo 或库内 key',
      args: { key: 'str', kind: 'human|animal' },
      run: async ({ key, kind }) => {
        if (kind) subjects.setKind(key, kind);
        subjects.load(key);
        const t0 = performance.now();
        while (subjects.currentKey() !== key && performance.now() - t0 < 15000) await d.wait(150);
        tl.invalidate('model'); tl.invalidate('pose');
        return { subject: subjects.currentKey(), kind: subjects.kind(), waitMs: Math.round(performance.now() - t0) };
      },
    },
    'pose.set': {
      desc: '人形动作：still/wave/walk/raise/nod/bow（动物走 subject.anim）',
      args: { name: 'still|wave|walk|raise|nod|bow' },
      fn: ({ name }) => { applyAction(name); tl.invalidate('pose'); return { action: getAction(), bones: Object.keys(poses.map()) }; },
    },
    'subject.anim': { desc: '动物/主体动画速度与暂停', args: { speed: 'num', paused: 'bool' }, fn: ({ speed, paused }) => ({ speed: speed !== undefined ? subjects.setAnimSpeed(speed) : subjects.anim(), paused: paused !== undefined ? subjects.setAnimPaused(!!paused) : null }) },
    'crowd.spawn': {
      desc: '生成群演，沿镜头远端半月形站开',
      args: { n: '1-12', mode: 'varied|same', anchor: '主体 key' },
      run: async ({ n = 6, mode = 'varied', anchor }) => {
        await crowd.ready; await d.wait(120);
        crowd.spawn({ n: clamp(+n, 1, 12), m: mode, anchor: anchor || subjects.currentKey(), cam: core.mainCamera.position, center: core.pivot.position });
        await d.wait(260);
        return crowd.info();
      },
    },
    'crowd.clear': { desc: '清空群演与角色轨道', fn: () => { crowd.clear(); return crowd.info(); } },
    'crowd.list': { desc: '所有群演的 id/位置/朝向/动作', fn: () => crowd.list().map((it) => ({ id: it.id, pos: it.obj.position.toArray().map((v) => +v.toFixed(3)), yaw: +it.obj.rotation.y.toFixed(3), mode: it.mode })) },
    'crowd.select': { desc: '选中群演（脚下圆环 + 对应轨道高亮）', args: { id: 'c0' }, fn: ({ id }) => { crowd.select(id); tl.select('role:' + id); return { selected: id }; } },
    'crowd.move': {
      desc: '把一个群演平移/转身（相对量，米/弧度）',
      args: { id: 'c0', dx: 'num', dz: 'num', dyaw: 'num' },
      run: ({ id, dx = 0, dz = 0, dyaw = 0 }) => {
        if (!crowd.get(id)) throw new Error('没有 ' + id + '，先 crowd.spawn');
        crowd.nudge(id, +dx, +dz, +dyaw); tl.beginManual('role:' + id); tl.invalidate('role:' + id);
        const it = crowd.get(id); return { pos: it.obj.position.toArray().map((v) => +v.toFixed(3)), yaw: +it.obj.rotation.y.toFixed(3) };
      },
    },
    'crowd.mode': { desc: '群演动作：idle|walk|startled|freeze', args: { id: 'c0', mode: 'idle|walk|startled|freeze' }, fn: ({ id, mode }) => { crowd.setMode(id, mode); tl.beginManual('role:' + id); tl.invalidate('role:' + id); return { id, mode }; } },
    'timeline.setTime': { desc: '拖播放头到 t 秒，立刻按关键帧求值', args: { t: 'sec' }, fn: ({ t }) => { tl.setTime(+t); return { time: tl.time() }; } },
    'timeline.key': { desc: '给某条轨道在当前时间打帧（track 可写 role:c0）', args: { track: 'cam|cut|subj|env|sky|model|pose|light|props|sound|role:c0' }, fn: ({ track }) => { tl.select(String(track)); tl.addKey(); return { track, time: tl.time(), keys: tl.keyCounts() }; } },
    'timeline.clear': { desc: '清空全部关键帧（保留群演）', fn: () => { tl.clear(); return tl.keyCounts(); } },
    'timeline.play': { desc: '回放时间线', fn: () => ({ playing: tl.play(), time: tl.time() }) },
    'timeline.pause': { desc: '暂停回放', fn: () => ({ playing: (tl.pause(), false), time: tl.time() }) },
    'timeline.tracks': { desc: '所有轨道与帧数', fn: () => ({ order: tl.tracks.map((t) => t.id), keys: tl.keyCounts() }) },
    'sound.set': { desc: '声音开关与总音量', args: { on: 'bool', volume: '0-1' }, fn: ({ on, volume }) => { if (on !== undefined) audio.setEnabled(!!on); if (volume !== undefined) audio.setVolume(+volume); return audio.info(); } },
    'sound.burst': { desc: '在世界坐标放一声短响（碰撞/脚步）', args: { x: 'num', y: 'num', z: 'num', freq: 'Hz', dur: 's', vol: '0-1' }, fn: ({ x = 0, y = 1, z = 0, freq, dur, vol }) => { audio.burst({ x, y, z }, { freq, dur, vol }); return { at: [x, y, z] }; } },
    'export.start': { desc: '开始录悬浮窗（640×360 webm）', fn: () => ({ recording: recorder.start() }) },
    'export.stop': { desc: '停止录制并下载', fn: () => { recorder.stop(); return { recording: false }; } },
    'perf.summary': { desc: '当前渲染开销：drawcall/三角面/heap', fn: () => ({ calls: core.renderer.info.render.calls, tris: core.renderer.info.render.triangles, heapMB: Math.round((performance.memory ? performance.memory.usedJSHeapSize : 0) / 1048576) }) },
    'log': { desc: '往左下日志写一行', args: { text: 'str', level: 'op|warn|error' }, fn: ({ text, level = 'op' }) => { log(text, level); return true; } },
  };

  function help() {
    return Object.entries(OPS).map(([op, v]) => ({ op, desc: v.desc, args: v.args || {}, async: !!(v.run) }));
  }

  async function call(op, args) {
    const item = OPS[op];
    if (!item) throw new Error('未知命令 ' + op + '，可用：' + Object.keys(OPS).join(','));
    if (item.run) return item.run(args || {});
    return item.fn(args || {});
  }

  async function run(cmds) {
    if (!Array.isArray(cmds)) cmds = [cmds];
    const out = [];
    for (const c of cmds) {
      try { out.push({ op: c.op, ok: true, result: await call(c.op, c.args) }); }
      catch (err) { out.push({ op: c.op, ok: false, error: String(err && err.message || err) }); }
    }
    return out;
  }

  // 常用组合，省得 AI 每次写一长串命令
  function preset(name) {
    const P = {
      '夜袭小巷': [
        { op: 'env.set', args: { name: 'corridor' } },
        { op: 'sky.set', args: { name: 'night', keyI: 1.4, hemiI: 0.45, keyAz: 220, keyElev: 62 } },
        { op: 'subject.set', args: { key: 'soldier' } },
        { op: 'pose.set', args: { name: 'walk' } },
        { op: 'crowd.spawn', args: { n: 6, mode: 'varied' } },
        { op: 'bars.set', args: { ratio: '2.39', on: true } },
      ],
      '正午群戏': [
        { op: 'env.set', args: { name: 'desert' } },
        { op: 'sky.set', args: { name: 'noon', keyI: 1.9, hemiI: 1.5, keyAz: 120, keyElev: 72 } },
        { op: 'subject.set', args: { key: 'robot' } },
        { op: 'pose.set', args: { name: 'nod' } },
        { op: 'crowd.spawn', args: { n: 10, mode: 'same' } },
        { op: 'bars.set', args: { ratio: '1.85', on: true } },
      ],
    };
    if (!P[name]) return { error: 'preset 只有：' + Object.keys(P).join('、') };
    return run(P[name]);
  }

  return { run, call, help, preset, ops: () => OPS };
}
