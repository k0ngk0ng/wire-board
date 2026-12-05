import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]


def verified_inputs(root=ROOT):
    game = root / 'games/redalert'
    pin = json.loads((game / 'build/production-manifest.json').read_text())
    manifest = json.loads((game / 'build/runtime-manifest.json').read_text())
    if pin['schema'] != 1 or pin['sourceCommit'] != manifest['sourceCommit']:
        raise ValueError('redalert production source identity differs')
    for item in pin['inputs']:
        path = root / item['path']
        if not path.is_relative_to(game) or path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != item['sha256']:
            raise ValueError('redalert source requires a verified core rebuild: ' + item['path'])
    bodies = {}
    for role in ['core', 'rules']:
        resource = manifest['files'][role]
        path = game / 'assets/public' / resource['file']
        if not path.is_relative_to(game / 'assets/public') or any(parent.is_symlink() for parent in [path, *path.parents]):
            raise ValueError('invalid redalert payload path')
        body = path.read_bytes()
        if len(body) != resource['bytes'] or hashlib.sha256(body).hexdigest() != resource['sha256']:
            raise ValueError('redalert production payload differs: ' + role)
        bodies[role] = body
    identity = {'schema': 1, 'sourceCommit': manifest['sourceCommit'], 'resourceID': manifest['resourceID']}
    identity.update({role: {key: value for key, value in manifest['files'][role].items() if key != 'file'} for role in bodies})
    return bodies, identity


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    output = args.out.absolute()
    if '..' in output.parts or not (output.is_relative_to(ROOT / '.local/redalert') and output != ROOT / '.local/redalert' or output == ROOT / 'dist/package/redalert') or any(path.is_symlink() for path in [output, *output.parents]):
        raise ValueError('invalid redalert server output directory')
    bodies, identity = verified_inputs()
    output.mkdir(parents=True, exist_ok=True)
    if any(path.name not in {'core.wasm', 'rules.zip', 'identity.json'} for path in output.iterdir()):
        raise ValueError('unexpected redalert output entry')
    (output / 'core.wasm').write_bytes(bodies['core'])
    (output / 'rules.zip').write_bytes(bodies['rules'])
    (output / 'identity.json').write_text(json.dumps(identity, indent=2) + '\n')
    print(json.dumps({'passed': True, 'downloadedBytes': 0, 'coreSHA256': identity['core']['sha256'], 'rulesSHA256': identity['rules']['sha256']}))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
