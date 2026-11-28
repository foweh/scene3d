#!/usr/bin/env python3
"""多文件源码 → 单文件发布版（esbuild 打包 + 模型/样式内联），输出 dist/3d-scene.html"""
import base64, os, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src")
TMP = os.path.join(HERE, "_build", "src")
DIST = os.path.join(HERE, "dist")
TPL = os.path.join(HERE, "_build", "template.html")

os.makedirs(TMP, exist_ok=True)
os.makedirs(DIST, exist_ok=True)
shutil.rmtree(TMP)
shutil.copytree(SRC, TMP)

import json as _json
MANIFEST = _json.load(open(os.path.join(HERE, "models.json"), encoding="utf-8"))
entries = []
for m in MANIFEST:
    if m.get("local"):
        glb = open(os.path.join(HERE, "model", m["local"]), "rb").read()
        url = "data:model/gltf-binary;base64," + base64.b64encode(glb).decode()
    else:
        url = m["url"]
    entries.append("  { key: %r, label: %r, kind: %r, url: %r }," % (m["key"], m["label"], m.get("kind","human"), url))
open(os.path.join(TMP, "models.js"), "w", encoding="utf-8").write("export const MODELS = [\n%s\n];\n" % "\n".join(entries))

# 缩略图内联（模型库预先能给预览图，下载前就能看到长啥样）
thumbs_dir = os.path.join(HERE, "thumbs")
tlines = ["// 模型库缩略图（构建时由 thumbs/*.jpg 生成）", "export const THUMBS = {"]
if os.path.isdir(thumbs_dir):
    for f in sorted(os.listdir(thumbs_dir)):
        if not f.endswith(".jpg"):
            continue
        b64 = base64.b64encode(open(os.path.join(thumbs_dir, f), "rb").read()).decode()
        tlines.append("  %r: 'data:image/jpeg;base64,%s'," % (f[:-4], b64))
tlines.append("};")
open(os.path.join(TMP, "thumbs.js"), "w", encoding="utf-8").write("\n".join(tlines) + "\n")

outfile = os.path.join(HERE, "_build", "bundle.js")
cmd = [
    "npx", "--yes", "esbuild@0.21.5", os.path.join(TMP, "main.js"),
    "--bundle", "--format=iife", "--minify", "--legal-comments=none",
    "--alias:three=" + os.path.join(HERE, "lib", "three.module.js"),
    "--alias:three/addons=" + os.path.join(HERE, "lib", "addons"),
    "--outfile=" + outfile,
]
if subprocess.call(cmd, cwd=HERE) != 0:
    sys.exit("esbuild failed")

bundle = open(outfile, encoding="utf-8").read()
css = open(os.path.join(HERE, "style.css"), encoding="utf-8").read()
html = open(TPL, encoding="utf-8").read()
html = html.replace("/*__CSS__*/", css).replace("/*__BUNDLE__*/", bundle)

dest = os.path.join(DIST, "3d-scene.html")
open(dest, "w", encoding="utf-8").write(html)
print("dist/3d-scene.html  %.2f MB" % (len(html) / 1048576))
