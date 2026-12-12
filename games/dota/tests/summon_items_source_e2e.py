import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/summon-items'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}


def archive_store():
    from archive import Archive, AssetStore
    private_cache = out / '.local/dota/cache/mpq'
    private_cache.mkdir(parents=True, exist_ok=True)
    cache = root / '.local/dota/cache/mpq'

    class Reader(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            data, proof = cache / (prefix + '.bin'), cache / (prefix + '.json')
            if data.is_file() and proof.is_file():
                body, identity = data.read_bytes(), json.loads(proof.read_bytes())
                if len(body) == length and hashlib.sha256(body).hexdigest() == identity['sha256']:
                    self.evidence[prefix] = identity['evidence_id']
                    return body
            return super().read_range(offset, length)

    supplied = root / '.local/dota/provided/DotA v6.83d.w3x'
    if not supplied.is_file():
        supplied = root / '.local/dota/research/DotA v6.83d.w3x'
    source = root / '.local/dota/source'
    store = AssetStore.__new__(AssetStore)
    store.archives = [Reader(path, out) for path in [supplied, *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])] if path.is_file()]
    store.sources = {}
    store.root = root
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    return store


try:
    from combat_data import CombatData
    from summon_items import build_summon_items
    combat = CombatData(archive_store())
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    catalog = json.loads((root / '.local/dota/assets/combat.json').read_bytes())['itemCatalog']
    actives = build_summon_items(combat, catalog)
    assert set(actives) == {'I06D', 'I08T', 'I09T', 'I09X', 'I09Y', 'I05J', 'I01D'}
    for key, active in actives.items():
        assert active['abilityId'] == catalog[key]['abilities'][0]
        assert all(isinstance(active[field], int) and active[field] >= 0 for field in ['cooldownMs', 'castRange', 'manaCostHundredths'])
        assert isinstance(active['effects'], list)
        assert active['target'] in ['unit', 'self']
        assert not active['nativeRuntimeObserved']
        assert active['pendingNativeChecks']
    report['cases'].append('seven-original-item-actions-shared-slot-contract-and-source-mapping')
    midas = actives['I06D']
    assert midas['type'] == 'midas' and midas['abilityId'] == 'A28Y' and midas['target'] == 'unit'
    assert midas['gold'] == 190 and midas['experienceBasisPoints'] == 25000 and midas['cooldownMs'] == 100000 and midas['castRange'] == 600 and midas['manaCostHundredths'] == 0
    assert midas['marker'] == 'B0ES' and midas['projectile']['speed'] == 700 and midas['projectile']['arcBasisPoints'] == 4000
    assert midas['projectile']['model'] == r'abilities\spells\other\transmute\goldbottlemissile.mdx'
    assert midas['art']['model'] == r'abilities\spells\other\transmute\pileofgold.mdx'
    assert midas['floatingText']['colorRgba'] == [255, 220, 0, 255] and midas['floatingText']['lifetimeMs'] == 3000
    assert midas['experienceByLevel'][:6] == [25, 41, 62, 88, 119, 155] and midas['experienceByLevel'][-1] == 1789
    report['cases'].append('A28Y-N6O-N5O-N4O-B0ES-SQI-OL1-projectile-gold-and-experience')
    helm = actives['I08T']
    assert helm['type'] == 'dominate' and helm['target'] == 'unit' and helm['castRange'] == 700
    assert helm['cooldownMs'] == 60000 and helm['manaCostHundredths'] == 7500
    assert helm['nativeAbilities'] == ['Aeth', 'ACrk', 'A2YD'] and helm['bonusLife'] == 500 and helm['markerKey'] == 4323
    assert set(helm['excludedTypes']) == set(midas['excludedTypes']) == {'n00H', 'n00G', 'n00K', 'n00J', 'n00A', 'n006'}
    assert helm['art']['model'] == r'abilities\spells\other\charm\charmtarget.mdx'
    report['cases'].append('A2V4-Y5O-YEO-YFO-QSI-owner-and-A2YD')
    for rank, item_id in enumerate(['I09T', 'I09X', 'I09Y'], start=1):
        book = actives[item_id]
        assert book['type'] == 'necronomicon' and book['rank'] == rank and book['target'] == 'self'
        assert book['manaCostHundredths'] == 5000 and book['cooldownMs'] == 95000
        assert book['lifeMs'] == 40000 and book['lifeBuff'] == 'BTLF' and book['sourceTypeKey'] == 784 and book['spawnOffsetDistance'] == 50
        assert book['archer'] == ['n00H', 'n00G', 'n00K'][rank - 1] and book['warrior'] == ['n00J', 'n00A', 'n006'][rank - 1]
        archer = book['summonedUnits'][book['archer']]
        warrior = book['summonedUnits'][book['warrior']]
        assert archer['hp'] == warrior['hp'] == 200 * (rank + 1)
        assert archer['attackMax'] == 40 * rank and warrior['attackMax'] == 25 * rank
        assert warrior['spellResistances'] == [{'ability': 'A0H2', 'damageTakenBasisPoints': 8000}]
        assert warrior['trueSightRadius'] == (1000 if rank == 3 else 0)
        assert book['feedback']['amount'] == rank * 25 and book['feedback']['factorBasisPoints'] == 6000
        assert book['aura']['radius'] == 900 and book['aura']['attackBasisPoints'] == book['aura']['moveBasisPoints'] == 300 * rank
        assert book['lastWill'] == [550, 675, 800][rank - 1]
        assert book['burn']['amount'] == 75 + rank * 50 and book['burn']['lightning']['type'] == 'MBUR'
        assert book['burn']['castPointMs'] == 500 and book['burn']['delayMs'] == 250
        burn = book['abilities'][book['burn']['ability']]
        assert burn['hotkey'] == 'R' and burn['target'] == 'unit' and burn['levels'][0]['castRange'] == 600 and burn['levels'][0]['cooldownMs'] == 20000
    report['cases'].append('Y7O-Y4O-ZNO-ZMO-six-Necronomicon-units-Mana-Burn-Feedback-Last-Will-and-True-Sight')
    ground, flying = actives['I05J'], actives['I01D']
    assert ground['type'] == flying['type'] == 'courier' and not ground['flying'] and flying['flying']
    assert ground['unitPools']['sentinel'] == ['n00I', 'n022', 'n021', 'n0KY', 'n0KZ', 'n0LE']
    assert ground['unitPools']['scourge'] == ['n023', 'n024', 'n025', 'n0L0', 'n0L1', 'n0M4']
    assert flying['unitPools'] == {'sentinel': ['e02R', 'e01H', 'e01H'], 'scourge': ['e02R', 'e01Z', 'e01Z']}
    assert ground['spawnOffsetDistance'] == 25 and flying['spawnOffsetDistance'] == 0
    assert ground['manaCostHundredths'] == flying['manaCostHundredths'] == 500
    assert ground['teamGold'] == 150 and flying['teamGold'] == 175 and ground['reviveMs'] == 140000 and flying['reviveMs'] == 180000
    assert ground['fountains'] == [[-7296, -7200], [6784, 6368]] and ground['home'] == [[-6864, -6784], [6400, 6096]]
    assert ground['secretShops'] == [[-4533, 1158], [3190, -35]]
    assert ground['invulnerableRadius'] == 800 and ground['checkMs'] == 500 and ground['upgradeItem'] == 'I08A'
    assert ground['upgradeStageMs'] == 50 and ground['flyHeight'] == 240
    assert flying['burstSpeed'] == 650 and flying['extraMeleeBasisPoints'] == 5000
    assert len(ground['summonedUnits']) == 15 and len(flying['summonedUnits']) == 6
    assert 'alternate' in flying['summonedUnits']['e01H']['animationProperties']
    for active in [ground, flying]:
        assert 'pendingMechanics' in active and not any('require match integration' in note for note in active['pendingMechanics'])
        assert len(active['commands']) == (5 if active['flying'] else 4)
        assert [active['abilities'][key]['hotkey'] for key in active['commands']] == list('EDGF' + ('R' if active['flying'] else ''))
        assert all(unit['attackMax'] == 0 and unit['movementType'] == ('fly' if active['flying'] else 'foot') for unit in active['summonedUnits'].values())
    report['cases'].append('W6O-W7O-COO-C1O-KSO-KTO-WMO-X2O-A29M-A2XL-BRO-HBO-and-M3O')
    assert all(combat.store.contains(path) and len(combat.read(path)) for path in combat.resources)
    report.update(passed=True, resources=sorted(combat.resources), functions=combat.functions, members=combat.members)
    (out / 'data.json').write_text(json.dumps(actives, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
