import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/support-items'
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
    from support_items import build_support_items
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
    items=build_support_items(combat,economy.catalog)
    expected={
        'I066':('buckler','AIda',25000,1000), 'I093':('mekansm','A0CK',45000,22500),
        'I0K6':('pipe','A1EW',60000,10000), 'I0QY':('crimsonGuard','A2YG',70000,0),
        'I0NE':('drum','A1ZW',30000,0), 'I00Z':('shivasGuard','A0T9',30000,10000),
        'I067':('armorAuraToggle','A269',0,0), 'I06A':('armorAuraToggle','A269',0,0),
        'I0P1':('armorAuraToggle','A2KG',0,0), 'I0P4':('armorAuraToggle','A2KG',0,0),
        'I0GH':('dust','AItb',60000,500),
    }
    assert set(items)==set(expected)
    for ident,active in items.items():
        assert (active['type'],active['abilityId'],active['cooldownMs'],active['manaCostHundredths'])==expected[ident]
        assert active['target']=='self' and isinstance(active['effects'],list) and isinstance(active['castRange'],int)
        assert all(combat.store.contains(value) for value in active['effects'])
        assert active['abilityId'] in economy.catalog[ident]['nativeAbilities']
        for name,digest in active['sourceHashes'].items():
            assert digest==hashlib.sha256(combat.function(name).encode('latin1')).hexdigest()
        economy.catalog[ident]['active']=active
    report['cases'].append('Eleven explicit original activations, mana, cooldown groups, target filters and source proofs')
    buckler,mek,pipe,crimson,drum,shiva,dust=[items[key] for key in ['I066','I093','I0K6','I0QY','I0NE','I00Z','I0GH']]
    assert (buckler['radius'],buckler['armorHundredths'],buckler['heroDurationMs'],buckler['durationMs'])==(750,200,25000,30000)
    assert (mek['healRadius'],mek['radius'],mek['healHundredths'],mek['lock'],mek['lockMs'])==(775,750,25000,4258,25000)
    assert mek['buff']=='B06B' and buckler['buff']=='Bdef'
    assert mek['aura']['hpRegen']==pipe['aura']['hpRegen']==400
    assert (pipe['radius'],pipe['durationMs'],pipe['shieldHundredths'],pipe['lock'],pipe['lockMs'])==(925,12000,40000,4278,50000)
    assert pipe['buffs']==['B0BT','B0BU'] and pipe['carrier']=='A1EV'
    assert pipe['shieldArt']['model'].endswith('gaiashield.mdx')
    assert (crimson['radius'],crimson['durationMs'],crimson['armorHundredths'],crimson['lock'],crimson['lockMs'])==(775,10000,200,4346,70000)
    assert (crimson['block']['reduction'],crimson['block']['chanceBasisPoints'])==(5000,10000)
    assert (crimson['melee']['reduction'],crimson['ranged']['reduction'],crimson['melee']['chanceBasisPoints'])==(4000,2000,8000)
    assert crimson['passiveArmorHundredths']==500 and crimson['shieldArt']['model'].endswith('crimsonguardtarget.mdx')
    assert crimson['explicitSounds']['supportCrimson']['paths'][0].endswith('innerfirebirth.wav')
    report['cases'].append('Native armor tiers, script healing and YSO, YLO, YXO recipient lockouts')
    assert (drum['radius'],drum['durationMs'],drum['moveBasisPoints'],drum['attackBasisPoints'])==(925,6000,1000,1000)
    assert drum['emptyId']=='I0NK' and drum['aura']['radius']==900 and drum['aura']['moveBasisPoints']==500
    assert (shiva['periodUs'],shiva['steps'],shiva['step'],shiva['probeRadius'],len(shiva['offsets']))==(60000,37,21,150,37)
    assert shiva['offsets'][0]==shiva['offsets'][-1]==[1000000,0]
    assert (shiva['durationMs'],shiva['moveBasisPoints'],shiva['damageHundredths'])==(4000,4000,20000)
    assert shiva['wave']['id']=='h091' and shiva['wave']['sight']==800 and shiva['aura']['attackPenalty']==4000
    for normal,limited in [('I067','I06A'),('I0P1','I0P4')]:
        for before_id,after_id in [(normal,limited),(limited,normal)]:
            active=items[before_id]
            assert active['transformTo']==after_id and active['aura']['heroesOnlyArmor']==(before_id==limited)
            assert (active['aura']['armorHundredths'],active['aura']['manaRegen'],active['aura']['radius'])==(200,65,900)
    report['cases'].append('Janggo A1ZX, Shiva sweep and NVO source-preserving ring transformations')
    assert (dust['radius'],dust['durationMs'],dust['watchRadius'],dust['moveBasisPoints'])==(1050,12000,1075,1500)
    assert (dust['buff'],dust['slowAbility'],dust['slowBuff'])==('Bdet','A2SJ','B0GR')
    assert dust['gem']['id']=='I04D' and dust['gem']['radius']==1100 and dust['gem']['indicator']['attachment']=='overhead'
    assert dust['sentry']['unit']=='oeye' and dust['sentry']['radius']==850
    assert economy.catalog['I05H']['active']['type']=='ward'
    report['cases'].append('Gem and Sentry native Adet, AItb application and separate MIO monitoring')
    resources=sorted(combat.resources-before)
    for resource in resources:
        assert combat.store.contains(resource)
        combat.read(resource)
    (out/'data.json').write_text(json.dumps(items,indent=2)+'\n')
    report.update(passed=True,items=list(items),resources=len(resources),paths=resources,members=combat.members,archiveEvidence={a.path.name:a.evidence for a in combat.store.archives})


if __name__ == '__main__':
    result = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
    try:
        verify(result)
    finally:
        (out / 'source.json').write_text(json.dumps(result, indent=2)+'\n')
    print(json.dumps({'passed': result['passed'], 'resources': result['resources'], 'cases': result['cases']}))
