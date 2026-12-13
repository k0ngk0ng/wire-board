import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/pack'
TARGET = 4 * 1024 * 1024
FORMAT = 'dota-gzip-pack-v1'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')


def command(root, output, previous=None, success=True):
    args = [sys.executable, '-B', str(root / 'games/dota/build/pack.py'), '--output', str(output)]
    if previous is not None:
        args += ['--previous', str(previous)]
    result = subprocess.run(args, cwd=root, capture_output=True, text=True)
    if success and result.returncode != 0:
        raise AssertionError(result.stdout + result.stderr)
    if not success and result.returncode == 0:
        raise AssertionError('Invalid pack build accepted: ' + str(output))
    return result


def verify(root, output):
    manifest = json.loads((output / 'manifest.json').read_bytes())
    delivery = manifest['delivery']
    assert delivery['format'] == FORMAT
    raw = {}
    for ident, record in delivery['packs'].items():
        assert record['sha256'] == ident
        assert record['file'] == ident + '.pack.gz'
        data = (output / 'objects' / record['file']).read_bytes()
        assert len(data) == record['bytes'] and sha(data) == ident
        assert data[:4] == b'\x1f\x8b\x08\x00' and data[4:8] == bytes(4)
        plain = gzip.decompress(data)
        assert len(plain) == record['rawBytes']
        raw[ident] = plain
    members = {}
    identity_locations = {}
    source = root / '.local/dota/assets'
    extra = {'dota-scene.json': 'scene.json', 'dota-combat.json': 'combat.json', 'dota-scene.w3x': 'scene.w3x'}
    for name, record in manifest['assets'].items():
        file = record['file']
        ident, offset = delivery['members'][file]
        assert type(offset) is int and 0 <= offset <= len(raw[ident])
        plain = raw[ident][offset:offset + record['bytes']]
        assert len(plain) == record['bytes'] and sha(plain) == record['sha256']
        original = source / extra[name] if name in extra else source / file
        assert plain == original.read_bytes()
        location = [ident, offset]
        identity = (record['sha256'], record['bytes'])
        if identity in identity_locations:
            assert location == identity_locations[identity]
        identity_locations[identity] = location
        members[file] = record
    assert set(members) == set(delivery['members'])
    assert set(raw) == {row[0] for row in delivery['members'].values()}
    plan = json.loads((output / 'plan.json').read_bytes())
    assert plan['summary']['uploadBytes'] == sum(row['bytes'] for row in plan['upload'])
    assert plan['summary']['newPacks'] == len(plan['upload'])
    assert plan['summary']['reusedPacks'] == len(plan['reuse'])
    return manifest, plan


def workspace(name):
    root = OUT / 'cases' / name / 'workspace'
    build = root / 'games/dota/build'
    build.mkdir(parents=True, exist_ok=True)
    for file in (ROOT / 'games/dota/build').glob('pack*.py'):
        shutil.copyfile(file, build / file.name)
    source = root / '.local/dota/assets'
    source.mkdir(parents=True, exist_ok=True)
    (source / 'scene.json').write_bytes(b'{"units":[]}\n')
    (source / 'combat.json').write_bytes(b'{"heroes":{}}\n')
    (source / 'scene.w3x').write_bytes(b'MPQ\x1a' + bytes(32))
    return root


def source_manifest(root, entries):
    source = root / '.local/dota/assets'
    manifest = {'version': 1, 'assets': {}, 'groups': {'hud': [], 'models': [], 'terrain': [], 'metadata': [], 'audio': []}}
    for name, payload, extension, group in entries:
        file = sha(payload) + extension
        (source / file).write_bytes(payload)
        manifest['assets'][name] = {'file': file, 'bytes': len(payload), 'sha256': sha(payload), 'source': 'generated-fixture'}
        manifest['groups'][group].append(name)
    write_json(source / 'manifest.json', manifest)
    return manifest


