import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/roshan-leash'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d Roshan spawn, attack region, guard and home checks', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import string_sections
    import re
    from economy_data import EconomyData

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
    raw = {key: combat.function(key) for key in ['NQO', 'B4O', 'B5O', 'BEO', 'AD2', 'N1I']}
    main = combat.function('main')
    report['jass'] = raw
    assert all('set N0=CreateUnitAtLoc(Player(12),1848651852,BFO,bj_UNIT_FACING)\ncall SetUnitAcquireRange(N0,150)\ncall B5O(N0)' in body for body in [main, raw['NQO'], raw['BEO']])
    assert 'TriggerRegisterTimerEvent(t,10,true)' in raw['B5O'] and 'SaveBoolean(LY,(S5I),(91),(true))' in raw['B5O']
    assert re.findall(r'RegionAddRect\(r,(\w+)\)', raw['B4O']) == ['PA', 'QA', 'PB']
    assert 'if IsUnitInRegion(r,u)==false then\nif(LoadBoolean(LY,(S5I),(91)))==true then\ncall SaveBoolean(LY,(S5I),(91),(false))\nelse\ncall SetUnitX(u,GetRectCenterX(P4))\ncall SetUnitY(u,GetRectCenterY(P4))\ncall SaveBoolean(LY,(S5I),(91),(true))\nendif\nendif' in raw['B4O']
    report['cases'].append('NQO main and BEO acquire 150, B5O flag true, B4O checks at 10 seconds with no inside reset')
    assert 'set DO=Player(12)' in main and 'TriggerRegisterPlayerUnitEvent(t,DO,EVENT_PLAYER_UNIT_ATTACKED,Condition(function N1I))\ncall TriggerAddCondition(t,Condition(function AD2))' in main
    assert 'if GetUnitTypeId(GetTriggerUnit())==1848651852 then' in raw['AD2']
    assert 'call KillUnit(GetAttacker())' in raw['AD2'] and 'IsUnitInRegion(R60,GetAttacker())==false' in raw['AD2'] and 'IssueImmediateOrder(GetAttacker(),"stop")' in raw['AD2']
    regions = re.findall(r'RegionAddRect\(R60,(\w+)\)', main)
    assert regions == ['M5', 'N5', 'S5', 'T5', 'R5', 'P5', 'Q5', 'U5', 'I6']
    report['cases'].append('AD2 attack admission uses separate R60 union and illusion kill')
    misc = string_sections(combat.read('war3mapMisc.txt'))['Misc']
    assert [misc[key] for key in ['GuardDistance', 'MaxGuardDistance', 'GuardReturnTime']] == ['600.0', '600.0', '3.0']
    report['misc'] = {key: value for key, value in misc.items() if 'guard' in key.lower()}
    comments = combat.read(r'Units\MiscGame.txt').decode('latin1').splitlines()
    first = next(index for index, line in enumerate(comments) if "strayed 'GuardDistance'" in line)
    report['nativeGuardDescription'] = [line.strip() for line in comments[first:first + 7]]
    assert "If a creep goes beyond 'MaxGuardDistance' then it always returns home" in ' '.join(report['nativeGuardDescription'])
    report['cases'].append('Original map GuardDistance, MaxGuardDistance and GuardReturnTime fields')
    economy = EconomyData(combat)
    rule = economy.build()['roshan']
    assert rule['unit']['id'] == 'n00L' and rule['acquireRange'] == 150
    assert rule['spawn'] == [4176, -2288] and rule['pitRect'] == economy.rects['P4']
    assert rule['leashCheckMs'] == 10000 and rule['leashRegions'] == [economy.rects[key] for key in ['PA', 'QA', 'PB']]
    assert rule['leashPolicy'] == 'secondOutsideThenAlternatingOutsideChecksWithoutInsideReset'
    assert rule['outsideChecksBeforeReturn'] == 2 and rule['attackRegions'] == [economy.rects[key] for key in regions]
    assert (rule['guardDistance'], rule['maxGuardDistance'], rule['guardReturnMs']) == (600, 600, 3000)
    assert rule['attackError'] == {'text': 'You cannot attack Roshan from here', 'sound': 'supportError', 'durationMs': 2000, 'position': [50, -100], 'color': [255, 255, 204, 0]}
    report['cases'].append('Emitted economy model agrees with original spawn, map guard, attack and return rules')
    report['source'] = {k: v for k, v in combat.members.items() if k in ['war3mapMisc.txt', r'Units\MiscGame.txt', r'scripts\war3map.j', r'Units\UnitBalance.slk', r'Units\UnitWeapons.slk']}
    (out / 'data.json').write_text(json.dumps(rule, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
