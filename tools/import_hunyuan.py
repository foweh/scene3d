#!/usr/bin/env python3
"""把腾讯混元 3D 工作室里自己的作品拉下来，压缩后登记进场景

用法：
  python3 tools/import_hunyuan.py --list                 # 只看列表
  python3 tools/import_hunyuan.py --newest 1 --label 我的模型
  python3 tools/import_hunyuan.py --id 0 3               # 按列表序号
  python3 tools/import_hunyuan.py ... --budget 600       # 超过预算就跳过（默认 600KB）

cookie 来源（按优先级）：--cookie-file / 环境变量 HUNYUAN_COOKIE / 同目录 hy_cookie.txt
接口要点：body 里必须带 requestId；worksPipeline 是数字（0=全部）
下载要点：先 POST /resource/download 拿 303 的新鲜签名直链，再 GET
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = "https://3d.hunyuan.tencent.com"
LIST_API = BASE + "/api/game3d/general_info/get_works_list"
DL_API = BASE + "/api/game3d/resource/download"
GLTF = ["npx", "--yes", "@gltf-transform/cli@4"]


def sh(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode != 0:
        raise SystemExit("命令失败：%s\n%s" % (" ".join(cmd), r.stderr[:400]))
    return r.stdout


def kb(p):
    return os.path.getsize(p) / 1024


def load_cookie(a):
    if a.cookie_file:
        src = open(os.path.expanduser(a.cookie_file)).read().strip()
    elif os.environ.get("HUNYUAN_COOKIE"):
        src = os.environ["HUNYUAN_COOKIE"].strip()
    else:
        src = open(os.path.join(HERE, "hy_cookie.txt")).read().strip()
    return src


def works(cookie):
    body = json.dumps({"worksPipeline": 0, "worksIds": [], "offset": 0, "limit": 30, "requestId": "scene3d"})
    out = sh(["curl", "-s", "-m", "30", "-X", "POST", LIST_API,
              "-H", "content-type: application/json",
              "-H", "referer: %s/studio/" % BASE,
              "-b", cookie, "--data-binary", body])
    data = json.loads(out)
    if data.get("code") not in (0, 200, None) and "data" not in data:
        raise SystemExit("接口返回异常：%s" % out[:300])
    d = data.get("data") or {}
    items = d.get("list") or d.get("works") or []
    return items


def find_glb(obj):
    """在作品对象里递归找 glb 直链（不同作品的字段层级不一样）"""
    if isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(v, str) and "glb" in k.lower() and v.startswith("http"):
                return v
        for v in obj.values():
            r = find_glb(v)
            if r:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = find_glb(v)
            if r:
                return r
    return None


def fresh_url(cookie, old):
    out = sh(["curl", "-s", "-i", "-m", "30", "-X", "POST", DL_API,
              "-H", "content-type: application/json",
              "-H", "referer: %s/studio/" % BASE,
              "-b", cookie, "--data-binary", json.dumps({"glbUrl": old, "fmt": "glb"})])
    loc = next((l.split(":", 1)[1].strip() for l in out.splitlines() if l.lower().startswith("location:")), None)
    if not loc:
        raise SystemExit("拿不到下载直链（cookie 可能已过期）")
    return loc


def compress(src, out, ratio="0.3", px="768"):
    sh(GLTF + ["simplify", src, src + ".s.glb", "--ratio", ratio, "--error", "0.005"], cwd=HERE)
    sh(GLTF + ["resize", src + ".s.glb", src + ".r.glb", "--width", px, "--height", px], cwd=HERE)
    sh(GLTF + ["webp", src + ".r.glb", src + ".w.glb", "--quality", "85"], cwd=HERE)
    sh(GLTF + ["quantize", src + ".w.glb", out], cwd=HERE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cookie-file")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--newest", type=int)
    ap.add_argument("--id", type=int, nargs="*")
    ap.add_argument("--label", default="我的模型")
    ap.add_argument("--budget", type=int, default=600)
    a = ap.parse_args()

    cookie = load_cookie(a)
    items = works(cookie)
    print("作品共 %d 个：" % len(items))
    for i, w in enumerate(items):
        print("  [%d] %s | %s | %s" % (i, (w.get("worksId") or "")[-6:],
              (w.get("createdAt") or "")[:19], "有模型" if find_glb(w) else "仅图片/处理中"))

    if a.list or (a.newest is None and not a.id):
        return

    picks = a.id if a.id else list(range(min(a.newest or 1, len(items))))
    manifest_path = os.path.join(HERE, "models.json")
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    tmp = tempfile.mkdtemp()

    for i in picks:
        w = items[i]
        key = "hy%d" % i
        old = find_glb(w)
        if not old:
            print("[%d] 没有模型文件，跳过" % i)
            continue
        raw = os.path.join(tmp, key + ".glb")
        url = fresh_url(cookie, old)
        sh(["curl", "-s", "-m", "300", "-o", raw, url])
        out = os.path.join(HERE, "model", key + ".glb")
        print("[%d] 下载 %.1f MB → 压缩中…" % (i, kb(raw) / 1024))
        compress(raw, out)
        size = kb(out)
        print("[%d] 一档 %.1f KB" % (i, size))
        if size > a.budget:  # 深压一档：更强减面 + 512 贴图
            compress(raw, out, ratio="0.08", px="512")
            size = kb(out)
            print("[%d] 深压后 %.1f KB" % (i, size))
        if size > a.budget:
            print("    ⚠️ 仍超预算 %d KB，跳过（这类 40MB+ 高面数扫描件需专用减面，脚本内两档参数不够）" % a.budget)
            os.remove(out)
            continue
        manifest = [m for m in manifest if m["key"] != key] + [
            {"key": key, "label": "%s%d" % (a.label, i + 1), "local": key + ".glb", "bytes": os.path.getsize(out)}]
        json.dump(manifest, open(manifest_path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)


if __name__ == "__main__":
    sys.exit(main())
