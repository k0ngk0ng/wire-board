import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/bloodseeker'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Bloodseeker objects, exact FR4/FN4/FW4/F94 source and original resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    import archive
    from combat_data import CombatData
    from hero_data import build_hero
    from bloodseeker_data import build_bloodseeker

    class CachedArchive(archive.Archive):
        def __init__(self, path, root=None):
            self.shared_cache = Path(root) / '.local/dota/cache/mpq'
            super().__init__(path, out / 'cache-root')

        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            cached = self.shared_cache / (prefix + '.bin')
            receipt = self.shared_cache / (prefix + '.json')
            if cached.is_file() and receipt.is_file():
                data = cached.read_bytes()
                record = json.loads(receipt.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    archive.Archive = CachedArchive
    combat = CombatData(archive.AssetStore(root))
    data = build_bloodseeker(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    catalog = json.loads((root / '.local/dota/research/hero-catalog.json').read_text())
    assert len(catalog['heroes']) == 112
    assert data['heroSpec'] == {'key': 'bloodseeker', 'id': 'Hvsh', 'abilities': ['A311', 'A2X9', 'A0I8', 'A0LH'], 'tavern': 'n005', 'button': [0, 0]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['name'] == 'Bloodseeker' and hero['properNames'] == ['Strygwyr']
    assert hero['model'] == r'units\orc\shaman\shaman.mdx' and hero['portrait'] == r'units\orc\shaman\shaman_portrait.mdx'
    assert hero['modelScale'] == '1.25' and hero['vertexColor'] == [250, 150, 150]
    assert hero['attributesLevel1'] == {'STR': 23, 'AGI': 24, 'INT': 18} and hero['attributeGainHundredths'] == {'STR': 200, 'AGI': 300, 'INT': 170}
    assert hero['moveSpeed'] == 290 and hero['range'] == 128 and hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 430 and hero['castPointMs'] == 400
    assert hero['weaponType'] == 'normal' and hero['attackProjectileSpeed'] == 0 and data['appearance']['nativeProfile']['Missilespeed'] == '0'
    report['cases'].append('catalog112-hvsh-strygwyr-source-shaman-body-tint-portrait-melee-and-ui-skill-order')
    rage, rite, thirst, rupture = [data['abilities'][ident] for ident in data['heroSpec']['abilities']]
    assert [level['cooldownMs'] for level in rage['levels']] == [12000, 10000, 8000, 6000] and [level['durationMs'] for level in rage['levels']] == [9000, 10000, 11000, 12000]
    assert all(level['castRange'] == 800 for level in rage['levels']) and rage['costFieldsPresent'] == [False] * 4
    assert rage['amplificationBaseBasisPoints'] == 2000 and rage['amplificationPerRankBasisPoints'] == 500 and rage['deathHealBasisPoints'] == 2500
    assert rage['nativeDamageProfile'] == {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}
    assert rage['watcherRadius'] == 99999 and rage['excludedMarker'] == 'A04R' and rage['disableHelpKey'] == 139
    assert [art['attachment'] for art in rage['effects']] == ['hand,right', 'hand,left'] and rage['effects'][0]['model'].endswith('headhunterweaponsleft.mdx')
    for art in [*rage['effects'], thirst['buff']]:
        assert {name: value['durationMs'] for name, value in art['nativeSequences'].items()} == {'birth': 333, 'stand - 2': 500, 'death': 166}
    report['cases'].append('bloodrage-live-rank-settled-event-additional-damage-cast-snapshot-and-actual-killer-healing-contract')
    assert [level['damageHundredths'] for level in rite['levels']] == [12000, 16000, 20000, 24000] and [level['cooldownMs'] for level in rite['levels']] == [29000, 26000, 23000, 20000]
    assert all(level['mana'] == 100 and level['castRange'] == 1500 for level in rite['levels']) and rite['delayUs'] == 3000000 and rite['damageRadius'] == 625 and rite['fogRadius'] == 600
    assert rite['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_FIRE' and rite['silence']['ability'] == 'A30A' and rite['silence']['radius'] == 600
    assert rite['silence']['buff']['id'] == 'B08O' and [level['durationMs'] for level in rite['silence']['levels']] == [3000, 4000, 5000, 6000]
    assert rite['silence']['disableFlags'] == 8 and rite['castEffect']['model'] == r'war3mapimported\bloodrite.mdx' and len(rite['impactOffsets']) == 7
    assert {name: value['durationMs'] for name, value in rite['silence']['buff']['nativeSequences'].items()} == {'birth': 334, 'stand': 333, 'death': 333}
    assert data['explicitSounds']['bloodseekerRiteCast']['paths'] == [r'buildings\orc\taurentotem\taurentotemwhat1.wav']
    assert data['explicitSounds']['bloodseekerRiteImpact']['paths'] == [r'abilities\weapons\gargoylemissile\gargoylemissilelaunch3.wav']
    assert 'call SetSoundPosition(I11,x,y,0)' in combat.function('IO1')
    assert 'call SetSoundVolume(I11,127)' in combat.function('IO1')
    assert 'call IO1(IG,x,y)' in combat.function('FS4') and 'call IO1(OG,x,y)' in combat.function('FN4')
    report['cases'].append('rite-source-live-rank3second-delay625damage600silence-native-ansi3to6seconds-and-original-art-sounds')
    assert thirst['kind'] == 'passive' and thirst['nativeFields']['code'] == 'AEev' and thirst['evasionFieldsPresent'] == [False] * 4
    assert thirst['periodUs'] == 250000 and thirst['visionPeriodUs'] == 40000 and thirst['movementPeriodUs'] == 5000 and thirst['radius'] == 25025
    assert thirst['maximumStacks'] == 20 and thirst['damagePerStackHundredths'] == 500 and thirst['visionEntryBasisPoints'] == 3000 and thirst['invisibleExitBasisPoints'] == 1500
    assert len(thirst['auraAbilities']) == 20 and thirst['auraAbilities'][15]['id'] == thirst['auraAbilities'][16]['id'] == 'A2UL'
    assert [entry['moveBasisPoints'] for entry in thirst['auraAbilities']] == [500, 1000, 1500, 2000, 2500, 1500, 3000, 4500, 6000, 7500, 2500, 5000, 7500, 10000, 12500, 3500, 3500, 10500, 14000, 17500]
    assert [entry['damageHundredths'] for entry in thirst['damageAbilities']] == [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600]
    assert thirst['viewer']['id'] == 'o02B' and thirst['viewer']['sight'] == {'day': 100, 'night': 100} and thirst['viewer']['movementType'] == 'fly'
    assert thirst['detection']['ability'] == 'A2VW' and thirst['detection']['buff'] == 'Bdet' and thirst['nativeIntegerKey'] == 814 and thirst['speedGateAbility'] == 'A214'
    report['cases'].append('thirst-source-all-enemy-missing-health-rational-stacks-binary-damage-irregular20auras-duplicate16and17-native-viewers-and-detection')
    assert [level['mana'] for level in rupture['levels']] == [150, 200, 250] and all(level['cooldownMs'] == 60000 and level['castRange'] == 1000 and level['castTimeMs'] == 200 for level in rupture['levels'])
    assert rupture['periodUs'] == 250000 and rupture['distanceCoefficientBasisPointsPerRank'] == 2000 and rupture['teleportThreshold'] == 1300 and rupture['expireAfterOldCounter'] == 48
    assert rupture['magicImmuneTargetsAllowed'] is True and rupture['nativeTargetRules']['MagicImmunesResistUltimates'] == '0'
    assert rupture['markerAbility'] == 'A0IH' and rupture['buff']['id'] == 'B08L' and rupture['graveKey'] == 2485 and rupture['graveMinimumLifeHundredths'] == 200
    assert rupture['lifeLossMinimumHundredths'] == 100 and rupture['executeBelowHundredths'] == 200 and rupture['executeRemoveAbilities'] == ['Aetl']
    assert rupture['executeDamageProfile'] == {'attackType': 'ATTACK_TYPE_MELEE', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': False, 'damage': 100000000}
    assert len(rupture['excludedScriptUnitTypes']) == 21 and rupture['initialDamageApplied'] is False and rupture['scriptProjectileLaunched'] is False
    report['cases'].append('rupture-captured-rank-no-initial-or-projectile-quarter-second-direct-life-loss-grave-teleport-and50thtick-expiry')
    for definition in data['abilities'].values():
        assert definition['pendingNativeChecks'] and definition['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero, 'archiveEvidence': {archive.path.name: archive.evidence for archive in combat.store.archives}})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
