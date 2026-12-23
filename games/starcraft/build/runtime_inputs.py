import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

ROOT = Path(__file__).resolve().parents[3]
MIME = {'.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.flac': 'audio/flac', '.wav': 'audio/wav', '.mjs': 'text/javascript', '.txt': 'text/plain'}
EXTENSIONS = set(MIME) | {'.dat', '.tbl', '.grp', '.bin', '.wpe', '.cv5', '.vx4', '.vr4', '.pcx', '.chk'}


def boundary(root):
    selected = Path(root).resolve()
    if not selected.is_relative_to(ROOT.resolve()) or not selected.is_dir():
        raise ValueError('星际输入恢复目录必须位于当前工作区')
    return selected


def safe(root, target):
    if not target.is_relative_to(root):
        raise ValueError('星际输入路径离开工作区')
    current = root
    for part in target.relative_to(root).parts:
        current = current / part
        if current.is_symlink():
            raise ValueError('星际输入路径不能包含符号链接')
    return target


def pairs(values):
    result = {}
    for key, value in values:
        if key in result:
            raise ValueError('星际输入索引包含重复字段')
        result[key] = value
    return result


def restore(root=ROOT, tests=False):
    root = boundary(root)
    index = safe(root, root / 'games/starcraft/build/runtime-inputs.json')
    if not index.is_file() or not 0 < index.stat().st_size <= 4194304:
        raise ValueError('缺少有界星际明文输入索引')
    raw = index.read_bytes()
    value = json.loads(raw, object_pairs_hook=pairs)
    if not isinstance(value, dict) or set(value) != {'version', 'files'} or type(value['version']) is not int or value['version'] != 1 or not isinstance(value['files'], list) or not 1 <= len(value['files']) <= 4096:
        raise ValueError('星际明文输入索引格式无效')
    seen = set()
    selected = []
    total = 0
    for record in value['files']:
        if not isinstance(record, dict) or set(record) != {'scope', 'path', 'bytes', 'sha256', 'mime'} or record['scope'] not in ['runtime', 'test'] or not isinstance(record['path'], str) or not re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9._/-]*', record['path']) or any(part.startswith('.') for part in record['path'].split('/')):
            raise ValueError('星际明文输入路径或用途无效')
        name = record['path']
        if Path(name).as_posix() != name or name in seen:
            raise ValueError('星际明文输入路径重复或包含别名')
        seen.add(name)
        suffix = Path(name).suffix.lower()
        roots = ['assets', 'maps', 'enhanced', 'layers'] if record['scope'] == 'runtime' else ['research', 'reference', 'validation']
        if name.split('/')[0] not in roots or suffix not in EXTENSIONS or record['mime'] != MIME.get(suffix, 'application/octet-stream') or type(record['bytes']) is not int or not 0 < record['bytes'] <= 134217728 or not isinstance(record['sha256'], str) or not re.fullmatch('[a-f0-9]{64}', record['sha256']):
            raise ValueError('星际输入正文类型、大小或摘要无效')
        total += record['bytes']
        if total > 536870912:
            raise ValueError('星际明文输入超过总预算')
        if record['scope'] == 'runtime' or tests:
            selected.append(record)
    pending = []
    reused = 0
    verified_bytes = 0
    for record in selected:
        folder = 'runtime' if record['scope'] == 'runtime' else 'test-inputs'
        source = safe(root, root / 'games/starcraft/assets' / folder / record['path'])
        target = safe(root, root / '.local/starcraft' / record['path'])
        if not source.is_file() or source.stat().st_size != record['bytes']:
            raise ValueError('缺少已缓存的星际明文输入：' + record['path'])
        body = source.read_bytes()
        if hashlib.sha256(body).hexdigest() != record['sha256']:
            raise ValueError('星际缓存输入摘要不符：' + record['path'])
        verified_bytes += len(body)
        if target.exists():
            if not target.is_file():
                raise ValueError('星际生成输入目标不是普通文件')
            if target.stat().st_size == record['bytes'] and hashlib.sha256(target.read_bytes()).hexdigest() == record['sha256']:
                reused += 1
                continue
        pending.append((target, body))
    for target, body in pending:
        target.parent.mkdir(parents=True, exist_ok=True)
        safe(root, target)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(prefix='.starcraft-restore-', dir=target.parent, delete=False) as stream:
                temporary = Path(stream.name)
                stream.write(body)
            os.replace(temporary, target)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
    return {'passed': True, 'restored': len(pending), 'reused': reused, 'verifiedFiles': len(selected), 'verifiedBytes': verified_bytes, 'includesTestInputs': bool(tests), 'inputIndexSha256': hashlib.sha256(raw).hexdigest(), 'networkRequests': 0}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--tests', action='store_true')
    args = parser.parse_args()
    root = boundary(args.root)
    result = {'passed': False, 'networkRequests': 0}
    try:
        result = restore(root, args.tests)
    except Exception as error:
        result['error'] = str(error)
    output = safe(root, root / '.local/starcraft/runtime-inputs/restore.json')
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result))
    if not result['passed']:
        raise SystemExit(1)
