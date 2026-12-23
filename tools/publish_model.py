#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""发布 Tekla 模型包到站点的 models/ 目录。

用法（在仓库根目录执行）：
  python tools/publish_model.py --src <模型包目录> --area PR-12-M2 --push
  python tools/publish_model.py --src A:/ai_lab/tekla_work/pkg/PR-12-M2 --area PR-12-M2 --name "PR-12-M2 钢结构" --push

模型包目录由 build_pkg.py 生成，必须包含 manifest.json、parts.json、links.json、model.glb。
脚本会：
  1. 校验并重算每个文件的大小和 sha256（写回 manifest.json）；
  2. 复制到 models/<area>/（清理该目录中不在清单里的旧文件）；
  3. 更新 models/index.json 中该工段的版本/大小/更新日期；
  4. 加 --push 时自动 git add + commit + push（默认 origin main）。
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def load_json(path, default=None):
    if not os.path.exists(path):
        return default
    with open(path, 'r', encoding='utf-8') as f:
        return json.load(f)


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')


def main():
    ap = argparse.ArgumentParser(description='发布 Tekla 模型包到站点 models/ 目录并更新 index.json')
    ap.add_argument('--src', required=True, help='模型包源目录（含 manifest.json / parts.json / links.json / model.glb）')
    ap.add_argument('--area', required=True, help='工段 id，例如 PR-12-M2')
    ap.add_argument('--name', default='', help='工段显示名（不填则保留原名称或使用 id）')
    ap.add_argument('--root', default='.', help='站点仓库根目录（默认当前目录）')
    ap.add_argument('--push', action='store_true', help='发布后自动 git add / commit / push')
    ap.add_argument('--branch', default='main', help='推送分支（默认 main）')
    ap.add_argument('--message', default='', help='自定义提交说明')
    args = ap.parse_args()

    root = os.path.abspath(args.root)
    src = os.path.abspath(args.src)
    area = args.area.strip()
    if not os.path.isfile(os.path.join(src, 'manifest.json')):
        sys.exit(f'找不到 {os.path.join(src, "manifest.json")}')

    manifest = load_json(os.path.join(src, 'manifest.json'))
    names = []
    for f in (manifest.get('files') or []):
        n = str(f.get('url') or '').replace('./', '').replace('\\', '/')
        if n and n not in names:
            names.append(n)
    for n in ('parts.json', 'links.json', 'model.glb'):
        if os.path.isfile(os.path.join(src, n)) and n not in names:
            names.append(n)
    if not names:
        sys.exit('manifest.json 中没有文件清单，且源目录里找不到 parts.json / links.json / model.glb')

    files = []
    total = 0
    for n in names:
        fp = os.path.join(src, n)
        if not os.path.isfile(fp):
            sys.exit(f'缺少文件：{fp}')
        size = os.path.getsize(fp)
        files.append({'url': './' + n, 'size': size, 'sha256': sha256_file(fp)})
        total += size
    manifest['files'] = files
    version = str(manifest.get('version') or '').strip() or datetime.now(timezone.utc).strftime('%Y%m%d')
    manifest['version'] = version

    target = os.path.join(root, 'models', area)
    os.makedirs(target, exist_ok=True)
    keep = set(n for n in names) | {'manifest.json'}
    for old in os.listdir(target):
        if old not in keep:
            oldp = os.path.join(target, old)
            if os.path.isfile(oldp):
                os.remove(oldp)
    for n in names:
        shutil.copy2(os.path.join(src, n), os.path.join(target, n))
    save_json(os.path.join(target, 'manifest.json'), manifest)

    idx_path = os.path.join(root, 'models', 'index.json')
    idx = load_json(idx_path, {'areas': []}) or {'areas': []}
    areas = [a for a in (idx.get('areas') or []) if str(a.get('id')) != area]
    old_entry = next((a for a in (idx.get('areas') or []) if str(a.get('id')) == area), {})
    areas.append({
        'id': area,
        'name': args.name or old_entry.get('name') or area,
        'version': version,
        'size': total,
        'updated': datetime.now().strftime('%Y-%m-%d'),
    })
    areas.sort(key=lambda a: str(a.get('id')))
    idx['areas'] = areas
    save_json(idx_path, idx)

    # Keep legacy part-area resolution in sync when model IDs change.
    subprocess.run([
        sys.executable,
        os.path.join(os.path.dirname(os.path.abspath(__file__)), 'update_part_area_collisions.py'),
        '--models-dir', os.path.join(root, 'models'),
        '--file', os.path.join(root, 'js', 'part-areas.js'),
    ], check=True)

    print(f'已发布 {area} @ {version} -> {target}')
    print(f'文件 {len(names)} 个，共 {total / 1048576:.2f} MB')
    for f in files:
        print(f"  {f['url']}  {f['size']}  {f['sha256'][:12]}…")

    if args.push:
        msg = args.message or f'发布模型包 {area} {version}'
        cmds = [
            ['git', 'add', 'models', 'js/part-areas.js'],
            ['git', 'commit', '-m', msg],
            ['git', 'push', 'origin', args.branch],
        ]
        for c in cmds:
            print('>', ' '.join(c))
            r = subprocess.run(c, cwd=root)
            if r.returncode != 0:
                sys.exit(f'命令失败：{c}')
        print('已提交并推送，稍等片刻 GitHub Pages 生效。')


if __name__ == '__main__':
    main()
