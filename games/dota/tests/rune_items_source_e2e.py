import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/rune-items'
out.mkdir(parents=True, exist_ok=True)
for key in ['HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME']:
    directory = out / 'tmp' / key
    directory.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(directory)

from archive import Archive, AssetStore
from combat_data import CombatData
from economy_data import EconomyData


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
    from rune_items import build_rune_items, build_rune_rules
    from powerup_data import build_powerups
    combat = source()
    report['map'] = combat.store.archives[0].sha256
    report['jass'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jass'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    economy=EconomyData(combat)
    economy.registration()
    economy.consumables()
    economy.active_items()
    before=set(combat.resources)
    powerups=build_powerups(combat)
    items=build_rune_items(combat,economy.catalog)
    rules=build_rune_rules(combat,powerups)
    producer=powerups['runeProducer']
    assert producer['enabled'] and producer['periodMs']==120000
    assert producer['itemIds']==['I006','I008','I00J','I00K','I007','I0RC']
    assert producer['positions']==[[-2352,1648],[3008,-2832]]
    assert producer['rects']==[[-2464,1536,-2240,1760],[2912,-2944,3104,-2720]]
    assert producer['selection']['powerItems']==['I007','I006','I00K','I008','I00J']
    assert producer['selection']['initialPrevious']==-1 and producer['selection']['excludePrevious']
    assert producer['selection']['firstSpawnDoubleBounty'] and producer['initialization']['immediateAtGameStart']
    assert producer['bountyId']=='I0RC' and producer['firstSpawnKey']==835
    assert all(item['implemented'] and not item['ordinaryInventory'] for item in powerups['items'].values())
    report['cases'].append('IU2 CBO C9O CAO C8O and six existing original models')
    bounty=rules['bounty']
    assert bounty['experience']=={'base':50,'perMinute':5,'initial':100}
    assert bounty['gold']=={'base':50,'perMinute':2,'initial':100}
    assert (bounty['minuteMs'],bounty['clockLimitMs'])==(60000,99999000)
    assert bounty['floatingText']['fontSizeMillionths']==25000 and bounty['floatingText']['colorRgba']==[255,220,0,255]
    assert bounty['effect']['model'].endswith('goldcredit.mdx')
    assert items['I0AM']['explicitSounds']['runeBounty']['paths'][0].endswith('receivegold.wav')
    assert rules['haste']['speed']==522 and rules['haste']['durationMs']==30000 and rules['haste']['buff']=='B01R'
    assert rules['haste']['effect']['model'].endswith('hastefx.mdx')
    assert (rules['regeneration']['lifeHundredths'],rules['regeneration']['manaHundredths'],rules['regeneration']['durationMs'])==(300000,200000,30000)
    assert rules['regeneration']['periodMs']==100 and rules['regeneration']['removeBuffs']==['B01S','B04A']
    for code in ('I0AP','I0AO','I0AN'):
        assert set(economy.catalog[code]['nativeAbilities']['A0FO']['BuffID1'].split(','))=={'B04A'}
    for code,ability in [('I05D','AIpl'),('I05F','AIpr')]:
        assert 'B04A' not in economy.catalog[code]['nativeAbilities'][ability].get('BuffID1','').split(',')
    assert (rules['invisibility']['buff'],rules['invisibility']['durationMs'],rules['invisibility']['phaseBuff'])==('B01Q',45000,'B09Y')
    assert rules['illusion']['orders']==2 and rules['illusion']['orderId']==852274
    assert rules['illusion']['melee']['id']=='A2XN' and rules['illusion']['ranged']['id']=='A0GR'
    assert [rules['illusion'][name]['incomingBasisPoints'] for name in ['melee','ranged']]==[20000,30000]
    assert all(rules['illusion'][name]['outgoingBasisPoints']==3500 and rules['illusion'][name]['durationMs']==75000 for name in ['melee','ranged'])
    report['cases'].append('AIsp AIvi AIsl G1O and FUO actual rewards, art, clock and mirror identities')
    forms={'I006':'I0H1','I008':'I0GX','I00J':'I0GZ','I00K':'I0H0','I007':'I0GY','I0RC':'I0RE'}
    assert set(items)=={'I0AM',*forms.values()}
    assert items['I0AM']['type']=='bottleStore' and items['I0AM']['abilityId']=='A0H6' and items['I0AM']['target']=='point'
    assert rules['bottle']['forms']==forms and rules['bottle']['full']=='I0AP'
    assert (rules['bottle']['autoMs'],rules['bottle']['refillMs'],rules['bottle']['refillRadius'])==(120000,750,750)
    assert rules['bottle']['partial']==['I0AM','I0AN','I0AO']
    for rune,ident in forms.items():
        item=items[ident]
        assert item['type']=='bottleRune' and item['runeId']==rune and item['target']=='self' and item['abilityId']=='A0H7'
    for item in items.values():
        assert item['cooldownMs']==500 and item['manaCostHundredths']==0 and item['castRange']==150
        assert all(combat.store.contains(path) for path in item['effects'])
    for name,digest in rules['sourceHashes'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest()==digest
    report['cases'].append('VTO VRO W0O VUO VPO and HPO exact six Bottle aliases, owner, slot, recharge and automatic release')
    mirror={}
    if '--mirror' in sys.argv:
        from mirror_items import build_mirror_items
        mirror=build_mirror_items(combat,economy.catalog)
        assert 'illusionRune' in mirror['I09F']
    resources=sorted(combat.resources-before)
    for resource in resources:
        assert combat.store.contains(resource)
        combat.read(resource)
    (out/'data.json').write_text(json.dumps({'items':items,'rules':rules,'powerups':powerups,'mirror':mirror},indent=2)+'\n')
    report.update(passed=True,items=list(items),resources=len(resources),paths=resources,members=combat.members,archiveEvidence={a.path.name:a.evidence for a in combat.store.archives})


if __name__ == '__main__':
    result={'passed':False,'cases':[],'nativeRuntimeObserved':False}
    try:
        verify(result)
    finally:
        (out/'source.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({'passed':result['passed'],'resources':result['resources'],'cases':result['cases']}))
