#!/usr/bin/env python3
"""3D 场景本地服务（多文件模式）：静态页面 + 访问日志 + 页面操作日志上报。

用法：python3 server.py [端口]，默认 8080
- 页面：http://<主机>:<端口>/
- 日志：/logs 查看最近 200 条（访问 + 操作 + 崩溃都在里面）
- 落盘：logs/access.log（访问/接口）、logs/events.log（页面上的操作与异常）
"""
import json
import os
import socketserver
import sys
import time
import urllib.parse
import http.server

ROOT = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(ROOT, "logs")
ACCESS = os.path.join(LOG_DIR, "access.log")
EVENTS = os.path.join(LOG_DIR, "events.log")
os.makedirs(LOG_DIR, exist_ok=True)

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".png": "image/png",
    ".json": "application/json",
}


def stamp():
    return time.strftime("%Y-%m-%d %H:%M:%S")


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _write(self, path, line):
        try:
            with open(path, "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass

    def _log(self, status, size):
        ip = self.headers.get("X-Forwarded-For", self.client_address[0]).split(",")[0].strip()
        line = "%s  %s  %s %s  -> %s  %dB" % (
            stamp(), ip, self.command, urllib.parse.unquote(self.path), status, size)
        print(line, flush=True)
        self._write(ACCESS, line)

    def _send(self, status, body=b"", ctype="text/plain; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        self._log(status, len(body))

    def do_POST(self):
        if self.path == "/api/perf":
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n else b"{}"
            out = os.path.join(ROOT, "perf.json")
            try:
                data = json.loads(raw.decode("utf-8"))
                data["receivedAt"] = stamp()
                open(out, "w", encoding="utf-8").write(json.dumps(data, ensure_ascii=False, indent=2))
                print("%s  [perf] p50=%.1f p1=%.1f jank=%.1f%% draw=%s" % (
                    stamp(), data.get("fps", {}).get("p50", 0), data.get("fps", {}).get("p1", 0),
                    data.get("jankRate", 0) * 100, data.get("draw", {}).get("calls")), flush=True)
            except Exception as e:
                self._write(EVENTS, "%s  [warn]  bad perf payload: %s" % (stamp(), e))
            return self._send(204, b"", "text/plain")

        if self.path == "/api/log":
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n else b"{}"
            try:
                data = json.loads(raw.decode("utf-8"))
                for ev in data.get("events", [])[:50]:
                    line = "%s  [%s]  %s" % (stamp(), ev.get("kind", "info"), ev.get("msg", ""))
                    print(line, flush=True)
                    self._write(EVENTS, line)
            except Exception as e:  # 日志本身不能把服务搞挂
                self._write(EVENTS, "%s  [warn]  bad log payload: %s" % (stamp(), e))
            return self._send(204, b"", "text/plain")
        return self._send(404, b"not found")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path

        if path in ("/logs", "/logs/"):
            lines = []
            for f in (ACCESS, EVENTS):
                try:
                    with open(f, encoding="utf-8") as fh:
                        lines += fh.readlines()[-120:]
                except OSError:
                    pass
            return self._send(200, ("".join(lines) or "(no log yet)\n").encode("utf-8"))

        if path == "/":
            path = "/index.html"

        fs = os.path.normpath(os.path.join(ROOT, path.lstrip("/")))
        if not fs.startswith(ROOT):
            return self._send(403, b"forbidden")
        if not os.path.isfile(fs):
            return self._send(404, b"not found")
        with open(fs, "rb") as f:
            data = f.read()
        self._send(200, data, MIME.get(os.path.splitext(fs)[1].lower(), "application/octet-stream"))

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("0.0.0.0", port), Handler) as httpd:
        print("listening 0.0.0.0:%d  root=%s" % (port, ROOT), flush=True)
        httpd.serve_forever()
