from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/rubick'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    import archive
    from combat_data import CombatData
    from hero_data import build_hero
    from rubick_data import build_rubick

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
    data = build_rubick(combat)
    spec = data['heroSpec']
    assert spec['id'] == 'E02X' and spec['key'] == 'rubick' and spec['tavern'] == 'n0GJ' and spec['button'] == [1,1]
    assert spec['abilities'] == ['A27F','A27G','A27V','A27H']
    assert [row['command'] for row in spec['auxiliaryAbilities']] == [5,6,7]
    assert spec['auxiliaryAbilities'][0]['abilityId'] == 'A27X'
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Grand Magus' and hero['properNames'] == ['Rubick']
    assert hero['attributesLevel1'] == {'STR':19,'AGI':14,'INT':27}
    assert hero['attributeGainHundredths'] == {'STR':150,'AGI':160,'INT':240}
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 400 and hero['castPointMs'] == 100
    assert hero['model'].endswith('medivh.mdx') and hero['portrait'].endswith('medivh_portrait.mdx') and hero['modelScale'] == '1.15'
    assert [hero[key] for key in ['moveSpeed','attackMin','attackMax','range','attackProjectileSpeed']] == [290,44,54,600,1125]
    assert hero['projectile'].endswith('priestmissile.mdx') and hero['attributeAbility']['id'] == 'A0NR'
    spells = [data['abilities'][key] for key in [*spec['abilities'],'A27X']]
    assert [spell['button'] for spell in spells] == [[0,2],[1,2],[2,2],[3,2],[0,2]]
    assert [spell['hotkey'] for spell in spells] == list('ZXNQZ')
    assert [spell['target'] for spell in spells] == ['unit','unit','passive','unit','point']
    assert [len(spell['levels']) for spell in spells] == [4,4,4,3,1]
    assert [spell['minHeroLevel'] for spell in spells] == [1,1,1,6,1]
    assert [spell['levelSkip'] for spell in spells[:4]] == [2,2,2,5]
    assert [spell['placeholder'] for spell in spells[:3]] == ['A27I','A27K','A27J']
    report['cases'].append('E02X, Medivh, A0NR, RH5 placeholders, Z X N Q and Z landing')
    lift, bolt, field, steal, land = spells
    assert lift['proxy'] == 'e00E' and lift['stun'] == 'A282' and lift['stunBuff'] == 'B00Q'
    assert lift['periodUs'] == 20000 and lift['descentSteps'] == 25 and lift['maximumDistance'] == 375
    assert lift['landingRadius'] == 350 and lift['treeExtent'] == 150 and lift['otherStun'] == 'A0X6'
    assert lift['riseSteps'] == 15 and lift['height'] == 300 and lift['oscillationLimit'] == 30
    assert len(lift['regions']) == 95 and len(lift['disableBuffs']) == 30
    assert [rank['stunMs'] for rank in lift['levels']] == [1500,1750,2000,2250]
    assert [rank['otherStunMs'] for rank in lift['levels']] == [1000,1250,1500,1750]
    assert [rank['evaluations'] for rank in lift['levels']] == [75,87,100,112]
    assert [rank['castRange'] for rank in lift['levels']] == [550,575,600,625]
    assert all(rank['mana'] == 120 and rank['cooldownMs'] == 22000 for rank in lift['levels'])
    assert lift['effect']['model'].endswith('antigravitytarget.mdx') and lift['landing']['model'].endswith('warstompcaster.mdx')
    assert land['name'] == 'Telekinesis Land' and land['levels'][0]['castRange'] == 99999
    assert land['marker']['model'].endswith('generalauratarget.mdx')
    report['cases'].append('RA5 lift, R85 alternate Z, R55 displacement, R45 landing and DD1 stun')
    assert bolt['native'] == 'A284' and bolt['nativeRadius'] == 440 and bolt['scriptRadius'] == 465
    assert bolt['speed'] == 1500 and bolt['maxDamageTargets'] == 26 and bolt['retainedBasisPoints'] == 9600
    assert bolt['scriptPeriodMs'] == 250 and bolt['scriptLimit'] == 27 and bolt['debuffMs'] == 10000
    assert [r['mana'] for r in bolt['levels']] == [120,130,140,150]
    assert [r['cooldownMs'] for r in bolt['levels']] == [16000,14000,12000,10000]
    assert [r['damageHundredths'] for r in bolt['levels']] == [7000,14000,21000,28000]
    assert [r['heroReduction'] for r in bolt['levels']] == [1400,2000,2600,3200]
    assert [r['unitReduction'] for r in bolt['levels']] == [700,1000,1300,1600]
    assert bolt['lightning']['type'] == 'FADE' and bolt['lightning']['texture'] == r'textures\fadebolt.blp'
    assert bolt['lightning']['width'] == 50 and bolt['effect']['model'].endswith('boltimpact.mdx')
    assert data['explicitSounds'][bolt['soundKey']]['paths'][0].endswith('spirittouch.wav')
    report['cases'].append('Independent AOcl A284 damage path and RE5 live debuff chain, original FADE and PF')
    assert field['periodMs'] == 300 and field['radius'] == 925 and field['visualRadius'] == 900
    assert len(field['excludedTypes']) == 13
    assert [r['book'] for r in field['levels']] == ['A27S','A27Q','A27R','A27T']
    assert [r['resistance'] for r in field['levels']] == ['A27N','A27O','A27M','A27P']
    assert [r['damageTakenBasisPoints'] for r in field['levels']] == [9500,9000,8500,8000]
    assert field['effect']['model'].endswith('mageaura_3.mdx') and field['buff'] == 'B0EO'
    report['cases'].append('P55 CU1 and BJ1 transitions, P45 hidden Aspb AIdd and AOae radius')
    assert steal['projectile'] == 'h0DB' and data['summonedUnits']['h0DB']['model'].endswith('nebula.mdx')
    assert steal['speed'] == 900 and steal['periodUs'] == 30000 and steal['stepFixed'] == 27*256
    assert len(steal['excluded']) == 181 and len(steal['pairs']) == 59 and len(steal['cleanup']) == 28
    assert 'A1WH' in steal['excluded'] and 'A190' not in steal['excluded'] and ['A01P','A09Z'] in steal['pairs']
    assert [r['durationMs'] for r in steal['levels']] == [180000,240000,300000]
    assert [r['cooldownMs'] for r in steal['levels']] == [20000,18000,16000]
    assert all(r['mana'] == 25 and r['castRange'] == 1000 for r in steal['levels'])
    assert steal['warningMs'] == 20000 and steal['warningText'] == '20 seconds remaining for your stolen spell'
    assert steal['cleanupSeconds'] == 15 and steal['transferKeys'] == [3000,3001,3002,710]
    assert [steal[key] for key in ['spellKey','rankKey','activeKey']] == [705,712,704]
    assert steal['scepter']['book'] == 'A2VD' and steal['scepter']['nativeItemId'] == 'I0Q3' and steal['scepter']['ability'] == 'A2V9'
    assert all(r['castRange'] == 1400 and r['cooldownMs'] == 2000 for r in steal['scepter']['levels'])
    assert data['explicitSounds'][steal['launchSound']]['paths'][0].endswith('spellstealmissile.wav')
    assert data['explicitSounds'][steal['arrivalSound']]['paths'][0].endswith('spellstealtarget.wav')
    assert steal['launchText']['lifetimeMs'] == 3750 and steal['arrivalText']['lifetimeMs'] == 3500
    assert {'P61','P71','P81','P91','P25','R85','R45','RA5','RF5','RE5','P55','RK5','RR5','RT5','P05','RQ5','ID1','IJ1','BG1','BN1'} <= set(combat.functions)
    assert all(not value['nativeRuntimeObserved'] and value['pendingNativeChecks'] for value in spells)
    report['cases'].append('P25 exclusion and Scepter tables, IJ1 real return, lifetime and delayed cleanup')
    report.update({'passed': True, 'map': map_file.path.name, 'mapSha256': map_file.sha256, 'hero': hero, 'functions': combat.functions, 'resources': data['resources'], 'archiveEvidence': {item.path.name:item.evidence for item in combat.store.archives}})
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'functions': len(report['functions']), 'resources': len(report['resources'])}))
