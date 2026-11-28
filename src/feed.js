import { FEED_W, FEED_H } from './cctv.js';

// 悬浮窗：摄像头渲染目标（含景深）读回 2D canvas，永远正对观众
export function createFeed({ canvas, renderer, scene, rtCam, bokeh, perf, accent, meta, bars }) {
  const ctx = canvas.getContext('2d');
  canvas.width = FEED_W;
  canvas.height = FEED_H;

  const pixels = new Uint8Array(FEED_W * FEED_H * 4);
  const img = ctx.createImageData(FEED_W, FEED_H);
  const rowBytes = FEED_W * 4;
  let acc = 0;
  let target = null;
  let hz = 15; // 读回频率，主循环按帧耗时自适应（默认 15fps，GPU 同步是大头）
  let rate = 1 / hz;

  function setRate(v) {
    if (v === hz) return;
    hz = v;
    rate = 1 / hz;
  }

  function draw(dt) {
    target = bokeh.render(renderer, scene, rtCam);

    acc += dt;
    if (acc < rate) return; // 自适应读回，避免 GPU 频繁同步
    acc = 0;

    const t0 = performance.now();
    renderer.readRenderTargetPixels(target, 0, 0, FEED_W, FEED_H, pixels);
    if (perf) perf.noteReadback(performance.now() - t0);
    for (let y = 0; y < FEED_H; y++) {
      const src = (FEED_H - 1 - y) * rowBytes; // readPixels 自下而上
      img.data.set(pixels.subarray(src, src + rowBytes), y * rowBytes);
    }
    ctx.putImageData(img, 0, 0);

    // 电影遮幅直接烧进画面（导出也按同一比例加黑边）
    const bar = bars ? bars() : 0;
    if (bar > 0.0001) {
      const bh = Math.round(FEED_H * bar);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, FEED_W, bh);
      ctx.fillRect(0, FEED_H - bh, FEED_W, bh);
    }

    const c = accent();
    ctx.shadowColor = 'rgba(0,0,0,.5)';
    ctx.shadowBlur = 3;
    const pad = 12;
    const L = 20;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = c;
    ctx.globalAlpha = 0.85;
    [[pad, pad, 1, 1], [FEED_W - pad, pad, -1, 1], [pad, FEED_H - pad, 1, -1], [FEED_W - pad, FEED_H - pad, -1, -1]]
      .forEach(([x, y, sx, sy]) => {
        ctx.beginPath();
        ctx.moveTo(x + sx * L, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + sy * L);
        ctx.stroke();
      });
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#ff4b3e';
    ctx.beginPath();
    ctx.arc(pad + 7, pad + 9, 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.fillStyle = c;
    ctx.fillText('TRACKING', pad + 15, pad + 12);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(190,225,255,.7)';
    const m = meta ? meta() : { focal: 24, fstop: 2 };
    ctx.fillText(m.focal.toFixed(0) + 'mm · f/' + m.fstop.toFixed(1), FEED_W - pad - 4, pad + 12);
    ctx.textAlign = 'left';
    ctx.shadowBlur = 0;
  }

  return { draw, setRate, hz: () => hz };
}
