from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/techies'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    import archive
    from combat_data import CombatData
    from hero_data import build_hero
    from techies_data import build_techies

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
    data = build_techies(combat)
    spec = data['heroSpec']
    assert spec['id'] == 'H00K' and spec['key'] == 'techies' and spec['tavern'] == 'n0GJ' and spec['button'] == [1,0]
    assert spec['abilities'] == ['A05J','A06H','A06B','A0AK']
    assert spec['auxiliaryAbilities'] == [{'command':5,'abilityId':'A1WF','rankSlot':3,'cooldownSlot':5,'fixedRank':1}]
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Goblin Techies' and hero['properNames'] == ['Squee Spleen and Spoon']*5 + ['Double Joker']
    assert hero['attributesLevel1'] == {'STR':17,'AGI':14,'INT':22}
    assert hero['attributeGainHundredths'] == {'STR':200,'AGI':130,'INT':290}
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 500
    assert hero['model'].endswith('goblinsapper.mdx') and hero['portrait'].endswith('goblinsapper_portrait.mdx')
    assert [hero[key] for key in ['moveSpeed','attackMin','attackMax','range','attackProjectileSpeed']] == [270,29,31,700,900]
    assert hero['projectile'].endswith('mortarmissile.mdx') and hero['weaponVisual']['arcBasisPoints'] == 3500
    assert hero['attributeAbility']['id'] == 'A0NR' and all(hero['attributeAbility']['hiddenByRank'])
    spells = [data['abilities'][key] for key in [*spec['abilities'],'A1WF']]
    assert [spell['button'] for spell in spells] == [[0,2],[1,2],[2,2],[3,2],[1,1]]
    assert [spell['hotkey'] for spell in spells] == list('ETCRF')
    assert [spell['target'] for spell in spells] == ['point','point','unit-or-point','point','point']
    assert [len(spell['levels']) for spell in spells] == [4,4,4,3,1]
    assert [spell['minHeroLevel'] for spell in spells] == [1,1,1,6,6]
    assert [spell['levelSkip'] for spell in spells[:4]] == [2,2,2,5]
    report['cases'].append('H00K original appearance, A0NR and native hero and auxiliary hotkeys')
    land, stasis, squad, remote, focus = spells
    assert [r['unit'] for r in land['levels']] == ['n00O','n00P','n00Q','n00N']
    assert [r['mana'] for r in land['levels']] == [125,150,175,205]
    assert [r['cooldownMs'] for r in land['levels']] == [19000,16000,13000,10000]
    assert [r['damageHundredths'] for r in land['levels']] == [30000,37500,45000,52500]
    assert all(r['castRange'] == 100 and r['aoe'] == 200 for r in land['levels'])
    assert land['radius'] == 525 and land['inner'] == 225 and land['structureInner'] == 440
    assert land['captureRadius'] == 200 and land['activationMs'] == 1750 and land['fadeMs'] == 2000
    assert land['specialMs'] == 400 and land['maxPlaced'] == 20 and len(land['specialTypes']) == 20
    assert land['effect']['model'].endswith('newgroundex.mdx')
    assert all(data['summonedUnits'][r['unit']]['model'].endswith('goblinlandmine.mdx') for r in land['levels'])
    report['cases'].append('Amin and Adda fields, QR3 cap, QT3 special scan and QY3/QW3 settled damage')
    assert [r['mana'] for r in stasis['levels']] == [80,110,140,160]
    assert [r['cooldownMs'] for r in stasis['levels']] == [20000,16000,13000,10000]
    assert [r['stunMs'] for r in stasis['levels']] == [2500,3000,3500,4000]
    assert all(r['unit'] == 'otot' and r['durationMs'] == 360000 and r['castTimeMs'] == 1000 and r['castRange'] == 150 for r in stasis['levels'])
    assert stasis['activationMs'] == stasis['fadeMs'] == 2000
    assert stasis['captureRadius'] == stasis['radius'] == 450
    assert stasis['buff'] == 'Bsta' and stasis['effect']['model'].endswith('thunderclaptarget.mdx')
    assert data['summonedUnits']['otot']['model'].endswith('stasistotem.mdx')
    report['cases'].append('Original Asta fields, Apiv, Bsta and 360 second ward duration')
    assert [r['damageHundredths'] for r in squad['levels']] == [50000,65000,85000,115000]
    assert [r['outerHundredths'] for r in squad['levels']] == [26000,30000,34000,38000]
    assert [r['mana'] for r in squad['levels']] == [100,125,150,175]
    assert [r['cooldownMs'] for r in squad['levels']] == [180000,170000,160000,150000]
    assert squad['radius'] == 525 and squad['inner'] == 225 and squad['responseRadius'] == 700
    assert squad['orderId'] == 852040 and squad['respawnBasisPoints'] == 5000
    assert squad['effect']['model'].endswith('neutralbuildingexplosion.mdx')
    assert data['explicitSounds'][squad['soundKey']]['paths'][0].endswith('goblinsapperyesattack4.wav')
    report['cases'].append('Q23 order sound, U23, UO3, CA1 and OPO special respawn')
    assert [r['unit'] for r in remote['levels']] == ['o018','o002','o00B']
    assert [r['unit'] for r in remote['scepter']['levels']] == ['o002','o00B','o01B']
    assert [r['mana'] for r in remote['levels']] == [200,240,300]
    assert all(r['castRange'] == 500 and r['durationMs'] == 600000 and r['cooldownMs'] == 10000 and r['castTimeMs'] == 1500 for r in remote['levels'])
    assert all(r['castRange'] == 700 for r in remote['scepter']['levels'])
    assert remote['scepter']['ability'] == 'A1FY' and remote['scepter']['book'] == 'A1G1' and remote['scepter']['nativeItemId'] == 'I0KH'
    assert 'I0KH' in remote['scepter']['itemIds']
    assert remote['radius'] == 450 and remote['visionRadius'] == 500 and remote['visionMs'] == 3000
    assert remote['effectMs'] == 5000 and remote['effect']['model'].endswith('flamestrike1.mdx')
    assert remote['fadeMs'] == 2000 and remote['excludedMarker'] == 'A04R'
    assert focus['radius'] == 716 and focus['levels'][0]['aoe'] == 700 and focus['levels'][0]['castRange'] == 99999
    assert focus['levels'][0]['cooldownMs'] == 1000 and focus['levels'][0]['mana'] == 0
    assert 'A02T' not in data['abilities']
    for index, (key, ident) in enumerate(zip(['o018','o002','o00B','o01B'],['A0AM','A0A3','A0A4','A1FZ'],strict=True)):
        unit = data['summonedUnits'][key]
        assert unit['detonateAbility'] == ident and unit['model'].endswith('tntbarrel.mdx')
        ability = data['abilities'][ident]
        assert ability['button'] == [0,2] and ability['hotkey'] == 'D' and ability['damageHundredths'] == 30000+15000*index
        assert ability['nativeFields']['DataF1'] == 'locustswarm'
    report['cases'].append('Q63 and Q73 Focused Detonate, QH3 and QV3 and native Scepter progression')
    assert {'J91','JA1','JB1','JC1','JD1','Q23','Q53','Q73','Q83','Q93','QG3','QH3','QZ3','QR3','QT3','U23','UO3','OPO','IDO'} <= set(combat.functions)
    assert all(not value['nativeRuntimeObserved'] and value['pendingNativeChecks'] for value in spells)
    report.update({'passed': True, 'map': map_file.path.name, 'mapSha256': map_file.sha256, 'hero': hero, 'functions': combat.functions, 'resources': data['resources'], 'archiveEvidence': {item.path.name:item.evidence for item in combat.store.archives}})
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'functions': len(report['functions']), 'resources': len(report['resources'])}))
