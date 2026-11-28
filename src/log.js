// 日志内核：页面日志 + 控制台 + 可选上报（本地 server.py 时写到 logs/events.log）
const rows = [];
let panel = null;
let sinkOn = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);

const pad = (n) => String(n).padStart(2, '0');
function stamp() {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function initLog() {
  panel = document.getElementById('log');
  setInterval(flush, 2500);
  log('页面启动 · UA=' + navigator.userAgent.slice(0, 60));
}

function flush() {
  if (!sinkOn || !rows.length) return;
  const batch = rows.splice(0, 40);
  try {
    fetch('/api/log', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events: batch }),
    }).catch(() => { sinkOn = false; });
  } catch (e) {
    sinkOn = false;
  }
}

// kind: info / op（用户操作）/ warn / error
export function log(msg, kind = 'info') {
  const text = String(msg);
  rows.push({ t: stamp(), kind, msg: text });
  if (rows.length > 400) rows.shift();

  if (kind === 'error' && typeof console.error === 'function') console.error('[scene]', text);
  else console.log('[scene]', text);

  if (!panel) return;
  const el = document.createElement('div');
  el.className = 'row ' + kind;
  el.innerHTML = `<i>${stamp()}</i>${text}`;
  panel.appendChild(el);
  while (panel.childElementCount > 8) panel.removeChild(panel.firstElementChild);
}

export function exportLog() {
  const all = rows.map((r) => `${r.t} [${r.kind}] ${r.msg}`).join('\n');
  const blob = new Blob([`# 3D 场景运行日志 ${new Date().toISOString()}\n${all}\n`], {
    type: 'text/plain;charset=utf-8',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'runtime-log.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  log('日志已导出（' + rows.length + ' 条）', 'op');
}

export function bindCrash() {
  window.addEventListener('error', (e) => {
    log('崩溃: ' + (e.message || e.error) + ' @' + (e.filename || '') + ':' + (e.lineno || ''), 'error');
    showCrash(e.message || '脚本异常');
  });
  window.addEventListener('unhandledrejection', (e) => {
    log('未处理的 Promise 异常: ' + (e.reason && e.reason.message ? e.reason.message : e.reason), 'error');
    showCrash('异步异常');
  });
}

function showCrash(msg) {
  const bar = document.getElementById('crash');
  if (!bar) return;
  bar.textContent = '程序出错：' + msg + '（点右下「下载日志」发给我）';
  bar.classList.add('on');
}
