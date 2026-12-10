import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/heroes'
out.mkdir(parents=True, exist_ok=True)
combat_path = root / '.local/dota/assets/combat.json'
before = combat_path.read_bytes()
source_path = root / '.local/dota/research/hero-catalog.json'
index_path = root / '.local/dota/assets/hero-index.json'
segments_path = root / '.local/dota/research/hero-scripts.json'
command = [sys.executable, '-B', str(root / 'games/dota/build/hero_catalog.py')]
subprocess.run(command, check=True)
first = {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in [source_path, index_path, segments_path]}
subprocess.run(command, check=True)
assert first == {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in [source_path, index_path, segments_path]}
assert combat_path.read_bytes() == before
catalog = json.loads(source_path.read_bytes())
index = json.loads(index_path.read_bytes())
scripts = json.loads(segments_path.read_bytes())
welcome = next(segment for segment in scripts['functions'].values() if '@IceFrogdev' in segment['text'])
assert b'\xe8\x85\xbe' in welcome['text'].encode('latin1')
assert len(catalog['heroes']) == 112
assert len(catalog['abilities']) == 448
assert len(catalog['taverns']) == 12
assert len(index['heroes']) == 112
assert catalog['source']['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert catalog['source']['combatSha256'] == hashlib.sha256(before).hexdigest()
assert r'Units\ItemAbilityStrings.txt' in catalog['source']['members']
assert r'Units\ItemAbilityFunc.txt' in catalog['source']['members']
assert 'ZE1' in catalog['source']['functions']
assert {hero['id'] for hero in index['heroes'] if hero['selectable']} == {'H001', 'Usyl'}
assert set(catalog['heroes']['H001']['abilities']) == {'A190', 'A01K', 'A2IS', 'A1WH'}
assert catalog['heroes']['H001']['abilities'] == ['A190', 'A01K', 'A2IS', 'A1WH']
assert catalog['heroes']['Usyl']['abilities'] == ['A2ZO', 'A03S', 'A03U', 'A04P']
assert 'A0VC' in catalog['heroes']['Nbrn']['abilities']
assert catalog['abilities']['A0VC']['nativeCode'] == 'Aamk'
assert catalog['abilities']['A0G8']['name'] == 'Replicate'
assert catalog['abilities']['A29J']['name'] == 'Requiem of Souls'
assert catalog['heroes']['Harf']['attributeGainHundredths'] == {'STR': 265, 'AGI': 175, 'INT': 180}
assert catalog['abilities']['A01F']['levels'][0]['nativeData']['DataA'] == '110'
assert catalog['abilities']['A01P']['levels'][2]['nativeData']['DataA'] == '950'
assert catalog['abilities']['AOcr']['nativePrimitive']['levels'][0]['chanceBasisPoints'] == 1500
assert catalog['abilities']['A01Y']['nativePrimitive']['levels'][0]['reviveMs'] == 3000
assert not catalog['abilities']['A020']['hasNativeEffect']
assert catalog['abilities']['A020']['nativeEffectStatus'] == 'carrier-only'
assert all(not item['readyToEnable'] for item in catalog['candidates'])
assert catalog['candidates'][0]['id'] == 'NC00'
assert sum(catalog['summary']['nativeCodes'].values()) == 448
assert catalog['summary']['implementedSkills'] == 8
for raw, hero in catalog['heroes'].items():
    assert raw == hero['id'] and len(hero['abilities']) == 4
    assert len(hero['taverns']) == 1
    assert all(ability in catalog['abilities'] for ability in hero['abilities'])
    assert hero['model'] in catalog['resourceGroups'][raw]['roots']
    path = root / '.local/dota/assets/heroes' / (raw + '.json')
    runtime = json.loads(path.read_bytes())
    assert runtime['hero']['id'] == raw
    assert set(runtime['abilities']) == set(hero['abilities'])
    assert 'scriptGraph' not in next(iter(runtime['abilities'].values()))
for raw, ability in catalog['abilities'].items():
    assert len(ability['levels']) == int(ability['nativeFields']['levels'])
    assert ability['nativeCode'] and ability['target'] and ability['hitType']
    assert ability['orderSource']
    for level in ability['levels']:
        assert all(isinstance(level[key], int) for key in ['rank', 'mana', 'cooldownMs', 'castRange', 'aoe', 'durationMs'])
    graph = ability['scriptGraph']
    assert graph['maxDepth'] == 6 and graph['maxNodes'] == 128
    assert len(graph['nodes']) <= 128
    nodes = set(graph['nodes'])
    for name in nodes:
        segment = scripts['functions'][name]
        assert hashlib.sha256(segment['text'].encode('latin1')).hexdigest() == segment['sha256']
        assert segment['text'].startswith('function ' + name + ' ') or segment['text'].startswith('constant function ' + name + ' ')
        assert segment['text'].endswith('endfunction')
    for edge in graph['edges']:
        assert edge['from'] in nodes and edge['to'] in nodes
        assert edge['kind'] in ['call', 'callback', 'execute']
    assert all(segment in scripts['functions'] for segment in ability['ownedSegments'])
    for reference in graph['literalReferences']:
        text = scripts['functions'][reference['function']]['text']
        for location in reference['locations']:
            start = location['offset']
            assert text[start:start + len(location['token'])] == location['token']
storm = catalog['abilities']['A190']['scriptGraph']
assert {'T03', 'SU3', 'SQ3'}.issubset(storm['nodes'])
assert any(edge['kind'] == 'callback' for edge in storm['edges'])
assert len(scripts['functions']) == 4676
assert len([value for value in scripts['functions'].values() if value['text'].startswith('constant function ')]) == 80
baseline = set(json.loads(before)['resources'])
assert set(catalog['resourceGroups']['NC00']['roots']) - baseline
assert not catalog['resourceGroups']['NC00']['dependencyClosurePrepared']
result = {'passed': True, 'heroes': len(catalog['heroes']), 'skills': len(catalog['abilities']), 'taverns': len(catalog['taverns']), 'sourceFunctions': len(scripts['functions']), 'nativeCodes': catalog['summary']['nativeCodes'], 'mechanisms': catalog['summary']['mechanisms'], 'truncatedGraphs': catalog['summary']['truncatedGraphs'], 'sourceSha256': first[str(source_path)], 'indexSha256': first[str(index_path)], 'scriptsSha256': first[str(segments_path)], 'combatUnchanged': True}
(out / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
