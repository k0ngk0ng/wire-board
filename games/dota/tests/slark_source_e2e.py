import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/slark'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


class InputArchive(Archive):
    def read_range(self, offset, length):
        shared = ROOT / '.local/dota/cache/mpq'
        stem = f'{self.sha256}-{offset}-{length}'
        body = shared / (stem + '.bin')
        record = shared / (stem + '.json')
        if body.is_file() and record.is_file():
            value = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(value) == length and sha(value) == metadata['sha256']:
                self.evidence[stem] = metadata['evidence_id']
                return value
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class Inputs(AssetStore):
    def __init__(self):
        self.root = ROOT
        names = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
        provided = ROOT / '.local/dota/provided/DotA v6.83d.w3x'
        paths = [provided if provided.is_file() else ROOT / '.local/dota/research/DotA v6.83d.w3x', *(ROOT / '.local/dota/source' / name for name in names)]
        self.archives = [InputArchive(path, OUT) for path in paths]
        self.sources = {}


report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    store = Inputs()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['mapSha256'] = store.archives[0].sha256
    report['scriptSha256'] = sha(combat.read(r'scripts\war3map.j'))
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert 'call TriggerAddAction(t,function QP1)' in combat.function('main')
    assert 'call WF1(PKI)' in combat.function('QP1')
    assert 'set DC0[98]=1211119409' in combat.function('ZE1')
    dispatch = combat.function('WF1').split('elseif WG1==98 then\n')[1].split('elseif')[0]
    assert all('call ExecuteFunc("' + name + '")' in dispatch for name in ['R31', 'R41', 'R51', 'R61', 'R71'])
    report['cases'].append('five trigger groups for H071 from the player supplied 6.83d archive')
    from slark_data import build_slark
    bundle = build_slark(combat)
    spec = bundle['heroSpec']
    assert spec == {'key': 'slark', 'id': 'H071', 'button': [1, 0], 'tavern': 'n0LI', 'abilities': ['A1IM', 'A1J7', 'A1HR', 'A1IN']}
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Slark']
    assert hero['model'].endswith(r'murlocnightcrawler\murlocnightcrawler.mdx') and hero['portrait'].endswith('murlocnightcrawler_portrait.mdx')
    assert hero['attributeGainHundredths'] == {'STR': 180, 'AGI': 150, 'INT': 190}
    assert hero['sight'] == {'day': 1800, 'night': 1800}
    assert [hero[k] for k in ['range', 'moveSpeed', 'baseAttackPointMs', 'castPointMs', 'projectile']] == [128, 305, 500, 1, None]
    slots = [bundle['abilities'][ident] for ident in spec['abilities']]
    pact, pounce, shift, dance = slots
    assert [entry['button'] for entry in slots] == [[n, 2] for n in range(4)]
    assert [entry['target'] for entry in slots] == ['none', 'none', 'passive', 'none']
    assert [entry['hotkey'] for entry in slots] == list('CEND')
    assert [[rank['mana'] for rank in entry['levels']] for entry in slots] == [[55, 50, 45, 40], [75] * 4, [0] * 4, [120] * 3]
    assert [[rank['cooldownMs'] for rank in entry['levels']] for entry in slots] == [[9000, 8000, 7000, 6000], [20000, 16000, 12000, 8000], [0] * 4, [60000] * 3]
    report['cases'].append('original tavern, Slark model and portrait, attacks, stats, learning positions, mana and cooldowns')
    assert [pact[k] for k in ['delayMs', 'periodMs', 'pulses', 'radius', 'firstPurge', 'lifeRatioBasisPoints', 'paddingHundredths']] == [1500, 100, 10, 350, 2, 7500, 1000]
    assert [rank['damageHundredths'] for rank in pact['levels']] == [700, 1500, 2200, 3000]
    assert [rank['selfHundredths'] for rank in pact['levels']] == [370, 750, 1120, 1500]
    assert pact['proxy']['id'] == 'h0B2' and pact['proxy']['model'].endswith('superdarkflash.mdx')
    assert pact['timedLifeMs'] == 1000 and pact['timedLifeBuff'] == 'BTLF'
    assert pact['damageProfile'] == {'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE'}
    assert len(pact['purgeIds']) == 139 and {'B017', 'BPSE', 'BSTN', 'B08M'} <= set(pact['purgeIds'])
    assert not ({'BNdo', 'B0C9', 'B0AL'} & set(pact['purgeIds']))
    assert pact['dynamicHero'] == 'O016' and len(pact['dynamicIds']) == 40 and pact['dynamicBuff'] == 'B0BS'
    report['cases'].append('Dark Pact split integer expressions, ten local pulses and explicit EO1/DU1 lists')
    assert [pounce[k] for k in ['distance', 'step', 'height', 'periodUs', 'radius', 'endDistance', 'evaluationLimit', 'treeHalfExtent']] == [700, 28, 175, 30000, 120, 30, 75, 100]
    assert pounce['bounds'] == [-7502, -7886, 7502, 7374]
    assert pounce['sequenceIndex'] == 5 and pounce['sequence'] == 'attack - 1' and pounce['timeScaleMilli'] == 1500
    assert pounce['markerAbility'] == 'A1J6' and pounce['leashKey'] == 4408 and pounce['markerDurationMs'] == 5000
    assert [pounce[k] for k in ['leashRadius', 'breakDistance', 'leashPeriodUs', 'leashDurationMs']] == [325, 100, 30000, 3500]
    assert pounce['lightning']['type'] == 'PONC' and pounce['lightning']['texture'] == r'war3mapimported\pounce3.blp'
    assert pounce['lightning']['width'] == 40 and pounce['lightning']['uvScaleBasisPoints'] == -8000
    assert [rank['damageHundredths'] for rank in pounce['levels']] == [5000, 10000, 15000, 20000]
    assert pounce['targetFilter'] == pact['targetFilter']
    assert pounce['damageProfile'] == pact['damageProfile']
    report['cases'].append('Pounce D21 admission, 30 ms projection, ground movement, tree destruction and PONC tether rules')
    assert [shift[k] for k in ['guardKey', 'watchMs', 'delayMs', 'minimumBase', 'takePerAttribute', 'excludedType']] == [4274, 1000, 10, 1, 1, 'n00L']
    assert [rank['durationMs'] for rank in shift['levels']] == [15000, 30000, 60000, 120000]
    assert [rank['guardMs'] for rank in shift['levels']] == [400, 350, 300, 250]
    assert {'H071', 'O016'} <= set(shift['heroTypes'])
    report['cases'].append('Essence Shift listener guard, source-gated callback and independent attribute returns')
    assert [dance[k] for k in ['periodMs', 'thresholdMs', 'neutralBlockMs', 'durationMs', 'followUs', 'hiddenKey', 'otherHiddenKey', 'doomBuff']] == [100, 400, 2000, 4000, 30000, 4421, 4420, 'BNdo']
    assert [rank['moveBasisPoints'] for rank in dance['levels']] == [3000, 3500, 4000]
    assert [rank['regenBasisPoints'] for rank in dance['levels']] == [300, 500, 700]
    assert [rank['book'] for rank in dance['levels']] == ['A1IE', 'A1IF', 'A1IG']
    assert [rank['abilities'] for rank in dance['levels']] == [['A1I7', 'A1I8', 'A1IC'], ['A1I7', 'A1I9', 'A1ID'], ['A1I7', 'A1IA', 'A1IB']]
    assert dance['form']['id'] == 'H0ER' and dance['form']['model'].endswith('losblocker.mdx')
    assert dance['enter'] == 'A2VU' and dance['exit'] == 'A2VV'
    assert dance['invisibilityIds'] == ['A1HW', 'A1HX'] and dance['fadeMs'] == 10
    assert dance['proxy']['id'] == 'h0B1' and dance['proxy']['model'].endswith('smokescreenblack5.mdx')
    assert dance['moveBuff']['id'] == 'B0C9' and dance['regenBuff']['id'] == 'B0AL'
    report['cases'].append('Shadow Dance two Apiv skills, transformation, visibility timers and three passive spellbooks')
    assert len(bundle['voiceFiles']) == 10
    assert bundle['explicitSounds']['slarkShadowRegen']['source']['label'] == 'FountainOfLifeLoop'
    assert bundle['explicitSounds']['slarkShadowRegen']['source']['looping']
    for path in [hero['model'], hero['portrait'], hero['icon'], pounce['lightning']['texture'], pact['proxy']['model'], dance['proxy']['model'], dance['form']['model'], *bundle['voiceFiles']]:
        assert path in bundle['resources'], path
    for path in bundle['resources']:
        assert store.contains(path)
        combat.read(path)
    report['cases'].append('original black smoke, flash, lightning, model dependencies, Murloc responses and healing loop')
    bundle['hero'] = hero
    save('data.json', bundle)
    save('source-members.json', combat.members)
    save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
    report.update(passed=True, functions=combat.functions, resources=len(bundle['resources']), voices=len(bundle['voiceFiles']), dataSha256=sha((OUT / 'data.json').read_bytes()))
finally:
    save('source.json', report)
print(json.dumps(report))
