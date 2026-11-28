import { log } from './log.js';

// 悬浮窗导出：直接把 feed canvas 的流录成 webm（小屏就是成片画幅，320×180 放大到 640×360 更稳）
export function createRecorder(canvas, { width = 640, height = 360, bars = null } = {}) {
  let rec = null;
  let chunks = [];
  let off = null;
  let started = 0;

  function pickMime() {
    const cands = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (const m of cands) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
    return '';
  }

  // 用离屏 canvas 放大采样，避免直接把 320×180 录成糊片
  function ensureProxy() {
    if (off) return off;
    off = document.createElement('canvas');
    off.width = width; off.height = height;
    return off;
  }

  function start({ bitrate = 2400 * 1000 } = {}) {
    if (rec) return false;
    const proxy = ensureProxy();
    const ctx = proxy.getContext('2d');
    const stream = canvas.captureStream(30);
    const track = stream.getVideoTracks()[0];
    // 每帧前把原始画面拉到代理画布上
    const timer = setInterval(() => {
      try {
        ctx.drawImage(canvas, 0, 0, proxy.width, proxy.height);
        const f = bars ? bars() : 0;
        if (f > 0.0001) {
          const bh = Math.round(proxy.height * f);
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, proxy.width, bh);
          ctx.fillRect(0, proxy.height - bh, proxy.width, bh);
        }
      } catch (e) {}
    }, 1000 / 30);
    const ts = stream.getTracks()[0] && track;
    const ms = pickMime();
    const s2 = proxy.captureStream(30);
    chunks = [];
    rec = new MediaRecorder(s2, ms ? { mimeType: ms, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate });
    started = performance.now();
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      clearInterval(timer);
      try { ts && ts.stop(); } catch (e) {}
      const blob = new Blob(chunks, { type: 'video/webm' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'cam01-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.webm';
      a.click();
      log('导出完成 · ' + (blob.size / 1024).toFixed(0) + 'KB · ' + ((performance.now() - started) / 1000).toFixed(1) + 's', 'op');
      rec = null;
    };
    rec.start(1000);
    log('开始录制悬浮窗画面 · ' + proxy.width + '×' + proxy.height + ' · ' + (ms || '默认编码'), 'op');
    return true;
  }

  function stop() {
    if (!rec) return false;
    rec.stop();
    return true;
  }

  return { start, stop, recording: () => !!rec, elapsed: () => (rec ? (performance.now() - started) / 1000 : 0) };
}