def clone_case(name, entries):
    root = workspace(name)
    source_manifest(root, entries)
    return root, root / '.local/dota/production'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    cases = OUT / 'cases'
    if cases.exists():
        shutil.rmtree(cases)
    results = []
    baseline = OUT / 'real'
    if baseline.exists():
        shutil.rmtree(baseline)
    command(ROOT, baseline)
    real, initial_plan = verify(ROOT, baseline)
    write_json(OUT / 'initial-plan.json', initial_plan)
    packs = real['delivery']['packs']
    slots = sum((entry['rawBytes'] + TARGET - 1) // TARGET - 1 for entry in packs.values() if entry['rawBytes'] > TARGET)
    minimum = (real['summary']['uniqueBytes'] + TARGET - 1) // TARGET - slots
    purposes = {name for row in initial_plan['upload'] for name in row['purposes']}
    assert minimum <= len(packs) <= minimum + len(purposes)
    for key, record in packs.items():
        if record['rawBytes'] > TARGET:
            members = {entry['sha256'] for entry in real['assets'].values() if real['delivery']['members'][entry['file']][0] == key}
            assert len(members) == 1
    assert len(initial_plan['upload']) == len(real['delivery']['packs'])
    for name, record in json.loads((ROOT / '.local/dota/assets/manifest.json').read_bytes())['assets'].items():
        assert all(real['assets'][name][key] == record[key] for key in ['file', 'sha256', 'bytes'])
    assert {'dota-scene.json', 'dota-combat.json', 'dota-scene.w3x'} <= real['assets'].keys()
    before = {path.name: (path.stat().st_mtime_ns, sha(path.read_bytes())) for path in (baseline / 'objects').iterdir()}
    manifest_bytes = (baseline / 'manifest.json').read_bytes()
    command(ROOT, baseline)
    repeated, repeated_plan = verify(ROOT, baseline)
    write_json(OUT / 'repeat-plan.json', repeated_plan)
    assert repeated == real and (baseline / 'manifest.json').read_bytes() == manifest_bytes
    assert repeated_plan['summary']['newPacks'] == 0 and repeated_plan['summary']['uploadBytes'] == 0
    assert before == {path.name: (path.stat().st_mtime_ns, sha(path.read_bytes())) for path in (baseline / 'objects').iterdir()}
    rebuilt = OUT / 'real-rebuilt'
    if rebuilt.exists():
        shutil.rmtree(rebuilt)
    command(ROOT, rebuilt)
    assert (rebuilt / 'manifest.json').read_bytes() == manifest_bytes
    results.append({'scenario': 'real_cold_deterministic_repeat', 'passed': True, 'packs': len(real['delivery']['packs']), 'downloadBytes': sum(row['bytes'] for row in real['delivery']['packs'].values()), 'uploadBytesRepeated': 0})
    entries = [('ui\\one.blp', b'alpha' * 91, '.blp', 'hud'), ('units\\one.mdx', b'beta' * 137, '.mdx', 'models'), ('ui\\alias.blp', b'alpha' * 91, '.tga', 'hud')]
    root, first = clone_case('incremental', entries)
    command(root, first)
    original, _ = verify(root, first)
    source_path = root / '.local/dota/assets/manifest.json'
    shuffled = json.loads(source_path.read_bytes())
    shuffled['assets'] = dict(reversed(list(shuffled['assets'].items())))
    shuffled['groups'] = {name: list(reversed(names)) for name, names in reversed(list(shuffled['groups'].items()))}
    source_path.write_text(json.dumps(shuffled) + '\n')
    reordered = root / '.local/dota/reordered'
    command(root, reordered)
    assert (reordered / 'manifest.json').read_bytes() == (first / 'manifest.json').read_bytes()
    original_files = {record['file']: record for record in original['assets'].values()}
    for ident, record in original['delivery']['packs'].items():
        record['url'] = 'https://cdn.invalid/bga/dota/' + record['file']
    write_json(first / 'manifest.json', original)
    changed = [('ui\\renamed.blp', b'alpha' * 91, '.bin', 'terrain'), ('units\\one.mdx', b'beta' * 137, '.mdx', 'models'), ('ui\\new.blp', b'new-content' * 29, '.blp', 'hud')]
    source_manifest(root, changed)
    second = root / '.local/dota/cold'
    command(root, second, first / 'manifest.json')
    incremental, plan = verify(root, second)
    write_json(OUT / 'incremental-plan.json', plan)
    assert len(plan['upload']) == 1
    for name, record in incremental['assets'].items():
        matching = [row for row in original_files.values() if row['sha256'] == record['sha256'] and row['bytes'] == record['bytes']]
        if matching:
            assert incremental['delivery']['members'][record['file']] == original['delivery']['members'][matching[0]['file']]
    for ident, record in incremental['delivery']['packs'].items():
        if ident in original['delivery']['packs']:
            assert record == original['delivery']['packs'][ident]
    command(root, second, second / 'manifest.json')
    _, plan = verify(root, second)
    assert plan['summary']['uploadBytes'] == 0
    source_manifest(root, changed[:-1])
    removed = root / '.local/dota/removed'
    command(root, removed, second / 'manifest.json')
    _, plan = verify(root, removed)
    assert not plan['upload']
    results.append({'scenario': 'incremental_rename_delete_cold_copy', 'passed': True})
    edge_entries = [('exact.bin', b'a' * TARGET, '.bin', 'models'), ('large.bin', b'b' * (TARGET + 1), '.bin', 'models'), ('empty.bin', b'', '.bin', 'audio')]
    edge_root, edge = clone_case('boundaries', edge_entries)
    command(edge_root, edge)
    edge_manifest, _ = verify(edge_root, edge)
    sizes = {row['rawBytes'] for row in edge_manifest['delivery']['packs'].values()}
    assert TARGET in sizes and TARGET + 1 in sizes and 0 in sizes
    results.append({'scenario': 'target_and_empty_boundaries', 'passed': True})
    pieces = sorted([b'first-body' * 13, b'second-body' * 17], key=sha)
    same_root, same_output = clone_case('identical_pack_bodies', [('first.bin', pieces[0], '.bin', 'models'), ('second.bin', pieces[1], '.bin', 'models'), ('combined.bin', b''.join(pieces), '.bin', 'hud')])
    command(same_root, same_output)
    same, _ = verify(same_root, same_output)
    assert len({same['delivery']['members'][same['assets'][name]['file']][0] for name in ['first.bin', 'second.bin', 'combined.bin']}) == 1
    command(same_root, same_output)
    _, same_plan = verify(same_root, same_output)
    assert same_plan['summary']['uploadBytes'] == 0
    results.append({'scenario': 'identical_pack_bodies_repeat', 'passed': True})
    negative = []
    collision_root, collision_output = clone_case('immutable_new_collision', entries)
    reference = collision_root / '.local/dota/reference'
    command(collision_root, reference)
    reference_manifest = json.loads((reference / 'manifest.json').read_bytes())
    record = next(iter(reference_manifest['delivery']['packs'].values()))
    collision = collision_output / 'objects' / record['file']
    collision.parent.mkdir(parents=True, exist_ok=True)
    collision.write_bytes(b'previous immutable content')
    command(collision_root, collision_output, success=False)
    assert collision.read_bytes() == b'previous immutable content'
    assert not (collision_output / 'manifest.json').exists()
    negative.append('immutable_new_collision')
    for label, mutation in [
        ('sha_mismatch', lambda m: m['assets']['ui\\one.blp'].update(sha256='0' * 64)),
        ('size_mismatch', lambda m: m['assets']['ui\\one.blp'].update(bytes=1)),
        ('boolean_size', lambda m: m['assets']['ui\\one.blp'].update(bytes=True)),
        ('negative_size', lambda m: m['assets']['ui\\one.blp'].update(bytes=-1)),
        ('oversized_member', lambda m: m['assets']['ui\\one.blp'].update(bytes=64 * 1024 * 1024 + 1)),
        ('traversal_file', lambda m: m['assets']['ui\\one.blp'].update(file='../outside.bin')),
        ('absolute_file', lambda m: m['assets']['ui\\one.blp'].update(file='/outside.bin')),
        ('backslash_file', lambda m: m['assets']['ui\\one.blp'].update(file='folder\\outside.bin')),
        ('logical_escape', lambda m: m['assets'].update({'..\\outside': m['assets']['ui\\one.blp']})),
        ('nonfinite_metadata', lambda m: m.update(extra=float('nan'))),
    ]:
        bad_root, bad_output = clone_case(label, entries)
        path = bad_root / '.local/dota/assets/manifest.json'
        m = json.loads(path.read_bytes())
        mutation(m)
        write_json(path, m)
        command(bad_root, bad_output, success=False)
        assert not (bad_output / 'manifest.json').exists()
        negative.append(label)
    bad_root, bad_output = clone_case('missing_extra', entries)
    (bad_root / '.local/dota/assets/scene.w3x').unlink()
    command(bad_root, bad_output, success=False)
    negative.append('missing_extra')
    bad_root, bad_output = clone_case('source_symlink', entries)
    m = json.loads((bad_root / '.local/dota/assets/manifest.json').read_bytes())
    file = bad_root / '.local/dota/assets' / m['assets']['ui\\one.blp']['file']
    target = bad_root / '.local/dota/linked.bin'
    target.write_bytes(file.read_bytes())
    file.unlink()
    file.symlink_to(target)
    command(bad_root, bad_output, success=False)
    negative.append('source_symlink')
    command(root, root / '.local/forbidden', success=False)
    command(root, root / '.local/dota/assets', success=False)
    negative += ['output_outside_dota', 'output_overlaps_input']
    bad_root, bad_output = clone_case('output_symlink', entries)
    target = bad_root / '.local/dota/redirected'
    target.mkdir(parents=True, exist_ok=True)
    bad_output.symlink_to(target, target_is_directory=True)
    command(bad_root, bad_output, success=False)
    negative.append('output_symlink')
    bad_root, bad_output = clone_case('dangling_control_symlink', entries)
    bad_output.mkdir(parents=True, exist_ok=True)
    (bad_output / 'manifest.json').symlink_to(bad_root / '.local/dota/missing.json')
    command(bad_root, bad_output, success=False)
    assert not (bad_output / 'plan.json').exists()
    negative.append('dangling_control_symlink')
    for label, mutation in [
        ('negative_offset', lambda m, file, ident: m['delivery']['members'].__setitem__(file, [ident, -1])),
        ('boolean_offset', lambda m, file, ident: m['delivery']['members'].__setitem__(file, [ident, True])),
        ('offset_overflow', lambda m, file, ident: m['delivery']['members'].__setitem__(file, [ident, m['delivery']['packs'][ident]['rawBytes'] + 1])),
        ('unknown_pack', lambda m, file, ident: m['delivery']['members'].__setitem__(file, ['0' * 64, 0])),
        ('unsafe_pack_file', lambda m, file, ident: m['delivery']['packs'][ident].update(file='../bad.pack.gz')),
        ('bad_raw_size', lambda m, file, ident: m['delivery']['packs'][ident].update(rawBytes=1)),
    ]:
        bad_root, bad_output = clone_case(label, entries)
        command(bad_root, bad_output)
        m = json.loads((bad_output / 'manifest.json').read_bytes())
        file = next(iter(m['delivery']['members']))
        ident = m['delivery']['members'][file][0]
        mutation(m, file, ident)
        write_json(bad_output / 'manifest.json', m)
        command(bad_root, bad_root / '.local/dota/next', bad_output / 'manifest.json', success=False)
        negative.append(label)
    bad_root, bad_output = clone_case('overlapping_members', entries)
    command(bad_root, bad_output)
    m = json.loads((bad_output / 'manifest.json').read_bytes())
    metadata = [m['assets'][name]['file'] for name in ['dota-scene.json', 'dota-combat.json']]
    pack, offset = m['delivery']['members'][metadata[0]]
    m['delivery']['members'][metadata[1]] = [pack, offset + 1]
    write_json(bad_output / 'manifest.json', m)
    command(bad_root, bad_root / '.local/dota/next', bad_output / 'manifest.json', success=False)
    negative.append('overlapping_members')
    for label in ['corrupt_pack', 'missing_pack', 'object_symlink', 'unknown_manifest', 'duplicate_json_key']:
        bad_root, bad_output = clone_case(label, entries)
        if label == 'duplicate_json_key':
            path = bad_root / '.local/dota/assets/manifest.json'
            path.write_text('{"version":1,"version":2,"assets":{}}')
            command(bad_root, bad_output, success=False)
        elif label == 'unknown_manifest':
            write_json(bad_output / 'manifest.json', {'version': 1, 'assets': {}})
            command(bad_root, bad_output, success=False)
        else:
            command(bad_root, bad_output)
            m = json.loads((bad_output / 'manifest.json').read_bytes())
            record = next(iter(m['delivery']['packs'].values()))
            file = bad_output / 'objects' / record['file']
            if label == 'corrupt_pack':
                file.write_bytes(b'invalid immutable object')
                before_corrupt = file.read_bytes()
            elif label == 'missing_pack':
                file.unlink()
            else:
                target = bad_root / '.local/dota/linked.pack.gz'
                target.write_bytes(file.read_bytes())
                file.unlink()
                file.symlink_to(target)
            command(bad_root, bad_root / '.local/dota/next', bad_output / 'manifest.json', success=False)
            if label == 'corrupt_pack':
                assert file.read_bytes() == before_corrupt
        negative.append(label)
    results.append({'scenario': 'fail_closed_inputs_history_objects', 'passed': True, 'cases': negative})
    report = {'passed': True, 'scenarios': results, 'realManifestSha256': sha(manifest_bytes), 'assets': len(real['assets']), 'packs': len(real['delivery']['packs'])}
    write_json(OUT / 'result.json', report)
    print(json.dumps(report))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        OUT.mkdir(parents=True, exist_ok=True)
        write_json(OUT / 'result.json', {'passed': False, 'error': str(error), 'traceback': traceback.format_exc()})
        print(traceback.format_exc(), file=sys.stderr)
        raise SystemExit(1)
