import { log } from './log.js';

// 页面内性能采样器：?perf=1 才启用，不开启时全部空转（不影响正常体验）
export function createPerf(renderer) {
  const enabled = new URLSearchParams(location.search).get('perf') === '1';
  if (!enabled) {
    return { tick() {}, noteDecode() {}, noteReadback() {}, summary: () => null, enabled: false };
  }

  const CAP = 600; // 约 10s@60fps 的帧记录
  const dtRing = new Float32Array(CAP);
  let dtCount = 0;
  let dtHead = 0;
  let firstFrame = 0;
  let longMax = 0;
  let longSum = 0;
  let longCount = 0;
  let decodeMs = 0;
  let readbackMs = 0;
  let infoSnap = { calls: 0, triangles: 0, textures: 0, geometries: 0 };
  let lastSnap = 0;

  if ('PerformanceObserver' in window) {
    try {
      const po = new PerformanceObserver((list) => {
        list.getEntries().forEach((e) => {
          longCount++;
          longSum += e.duration;
          if (e.duration > longMax) longMax = e.duration;
        });
      });
      po.observe({ entryTypes: ['longtask'] });
    } catch (e) { /* 老浏览器忽略 */ }
  }

  let lastNow = 0;
  function tick() {
    const now0 = performance.now();
    const ms = lastNow ? now0 - lastNow : 0;
    lastNow = now0;
    if (ms > 0 && ms < 1000) {
      dtRing[dtHead] = ms;
      dtHead = (dtHead + 1) % CAP;
      if (dtCount < CAP) dtCount++;
    }
    if (!firstFrame) firstFrame = performance.now();
    const now = performance.now();
    if (now - lastSnap > 2000) {
      lastSnap = now;
      const r = renderer.info;
      infoSnap = {
        calls: r.render.calls,
        triangles: r.render.triangles,
        textures: r.memory.textures,
        geometries: r.memory.geometries,
      };
    }
  }

  function pct(arr, p) {
    if (!arr.length) return 0;
    const sorted = arr.slice().sort((a, b) => a - b);
    const i = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
    return sorted[i];
  }

  function summary() {
    const arr = Array.from(dtRing.slice(0, dtCount));
    const p50 = pct(arr, 50);
    const p1 = pct(arr, 1);
    const jank = arr.filter((d) => d > 25).length / (arr.length || 1);
    const avg = arr.reduce((a, b) => a + b, 0) / (arr.length || 1);
    const heap = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null;
    return {
      enabled: true,
      frames: dtCount,
      fps: { p50: p50 ? 1000 / p50 : 0, p1: p1 ? 1000 / p1 : 0, avg: avg ? 1000 / avg : 0 },
      frameMs: { p50, p1, avg },
      jankRate: jank,
      longTask: { max: longMax, avg: longCount ? longSum / longCount : 0, count: longCount },
      draw: infoSnap,
      heapMB: heap,
      firstFrame: Math.round(firstFrame),
      modelDecodeMs: Math.round(decodeMs),
      feedReadbackMs: +readbackMs.toFixed(2),
      ua: navigator.userAgent,
      dpr: window.devicePixelRatio,
      viewport: innerWidth + 'x' + innerHeight,
    };
  }

  // 页面卸载时把结果丢给本地服务（file:// 下静默跳过，避免 CORS 噪音）
  window.addEventListener('beforeunload', () => {
    if (!/^https?:/.test(location.protocol)) return;
    try {
      navigator.sendBeacon('/api/perf', JSON.stringify(summary()));
    } catch (e) { /* ignore */ }
  });

  window.__perf = {
    summary,
    reset() {
      dtCount = 0; dtHead = 0; longMax = 0; longSum = 0; longCount = 0;
    },
  };
  log('性能采样已开启（?perf=1）', 'op');

  return { tick, noteDecode: (ms) => { decodeMs += ms; }, noteReadback: (ms) => { readbackMs = ms; }, summary, enabled: true };
}
