import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/troll-warlord'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d N016 raw objects, hero functions, Berserker Rage variants and original effect resources', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from troll_warlord_data import build_troll_warlord

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/provided/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = combat.read(r'scripts\war3map.j')
    assert hashlib.sha256(script).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['map'] = {'path': str(source.path.relative_to(root)), 'sha256': source.sha256, 'reaRangeEvidence': source.evidence}
    foreign = combat.resource(r'Units\Human\HeroPaladin\HeroPaladin.mdx')
    kit = build_troll_warlord(combat)
    hero, spells = kit['resolvedHero'], kit['abilities']
    assert hero['id'] == 'N016' and hero['key'] == 'trollWarlord' and hero['properName'] == "Jah'rakal"
    assert hero['tavern'] == 'n01N' and hero['button'] == [2, 2] and hero['abilities'] == ['A0BE', 'A21L', 'A0O0', 'A1EJ']
    assert hero['model'] == r'units\creeps\foresttrolltrapper\foresttrolltrapper.mdx' and hero['portrait'].endswith(r'\foresttrolltrapper_portrait.mdx')
    assert hero['primary'] == 'AGI' and hero['attackPointMs'] == 300 and hero['castPointMs'] == 1
    assert hero['range'] == 500 and hero['moveSpeed'] == 300 and hero['attackProjectileSpeed'] == 1200
    assert hero['baseAttackTimeMs'] == 1700 and hero['projectile'] == r'abilities\weapons\axe\axemissile.mdx'
    assert kit['registrationOrder'] == ['JU1', 'K01', 'KI1', 'K11', 'KO1']
    assert kit['appearance']['sequences']['stand - 3']['durationMs'] == 1334
    assert all(kit['explicitSounds']['trollWarlord' + key]['source']['label'].startswith('IceTroll') for key in ['Select', 'Move', 'Attack', 'Ready'])
    assert foreign not in kit['resources']
    assert [(a['command'], a['rankSlot'], a['cooldownSlot'], a['abilityId']) for a in hero['auxiliaryAbilities']] == [(5, 1, 5, 'A21M'), (6, 1, 6, 'A21N'), (7, 0, 7, 'A09E')]
    original = [spells[key] for key in hero['abilities']]
    assert [a['researchHotkey'] for a in original] == ['G', 'E', 'F', 'R']
    assert [a['nativeFields']['code'] for a in original] == ['Abrf', 'ANcl', 'AEev', 'AEfk']
    report['cases'].append('WF1 point 27, three hero forms, original voice, learning and active slots')
    rage, axes, fervor, trance = original
    ranged, melee, bash = [spells[key] for key in ['A21M', 'A21N', 'A09E']]
    assert rage['bash'] == 'A09E' and rage['removeBuff'] == 'B09Y' and rage['rangedIcon'].endswith(r'\btnarcaniteranged.blp')
    assert [a['form'] for a in rage['levels']] == ['N017', 'N017', 'N017', 'N02B']
    assert all(a['mana'] == a['cooldownMs'] == 0 for a in rage['levels'])
    for key, speed in [('N017', 320), ('N02B', 330)]:
        form = rage['forms'][key]
        assert form['range'] == 128 and form['attackProjectileSpeed'] == 0 and form['baseAttackTimeMs'] == 1550
        assert form['baseHp'] - hero['baseHp'] == 100 and form['armorBaseHundredths'] - hero['armorBaseHundredths'] == 300
        assert form['attackDice']['base'] - hero['attackDice']['base'] == 15 and form['moveSpeed'] == speed
        assert form['model'] == hero['model'] and 'A09E' in form['nativeAbilityIds']
    assert bash['nativeFields']['code'] == 'AHbh' and bash['target'] == 'passive' and bash['buff']['id'] == 'BPSE'
    assert bash['nativeProducer']['staticConsumerVerified'] and bash['nativeProducer']['channel'] == 3
    assert bash['nativeProducer']['packet'] == {'attackTypeIndex': 0, 'damageTypeIndex': 17, 'damageMask': 131072, 'nativeDamageFlags': 0}
    assert all(a['chanceBasisPoints'] == 1000 for a in bash['levels'])
    assert [a['nativeDamageHundredths'] for a in bash['levels']] == [2000, 3000, 4000, 5000]
    assert [a['heroStunMs'] for a in bash['levels']] == [800, 1200, 1600, 2000]
    report['cases'].append('IC4, IF4, Abrf, N017, N02B and original AHbh Bash')
    assert axes['hotkey'] == '' and ranged['hotkey'] == melee['hotkey'] == 'E'
    assert axes['periodUs'] == 50000 and axes['meleeFlag'] == 4416 and axes['rangedFlag'] == 4417
    assert axes['meleeTypes'] == ['N017', 'N02B'] and axes['rangedType'] == 'N016'
    assert ranged['target'] == 'point' and melee['target'] == 'none'
    assert ranged['button'] == melee['button'] == [1, 2]
    assert all(a['castTimeMs'] == 200 and a['castRange'] == 900 and a['mana'] == 50 for a in ranged['levels'])
    assert [a['cooldownMs'] for a in ranged['levels']] == [20000, 19000, 18000, 17000]
    assert ranged['count'] == 5 and ranged['firstMilliDegrees'] == -12500 and ranged['stepMilliDegrees'] == 6250
    assert ranged['step'] == 45 and ranged['lastEvaluation'] == 21 and ranged['axe'] == 'e02Z'
    assert ranged['debuff']['ability'] == 'A21P' and ranged['debuff']['buff']['id'] == 'B0ET'
    assert [a['debuffMs'] for a in ranged['levels']] == [3000, 3750, 4500, 5250]
    assert all(a['damageHundredths'] == 7500 and a['moveBasisPoints'] == 3000 for a in ranged['levels'])
    assert all(a['mana'] == 50 and a['cooldownMs'] == 12000 and a['missBasisPoints'] == 6000 for a in melee['levels'])
    assert melee['count'] == 2 and melee['step'] == 7 and melee['turnMilliDegrees'] == 20000 and melee['separationMilliDegrees'] == 180000
    assert melee['outwardEnd'] == 50 and melee['lastEvaluation'] == 101 and melee['axe'] == 'e02Y'
    assert melee['debuff']['ability'] == 'A21O' and melee['debuff']['buff']['id'] == 'B00C'
    assert [a['damageHundredths'] for a in melee['levels']] == [7500, 12500, 17500, 22500]
    assert [a['debuffMs'] for a in melee['levels']] == [4000, 5000, 6000, 7000]
    for mode in [ranged, melee]:
        assert mode['periodUs'] == 30000 and mode['radius'] == 125 and mode['margin'] == 50 and mode['proxy'] == 'e00E'
        assert mode['excludedMarker'] == 'A04R' and len(mode['allowedAncientTypes']) == 8
        assert mode['impact']['model'].endswith(r'\bloodelfspellthiefblood.mdx') and mode['impact']['attachment'] == 'overhead'
        model = kit['summonedUnits'][mode['axe']]
        assert model['model'] == r'abilities\weapons\rexxarmissile\rexxarmissile.mdx' and model['sight']['day'] == 500
        assert model['defaultFlyHeightFixed'] == (150 if mode is ranged else 120) * 256
    report['cases'].append('O14, OI4, IT4, IJ4, both original rotating units, debuffs and impact art')
    assert fervor['target'] == 'passive' and fervor['marker'] == 'A0NZ' and fervor['gateKey'] == 4271
    assert fervor['hotkey'] == '' and fervor['researchHotkey'] == 'F'
    assert fervor['gateUs'] == 400000 and fervor['maximum'] == 4
    assert fervor['speedBasisPoints'] == [0, 1600, 3200, 4800, 6400, 2200, 4400, 6600, 8800, 2800, 5600, 8400, 11200, 3400, 6800, 10200, 13600]
    report['cases'].append('IG4, IH4, Q6I and SCI same victim attack gate and 17-level speed table')
    assert trance['radius'] == 9999 and trance['durationUs'] == 7000000 and trance['book'] == 'A0XE'
    assert trance['art'] == 'A0XJ' and trance['buff']['id'] == 'B00B'
    assert [a['aura'] for a in trance['levels']] == ['A0XF', 'A0XG', 'A0XH']
    assert [a['speedBasisPoints'] for a in trance['levels']] == [6000, 12000, 18000]
    assert all(a['mana'] == 75 and a['cooldownMs'] == 30000 for a in trance['levels'])
    assert [a['attachment'] for a in trance['hands']] == ['hand left', 'hand right']
    assert all(a['model'].endswith(r'\phoenix_missile_mini.mdx') for a in trance['hands'])
    report['cases'].append('I94, CQ1, I84, AX1 and AW1 global trance spellbooks and hands')
    remaining = set(kit['resources'])
    members = {}
    while remaining:
        name = remaining.pop()
        content = combat.read(name)
        members[name] = combat.members[name]
        for dependency in model_dependencies(content):
            path = normalize(dependency)
            assert combat.store.contains(path), path
            if path not in members:
                remaining.add(path)
    assert members and set(kit['resources']) <= combat.resources and kit['pendingNativeChecks']
    assert kit['nativeRuntimeObserved'] is False
    report.update(passed=True, resources=members, functions=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['cases'].append('recursive-original-model-and-sound-resource-closure')
    (out / 'data.json').write_text(json.dumps(kit, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
