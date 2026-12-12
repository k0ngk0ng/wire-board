import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/disruptor'
out.mkdir(parents=True, exist_ok=True)
for key in ['HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME']:
    directory = out / 'tmp' / key
    directory.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(directory)

from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


class SourceArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        cache = base / 'cache/mpq'
        payload, record = cache / (key + '.bin'), cache / (key + '.json')
        if payload.is_file() and record.is_file():
            body = payload.read_bytes()
            evidence = json.loads(record.read_bytes())
            if len(body) == length and hashlib.sha256(body).hexdigest() == evidence['sha256'] and evidence.get('evidence_id'):
                self.evidence[key] = evidence['evidence_id']
                return body
        return super().read_range(offset, length)


def source():
    reader = out / 'archive-workspace'
    (reader / '.local/dota/cache/mpq').mkdir(parents=True, exist_ok=True)
    supplied = base / 'provided/DotA v6.83d.w3x'
    paths = [supplied, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.archives = [SourceArchive(path, reader) for path in paths]
    store.sources = {}
    return CombatData(store)


def verify(report):
    from disruptor_data import build_disruptor
    combat = source()
    report['map'] = combat.store.archives[0].sha256
    report['jass'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jass'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    kit = build_disruptor(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert kit['heroSpec'] == {'id': 'E02J', 'key': 'disruptor', 'tavern': 'n008', 'button': [3, 2], 'abilities': ['A1TV', 'A1SW', 'A1SU', 'A1U6']}
    assert hero['properName'] == 'Thrall' and hero['name'] == 'Disruptor'
    assert hero['castPointMs'] == 50 and hero['moveSpeed'] == 300 and hero['range'] == 600
    assert hero['model'].endswith(r'thrall\thrall.mdx') and hero['portrait'].endswith('thrall_portrait.mdx')
    assert hero['attributesLevel1'] == {'STR': 19, 'AGI': 15, 'INT': 22}
    assert hero['attributeGainHundredths'] == {'STR': 190, 'AGI': 140, 'INT': 250}
    assert hero['attackMin'] == 49 and hero['attackMax'] == 53
    active = [kit['abilities'][ident] for ident in hero['abilities']]
    assert [spell['hotkey'] for spell in active] == ['C', 'D', 'E', 'R']
    assert [spell['target'] for spell in active] == ['unit', 'unit', 'point', 'point']
    assert [spell['button'] for spell in active] == [[i, 2] for i in range(4)]
    report['cases'].append('E02J original raw learning order and command layout')
    strike, glimpse, field, storm = active
    assert strike['evaluations'] == [1, 100, 200, 300] and strike['periodUs'] == 20000
    assert [level['damageHundredths'] for level in strike['levels']] == [4000, 6000, 8000, 10000]
    assert all(level['mana'] == 130 and level['castRange'] == 800 and level['cooldownMs'] == 16000 for level in strike['levels'])
    assert strike['radius'] == 265 and strike['cloud']['id'] == 'e02P'
    assert strike['cloud']['height'] == 500 and strike['cloud']['sight'] == 450
    assert strike['lightning']['type'] == 'CHIM' and strike['ground']['model'].endswith('thunderstorm_groundeffect.mdx')
    report['cases'].append('NX5 NW5 NV5 NZ5 target and AoE, four phases, e02P and A1U7')
    assert [level['castRange'] for level in glimpse['levels']] == [600,1000,1400,1800]
    assert [level['cooldownMs'] for level in glimpse['levels']] == [60000,46000,32000,18000]
    assert all(level['mana'] == 100 for level in glimpse['levels'])
    assert (glimpse['samplePeriodUs'], glimpse['historyLength'], glimpse['periodUs']) == (250000,16,20000)
    assert (glimpse['minimumSpeed'], glimpse['maxTravelMs'], glimpse['arrivalRange']) == (600,1800,40)
    assert glimpse['orb']['id'] == 'h0C6' and glimpse['orb']['height'] == 65
    assert glimpse['orb']['sight'] == 400 and glimpse['orb']['model'].endswith('lightning_ball_tail_fx.mdx')
    report['cases'].append('RR1 NH5 NG5 D51 NF5 NE5 ND5 non-interpolated position samples and return conditions')
    assert [level['durationMs'] for level in field['levels']] == [2500,3000,3500,4000]
    assert [level['cooldownMs'] for level in field['levels']] == [13000,12000,11000,10000]
    assert all(level['mana'] == 70 and level['castRange'] == 900 for level in field['levels'])
    assert (field['delayUs'],field['periodUs'],field['radius'],field['probeRadius'],field['push']) == (1200000,20000,325,75,11)
    assert len(field['offsets']) == 17 and field['offsets'][0] == field['offsets'][-1] == [325*256,0]
    assert (field['sight'],field['sightMs']) == (300,5500)
    report['cases'].append('NB5 NA5 N95 N85 I41 original 17 samples and timed vision')
    assert (storm['periodUs'],storm['pulses'],storm['scepter']['pulses']) == (250000,20,28)
    assert storm['radius'] == 475 and storm['silenceRadius'] == 450 and storm['muteMs'] == 250
    assert storm['scepter']['ability'] == 'A2V8' and storm['scepter']['upgradeAbility'] == 'A2VA' and storm['scepter']['itemIds']
    assert [level['maxDps'] for level in storm['levels']] == [200,250,300]
    assert [level['mana'] for level in storm['levels']] == [125,175,225]
    assert [level['cooldownMs'] for level in storm['levels']] == [90000,80000,70000]
    assert storm['effect']['id'] == 'h0CK' and storm['effect']['model'].endswith('staticstorm_9.mdx')
    assert kit['explicitSounds']['disruptorStormLoop']['paths'][0].endswith('cloudoffogloop1.wav')
    report['cases'].append('NK5 NJ5 NY5 P25 Scepter, source sound and A2VF Doom')
    for name, proof in kit['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == proof['sha256']
    for resource in kit['resources']:
        assert combat.store.contains(resource)
        combat.read(resource)
    assert kit['pendingNativeChecks'] and not kit['nativeRuntimeObserved']
    (out / 'data.json').write_text(json.dumps({**kit, 'hero':hero}, indent=2) + '\n')
    report.update(passed=True, sourceFunctions=kit['sourceFunctions'], resources=len(kit['resources']), members=combat.members, archiveEvidence={a.path.name:a.evidence for a in combat.store.archives})


if __name__ == '__main__':
    result = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
    try:
        verify(result)
    finally:
        (out / 'source.json').write_text(json.dumps(result, indent=2)+'\n')
    print(json.dumps({'passed': result['passed'], 'resources': result['resources'], 'cases': result['cases']}))
