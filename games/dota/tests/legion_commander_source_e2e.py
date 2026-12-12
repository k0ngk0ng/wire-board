from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/legion-commander'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    import archive
    from combat_data import CombatData
    from hero_data import build_hero
    from legion_commander_data import build_legion_commander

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
    data = build_legion_commander(combat)
    spec = data['heroSpec']
    assert spec == {'key': 'legionCommander', 'id': 'E02K', 'abilities': ['A2JB','A2J2','A2EY','A2CI'], 'tavern': 'n01P', 'button': [2, 1]}
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Legion Commander' and hero['properNames'] == ['Tresdin']
    assert hero['model'] == r'units\creeps\lordgarithos\lordgarithos.mdx' and hero['portrait'].endswith('lordgarithos_portrait.mdx')
    assert hero['modelScale'] == '1.3' and hero['moveSpeed'] == 320 and hero['range'] == 128
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 460 and hero['castPointMs'] == 300
    assert hero['attributesLevel1'] == {'STR': 26, 'AGI': 18, 'INT': 20}
    assert hero['attributeGainHundredths'] == {'STR': 260, 'AGI': 170, 'INT': 220}
    assert hero['attackProjectileSpeed'] == 0 and hero['weaponType'] == 'normal'
    assert hero['attackMin'] == 57 and hero['attackMax'] == 61
    abilities = [data['abilities'][key] for key in spec['abilities']]
    assert [value['button'] for value in abilities] == [[0,2],[1,2],[2,2],[3,2]]
    assert [value['hotkey'] for value in abilities] == list('WTED')
    assert [value['target'] for value in abilities] == ['point','unit','passive','unit']
    assert [len(value['levels']) for value in abilities] == [4,4,4,3]
    assert [value['minHeroLevel'] for value in abilities] == [1,1,1,6]
    assert [value['levelSkip'] for value in abilities] == [2,2,2,5]
    report['cases'].append('E02K Garithos unit, tavern and all four actual skill slots')
    odds, press, courage, duel = abilities
    assert odds['radius'] == 355 and odds['excludedMarker'] == 'A04R'
    assert [rank['baseDamage'] for rank in odds['levels']] == [40,80,120,160]
    assert [rank['heroDamage'] for rank in odds['levels']] == [20,35,50,65]
    assert [rank['unitDamage'] for rank in odds['levels']] == [14,16,18,20]
    assert all(level['cooldownMs'] == 18000 and level['castRange'] == 1000 and level['mana'] == 100 and level['aoe'] == 330 for level in odds['levels'])
    assert odds['summonBasisPoints'] == 2500 and odds['effect']['model'] == r'war3mapimported\overwhelmingodds.mdx'
    assert odds['effect']['sequence'] == 'death' and odds['effect']['nativeSequences']['death']['durationMs'] == 500
    assert odds['effect']['soundEvents'] == ['AIVS'] and odds['damageProfile']['damageType'] == 'DAMAGE_TYPE_FIRE'
    assert odds['speed']['ability'] == 'A2JC' and odds['speed']['buff'] == 'B0FW' and odds['speed']['durationMs'] == 7000
    assert odds['speed']['moveBasisPoints'] == list(range(300,7501,300))
    assert odds['speed']['order'] == 'bloodlust' and odds['speed']['heroWeight'] == 9 and odds['speed']['unitWeight'] == 3 and odds['speed']['divisor'] == 3
    report['cases'].append('IH6 C51 IG6 IF6 IE6 count, bonus damage, original Death and Ablo')
    assert [rank['cooldownMs'] for rank in press['levels']] == [16000,15000,14000,13000]
    assert [rank['healHundredths'] for rank in press['levels']] == [3000,4000,5000,6000]
    assert [rank['attackBasisPoints'] for rank in press['levels']] == [6000,8000,10000,12000]
    assert [rank['book'] for rank in press['levels']] == ['A2J9','A2JA','A2J8','A2J7']
    assert all(level['mana'] == 110 and level['castRange'] == 800 for level in press['levels'])
    assert press['immediate'] and press['periodMs'] == 1000 and press['healCount'] == 5 and press['pulseDurationMs'] == 1900
    assert press['effect']['attachment'] == 'overhead' and press['pulse']['attachment'] == 'chest'
    assert len(press['purgeIds']) == 139 and 'BPSE' in press['purgeIds'] and 'B08O' in press['purgeIds']
    assert len(press['dynamicIds']) == 40 and press['dynamicHero'] == 'O016'
    report['cases'].append('IC6 IB6 EO1 DU1 and rank-specific hidden AIas')
    assert courage['kind'] == 'passive' and courage['gateKey'] == 4316 and courage['gateMs'] == 900
    assert courage['timeoutMs'] == 1000 and courage['afterDamageMs'] == 300
    assert [rank['chanceThousandths'] for rank in courage['levels']] == [3646,4562,5570,6668]
    assert [rank['lifestealBasisPoints'] for rank in courage['levels']] == [2000,4000,6000,8000]
    assert [rank['book'] for rank in courage['levels']] == ['A2GD','A2GE','A2GF','A2GC']
    assert all(rank['attackBasisPoints'] == 100000 for rank in courage['levels'])
    assert courage['buffs'] == ['B0FJ','B0FK'] and courage['effect']['attachment'] == 'weapon'
    report['cases'].append('I16 I06 PH1 SCI and nested speed, lifesteal and weapon effect')
    assert [rank['durationMs'] for rank in duel['levels']] == [4000,4750,5500]
    assert [rank['reward'] for rank in duel['levels']] == [10,14,18]
    assert all(rank['castRange'] == 150 and rank['mana'] == 75 and rank['cooldownMs'] == 50000 for rank in duel['levels'])
    assert duel['firstMs'] == 10 and duel['periodMs'] == 50 and duel['bypassOrder'] == 851973
    assert duel['doom']['ability'] == 'A2G5' and duel['doom']['buff'] == 'B0FG' and duel['doom']['durationMs'] == 6000
    assert duel['effect']['model'] == r'war3mapimported\duelfx.mdx' and duel['effect']['attachment'] == 'overhead'
    assert set(duel['effect']['nativeSequences']) == {'birth','stand','death'}
    assert duel['rewardKey'] == 739 and [bit['damage'] for bit in duel['bits']] == [1,2,4,8,16,32,64,128,256]
    assert duel['floatingText']['colorRgba'] == [255,0,0,255] and duel['floatingText']['lifetimeMs'] == 5000
    assert duel['floatingText']['velocityMillionths'] == [0,35500] and duel['floatingText']['height'] == 64
    assert duel['cyclone'] == 'Bcyc' and duel['pathingAbility'] == 'Abun' and duel['pathingKey'] == 790
    assert duel['proxy']['id'] == 'e00E' and duel['magicImmuneTargetsAllowed']
    report['cases'].append('I66 I56 I26 IO6 UYI and nine original JEI bonus abilities')
    assert all(value['pendingNativeChecks'] and not value['nativeRuntimeObserved'] for value in abilities)
    assert {'I06','I16','I26','I46','I56','I66','I76','IB6','IC6','ID6','IE6','IF6','IG6','IH6','IZ6','UU5'} <= set(combat.functions)
    report.update({'passed': True, 'map': map_file.path.name, 'mapSha256': map_file.sha256, 'hero': hero, 'functions': combat.functions, 'resources': data['resources'], 'archiveEvidence': {item.path.name:item.evidence for item in combat.store.archives}})
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'functions': len(report['functions']), 'resources': len(report['resources'])}))
