import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import zipfile

PLATFORMS = ('macos-aarch64', 'windows-x86_64')
FILES = {'stable.zip', 'before.zip', 'trial.zip', 'ticket.json', 'identity.json', 'identity.sig'}
REPOSITORY = 'k0ngk0ng/wire-board'


class CandidateAPIError(ValueError):
    def __init__(self, status):
        self.status = status
        super().__init__('GitHub candidate API failed' + (' (HTTP ' + status + ')' if status else ''))


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def unique_fields(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError('Duplicate candidate field')
        out[key] = value
    return out


def manifest(raw, expected, source, tag, release, ref):
    if len(raw) > 65536 or not re.fullmatch('[a-f0-9]{64}', expected) or digest(raw) != expected:
        raise ValueError('Candidate manifest identity differs')
    if not re.fullmatch('[a-f0-9]{40}', source) or tag != 'studio-check-' + source[:12]:
        raise ValueError('Candidate tag must name this source commit')
    target = ref.get('object', {})
    if release.get('draft') is not True or release.get('tag_name') != tag or target.get('type') != 'commit' or target.get('sha') != source:
        raise ValueError('Candidate release must remain a draft on this commit')
    document = json.loads(raw, object_pairs_hook=unique_fields)
    if set(document) != {'product', 'version', 'sourceSHA', 'platforms'} or document['product'] != 'studio' or document['sourceSHA'] != source or not re.fullmatch('(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)', document['version']):
        raise ValueError('Invalid native candidate declaration')
    if set(document['platforms']) != set(PLATFORMS):
        raise ValueError('Both native platforms are required')
    for platform, data in document['platforms'].items():
        if set(data) != {'files'} or set(data['files']) != FILES:
            raise ValueError('Unexpected candidate files')
        total = 0
        for name, entry in data['files'].items():
            limit = 128 << 20 if name.endswith('.zip') else 4096 if name.endswith('.sig') else 65536
            if set(entry) != {'asset', 'sha256', 'bytes'} or entry['asset'] != platform + '-' + name or not re.fullmatch('[a-f0-9]{64}', entry['sha256']) or type(entry['bytes']) is not int or not 0 < entry['bytes'] <= limit:
                raise ValueError('Invalid or unbounded candidate input')
            total += entry['bytes']
        if total > 512 << 20:
            raise ValueError('Native input exceeds total budget')
    return document


def inspect_archive(raw, platform):
    prefix = 'Joyverse Studio.app/Contents/' if platform == 'macos-aarch64' else 'Joyverse Studio/'
    total = 0
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        if len(archive.infolist()) > 20000:
            raise ValueError('Native archive has too many entries')
        seen = set()
        for entry in archive.infolist():
            name = entry.filename
            path = PurePosixPath(name)
            total += entry.file_size
            if not name.startswith(prefix) or name.casefold() in seen or name.rstrip('/') != path.as_posix() or path.is_absolute() or '..' in path.parts or '\\' in name or total > 512 << 20 or entry.file_size > 128 << 20 or entry.flag_bits & 1 or stat.S_ISLNK(entry.external_attr >> 16) or re.search(r'(?i)(?:kakutou|\.(?:nes|rom|fcs|pem|key|db|sqlite)(?:$|/)|(?:^|/)(?:credentials|secrets)(?:/|$))', name):
                raise ValueError('Unexpected file in generic Studio candidate')
            seen.add(name.casefold())
            if '/templates/' in name and name.endswith('.zip'):
                with zipfile.ZipFile(io.BytesIO(archive.read(entry))) as template:
                    meta = json.loads(template.read('studio.json'))
                    expected = path.stem
                    if meta.get('id') != expected or meta.get('source') != expected:
                        raise ValueError('Candidate carries an author project')


def verify_files(folder, document, platform):
    if platform not in PLATFORMS:
        raise ValueError('Unknown platform')
    for name, entry in document['platforms'][platform]['files'].items():
        file = folder / name
        if file.is_symlink() or not file.is_file() or file.stat().st_size != entry['bytes']:
            raise ValueError('Missing or changed native input ' + name)
        raw = file.read_bytes()
        if digest(raw) != entry['sha256']:
            raise ValueError('Native input digest differs ' + name)
        if name.endswith('.zip'):
            inspect_archive(raw, platform)


def workflow_errors(source):
    errors = []
    for item in ['workflow_dispatch:', 'contents: read', 'persist-credentials: false', 'windows-latest', 'macos-15', 'timeout-minutes: 30', 'native_candidates.py', 'native-release.mjs', 'github.sha', 'candidate-manifest.json', '--report .local/_common/studio/native-ci/results/candidate.json']:
        if item not in source:
            errors.append('Missing ' + item)
    if re.search(r'pull_request:|self-hosted|secrets\.(?!GITHUB_TOKEN\b)|github\.token|continue-on-error|timeout-minutes:\s*(?:[4-9][0-9]|[1-9][0-9]{2,})|CDN_ORIGIN|OSS_ACCESS_KEY|path:\s*\.local/_common/studio/native-ci/input', source):
        errors.append('Unsafe native workflow')
    if not re.search(r'(?m)^permissions:\n  contents: read\n', source) or not re.search(r'(?m)^  verify:\n    permissions:\n      contents: write\n', source) or source.count('permissions:') != 2 or re.findall(r'(?m)^\s*contents:\s*(\w+)\s*$', source) != ['read', 'write']:
        errors.append('Draft access must be scoped to the native verification job')
    token_steps = [step for step in re.split(r'(?m)(?=^      - )', source) if re.search(r'\b(?:GH_TOKEN|GITHUB_TOKEN)\b', step)]
    if len(token_steps) != 1 or not token_steps[0].startswith('      - name: Check candidate draft and content identities\n') or token_steps[0].count('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}') != 1 or source.count('GH_TOKEN') != 1 or source.count('GITHUB_TOKEN') != 1:
        errors.append('Only candidate download may receive the GitHub token')
    return errors


def github_json(path):
    result = subprocess.run(['gh', 'api', path], check=False, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode != 0:
        status = re.search(rb'\bHTTP ([1-5][0-9]{2})\b', result.stderr)
        raise CandidateAPIError(status.group(1).decode('ascii') if status else None)
    return json.loads(result.stdout)


def release_metadata(identifier):
    if not re.fullmatch('[1-9][0-9]{0,17}', identifier):
        raise ValueError('Candidate release ID must be a positive integer')
    release = github_json('repos/' + REPOSITORY + '/releases/' + identifier)
    if release.get('id') != int(identifier):
        raise ValueError('Candidate release identity differs')
    return release


def github_asset(entry, name, folder, size):
    identifier = entry.get('id')
    if type(identifier) is not int or identifier <= 0 or entry.get('size') != size:
        raise ValueError('Candidate asset identity differs')
    path = folder / name
    if path.exists() or path.is_symlink():
        raise ValueError('Candidate input already exists')
    process = subprocess.Popen(['gh', 'api', 'repos/' + REPOSITORY + '/releases/assets/' + str(identifier), '-H', 'Accept: application/octet-stream'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    received = 0
    try:
        with path.open('xb') as output:
            while True:
                chunk = process.stdout.read(min(1 << 20, size + 1 - received))
                if not chunk:
                    break
                received += len(chunk)
                if received > size:
                    raise ValueError('Candidate response exceeded declared size')
                output.write(chunk)
        if process.wait(timeout=30) != 0 or received != size:
            raise ValueError('Candidate download did not complete')
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        process.stdout.close()


def download(args):
    source = os.environ.get('GITHUB_SHA')
    if source != args.source or os.environ.get('GITHUB_REPOSITORY') != REPOSITORY:
        raise ValueError('Runner and candidate source must match')
    if not re.fullmatch('[a-f0-9]{40}', args.source) or args.tag != 'studio-check-' + args.source[:12]:
        raise ValueError('Unexpected candidate tag')
    folder = Path(args.out).absolute()
    root = Path.cwd().resolve()
    if folder.is_symlink() or not folder.resolve().is_relative_to(root) or folder.exists() and any(folder.iterdir()):
        raise ValueError('Input directory must be a fresh workspace directory')
    folder.mkdir(parents=True, exist_ok=True)
    release = release_metadata(args.release_id)
    ref = github_json('repos/' + REPOSITORY + '/git/ref/tags/' + args.tag)
    assets = {entry['name']: entry for entry in release.get('assets', [])}
    declared = assets.get('candidate-manifest.json', {})
    if type(declared.get('size')) is not int or not 0 < declared['size'] <= 65536:
        raise ValueError('Missing bounded candidate manifest')
    github_asset(declared, 'candidate-manifest.json', folder, declared['size'])
    raw = (folder / 'candidate-manifest.json').read_bytes()
    document = manifest(raw, args.manifest_sha, args.source, args.tag, release, ref)
    for name, entry in document['platforms'][args.platform]['files'].items():
        if assets.get(entry['asset'], {}).get('size') != entry['bytes']:
            raise ValueError('Draft asset size differs from manifest')
        github_asset(assets[entry['asset']], name, folder, entry['bytes'])
    verify_files(folder, document, args.platform)
    (folder / 'candidate-source.json').write_text(json.dumps({'sourceSHA': document['sourceSHA'], 'version': document['version'], 'platform': args.platform, 'manifestSHA256': digest(raw), 'release': release['id'], 'tag': args.tag}, indent=2) + '\n')
    return {'passed': True, 'platform': args.platform, 'sourceSHA': document['sourceSHA'], 'version': document['version']}


def report_path(value):
    path = Path(value).absolute()
    root = Path.cwd().resolve()
    if not path.is_relative_to(root) or not path.resolve().is_relative_to(root):
        raise ValueError('Report must remain inside the workspace')
    current = root
    for part in path.relative_to(root).parts:
        current = current / part
        if current.is_symlink():
            raise ValueError('Report path cannot contain symbolic links')
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--tag', required=True)
    parser.add_argument('--release-id', required=True)
    parser.add_argument('--source', required=True)
    parser.add_argument('--manifest-sha', required=True)
    parser.add_argument('--platform', choices=PLATFORMS, required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--report', required=True)
    args = parser.parse_args(argv)
    report = None
    try:
        report = report_path(args.report)
        result = download(args)
    except Exception as error:
        message = str(error) if isinstance(error, CandidateAPIError) else 'Candidate validation failed (' + type(error).__name__ + ')'
        result = {'passed': False, 'platform': args.platform, 'sourceSHA': args.source, 'error': message}
    raw = json.dumps(result, indent=2) + '\n'
    if report is not None:
        report.write_text(raw)
    print(raw, end='')
    return 0 if result.get('passed') is True else 1


if __name__ == '__main__':
    raise SystemExit(main())
