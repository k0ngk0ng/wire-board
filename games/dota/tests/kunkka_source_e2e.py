import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/kunkka'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d H06S raw objects, hero functions, Ghost Ship variants and original effect resources', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from kunkka_data import build_kunkka

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/provided/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = combat.read(r'scripts\war3map.j')
    assert hashlib.sha256(script).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['map'] = {'path': str(source.path.relative_to(root)), 'sha256': source.sha256, 'reaRangeEvidence': source.evidence}
    foreign = combat.resource(r'Units\Human\HeroPaladin\HeroPaladin.mdx')
    kit = build_kunkka(combat)
    hero, spells = kit['resolvedHero'], kit['abilities']
    assert hero['id'] == 'H06S' and hero['name'] == 'Admiral' and 'Kunkka' in hero['properNames'] and len(hero['properNames']) == 9
    assert hero['tavern'] == 'n01B' and hero['button'] == [0, 0]
    assert kit['registrationOrder'] == ['TG1', 'TH1', 'TZ1', 'TV1']
    assert hero['abilities'] == ['A136', 'A13T', 'A11N', 'A11K']
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A13D', 'rankSlot': 2, 'cooldownSlot': 5, 'fixedRank': 1}]
    assert hero['primary'] == 'STR' and hero['attackPointMs'] == hero['castPointMs'] == 400
    assert hero['range'] == 128 and hero['attackProjectileSpeed'] == 0
    assert hero['model'] == r'units\other\proudmoore\proudmoore.mdx' and hero['portrait'].endswith(r'\proudmoore_portrait.mdx')
    assert kit['appearance']['sequences']['spell']['durationMs'] == 2167
    assert all(key in kit['explicitSounds'] for key in ['kunkkaSelect', 'kunkkaMove', 'kunkkaAttack', 'kunkkaReady', 'kunkkaDisableHelp'])
    shared = {path for sounds in [kit['explicitSounds'], kit['modelSoundDependencies']] for sound in sounds.values() for path in sound['paths']}
    assert foreign not in kit['resources'] and all(name in shared and name.endswith('.wav') for name in kit['resources'] if 'heropaladin' in name)
    assert kit['modelSoundDependencies']['DPAL']['models'] == [hero['model']]
    spells_list = [spells[key] for key in [*hero['abilities'], 'A13D']]
    torrent, tide, mark, ship, recall = spells_list
    assert [a['researchHotkey'] for a in spells_list[:4]] == ['E', 'D', 'X', 'T']
    assert [a['target'] for a in spells_list] == ['point', 'passive', 'unit', 'point', 'none']
    assert [a['nativeFields']['code'] for a in spells_list] == ['AHbz', 'AEev', 'ANcl', 'ANcl', 'ANcl']
    report['cases'].append('H06S point 46 original tavern, four skills, return command, model, portrait and voices')
    assert all(a['mana'] == 120 and a['castRange'] == 1500 and a['aoe'] == 225 and a['cooldownMs'] == 12000 for a in torrent['levels'])
    assert torrent['delayUs'] == 1600000 and torrent['radius'] == 250 and torrent['warningCount'] == 6 and torrent['warningRadius'] == 40
    assert torrent['periodUs'] == 30000 and torrent['cleanupEvaluation'] == 51 and torrent['pulseEvery'] == 5
    assert torrent['apex'] == 500 and torrent['apexEvaluation'] == 25 and torrent['curveMilli'] == 600
    assert torrent['visionMs'] == 4000 and torrent['visionRadius'] == 400
    assert torrent['warning']['model'].endswith(r'\illidanwaterspawnfootprint.mdx')
    assert [v['model'] for v in torrent['impacts']] == [r'objects\spawnmodels\naga\nagadeath\nagadeath.mdx', r'effects\tidalerruption.mdx']
    assert torrent['ubersplat']['id'] == 'THNN' and torrent['ubersplat']['texture'].endswith(r'\thunderclapubersplat.blp')
    assert torrent['ubersplat']['scale'] == 200 and torrent['ubersplat']['decayUs'] == 1500000
    assert torrent['slow']['ability'] == 'A11L' and torrent['slow']['buff']['id'] == 'B09Q' and torrent['proxy'] == 'e00E'
    assert len(torrent['fixedHeightTypes']) == 4 and len(torrent['allowedAncientTypes']) == 8 and torrent['excludedMarker'] == 'A04R'
    assert [a['initialHundredths'] for a in torrent['levels']] == [6000, 9000, 12000, 15000]
    assert [a['pulseHundredths'] for a in torrent['levels']] == [600, 900, 1200, 1500]
    assert [a['slowMs'] for a in torrent['levels']] == [1000, 2000, 3000, 4000]
    assert all(a['slowBasisPoints'] == 3500 for a in torrent['levels'])
    report['cases'].append('P82, P72, P62 and P52 warning, eruption, vision, arc, damage and carrier slow')
    assert tide['kind'] == 'passive' and tide['periodUs'] == 500000 and tide['watchUs'] == 2500000 and tide['thresholdHundredths'] == 4000
    assert tide['bonusAbility'] == 'A11O' and tide['artAbility'] == 'A11R' and set(tide['specialTypes']) == {'umtw', 'ebal'}
    assert [a['bonusHundredths'] for a in tide['levels']] == [1500, 3000, 4500, 6000]
    assert [a['cooldownMs'] for a in tide['levels']] == [13000, 10000, 7000, 4000]
    assert [a['book'] for a in tide['levels']] == ['A147', 'A148', 'A11U', 'A149']
    assert [a['cleave'] for a in tide['levels']] == ['A146', 'A145', 'A11S', 'A144']
    assert [a['aoe'] for a in tide['levels']] == [500, 500, 500, 600]
    assert all(a['damageBasisPoints'] == 10000 for a in tide['levels'])
    assert [a['attachment'] for a in tide['weaponEffects']] == ['hand right', 'weapon']
    assert tide['impact']['model'].endswith(r'\waterelementalmissile.mdx')
    report['cases'].append('PG2, PF2, PC2, PB2 and PA2 first learn, strict cooldown, watcher, bonus and cleave')
    assert [a['castRange'] for a in mark['levels']] == [350, 550, 750, 1000]
    assert [a['cooldownMs'] for a in mark['levels']] == [19000, 16000, 13000, 10000] and all(a['mana'] == 80 for a in mark['levels'])
    assert mark['allyUs'] == 8000000 and mark['enemyUs'] == 4000000 and mark['markerKey'] == 4401 and mark['markerMs'] == 5000
    assert mark['visionUnit'] == 'o01Z' and mark['visionMs'] == 5000 and mark['visionBuff'] == 'BTLF'
    assert mark['ubersplat']['texture'] == r'fonts\x.blp' and mark['ubersplat']['scale'] == 45 and mark['ubersplat']['createColor'] == [255, 0, 0, 255]
    assert mark['effect']['model'] == r'effects\blacktide.mdx' and mark['effect']['attachment'] == 'overhead'
    assert mark['disableHelpKey'] == 139 and mark['returnLockKey'] == 704 and mark['disableHelpError']['text']
    assert mark['animation'] == recall['animation'] == '' and mark['button'] == recall['button'] == [2, 2] and recall['hotkey'] == 'X'
    assert recall['levels'][0]['mana'] == 0 and recall['levels'][0]['cooldownMs'] == 5000
    report['cases'].append('PV2, PW2, PZ2 and PH2 separate ally and enemy return, timed vision, original X image')
    assert [a['mana'] for a in ship['levels']] == [150, 200, 250] and all(a['castRange'] == 1000 for a in ship['levels'])
    assert [a['cooldownMs'] for a in ship['levels']] == [60000, 50000, 40000]
    assert [a['damageHundredths'] for a in ship['levels']] == [40000, 50000, 60000]
    assert ship['models'] == ['h06U', 'h0DJ'] and ship['wake'] == 'h06V' and ship['roll'] == [0, 5, 0]
    assert ship['effect']['model'] == r'war3mapimported\whirlpool.mdx'
    assert ship['offset'] == 1000 and ship['periodUs'] == 20000 and ship['stepHundredths'] == 1333 and ship['boundsMargin'] == 50
    assert ship['wakeEnd'] == 140 and ship['crash'] == 150 and ship['radius'] == 450 and ship['rumRadius'] == 425
    assert ship['stun']['ability'] == 'A0X6' and ship['stun']['rank'] == 7 and ship['stun']['buff']['id'] == 'BPSE'
    assert ship['stun']['heroMs'] == ship['stun']['unitMs'] == 1400 and ship['proxy'] == 'e00E'
    assert ship['damageProfile'] == torrent['damageProfile'] == {'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'p6iMode': 1}
    units = kit['summonedUnits']
    assert set(units) == {'e00E', 'o01Z', 'h06U', 'h0DJ', 'h06V'} and units['o01Z']['modelFree']
    assert units['h06V']['model'] == r'effects\boatwave.mdx'
    assert all(units[key]['sight']['day'] == 400 and 'Aloc' in units[key]['nativeAbilityIds'] for key in ['h06U', 'h0DJ', 'h06V'])
    report['cases'].append('PP2, PS2, PN2 and DD1 original ship, wake, opacity, movement and victim-owned stun')
    rum = ship['rum']
    assert rum['book'] == 'A126' and rum['children'] == ['A12D', 'A125'] and rum['buff']['id'] == 'B09U'
    assert rum['speedBasisPoints'] == 1000 and rum['deferBasisPoints'] == 5000
    assert [e['attachment'] for e in rum['effects']] == ['overhead', 'head', 'chest']
    assert rum['durationUs'] == 10000000 and rum['recordUs'] == 10010000 and rum['periodUs'] == 1000000 and rum['installments'] == 10 and rum['minimumHundredths'] == 100
    report['cases'].append('PM2, PL2, PJ2, PX2, AH1 and AG1 speed, incoming life change and nonlethal debt')
    remaining = set(kit['resources'])
    members = {}
    while remaining:
        name = remaining.pop()
        content = combat.read(name)
        members[name] = combat.members[name]
        for dependency in model_dependencies(content):
            path = normalize(dependency)
            assert combat.store.contains(path), path
            if path not in members:
                remaining.add(path)
    assert members and set(kit['resources']) <= combat.resources and kit['pendingNativeChecks']
    assert kit['nativeRuntimeObserved'] is False
    report.update(passed=True, resources=members, functions=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['cases'].append('recursive-original-model-and-sound-resource-closure')
    (out / 'data.json').write_text(json.dumps(kit, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
