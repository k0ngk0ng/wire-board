import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/phoenix'
out.mkdir(parents=True, exist_ok=True)
for key in ['HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME']:
    directory = out / 'tmp' / key
    directory.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(directory)

from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


class SourceArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        cache = base / 'cache/mpq'
        payload, record = cache / (key + '.bin'), cache / (key + '.json')
        if payload.is_file() and record.is_file():
            body = payload.read_bytes()
            evidence = json.loads(record.read_bytes())
            if len(body) == length and hashlib.sha256(body).hexdigest() == evidence['sha256'] and evidence.get('evidence_id'):
                self.evidence[key] = evidence['evidence_id']
                return body
        return super().read_range(offset, length)


def source():
    reader = out / 'archive-workspace'
    (reader / '.local/dota/cache/mpq').mkdir(parents=True, exist_ok=True)
    supplied = base / 'provided/DotA v6.83d.w3x'
    paths = [supplied, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.archives = [SourceArchive(path, reader) for path in paths]
    store.sources = {}
    return CombatData(store)


def verify(report):
    from phoenix_data import build_phoenix
    combat = source()
    report['map'] = combat.store.archives[0].sha256
    report['jass'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jass'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    kit = build_phoenix(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['id']=='E02F' and hero['properName']=='Icarus' and hero['name']=='Phoenix'
    assert hero['tavern']=='n01P' and hero['button']==[0,1]
    assert hero['abilities']==['A1RJ','A1YX','A1YY','A1RK']
    assert kit['appearance']['rawHeroAbilityOrder']==['A0NR','A1YX','A1RK','A1YY','A1RJ']
    assert hero['castPointMs']==10 and hero['attackPointMs']==350 and hero['range']==500
    assert hero['attackMin']==43 and hero['attackMax']==53 and hero['moveSpeed']==285
    assert hero['attributesLevel1']=={'STR':17,'AGI':12,'INT':18}
    assert hero['attributeGainHundredths']=={'STR':290,'AGI':130,'INT':180}
    assert hero['model'].endswith('phoenix.mdx') and hero['portrait'].endswith('phoenix_portrait.mdx')
    assert hero['projectile'].endswith('phoenix_missile_smaller.mdx')
    extra=hero['auxiliaryAbilities']
    assert [entry['abilityId'] for entry in extra]==['A20N','A1Z2','A1Z3','A205','A2YR']
    assert [entry['command'] for entry in extra]==[5,6,7,8,9]
    assert extra[3]['immediateOrder'] and extra[4]['cooldownSlot']==3 and extra[4]['rankSlot']==3
    abilities=[kit['abilities'][key] for key in hero['abilities']+[entry['abilityId'] for entry in extra]]
    assert [value['hotkey'] for value in abilities]==list('DFRVDFREV')
    assert [value['target'] for value in abilities]==['point','none','point','none','none','point','none','none','unit']
    assert [value['button'] for value in abilities]==[[0,2],[1,2],[2,2],[3,2],[0,2],[1,2],[2,2],[2,1],[3,2]]
    dive,spirits,ray,nova=abilities[:4]
    assert [[level['mana'] for level in entry['levels']] for entry in abilities[:4]]==[[0]*4,[80,90,100,110],[100]*4,[200]*3]
    assert [[level['cooldownMs'] for level in entry['levels']] for entry in abilities[:4]]==[[36000]*4,[45000,40000,35000,30000],[20000]*4,[110000]*3]
    assert all(len(entry['levels'])==len(entry['levelDescriptions']) for entry in abilities)
    report['cases'].append('E02F original appearance, base and helper commands')
    assert (dive['periodUs'],dive['length'],dive['width'],dive['lastSample'],dive['radius'],dive['lifeCostBasisPoints'])==(20000,1400,500,100,225,1500)
    assert dive['impact']['missingOriginal']==r'war3mapimported\fireblast.mdx'
    assert not combat.store.contains(dive['impact']['missingOriginal']) and 'model' not in dive['impact']
    assert dive['burn']['model'].endswith('largebuildingfire1.mdx')
    assert dive['slowAbility']=='A2O7' and dive['buff']['id']=='B0GC' and dive['moveBasisPoints']==2500
    assert dive['markers']==[4301,4415] and dive['markerMs']==2000 and dive['opacityByte']==50
    assert dive['burnPeriodUs']==1000000 and dive['pulses']==4 and dive['levels'][0]['castTimeMs']==190
    assert [level['damageHundredths'] for level in dive['levels']]==[1000,3000,5000,7000]
    report['cases'].append('YP5 YN5 YM5 YL5 YK5 ellipse, pathing, CE1 damage and slow')
    assert (spirits['periodUs'],spirits['count'],spirits['orbitMs'],spirits['orbitRadius'],spirits['lifeCostBasisPoints'])==(20000,4,4000,200,2000)
    assert spirits['carrier']['id']=='h0CU' and spirits['carrier']['sight']==300 and spirits['carrier']['height']==220
    assert (spirits['lastSample'],spirits['warningBefore'],spirits['soundBefore'])==(800,200,175)
    assert (spirits['step'],spirits['arrivalSteps'],spirits['radius'],spirits['burnPeriodUs'],spirits['burnMs'],spirits['ticksPerPulse'])==(18,2,200,250000,4000,4)
    assert [level['attackBasisPoints'] for level in spirits['levels']]==[8000,10000,12000,14000]
    assert [level['damageHundredths'] for level in spirits['levels']]==[1000,3000,5000,7000]
    report['cases'].append('LS5 LY5 LX5 LV5 LZ5 LG5 LF5 carrier launches, damage clock and warning')
    assert (ray['periodUs'],ray['durationMs'],ray['length'],ray['spacing'],ray['radius'],ray['moveStep'],ray['ticksPerPulse'])==(20000,6000,1300,50,155,5,10)
    assert (ray['lifeDrainBasisPoints'],ray['healBasisPoints'],ray['turnDegrees'],ray['initialTurnDegrees'],ray['initialTurnSteps'])==(600,5000,1,7,35)
    assert (ray['lightningCount'],ray['lightning']['type'],ray['ubersplat']['id'],ray['splatMs'])==(5,'SRAY','SRAY',10000)
    assert ray['ubersplat']['texture'].endswith('sunraysplat.blp') and ray['lightning']['texture'].endswith('drainmanalightning.blp')
    assert (ray['markerMs'],ray['markerBuff']['id'],ray['sight'],ray['sightMs'],ray['counterSight'])==(500,'B0DV',225,2000,500)
    assert [level['baseHundredths'] for level in ray['levels']]==[1500,2000,2500,3000]
    assert [level['maxLifeBasisPoints'] for level in ray['levels']]==[100,200,300,400]
    report['cases'].append('LD5 JR5 JN5 JL5 JK5 live Sun Ray, five streaks, vision and splat')
    assert (nova['durationMs'],nova['descendMs'],nova['descentRate'],nova['timedLifeMs'],nova['pulseMs'],nova['radius'],nova['stunRadius'])==(6000,5200,200,6100,1000,1025,1000)
    assert nova['marker']==4326 and nova['stunAbility']=='A1ZT' and nova['stunBuff']['id']=='BPSE'
    assert [level['damageHundredths'] for level in nova['levels']]==[6000,8000,10000]
    assert [level['stunMs'] for level in nova['levels']]==[1500,2000,2500]
    assert [level['egg'] for level in nova['levels']]==['h0CV','h0CX','h0CW']
    eggs=[kit['summonedUnits'][level['egg']] for level in nova['levels']]
    assert [egg['hp'] for egg in eggs]==[5,8,11]
    assert all('ACmi' in egg['nativeAbilityIds'] and egg['targetTypes']==['ward'] and egg['defaultFlyHeight']==175 for egg in eggs)
    assert nova['damageBlock']['hero']['minimum']==100 and nova['damageBlock']['other']['minimum']==0
    assert nova['damageBlock']['hero']['ability']=='A1ZD' and nova['damageBlock']['other']['ability']=='A1ZE'
    assert (nova['ground']['id'],nova['sun']['id'])==('h0BX','h0CL') and nova['explosion']['model'].endswith('firenova2.mdx')
    assert nova['scepter']['itemIds'] and nova['scepter']['ability']=='A2YR' and nova['scepter']['bookAbility']=='A2YT' and nova['scepter']['upgradeAbility']=='A2YS'
    assert (nova['aura']['item'],nova['aura']['ability'],nova['aura']['radius'],nova['aura']['damageHundredths'])==('I0A8','A04I',700,5000)
    assert kit['explicitSounds']['phoenixRay']['paths'][0].endswith('orchumanlargebuildingfire1.wav')
    assert kit['explicitSounds']['phoenixSun']['paths'][0].endswith('volcanoloop.wav')
    report['cases'].append('J45 JO5 JI5 J05 JB5 JA5 J95 J85 Supernova wards, Scepter, life, original audio and rebirth')
    for name, proof in kit['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == proof['sha256']
    for resource in kit['resources']:
        assert combat.store.contains(resource)
        combat.read(resource)
    assert kit['pendingNativeChecks'] and not kit['nativeRuntimeObserved']
    (out / 'data.json').write_text(json.dumps({**kit, 'hero':hero}, indent=2) + '\n')
    report.update(passed=True, sourceFunctions=kit['sourceFunctions'], resources=len(kit['resources']), members=combat.members, archiveEvidence={a.path.name:a.evidence for a in combat.store.archives})


if __name__ == '__main__':
    result = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
    try:
        verify(result)
    finally:
        (out / 'source.json').write_text(json.dumps(result, indent=2)+'\n')
    print(json.dumps({'passed': result['passed'], 'resources': result['resources'], 'cases': result['cases']}))
