from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/tusk'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    import archive
    from combat_data import CombatData
    from hero_data import build_hero
    from tusk_data import build_tusk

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
    data = build_tusk(combat)
    spec = data['heroSpec']
    assert spec['id'] == 'E02I' and spec['key'] == 'tusk' and spec['tavern'] == 'n01P' and spec['button'] == [1,1]
    assert spec['abilities'] == ['A1YO','A1S7','A1YR','A1YQ']
    assert spec['auxiliaryAbilities'] == [{'command':5,'abilityId':'A2XK','rankSlot':1,'cooldownSlot':5,'fixedRank':1}]
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Tuskarr' and hero['properNames'] == ['Ymir']
    assert hero['attributesLevel1'] == {'STR':23,'AGI':23,'INT':18}
    assert hero['attributeGainHundredths'] == {'STR':230,'AGI':210,'INT':170}
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 360 and hero['castPointMs'] == 100
    assert hero['model'].endswith('tuskarlord.mdx') and hero['portrait'].endswith('tuskarlord_portrait.mdx')
    assert [hero[key] for key in ['moveSpeed','attackMin','attackMax','range','attackProjectileSpeed']] == [305,50,54,128,0]
    spells = [data['abilities'][key] for key in [*spec['abilities'],'A2XK']]
    assert [spell['button'] for spell in spells] == [[0,2],[1,2],[2,2],[3,2],[1,2]]
    assert [spell['hotkey'] for spell in spells] == list('EWFRW')
    assert [spell['target'] for spell in spells] == ['point','unit','none','none','none']
    assert [len(spell['levels']) for spell in spells] == [4,4,4,3,1]
    assert [spell['minHeroLevel'] for spell in spells] == [1,1,1,6,1]
    assert [spell['levelSkip'] for spell in spells[:4]] == [2,2,2,5]
    report['cases'].append('E02I Ymir, n01P and native skill and auxiliary slots')
    shards, snow, sigil, punch, release = spells
    assert shards['periodUs'] == 20000 and shards['stepFixed'] == 22*256 and shards['arrival'] == 40 and shards['radius'] == 225
    assert shards['projectile'] == 'h0CS' and data['summonedUnits']['h0CS']['model'].endswith('icebolt.mdx')
    assert [r['damageHundredths'] for r in shards['levels']] == [7000,14000,21000,28000]
    assert [r['cooldownMs'] for r in shards['levels']] == [18000,16000,14000,12000]
    assert all(r['castRange'] == 1800 and r['mana'] == 120 for r in shards['levels'])
    assert shards['mapBounds'] == [-7502,-7886,7502,7374]
    assert shards['angles'] == [0,-40,-80,40,80] and shards['originOffset'] == 50 and shards['wallRadius'] == 200
    wall = shards['wall']
    assert wall['id'] == 'B006' and wall['model'].endswith('icecrown_crystal0.mdx')
    assert wall['scaleBasisPoints'] == 6000 and wall['variation'] == 1 and wall['durationMs'] == 7000
    assert wall['vertexColor'] == [150,150,255] and wall['occlusionHeight'] == 0 and wall['hpHundredths'] == 999900
    assert wall['pathing']['texture'] == r'pathtextures\8x8round.tga' and wall['pathing']['width'] == wall['pathing']['height'] == 8
    assert all(art['attachment'] == 'chest' and art['sequence'] == 'death' for art in shards['impacts'])
    assert [art['model'].split('\\')[-1] for art in shards['impacts']] == ['chainfreeze_f6.mdx','frostwyrmmissile.mdx']
    report['cases'].append('T05 through impact and SP5 original five 8x8 physical ice blockers')
    assert snow['projectile'] == 'h0C3' and data['summonedUnits']['h0C3']['model'].endswith('snowball_1.mdx')
    assert snow['proxy'] == 'e00E' and snow['stun'] == 'A0X6' and snow['stunBuff'] == 'BPSE'
    assert snow['marker'] == 'A04R' and snow['loadAbility'] == 'Abun' and snow['release'] == 'A2XK'
    assert snow['periodUs'] == 20000 and snow['autoLoadRadius'] == 125 and snow['manualRadius'] == 425 and snow['manualOrderId'] == 851971
    assert snow['loadEvaluations'] == 200 and snow['travelEvaluations'] == 150 and snow['scanPeriod'] == 5
    assert snow['minimumSpeed'] == 133 and snow['speedRatio'] == 15000 and snow['passengerSpeed'] == 100
    assert snow['scaleBase'] == 25000 and snow['scaleMax'] == 100000 and snow['scalePerSecond'] == 10000
    assert snow['treeExtent'] == 300 and snow['radius'] == 225 and snow['radiusPerSecond'] == 40
    assert snow['disableHelpKey'] == 139 and snow['excludedMarker'] == 'A04R'
    assert [value['model'] for value in snow['impacts']] == [value['model'] for value in shards['impacts']]
    assert all(value['attachment'] == 'origin' for value in snow['impacts'])
    assert [r['damageHundredths'] for r in snow['levels']] == [8000,12000,16000,20000]
    assert [r['passengerDamageHundredths'] for r in snow['levels']] == [2000,3000,4000,5000]
    assert [r['stunMs'] for r in snow['levels']] == [500,750,1000,1250]
    assert [r['stunLevel'] for r in snow['levels']] == [2,3,4,6]
    assert [r['cooldownMs'] for r in snow['levels']] == [21000,20000,19000,18000]
    assert all(r['mana'] == 75 and r['castRange'] == 1250 for r in snow['levels'])
    assert release['name'] == 'Release Snowball' and release['levels'][0]['cooldownMs'] == release['levels'][0]['mana'] == 0
    report['cases'].append('TW5 and TV5 passenger admission, TZ5 release, TC5 and TA5 rolling impact')
    assert sigil['followMs'] == 200 and sigil['radius'] == 600 and sigil['buff'] == 'B0DQ'
    assert sigil['fixedHitPoints'] == {'hero':100,'unit':25}
    assert [r['unit'] for r in sigil['levels']] == ['o01J','o01K','o01L','o01M']
    assert [r['aura'] for r in sigil['levels']] == ['A1YS','A1YU','A1YV','A1YT']
    assert [r['buff'] for r in sigil['levels']] == ['B0DT','B0DU','B0DS','B0DR']
    assert [r['moveSlowBasisPoints'] for r in sigil['levels']] == [1000,1500,2000,2500]
    assert [r['attackSlowBasisPoints'] for r in sigil['levels']] == [3000,4000,5000,6000]
    assert [data['summonedUnits'][r['unit']]['hp'] for r in sigil['levels']] == [3,3,4,4]
    assert all(r['mana'] == 75 and r['durationMs'] == 30000 and r['cooldownMs'] == 50000 for r in sigil['levels'])
    assert sigil['auraEffect']['model'].endswith('snowflakes_base.mdx') and sigil['buffEffect']['model'].endswith('generalauratarget.mdx')
    report['cases'].append('ANsg original flying units, TK5 follow order and AOae native levels')
    assert punch['armMs'] == 10000 and punch['targetMs'] == 2000 and punch['bookMs'] == 100
    assert punch['minimumExclusive'] == 3000 and punch['threshold'] == 5000 and punch['periodUs'] == 10000
    assert punch['apex'] == 50 and punch['landing'] == 100 and punch['height'] == 700
    assert [(book['id'],book['nested'],book['criticalBasisPoints']) for book in punch['books']] == [('A1UH','A1UL',35000),('A1UI','A1UM',35000)]
    assert punch['noFly'] == ['H00F','H00E','H00G','O017'] and punch['stunMs'] == 1000
    assert punch['stun'] == 'A1UP' and punch['stunBuff'] == 'BPSE'
    assert punch['slowBook'] == 'A204' and punch['slowBuff'] == 'B0DY' and punch['moveSlowBasisPoints'] == 4000
    assert [r['slowMs'] for r in punch['levels']] == [2000,3000,4000]
    assert [r['mana'] for r in punch['levels']] == [50,75,100] and [r['cooldownMs'] for r in punch['levels']] == [20000,16000,12000]
    assert punch['text'] == 'WALRUS PUNCH !!' and punch['floatingText']['lifetimeMs'] == 3500
    assert [art['attachment'] for art in punch['impacts']] == ['overhead','head','left,hand','right,hand','chest','origin']
    assert punch['weapon']['model'].endswith('walruspunchweaponfx.mdx') and punch['lift']['model'].endswith('freezingbreathmissile.mdx')
    sound = data['explicitSounds'][punch['soundKey']]
    assert sound['paths'][0].endswith('pl_impact_stun.mp3') and sound['source']['distanceCutoff'] == 2000 and sound['source']['is3d']
    report['cases'].append('T65 targeting, T45 settlement and T25 native lift with UYI, IO1 and AX1')
    assert {'SP5','T05','T15','P11','T25','T35','T45','T65','PO1','TC5','TV5','TW5','P21','TK5','TJ5','TY5','P31'} <= set(combat.functions)
    assert all(not value['nativeRuntimeObserved'] and value['pendingNativeChecks'] for value in spells)
    report.update({'passed': True, 'map': map_file.path.name, 'mapSha256': map_file.sha256, 'hero': hero, 'functions': combat.functions, 'resources': data['resources'], 'archiveEvidence': {item.path.name:item.evidence for item in combat.store.archives}})
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'functions': len(report['functions']), 'resources': len(report['resources'])}))
