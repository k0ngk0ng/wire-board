import hashlib
import json
from pathlib import Path
import sys
import subprocess

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/clinkz'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from clinkz_data import build_clinkz
    from hero_data import build_hero
    from extract import model_dependencies
    c = CombatData(AssetStore(ROOT))
    data = build_clinkz(c)
    assert c.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(c.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = data['heroSpec']
    assert spec == {'key': 'clinkz', 'id': 'E004', 'abilities': ['A030', 'A2UO', 'A025', 'A04Q'], 'button': [1, 0], 'tavern': 'n005'}
    hero = build_hero(c, spec)
    assert (hero['range'], hero['attackProjectileSpeed'], hero['castPointMs'], hero['attackMin'], hero['attackMax']) == (630, 900, 500, 37, 43)
    assert hero['properNames'] == ['Clinkz'] * 7 + ['Clinkz Eastwood']
    strafe, arrow, walk, pact = (data['abilities'][i] for i in spec['abilities'])
    assert [v['durationMs'] for v in strafe['levels']] == [4000, 6000, 8000, 10000]
    assert all(v['attackBasisPoints'] == 13000 and v['mana'] == 90 for v in strafe['levels'])
    native, = arrow['variants']
    assert native['id'] == 'AHfa' and arrow['firstLearnRemoves'] == 'BOwk'
    assert [v['bonusDamage'] for v in native['levels']] == [30, 40, 50, 60]
    assert all(v['castRange'] == 600 and v['mana'] == 10 for v in native['levels'])
    assert [native['orderId'], arrow['autocast']['onOrderId'], arrow['autocast']['offOrderId']] == [852173, 852174, 852175]
    assert arrow['autocast']['defaultEnabled'] is False and native['projectile']['speed'] == 1500
    assert all(v['fadeMs'] == 600 for v in walk['levels'])
    assert [v['moveBasisPoints'] for v in walk['levels']] == [1100, 2200, 3300, 4400]
    assert pact['durationMs'] == 35000 and [v['mode'] for v in pact['packets']] == [2, 1, 3]
    assert all(v['amountHundredths'] == 2000 for v in pact['packets'])
    assert [v['value'] for v in pact['damageBits']] == [2 ** i for i in range(9)]
    assert [v['value'] for v in pact['lifeBits']] == [2 ** i for i in range(11)]
    assert len(pact['excludedTypes']) == 21 and pact['buff']['id'] == 'B0D5'
    assert len(data['resources']) == len(set(data['resources']))
    resources = set(data['resources'])
    for path in resources:
        c.read(path)
        if path.endswith('.mdx'):
            assert all(c.resource(child) in resources for child in model_dependencies(c.read(path)))
    for event in data['modelSoundEvents'].values():
        assert event['paths'] and not event['missingFiles'] and all(p in resources for p in event['paths'])
    assert {'clinkzSelect', 'clinkzMove', 'clinkzAttack', 'clinkzReady', 'clinkzWindWalk'} <= set(data['explicitSounds'])
    assert all(path in resources for bank in data['explicitSounds'].values() for path in bank['paths'])
    for path in [hero['model'], hero['portrait'], hero['projectile'], strafe['buff']['model'], native['projectile']['model'], pact['blood']['model']]:
        assert path in resources
    executable = ROOT / '.local/dota/source/Game.dll'
    rea_records = {}
    for name, command in [('orders', 'p8 51 @ 0x6f22a672'), ('strings', 'p8 52 @ 0x6f92b27c')]:
        output = subprocess.check_output(['rea', 'execute-rizin-command', str(executable), command, '--format', 'json'])
        record = json.loads(output)
        observed = record['normalized_result']
        assert observed['completion_status'] == 'complete' and observed['exit_code'] == 0 and observed['artifact_changed'] is False
        assert observed['artifact_sha256_after'] == arrow['autocast']['nativeOrderStatic']['sha256']
        content = bytes.fromhex(observed['stdout'])
        if name == 'orders':
            assert [int.from_bytes(content[i + 6:i + 10], 'little') for i in (0, 17, 34)] == [852173, 852174, 852175]
        else:
            assert all(label.encode() + bytes(1) in content for label in ['flamingarrowstarg', 'flamingarrows', 'unflamingarrows'])
        rea_records[name] = record
    (OUT / 'native-order-evidence.json').write_text(json.dumps(rea_records, indent=2) + '\n')
    report['nativeOrderEvidence'] = {key: value['evidence_id'] for key, value in rea_records.items()}
    report['archiveEvidence'] = {archive.path.name: {'sha256': archive.sha256, 'ranges': archive.evidence} for archive in c.store.archives}
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(c.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'resources': len(resources), 'functions': c.functions, 'cases': ['authenticated map and JASS', 'four slots and AHfa native order registration', 'Death Pact source graph and bit objects', 'model texture sound closure']})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'resources', 'nativeOrderEvidence', 'cases']}))
