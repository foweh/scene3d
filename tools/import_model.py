#!/usr/bin/env python3
"""从网址或本地文件导入一个 glb 模型：下载 → 压缩 → 登记到 models.json

用法：
  python3 tools/import_model.py --url https://xxx/model.glb --label 小猫
  python3 tools/import_model.py --file ~/Downloads/a.glb --label 小猫 --key cat

压缩链路（和内置模型同一条）：simplify 0.3 → resize 768 → webp 85 → quantize
压完超过 BUDGET_KB 的会报警告，但仍会登记（页面按需从 CDN 加载时不受单文件体积限制）。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUDGET_KB = 600
GLTF = ["npx", "--yes", "@gltf-transform/cli@4"]


def sh(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode != 0:
        print(r.stdout + r.stderr)
        raise SystemExit("命令失败：%s" % " ".join(cmd))
    return r.stdout + r.stderr


def kb(path):
    return os.path.getsize(path) / 1024


def compress(src, out):
    steps = [
        ("simplify", ["simplify", src, src + ".s.glb", "--ratio", "0.3", "--error", "0.005"]),
        ("resize", ["resize", src + ".s.glb", src + ".r.glb", "--width", "768", "--height", "768"]),
        ("webp", ["webp", src + ".r.glb", src + ".w.glb", "--quality", "85"]),
        ("quantize", ["quantize", src + ".w.glb", out]),
    ]
    for name, args in steps:
        if not os.path.exists(args[1]):
            break
        print("  · %s" % name)
        sh(GLTF + args, cwd=HERE)


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--url")
    g.add_argument("--file")
    ap.add_argument("--label", required=True)
    ap.add_argument("--key")
    ap.add_argument("--no-compress", action="store_true")
    a = ap.parse_args()

    manifest_path = os.path.join(HERE, "models.json")
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    key = a.key or ("m%d" % (len(manifest) + 1))

    tmp = tempfile.mkdtemp()
    raw = os.path.join(tmp, "raw.glb")
    if a.url:
        print("下载 %s" % a.url)
        sh(["curl", "-sSL", "-m", "300", "-o", raw, a.url])
    else:
        shutil.copy(os.path.expanduser(a.file), raw)
    print("原始体积 %.1f KB" % kb(raw))

    out = os.path.join(HERE, "model", key + ".glb")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if a.no_compress:
        shutil.copy(raw, out)
    else:
        compress(raw, out)
    size = kb(out)
    print("压缩后 %.1f KB（%.0f%%）→ %s" % (size, size / kb(raw) * 100, out))
    if size > BUDGET_KB:
        print("⚠️ 超过单文件预算 %d KB：建议上传 CDN 后用 url 方式登记，避免拖慢首屏" % BUDGET_KB)

    entry = {"key": key, "label": a.label, "local": key + ".glb", "bytes": int(os.path.getsize(out))}
    manifest = [m for m in manifest if m["key"] != key] + [entry]
    json.dump(manifest, open(manifest_path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("已登记到 models.json：%s（重新执行 python3 build.py 生效）" % key)
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
