import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/ancient-apparition'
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
    from ancient_apparition_data import build_ancient_apparition
    combat = source()
    report['map'] = combat.store.archives[0].sha256
    report['jass'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jass'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    kit = build_ancient_apparition(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['id'] == 'N0HP' and hero['name'] == 'Ancient Apparition' and hero['properName'] == 'Kaldr'
    assert hero['tavern'] == 'n0LH' and hero['button'] == [2,1]
    assert hero['abilities'] == ['A1MG','A1HS','A1HQ','A1MI']
    assert kit['appearance']['rawHeroAbilityOrder'] == ['Aamk','A1HS','A1MG','A1MI','A1HQ']
    assert hero['auxiliaryAbilities'] == [{'command':5,'abilityId':'A1MN','rankSlot':3,'cooldownSlot':5,'fixedRank':1}]
    assert hero['castPointMs'] == 10 and hero['moveSpeed'] == 295 and hero['range'] == 600
    assert hero['attackPointMs'] == 450 and hero['attackMin'] == 43 and hero['attackMax'] == 54
    assert hero['attributesLevel1'] == {'STR':18,'AGI':20,'INT':25}
    assert hero['attributeGainHundredths'] == {'STR':140,'AGI':220,'INT':260}
    assert hero['model'] == hero['portrait'] == r'war3mapimported\icyghost.mdx'
    assert hero['projectile'].endswith('soulmissile.mdx')
    abilities = [kit['abilities'][ident] for ident in hero['abilities']+['A1MN']]
    feet, vortex, touch, blast, release = abilities
    assert release['name']=='Ice Blast' and release['description']=='Activate to release the Ice Blast'
    assert all(len(item['levelDescriptions'])==len(item['levels']) for item in kit['abilities'].values())
    assert '37.5' in feet['levelDescriptions'][0]
    assert [spell['hotkey'] for spell in abilities] == list('CEGTT')
    assert [spell['target'] for spell in abilities] == ['unit','point','point','point','none']
    assert [spell['button'] for spell in abilities] == [[i,2] for i in [0,1,2,3,3]]
    assert [[level['mana'] for level in spell['levels']] for spell in abilities] == [[150]*4,[80,90,100,110],[110,120,130,140],[100,125,150],[0]]
    assert [[level['cooldownMs'] for level in spell['levels']] for spell in abilities] == [[15000,13000,11000,9000],[4000]*4,[50000,42000,34000,26000],[40000]*3,[1000]]
    assert [spell['levels'][0]['castRange'] for spell in abilities] == [700,1500,800,99999,0]
    report['cases'].append('N0HP native raw order, button order, learn commands and shared T')
    assert (feet['periodUs'],feet['evaluations'],feet['freezeAfter'],feet['escapeRadius']) == (100000,[8,16,25,34],39,765)
    assert [level['damageHundredths'] for level in feet['levels']] == [3700,5000,6200,7500]
    assert [level['stunMs'] for level in feet['levels']] == [1250,2000,2750,3500]
    assert feet['marker'] == 'A1J9' and feet['buff']['id'] == 'B0CC'
    assert feet['stunAbility'] == 'A1MJ' and feet['stunBuff']['id'] == 'B0CF'
    assert feet['stunBuff']['model'].endswith('icecrown_crystal3.mdx')
    assert feet['ground']['model'].endswith('glowingrunes4.mdx') and feet['overhead']['model'].endswith('shivasenchantment.mdx')
    report['cases'].append('XO5 X15 XI5 integer division, four damage evaluations, static rune and crystal stun')
    assert (vortex['periodUs'],vortex['durationMs'],vortex['lingerUs'],vortex['radius']) == (100000,16000,500000,300)
    assert vortex['proxy']['id']=='n0HQ' and vortex['proxy']['sight']==200 and vortex['buff']['id']=='B0C5'
    assert [level['book'] for level in vortex['levels']]==['A1HZ','A1I4','A1I3','A1I6']
    assert [level['moveBasisPoints'] for level in vortex['levels']]==[1500,2000,2500,3000]
    assert [level['damageTakenBasisPoints'] for level in vortex['levels']]==[11500,12000,12500,13000]
    report['cases'].append('WU5 WQ5 WP5 WR5 WT5 timed life, actual radius and spell book pairs')
    assert (touch['radius'],touch['durationMs'],touch['attackBasisPoints'],touch['lockMs'],touch['watchMs'])==(550,30000,2000,400,2000)
    assert [level['charges'] for level in touch['levels']]==[3,4,5,6]
    assert [level['damageHundredths'] for level in touch['levels']]==[5000,6000,7000,8000]
    assert touch['hands']==['right,hand','left,hand'] and touch['buff']['id']=='B0CJ'
    assert touch['floatingText']['colorRgba']==[100,200,255,255] and touch['floatingText']['fontSizeMillionths']==24000
    assert touch['floatingText']['lifetimeMs']==1000 and touch['floatingText']['velocityMillionths']==[0,35500]
    assert touch['chargeKey']==449 and touch['lock']==4289
    assert touch['marker']=='A1HN' and touch['slowAbility']=='A1IP'
    report['cases'].append('XF5 XE5 XD5 XB5 allied hero group, watcher and weapon damage')
    assert (blast['periodUs'],blast['step'],blast['margin'],blast['arrivalRadius'])==(20000,30,50,35)
    assert (blast['minRadius'],blast['growthPerSecond'],blast['maxRadius'],blast['impactExtra'],blast['trailRadius'])==(275,50,1000,25,300)
    assert (blast['maxFlightUs'],blast['maxPeriodUs'],blast['frostPeriodUs'],blast['ticksPerPulse'])==(2000000,40000,100000,10)
    assert blast['tracer']['id']=='H0B8' and blast['tracer']['sight']==500 and blast['tracer']['height']==2
    assert blast['projectile']['id']=='h0B6' and blast['projectile']['sight']==500 and blast['projectile']['height']==150
    assert blast['scepter']['ability']=='A2QE' and blast['scepter']['upgradeAbility']=='A2QF' and blast['scepter']['itemIds']
    assert blast['scepter']['frostMs']==17000 and blast['release']=='A1MN'
    assert [level['damageHundredths'] for level in blast['levels']]==[25000,35000,45000]
    assert [level['pulseHundredths'] for level in blast['levels']]==[1250,2000,3200]
    assert [level['frostMs'] for level in blast['levels']]==[8000,9000,10000]
    assert [level['thresholdBasisPoints'] for level in blast['levels']]==[1000,1100,1200]
    assert blast['marker']=='A1JA' and blast['buff']['id']=='B0CD' and blast['book']=='A1LD'
    assert blast['removeAbility']=='Aetl' and blast['guard']==2485 and blast['shatterAttachments']==['overhead','chest','origin']
    report['cases'].append('X95 X65 X55 X45 X35 X25 WJ5 WX5 WY5 travel, Scepter and pre-damage shatter')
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
