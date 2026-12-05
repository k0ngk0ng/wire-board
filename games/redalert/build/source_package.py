import hashlib
import json
from pathlib import Path
import subprocess
import zipfile

from prepare_server import verified_inputs
from source import DEFAULT_SOURCE, ROOT, read_manifest, verify


def main():
    verified_inputs()
    manifest = read_manifest()
    verify(DEFAULT_SOURCE, manifest)
    commit = subprocess.check_output(['git', '-C', str(DEFAULT_SOURCE), 'rev-parse', 'HEAD'], text=True).strip()
    if commit != manifest['commit'] or subprocess.check_output(['git', '-C', str(DEFAULT_SOURCE), 'status', '--porcelain'], text=True).strip():
        raise ValueError('corresponding upstream source is dirty or differs')
    output = ROOT / '.local/redalert/verification/source-package'
    output.mkdir(parents=True, exist_ok=True)
    names = subprocess.check_output(['git', '-C', str(DEFAULT_SOURCE), 'ls-files', '-z']).decode().split('\0')
    entries = {}
    for name in names:
        if not name:
            continue
        path = DEFAULT_SOURCE / name
        if path.is_symlink() or not path.is_file() or not path.is_relative_to(DEFAULT_SOURCE):
            raise ValueError('unsupported original source entry')
        entries['upstream/' + name] = path.read_bytes()
    game = ROOT / 'games/redalert'
    for path in [*sorted((game / 'native').iterdir()), *sorted((game / 'build').iterdir()), game / 'README.md']:
        if path.is_file() and not path.is_symlink():
            entries['wire-board/' + path.relative_to(ROOT).as_posix()] = path.read_bytes()
    archive = output / 'redalert-source.zip'
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as package:
        for name, body in sorted(entries.items()):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 33188 << 16
            package.writestr(info, body)
    body = archive.read_bytes()
    record = {'passed': True, 'sourceCommit': commit, 'sha256': hashlib.sha256(body).hexdigest(), 'bytes': len(body), 'files': len(entries), 'scope': 'complete pinned upstream source, full GPL and additional terms, native adapters and build tools; no compiled core or original game media'}
    (output / 'source.json').write_text(json.dumps(record, indent=2) + '\n')
    print(json.dumps(record))


if __name__ == '__main__':
    main()
