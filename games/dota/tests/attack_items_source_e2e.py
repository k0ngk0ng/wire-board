import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/attack-items'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d attack equipment, switching, damage, trigger filters and native asset closure', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from economy_data import EconomyData
    from attack_items import build_attack_items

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
    economy = EconomyData(combat)
    economy.registration()
    catalog = economy.catalog
    resources = set(combat.resources)
    actions = build_attack_items(combat, catalog)
    assert set(actions) == {'I0A5', 'I0K7', 'I0A8', 'I0KP', 'I0BE', 'I0AI', 'I08Y', 'I0AB', 'I00M', 'I00Q'}
    for ident, active in actions.items():
        item = catalog[ident]
        assert item['usable'] and active['abilityId'] in item['abilities']
        assert active['target'] == ('ally' if ident == 'I0BE' else 'self')
        assert active['type'] and active['managesVisuals'] and isinstance(active['effects'], list)
        for field in ['cooldownMs', 'manaCostHundredths', 'castRange']:
            assert type(active[field]) is int and active[field] >= 0
        assert all(path in combat.resources and path.endswith('.mdx') for path in active['effects'])
        assert all(name in combat.functions for name in active['sourceFunctions'])
        item['active'] = active
    assert not catalog['I0QJ']['usable'] and not catalog['I0RH']['usable']
    assert all(not catalog[ident]['usable'] for ident in ['I00N', 'I00R'])
    report['cases'].append('Ten original usable items with aliases, native abilities, valid targets and no cheat or courier toggles')
    for first, second, ability, delay in [('I0A5', 'I0K7', 'A1FO', 3000), ('I0A8', 'I0KP', 'A1IO', 3000)]:
        assert actions[first]['transformTo'] == second and actions[second]['transformTo'] == first
        assert all(actions[ident]['cooldownMs'] == delay and actions[ident]['abilityId'] == ability for ident in (first, second))
    for ident in ['I0A5', 'I0K7']:
        bash = actions[ident]['bash']
        assert bash['abilityId'] == 'A061' and bash['chanceBasisPoints'] == 3500 and bash['damageHundredths'] == 10000
        assert bash['durationMs'] == bash['heroDurationMs'] == 10 and bash['buff'] == 'BPSE'
        assert actions[ident]['trueStrike'] == (ident == 'I0A5')
    report['cases'].append('NVO toggles only the A1BY True Strike mode, both retain A061 mini-bash')
    burn = actions['I0A8']
    assert burn['radius'] == 725 and burn['periodMs'] == 1000 and burn['lockMs'] == 990
    assert burn['damageHundredths'] == 5000 and burn['effectMs'] == 900 and burn['marker'] == 'A04R'
    assert burn['damageProfile'] == {'origin': 'script', 'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE'}
    assert len(burn['allowedAncients']) == 8 and burn['effects'] == [r'abilities\spells\items\healingsalve\healingsalvetarget.mdx']
    report['cases'].append('NWO V9O V8O V7O V6O and CA1 govern real burn timing, not unused A04I')
    charge = actions['I0BE']
    assert charge['castRange'] == 600 and charge['cooldownMs'] == 35000 and charge['manaCostHundredths'] == 5000
    assert charge['durationMs'] == 15000 and charge['lockMs'] == 1000 and charge['chanceBasisPoints'] == 2000
    assert charge['thresholdHundredths'] == 500 and charge['radius'] == 925 and charge['attackerRange'] == 900
    assert charge['targets'] == 5 and charge['damageHundredths'] == 20000 and charge['damageAbilityId'] == 'A0K6'
    chain = charge['chain']
    assert chain['abilityId'] == 'A0JK' and chain['orb'] == 'A0JH' and chain['chanceBasisPoints'] == 2500
    assert chain['damageHundredths'] == 15000 and chain['radius'] == 900 and chain['targets'] == 8 and chain['speed'] == 1500
    assert set(charge['lightning']) == {'CLPB', 'CLSB', 'FORK'} and all(row['texture'] in combat.resources for row in charge['lightning'].values())
    report['cases'].append('J5O J4O J3O J2O J1O JOO and native fork and chain links')
    flutter = actions['I0AI']
    assert flutter['abilityId'] == 'A31F' and flutter['transformTo'] == 'I0RH'
    assert flutter['durationMs'] == 8000 and flutter['cooldownMs'] == 35000 and flutter['moveBasisPoints'] == 2000 and flutter['buff'] == 'B0HL'
    report['cases'].append('MDO MCO MBO and A30Y book return normally or on death')
    mask = actions['I08Y']
    assert mask['abilityId'] == 'AIxk' and mask['manaCostHundredths'] == 2500 and mask['cooldownMs'] == 25000 and mask['durationMs'] == 12000
    assert mask['attackBasisPoints'] == 10000 and mask['moveBasisPoints'] == mask['extraDamageBasisPoints'] == 3000
    assert mask['buff'] == 'B07S' and [art['attachment'] for art in mask['attachments']] == ['weapon,left', 'weapon,right']
    assert len(mask['effects']) == 3
    sound = mask['explicitSounds'][mask['soundKey']]
    assert sound['source']['label'] == 'BerserkerRage' and sound['source']['is3d'] and not sound['source']['looping']
    assert sound['paths'] and all(combat.read(path).startswith(b'RIFF') for path in sound['paths'])
    report['cases'].append('Berserk native movement, attack speed, damage amplification and both weapon effects')
    rage = actions['I0AB']
    assert rage['abilityId'] == 'A1FP' and rage['durationMs'] == 3500 and rage['cooldownMs'] == 35000 and rage['lifeStealBasisPoints'] == 20000
    assert rage['lifeStealAbility'] == 'A1CN' and catalog['I0AB']['effects']['damage'] == 20
    assert rage['effects'] == [r'abilities\spells\items\vampiricpotion\vamppotioncaster.mdx']
    report['cases'].append('YDO A1CN override with ZQO passive A1BW damage')
    armlet = actions['I00M']
    assert armlet['transformTo'] == 'I00Q' and actions['I00Q']['transformTo'] == 'I00M'
    assert armlet['cooldownMs'] == actions['I00Q']['cooldownMs'] == 0
    assert armlet['periodMs'] == 100 and armlet['drainHundredths'] == 400 and armlet['lifeFloorHundredths'] == 100
    assert armlet['strength'] == 25 and armlet['rampUs'] == 700000 and armlet['pauseKey'] == 4310
    assert armlet['strengthBits'] == {'A2VP': 1, 'A2VQ': 2, 'A2VR': 4, 'A2VS': 8, 'A2VT': 16}
    assert catalog['I00M']['effects']['attackSpeedBasisPoints'] == 2500 and catalog['I00Q']['effects']['attackSpeedBasisPoints'] == 1500
    assert all(catalog[ident]['effects']['hpRegenHundredths'] == 700 for ident in ['I00M', 'I00Q'])
    assert armlet['effects'] == [r'abilities\spells\items\orbdarkness\orbdarkness.mdx']
    assert {'F3O', 'EUO'} <= set(armlet['sourceFunctions'])
    assert economy.recipes()[68]['result'] == 'I00R'
    report['cases'].append('NJO ZQO V4O V3O V2O V1O VIO exact immediate drain, INFEST guard and binary strength ramp')
    pending = (combat.resources - resources) | {path for value in actions.values() for path in value['effects']}
    members = {}
    while pending:
        path = pending.pop()
        data = combat.read(path)
        members[path] = combat.members[path]
        if path.endswith('.mdx'):
            for dependency in model_dependencies(data):
                name = normalize(dependency)
                assert combat.store.contains(name), name
                if name not in members:
                    pending.add(name)
    assert members
    report['cases'].append('Original MPQ model closure including all effect dependencies')
    report.update(passed=True, resources=members, functions=combat.functions)
    (out / 'data.json').write_text(json.dumps({ident: catalog[ident] for ident in sorted(actions)}, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
