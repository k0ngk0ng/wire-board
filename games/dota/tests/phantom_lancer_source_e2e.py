from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/phantom-lancer'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    import archive
    from combat_data import CombatData
    from hero_data import build_hero
    from phantom_lancer_data import build_phantom_lancer

    class HeroArchive(archive.Archive):
        def __init__(self, path, root=None):
            self.shared = Path(root) / '.local/dota/cache/mpq'
            super().__init__(path, OUT / 'cache-root')

        def read_range(self, offset, length):
            key = f'{self.sha256}-{offset}-{length}'
            saved = self.shared / (key + '.bin')
            receipt = self.shared / (key + '.json')
            if saved.is_file() and receipt.is_file():
                content = saved.read_bytes()
                metadata = json.loads(receipt.read_bytes())
                if len(content) == length and hashlib.sha256(content).hexdigest() == metadata['sha256']:
                    self.evidence[key] = metadata['evidence_id']
                    return content
            return super().read_range(offset, length)

    archive.Archive = HeroArchive
    combat = CombatData(archive.AssetStore(ROOT))
    map_file = combat.store.archives[0]
    assert map_file.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    data = build_phantom_lancer(combat)
    spec = data['heroSpec']
    assert spec == {'id':'Ogrh','key':'phantomLancer','tavern':'n01N','button':[3,1],'abilities':['A10D','A30C','A0YK','A0DB']}
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Azwraith'] and hero['name'] == 'Phantom Lancer'
    assert hero['model'] == r'units\orc\hellscream\hellscream.mdx' and hero['portrait'].endswith('hellscream_portrait.mdx')
    assert hero['attributesLevel1'] == {'STR':21,'AGI':29,'INT':21}
    assert hero['attributeGainHundredths'] == {'STR':170,'AGI':300,'INT':200}
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 500
    assert hero['castPointMs'] == 10 and hero['range'] == 128 and hero['moveSpeed'] == 290 and hero['collision'] == 8
    assert hero['attackMin'] == 51 and hero['attackMax'] == 73 and hero['attackProjectileSpeed'] == 0
    abilities = [data['abilities'][ident] for ident in spec['abilities']]
    assert [v['button'] for v in abilities] == [[0,2],[1,2],[2,2],[3,2]]
    assert [v['hotkey'] for v in abilities] == list('TDRX')
    assert [v['target'] for v in abilities] == ['unit','point','passive','passive']
    assert [v['minHeroLevel'] for v in abilities] == [1,1,1,6]
    assert [v['levelSkip'] for v in abilities] == [2,2,2,5]
    assert [len(v['levels']) for v in abilities] == [4,4,4,3]
    report['cases'].append('Azwraith Ogrh, Sentinel agility tavern and native skill order')
    lance, doppel, rush, juxtapose = abilities
    assert lance['periodUs'] == 35000 and lance['speed'] == 1000 and lance['stepFixed'] == 35*256
    assert lance['radius'] == 700 and lance['projectile'] == 'h06L' and lance['proxy'] == 'e00E'
    projectile = data['summonedUnits']['h06L']
    assert projectile['model'] == r'war3mapimported\gaussgun.mdx' and projectile['defaultFlyHeightFixed'] == 65*256
    assert lance['dodgeKey'] == 4422 and lance['dodgeDurationMs'] == 200
    assert lance['cripple'] == 'A10C' and lance['slow']['id'] == 'B03C'
    assert lance['impact']['model'].endswith('illidanmissile.mdx') and lance['impact']['sequence'] == 'death'
    assert lance['slow']['model'].endswith('banishtarget.mdx') and lance['slow']['sequence'] == 'stand'
    loop = data['explicitSounds'][lance['soundKey']]
    assert loop['source']['looping'] and loop['source']['label'] == 'BanishLoop'
    assert all(rank['castTimeMs'] == 290 and rank['castRange'] == 750 and rank['cooldownMs'] == 7000 for rank in lance['levels'])
    assert [rank['mana'] for rank in lance['levels']] == [125,130,135,140]
    assert [rank['damageHundredths'] for rank in lance['levels']] == [10000,15000,20000,25000]
    assert [rank['slowMs'] for rank in lance['levels']] == [3250]*4
    for field in ['attackSlowBasisPoints','moveSlowBasisPoints']:
        assert [rank[field] for rank in lance['levels']] == [1000,2000,3000,4000]
    images = [rank['image'] for rank in lance['levels']]
    assert [item['id'] for item in images] == ['A10H','A10G','A10I','A10F']
    assert [item['durationMs'] for item in images] == [2000,4000,6000,8000]
    assert all(item['outgoing'] == 2000 and item['incoming'] == 40000 and item['buff'] == 'B098' for item in images)
    report['cases'].append('LF3 cast and effect phases, L83 dart, L53 BanishLoop and L33 original images')
    assert doppel['radius'] == 925 and doppel['treeExtent'] == 225 and doppel['visionMs'] == 1000
    assert doppel['hideDelayMs'] == 10 and doppel['hiddenMs'] == 1000
    assert doppel['firstOffset'] == 250 and doppel['spread'] == 500 and doppel['offset'] == 250
    assert doppel['disappear']['model'] == r'war3mapimported\dg_disappear.mdx'
    assert doppel['reappear']['model'] == r'war3mapimported\dg_reappear.mdx'
    assert all(rank['mana'] == 50 and rank['castRange'] == 600 and rank['aoe'] == 325 for rank in doppel['levels'])
    assert [rank['cooldownMs'] for rank in doppel['levels']] == [25000,20000,15000,10000]
    assert [(item['id'],item['outgoing'],item['incoming'],item['durationMs']) for item in doppel['images']] == [('A30E',2000,50000,8000),('A30D',0,10000,8000)]
    assert not doppel['images'][1]['nativeOutgoingPresent']
    report['cases'].append('M33 original groups, M23 hide, M13 and LU3 shuffle and opposing images')
    assert rush['orderIds'] == [851971,851983] and rush['periodUs'] == 20000
    assert rush['minimum'] == 300 and rush['stopDistance'] == 175 and rush['maximumSteps'] == 250
    assert rush['speed'] == 800 and rush['stepFixed'] == 16*256
    assert rush['targetKey'] == 831 and rush['timeKey'] == 832
    assert [rank['maximum'] for rank in rush['levels']] == [600,700,800,900]
    assert [rank['triggerCooldownMs'] for rank in rush['levels']] == [16000,12000,8000,4000]
    assert rush['mapBounds'] == [-7502,-7886,7502,7374]
    report['cases'].append('LP3 enemy orders, LM3 strict time and distance, LK3 20 ms forced phase')
    assert juxtapose['buff'] == 'B03B' and juxtapose['blockedBy'] == 'BNdo'
    assert juxtapose['imageChance'] == 8 and juxtapose['orderId'] == 852274
    assert [rank['heroChance'] for rank in juxtapose['levels']] == [40,45,50]
    assert [rank['cap'] for rank in juxtapose['levels']] == [6,8,10]
    assert juxtapose['heroImage']['id'] == 'A0DD' and juxtapose['heroImage']['durationMs'] == 8000
    assert juxtapose['childImage']['id'] == 'A30B' and juxtapose['childImage']['durationMs'] == 4000
    assert all(item['outgoing'] == 1600 and item['incoming'] == 40000 for item in [juxtapose['heroImage'],juxtapose['childImage']])
    assert juxtapose['spawn']['model'].endswith('aiiltarget.mdx')
    assert juxtapose['death']['model'].endswith('mirrorimagedeathcaster.mdx')
    report['cases'].append('LH3 inclusive draws, original limits and parent and child AIil levels')
    assert {'YG1','YH1','YZ1','YV1','L33','L43','L53','L83','L93','LF3','LH3','LK3','LM3','LU3','M13','M23','M33','M43','UPI'} <= set(combat.functions)
    assert all(not item['nativeRuntimeObserved'] and item['pendingNativeChecks'] for item in abilities)
    report.update({'passed': True, 'map': map_file.path.name, 'mapSha256': map_file.sha256, 'hero': hero, 'functions': combat.functions, 'resources': data['resources'], 'archiveEvidence': {item.path.name:item.evidence for item in combat.store.archives}})
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'functions': len(report['functions']), 'resources': len(report['resources'])}))
