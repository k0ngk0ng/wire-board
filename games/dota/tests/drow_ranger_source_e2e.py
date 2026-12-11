import hashlib
import json
import os
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/drow-ranger'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Drow Ranger objects, Gust/Trueshot/Marksmanship JASS and original resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import Archive, AssetStore
    from combat_data import CombatData, build_data
    from hero_data import build_hero
    from drow_ranger_data import build_drow_ranger
    for folder in [out / 'tmp', out / 'cache', out / 'archive-workspace']:
        folder.mkdir(parents=True, exist_ok=True)
    os.environ['TMPDIR'] = str(out / 'tmp')
    os.environ['XDG_CACHE_HOME'] = str(out / 'cache')

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached = shared / (prefix + '.bin')
            record_path = shared / (prefix + '.json')
            if cached.is_file() and record_path.is_file():
                data = cached.read_bytes()
                record = json.loads(record_path.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    data = build_drow_ranger(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'drowRanger', 'id': 'Nbrn', 'abilities': ['A026', 'A2WF', 'A2O2', 'A0VC'], 'tavern': 'n007', 'button': [0, 0]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properNames'] == ['Traxex'] and hero['primary'] == 'AGI'
    assert hero['attributesLevel1'] == {'STR': 17, 'AGI': 26, 'INT': 15}
    assert hero['attributeGainHundredths'] == {'STR': 190, 'AGI': 190, 'INT': 140}
    assert hero['attributeAbility']['id'] == 'Aamk'
    assert hero['range'] == 625 and hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 700 and hero['castPointMs'] == 400
    assert hero['attackProjectileSpeed'] == 1250 and hero['weaponVisual']['arcBasisPoints'] == 500
    assert hero['model'] == r'units\creeps\bansheeranger\bansheeranger.mdx'
    report['cases'].append('original-nbrn-traxex-attributes-weapon-aamk-and-distinct-a0vc')
    skills = data['abilities']
    assert [skills[i]['target'] for i in data['heroSpec']['abilities']] == ['unit', 'point', 'none', 'passive']
    frost = skills['A026']
    assert frost['nativeFields']['code'] == 'AHca' and frost['attackModifier']
    assert [rank['moveSlowBasisPoints'] for rank in frost['levels']] == [1500, 3000, 4500, 6000]
    assert all(rank['mana'] == 12 and rank['castRange'] == 625 and rank['cooldownMs'] == 0 and rank['durationMs'] == 1500 and rank['unitDurationMs'] == 7000 and rank['attackSlowBasisPoints'] == 0 and rank['bonusDamage'] == 0 for rank in frost['levels'])
    assert frost['projectile']['model'] == r'abilities\spells\other\frostarrows\nagacoldarrowmissile.mdx'
    assert frost['projectile']['speed'] == 1500 and frost['projectile']['arcBasisPoints'] == 1500
    assert frost['buffIds'] == ['BHca', 'Bcsd'] and not frost['autocast']['defaultEnabled']
    assert frost['order'] == 'coldarrowstarg' and frost['autocast']['onOrder'] == 'coldarrows' and frost['autocast']['offOrder'] == 'uncoldarrows'
    engine = (root / '.local/dota/source/Game.dll').read_bytes()
    assert hashlib.sha256(engine).hexdigest() == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    assert engine[0x22adaf:0x22adb9] == b'\x68' + struct.pack('<I', 0x6f92acc0) + b'\x68' + struct.pack('<I', 852243)
    assert engine[0x22adc0:0x22adca] == b'\x68' + struct.pack('<I', 0x6f92acb4) + b'\x68' + struct.pack('<I', 852244)
    assert engine[0x22add1:0x22addb] == b'\x68' + struct.pack('<I', 0x6f92aca4) + b'\x68' + struct.pack('<I', 852245)
    assert frost['autocast']['onOrderId'] == 852244 and frost['autocast']['offOrderId'] == 852245
    assert frost['nativeStackFlags'] == [7, 7, 7, 7]
    report['cases'].append('native-ahca-four-rank12mana-movement-only-slow-original-projectile-and-autocast')
    gust = skills['A2WF']
    assert all(rank['mana'] == 90 and rank['cooldownMs'] == 13000 and rank['castRange'] == 900 for rank in gust['levels'])
    assert [rank['silenceMs'] for rank in gust['levels']] == [3000, 4000, 5000, 6000]
    assert [rank['pushDurationMs'] for rank in gust['levels']] == [600, 700, 800, 900]
    assert gust['periodMs'] == 20 and gust['stepWorld'] == 40 and gust['distanceWorld'] == 900 and gust['snapDistanceWorld'] == 100 and gust['radius'] == 275
    assert gust['maximumEvaluations'] == 35 and gust['finalDuplicateEnumeration']
    assert gust['projectile']['id'] == 'n0NI' and gust['projectile']['height'] == 100 and gust['projectile']['deathMs'] == 100
    assert gust['projectile']['model'] == r'war3mapimported\gust.mdx'
    assert gust['projectile']['nativeAbilityIds'] == ['A04R', 'Aloc']
    assert gust['push']['maximumDistanceWorld'] == 350 and gust['push']['minimumDistanceWorld'] == 1 and gust['push']['currentRankEachTick']
    assert gust['push']['directionOrigin'] == 'wave-at-impact' and gust['push']['distanceOrigin'] == 'captured-caster-position'
    assert gust['push']['treeRadius'] == 100 and gust['silence']['ability'] == 'A2WG' and gust['silence']['buff']['id'] == 'B07V'
    assert gust['silence']['nativeFields']['DataA1'] == '8' and gust['silence']['proxyOwner'] == 'victim'
    assert gust['clip']['margin'] == 50 and gust['blockedHashtableFlag'] == 4252 and gust['excludedMarker'] == 'A04R'
    report['cases'].append('source-de6-dd6-dc6-db6-da6-d96-wave-knockback-current-rank-clipping-trees-and-native-silence')
    aura = skills['A2O2']
    assert [rank['agilityDamageBasisPoints'] for rank in aura['levels']] == [1800, 2400, 3000, 3600]
    assert all(rank['mana'] == 0 and rank['cooldownMs'] == 120000 for rank in aura['levels'])
    assert aura['periodMs'] == 100 and aura['activeDurationMs'] == 30000 and aura['strictExpiration'] and aura['roundingQuantum'] == 2
    assert aura['heroAura']['id'] == 'A2NY' and aura['activeAura']['id'] == 'A2O3'
    assert aura['damageLevels'] == list(range(2, 94, 2)) and aura['heroAura']['nativeFields']['DataC1'] == '1' and aura['heroAura']['nativeFields']['DataD1'] == '1'
    assert aura['proxy']['id'] == 'e01V' and aura['realFirstLearnOnly'] and aura['buff']['id'] == 'BEar'
    report['cases'].append('source-d76-d46-global-flat-native-aear-agility-two-damage-quantization-active30seconds-strict-poll')
    marks = skills['A0VC']
    assert marks['nativeFields']['code'] == 'Aamk' and marks['kind'] == 'passive' and marks['periodMs'] == 100
    assert marks['radius'] == 425 and marks['minHeroLevel'] == 6 and marks['levelSkip'] == 5
    assert marks['bonusAbility'] == 'A2NX' and [rank['agilityBonus'] for rank in marks['levels']] == [40, 60, 80]
    assert marks['learnRegistration'] == 'rank-one-including-illusions' and marks['checksHiddenEnemies'] and not marks['checksOwnerAlive']
    assert marks['scepter'] == {'supported': False, 'source': 'EF1', 'hero': 'Nbrn'}
    report['cases'].append('source-d26-do6-do1-425-hidden-enemy-hero-poll-original40-60-80-agility-without-scepter')
    for name in ['DE6', 'DD6', 'DC6', 'DB6', 'DA6', 'D96', 'DF6', 'CA1', 'RKI', 'CI1', 'PTI', 'PUI', 'UPI', 'N1I', 'URI', 'RJI', 'D76', 'D46', 'D86', 'D26', 'DO6', 'D36', 'DO1', 'IC1', 'EF1', 'IA1']:
        assert name in combat.functions
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and not ability['nativeRuntimeObserved']
    for path in data['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-members.json').write_text(json.dumps({'functions': combat.functions, 'members': combat.members}, indent=2) + '\n')
    if '--candidate' in sys.argv:
        candidate = out / 'candidate'
        candidate.mkdir(parents=True, exist_ok=True)
        complete = build_data(LocalStore())
        assert 'drowRanger' in complete['heroes'], 'Root must register Drow Ranger before preparing the complete candidate'
        payload = json.dumps(complete, indent=2) + '\n'
        (candidate / 'combat.json').write_text(payload)
        report['candidate'] = {'heroes': len(complete['heroes']), 'abilities': len(complete['abilities']), 'resources': len(complete['resources']), 'sha256': hashlib.sha256(payload.encode()).hexdigest()}
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
