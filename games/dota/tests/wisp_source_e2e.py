import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/wisp'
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
    from wisp_data import build_wisp
    combat = source()
    report['map'] = combat.store.archives[0].sha256
    report['jass'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jass'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    kit = build_wisp(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['id']=='O01F' and hero['properName']=='Io' and hero['name']=='Guardian Wisp'
    assert len(hero['properNames'])==14 and hero['properNames'][-2:]==['Santelmo','Weird Ball']
    assert hero['tavern']=='n01B' and hero['button']==[2,2]
    assert hero['abilities']==['A1TA','A1T8','A28Q','A1TB']
    assert kit['appearance']['rawHeroAbilityOrder']==['A0NR','A1T8','A1TA','A1TB','A28Q']
    assert hero['castPointMs']==1 and hero['attackPointMs']==150 and hero['range']==575
    assert hero['attackMin']==43 and hero['attackMax']==52 and hero['moveSpeed']==295
    assert hero['attributesLevel1']=={'STR':17,'AGI':14,'INT':23}
    assert hero['attributeGainHundredths']=={'STR':190,'AGI':160,'INT':170}
    assert hero['model'].endswith('wisp.mdx') and hero['portrait'].endswith('wisp_portrait.mdx')
    assert hero['projectile'].endswith('spiritofvengeancebirthmissile.mdx')
    extra=hero['auxiliaryAbilities']
    assert [entry['abilityId'] for entry in extra]==['A1TU','A24A','A24B']
    assert [entry['command'] for entry in extra]==[5,6,7]
    abilities=[kit['abilities'][ident] for ident in hero['abilities']+[entry['abilityId'] for entry in extra]]
    assert [a['hotkey'] for a in abilities]==list('TWVRTDE')
    assert [a['target'] for a in abilities]==['unit','none','none','point','none','none','none']
    assert [a['button'] for a in abilities]==[[0,2],[1,2],[2,2],[3,2],[0,2],[2,1],[1,1]]
    assert [[v['mana'] for v in a['levels']] for a in abilities[:4]]==[[40]*4,[120,130,140,150],[0]*4,[100]*3]
    assert [[v['cooldownMs'] for v in a['levels']] for a in abilities[:4]]==[[12000]*4,[20000,18000,16000,14000],[2000]*4,[90000,75000,60000]]
    assert all(len(a['levels'])==len(a['levelDescriptions']) for a in abilities)
    report['cases'].append('O01F native roster, model, portrait and commands')
    tether,spirits,charge,relocate=abilities[:4]
    assert (tether['periodUs'],tether['evaluations'],tether['breakRange'],tether['pullRange'],tether['pullStep'])==(20000,600,925,700,20)
    assert (tether['pullStop'],tether['pullMaximum'],tether['samples'],tether['radius'],tether['shareBasisPoints'])==(300,2150,8,100,15000)
    assert [entry['moveBasisPoints'] for entry in tether['levels']]==[1700]*4
    assert [entry['slowMs'] for entry in tether['levels']]==[750,1250,1750,2250]
    assert (tether['slowAbility'],tether['slowBuff']['id'],tether['speedBuff']['id'])==('A2TP','B0GU','B0DH')
    assert (tether['movePenalty'],tether['attackPenalty'])==(10000,10000)
    assert tether['lightning']['type']=='CHIM' and len(tether['landingRects'])==95
    report['cases'].append('SY5 SG5 SF5 SD5 SC5 BN1 tether, healing and movement')
    assert (spirits['periodUs'],spirits['lastEvaluation'],spirits['initialRadius'],spirits['spawnRadius'])==(20000,950,150,250)
    assert (spirits['minimumRadius'],spirits['maximumRadius'],spirits['radiusStep'])==(100,875,5)
    assert spirits['activations']==[0,50,100,150,200] and spirits['orbitDurationsMs']==[1650,1800,1950,2100,2250]
    assert (spirits['impactRadius'],spirits['grazeRadius'],spirits['blastRadius'],spirits['lockMs'])==(95,175,325,2000)
    assert spirits['carrier']['id']=='h0CJ' and spirits['carrier']['height']==85
    assert spirits['sightCarrier']=='o00Q' and (spirits['sight'],spirits['sightMs'])==(400,2000)
    assert [l['blastHundredths'] for l in spirits['levels']]==[2500,5000,7500,10000]
    assert [l['grazeHundredths'] for l in spirits['levels']]==[800,1400,2000,2600]
    report['cases'].append('S15 NU5 NP5 NM5 NR5 staged orbit and actual collision callbacks')
    assert (charge['periodUs'],charge['drainBasisPoints'],charge['floorHundredths'])==(200000,90,100)
    assert [l['attackBasisPoints'] for l in charge['levels']]==[4000,5000,6000,7000]
    assert [l['refundBasisPoints'] for l in charge['levels']]==[500,1000,1500,2000]
    assert [l['book'] for l in charge['levels']]==['A1TS','A1TR','A1TT','A1TP']
    assert [art['attachment'] for art in charge['effects']]==['hand,left','origin']
    assert charge['off']['icon'].endswith('btncancel.blp')
    assert kit['explicitSounds']['wispCharge']['paths'][0].endswith('manashieldcaster1.wav')
    report['cases'].append('SB5 SA5 S65 S55 S35 S25 QGI actual order and life phases')
    assert [entry['delayMs'] for entry in relocate['levels']]==[2500,2250,2000]
    assert (relocate['periodUs'],relocate['outboundUs'],relocate['returnMs'],relocate['originSight'])==(50000,10000,12000,400)
    assert (relocate['warningSight'],relocate['warningMs'],relocate['marker'],relocate['passengerMarker'])==(300,2500,4294,4402)
    assert relocate['ground']['model'].endswith('earthlyeminence.mdx')
    assert relocate['ground']['nativeSequences']['death']=={'beginMs':69999,'endMs':70000,'durationMs':1}
    assert relocate['forbidden'][0][0]==[5696,5504,7296,7392] and relocate['forbidden'][1][1]==[-7936,-7776,-5920,-5760]
    assert relocate['countdown']['colorRgba']==[0,50,255,255] and relocate['countdown']['lifetimeMs']==850
    assert relocate['errors']==['Cannot Relocate to unexplored terrain.','You cannot teleport there']
    assert relocate['errorStyle']['position']==[50,-100] and relocate['errorStyle']['durationMs']==2000
    assert relocate['errorStyle']['color']==[255,255,204,0]
    assert kit['explicitSounds']['wispError']['source']['label']=='InterfaceError'
    indicator=relocate['minimapIndicator']
    assert indicator['model']==r'ui\minimap\minimap-ping.mdx'
    assert hashlib.sha256(combat.read(indicator['model'])).hexdigest()=='a1e81000c81ed62a53f3fe733fb0a32413fd59245eb5d9cca7c225da11b17f4d'
    assert indicator['color']==[255,0,0] and indicator['extraEffects'] is False and relocate['pingMs']==4000
    assert indicator['textures']==[r'ui\minimap\ping'+i+'.blp' for i in ['5','2','4','6']]
    assert all(combat.read(path)[:4]==b'BLP1' for path in indicator['textures'])
    assert indicator['nativeSequences']['death']['durationMs']==333
    report['cases'].append('ST5 SS5 SN5 SM5 warning, cast delay, countdown and return regions')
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
