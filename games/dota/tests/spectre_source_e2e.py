from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/spectre'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    import archive
    from combat_data import CombatData
    from hero_data import build_hero
    from spectre_data import build_spectre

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
    shared_assets = {r'abilities\weapons\wardenmissile\wardenmissile.mdx', r'replaceabletextures\shadows\shadowflyer.blp',
                     r'replaceabletextures\commandbuttons\btnreality.blp', r'abilities\spells\other\ansa\sacrificeunit.wav'}
    combat.resources.update(shared_assets)
    data = build_spectre(combat)
    assert shared_assets <= set(data['resources'])
    spec = data['heroSpec']
    assert spec['id'] == 'E01B' and spec['key'] == 'spectre' and spec['tavern'] == 'n005' and spec['button'] == [0, 2]
    assert spec['abilities'] == ['A0HW','A0FX','A0NA','A0H9']
    assert spec['auxiliaryAbilities'] == [{'abilityId':'A0HA','command':5,'rankSlot':3,'cooldownSlot':5,'fixedRank':1}]
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Spectre' and hero['properNames'] == ['Mercurial'] * 11 + ['qwerty-']
    assert hero['model'] == r'units\nightelf\spiritofvengeance\spiritofvengeance.mdx' and hero['portrait'].endswith('spiritofvengeance_portrait.mdx')
    assert hero['modelScale'] == '0.8' and hero['moveSpeed'] == 295 and hero['range'] == 128
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 300 and hero['castPointMs'] == 300
    assert hero['attributesLevel1'] == {'STR': 19, 'AGI': 23, 'INT': 16}
    assert hero['attributeGainHundredths'] == {'STR': 200, 'AGI': 220, 'INT': 190}
    assert hero['attackProjectileSpeed'] == 0 and hero['weaponType'] == 'normal'
    assert hero['attackMin'] == 46 and hero['attackMax'] == 50
    spells = [data['abilities'][key] for key in [*spec['abilities'],'A0HA']]
    assert [value['button'] for value in spells] == [[0,2],[1,2],[2,2],[3,2],[2,1]]
    assert [value['hotkey'] for value in spells] == list('DLITR')
    assert [value['target'] for value in spells] == ['unit-or-point','passive','passive','none','point']
    assert [len(value['levels']) for value in spells] == [4,4,4,3,1]
    assert [value['minHeroLevel'] for value in spells] == [1,1,1,6,1]
    assert [value['levelSkip'] for value in spells[:4]] == [2,2,2,5]
    report['cases'].append('E01B Spirit of Vengeance, native tavern and D/L/I/T/R command order')
    dagger, desolate, dispersion, haunt, reality = spells
    assert dagger['periodUs'] == {'point':35000,'unit':37500}
    assert dagger['step'] == 30 and dagger['length'] == 2100 and dagger['radius'] == 150 and dagger['arrivalSquared'] == 1600
    assert dagger['mapBounds'] == [-7502,-7886,7502,7374]
    assert dagger['excludedMarker'] == 'A04R' and dagger['minimumLifeExclusive'] == 100
    assert dagger['pathMs'] == 12000 and dagger['trailMs'] == 7000
    assert dagger['followPeriodMs'] == 200 and dagger['trailSquared'] == 900 and dagger['phaseLimitMs'] == 30000
    assert dagger['timedLifeBuff'] == 'BTLF' and dagger['dropItems'] == ['pspd','oflg']
    assert dagger['pathUnit'] == 'h002' and dagger['projectile'] == 'h003'
    assert dagger['positive'] == {'id':'A0I2','radius':150,'buff':'B047'}
    assert dagger['negative'] == {'id':'A0HY','radius':150,'buff':'B03W'}
    assert [rank['damageHundredths'] for rank in dagger['levels']] == [5000,10000,15000,20000]
    assert [rank['mana'] for rank in dagger['levels']] == [130,140,150,160]
    assert [rank['speedBasisPoints'] for rank in dagger['levels']] == [800,1200,1600,2000]
    assert [rank['slowBasisPoints'] for rank in dagger['levels']] == [800,1200,1600,2000]
    assert all(rank['castRange'] == 2000 and rank['cooldownMs'] == 16000 for rank in dagger['levels'])
    shadow, missile = [data['summonedUnits'][key] for key in ['h002','h003']]
    assert shadow['shadow']['texture'].endswith('shadowflyer.blp') and shadow['shadow']['width'] == shadow['shadow']['height'] == 300
    assert shadow['sight'] == {'day':200, 'night':200}
    assert missile['model'].endswith('wardenmissile.mdx') and missile['vertexColor'] == [100,100,100] and missile['defaultFlyHeightFixed'] == 65*256
    sound = data['explicitSounds'][dagger['soundKey']]
    assert sound['paths'] == [r'sounds\spectral dagger.mp3'] and sound['source']['distanceCutoff'] == 700 and sound['source']['is3d']
    assert len(combat.read(sound['paths'][0])) == 3348
    report['cases'].append('Original CJ5 and CK5 projectile timers, CS5 bounds, CH5 follow, CM5 collision, native auras and MP3')
    assert desolate['radius'] == 350 and desolate['gateMs'] == 300 and desolate['gateKey'] == 4275
    assert [rank['damageHundredths'] for rank in desolate['levels']] == [2000,3500,5000,6500]
    assert desolate['damageProfile']['damageType'] == 'DAMAGE_TYPE_DIVINE'
    assert desolate['effect']['attachment'] == 'overhead' and desolate['effect']['model'].endswith('deathanddecaytarget.mdx')
    assert dispersion['radius'] == 1025 and dispersion['distanceOffset'] == 25 and dispersion['fullRange'] == 300
    assert dispersion['endRange'] == 1000 and dispersion['falloff'] == 700
    assert dispersion['minimumExclusive'] == 200 and dispersion['maximumExclusive'] == 300000 and dispersion['blockedBy'] == 'BNdo'
    assert dispersion['damageProfile']['attackType'] == 'ATTACK_TYPE_HERO' and dispersion['damageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert [rank['basisPoints'] for rank in dispersion['levels']] == [1000,1400,1800,2200]
    assert dispersion['effect']['attachment'] == 'chest' and dispersion['effect']['model'].endswith('deathanddecaydamage.mdx')
    report['cases'].append('CP5 attack start, independent SCI, CU5 damage, QGI and CQ5 falloff')
    assert haunt['proxy'] == 'e00E' and haunt['image'] == 'A0N9' and haunt['buff'] == 'B06L'
    assert haunt['orderId'] == 852274 and haunt['followOrderId'] == 851986
    assert haunt['periodMs'] == 500 and haunt['attackEvaluation'] == 2 and haunt['speed'] == 400
    assert haunt['initialAlpha'] == 50 and haunt['activeAlpha'] == 255
    assert [r['imageMs'] for r in haunt['levels']] == [5000,6000,7000]
    assert all(r['outgoingBasisPoints'] == 4000 and r['incomingBasisPoints'] == 20000 for r in haunt['levels'])
    assert all(r['mana'] == 150 and r['cooldownMs'] == 120000 for r in haunt['levels'])
    assert haunt['effect']['model'] == hero['model'] and data['explicitSounds'][haunt['soundKey']]['source']['global']
    assert reality['cameraDistance'] == 1400 and reality['animation'] == ''
    assert reality['levels'][0]['castRange'] == 99999 and reality['levels'][0]['mana'] == reality['levels'][0]['cooldownMs'] == 0
    assert reality['error']['rawcode'] == 'n03Z' and reality['error']['text'] == 'Cannot find any of your Haunting illusions'
    assert data['explicitSounds'][reality['error']['sound']]['source']['ownerOnly']
    report['cases'].append('Haunt object duration and attack delay, native order IDs and point Reality DD5')
    assert all(value['pendingNativeChecks'] and not value['nativeRuntimeObserved'] for value in spells)
    assert {'MT1','MR1','MP1','MQ1','MU1','CH5','CJ5','CK5','CM5','CS5','CP5','CU5','CQ5','D35','D65','D75','DD5'} <= set(combat.functions)
    report.update({'passed': True, 'map': map_file.path.name, 'mapSha256': map_file.sha256, 'hero': hero, 'functions': combat.functions, 'resources': data['resources'], 'archiveEvidence': {item.path.name:item.evidence for item in combat.store.archives}})
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'functions': len(report['functions']), 'resources': len(report['resources'])}))
