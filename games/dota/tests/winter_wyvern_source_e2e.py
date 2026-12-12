import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/winter-wyvern'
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
    from winter_wyvern_data import build_winter_wyvern
    combat = source()
    report['map'] = combat.store.archives[0].sha256
    report['jass'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jass'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    kit = build_winter_wyvern(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['id']=='N0M7' and hero['properName']=='Auroth' and hero['name']=='Winter Wyvern'
    assert hero['tavern']=='n0LH' and hero['button']==[3,1]
    assert hero['abilities']==['A2NE','A2LA','A2LB','A0Z0']
    assert kit['appearance']['rawHeroAbilityOrder']==['Aamk','A2LA','A2LB','A0Z0','A2NE']
    assert hero['castPointMs']==300 and hero['attackPointMs']==250 and hero['range']==425
    assert hero['attackMin']==38 and hero['attackMax']==45 and hero['moveSpeed']==285
    assert hero['attributesLevel1']=={'STR':24,'AGI':16,'INT':25}
    assert hero['attributeGainHundredths']=={'STR':210,'AGI':190,'INT':310}
    assert hero['model'].endswith('frostwyrm.mdx') and hero['portrait'].endswith('frostwyrm_portrait.mdx')
    assert hero['projectile'].endswith('winterwyvernmissile.mdx') and hero['attackProjectileSpeed']==700
    abilities = [kit['abilities'][code] for code in hero['abilities']]
    assert [item['button'] for item in abilities]==[[index,2] for index in range(4)]
    assert [item['hotkey'] for item in abilities]==list('RTEW')
    assert [item['target'] for item in abilities]==['none','unit','unit','unit']
    assert [item['levels'][0]['castRange'] for item in abilities]==[0,1200,1000,800]
    assert [[level['mana'] for level in item['levels']] for item in abilities]==[[120,110,100,90],[120,130,140,150],[75]*4,[250]*3]
    assert [[level['cooldownMs'] for level in item['levels']] for item in abilities]==[[50000,40000,30000,20000],[7000]*4,[17000,16000,15000,14000],[90000,80000,70000]]
    assert all(len(item['levelDescriptions'])==len(item['levels']) for item in abilities)
    report['cases'].append('N0M7 native roster, original appearance and commands')
    siege, blast, embrace, curse=abilities
    assert [form['id'] for form in siege['forms']]==['N0MB','N0MC','N0MO','N0MA']
    assert [form['range'] for form in siege['forms']]==[700,800,900,1000]
    assert all(form['movementType']=='fly' and form['targetTypes']==['ground'] and form['attackProjectileSpeed']==1200 and form['projectile'].endswith('freezingbreathmissile.mdx') for form in siege['forms'])
    assert [item['durationMs'] for item in siege['levels']]==[6000]*4
    assert [item['book'] for item in siege['levels']]==['A2NB','A2N6','A2NC','A2ND']
    assert [item['moveBasisPoints'] for item in siege['levels']]==[2500,3000,3500,4000]
    assert siege['sight']['id']=='o01Y' and (siege['sight']['day'],siege['sight']['night'])==(1800,1200)
    assert siege['buff']['id']=='B0G9' and siege['slowBuff']['id']=='B0GA'
    assert siege['effect']['model'].endswith('arcticsiege.mdx') and siege['burnEffect']['attachment']=='chest'
    assert (siege['watchMs'],siege['lockMs'],siege['lock'],siege['periodUs'],siege['pulses'],siege['lifeBasisPoints'])==(2500,6000,4329,1000000,5,600)
    assert siege['excludedType']=='n00L' and siege['treeRadius']==150 and siege['magicMarkers']==['Aetl','B01N']
    report['cases'].append('Q01 BE6 BB6 B36 BA6 B96 B86 B56 B46 forms, non-flying sight and burn')
    assert (blast['periodUs'],blast['maximumUs'],blast['minimumSpeed'],blast['radius'])==(20000,1350000,500,525)
    assert (blast['subPeriodUs'],blast['subSpeed'],blast['disjointable'],blast['slowMs'],blast['moveBasisPoints'])==(30000,600,False,4000,2500)
    assert blast['book']=='A2MK' and blast['slowBuff']['id']=='B0G4'
    assert blast['primary']['id']=='h0EJ' and blast['secondary']['id']=='h0EE'
    assert all(blast[key]['height']==65 and str(blast[key]['scale'])=='2' for key in ['primary','secondary'])
    assert [level['damageHundredths'] for level in blast['levels']]==[10000,18000,26000,34000]
    report['cases'].append('AX6 AV6 AZ6 AH6 IJ1 ID1 AF6 separate homing carriers and impact')
    assert embrace['armorAbility']=='A2LD' and embrace['armorHundredths']==9999900
    assert embrace['stunAbility']=='A2LG' and embrace['stunBuff']['id']=='B00Q' and embrace['stunMs']==4000
    assert (embrace['healPerSecondHundredths'],embrace['periodUs'],embrace['evaluations'],embrace['initialTimerUs'])==(2000,100000,40,0)
    assert [level['healBasisPoints'] for level in embrace['levels']]==[300,400,500,600]
    assert embrace['effect']['model'].endswith('cryofreeze5.mdx')
    assert len(embrace['attachments'])==9 and embrace['attachments'][4]=='foot right mount rear'
    report['cases'].append('AK6 AJ6 physical armor, dummy stun and timed live healing')
    assert (curse['radius'],curse['periodUs'],curse['marker'],curse['tailMs'])==(375,50000,4328,750)
    assert curse['stunAbility']=='A2NJ' and curse['magicImmuneTargetsAllowed']
    assert [level['durationMs'] for level in curse['levels']]==[2500,2750,3000]
    assert [level['evaluations'] for level in curse['levels']]==[50,55,60]
    assert curse['overhead']['attachment']=='overhead' and curse['ground']['model'].endswith('winterscurseaoe.mdx')
    assert curse['orderBuff']=='B008' and curse['exemptOrder']==851973
    report['cases'].append('AR6 AT6 AS6 AM6 AN6 OPO target, forced attackers and kill attribution')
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
