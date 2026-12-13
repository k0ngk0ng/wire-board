import sys
sys.dont_write_bytecode = True
import hashlib
import json
from pathlib import Path
import re
import subprocess
from decimal import Decimal

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/creep-aggro'
cache = out / 'cache/mpq'
cache.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore, normalize
from extract import slk, string_sections


class SourceArchive(Archive):
    def read_range(self, offset, length):
        self.cache = cache
        if offset < 0 or length < 0 or offset + length > self.path.stat().st_size:
            raise ValueError('MPQ read exceeds file boundaries')
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        original = root / '.local/dota/cache/mpq'
        body_path = original / (prefix + '.bin')
        record_path = original / (prefix + '.json')
        if body_path.is_file() and record_path.is_file():
            body = body_path.read_bytes()
            record = json.loads(record_path.read_text())
            if len(body) == length and hashlib.sha256(body).hexdigest() == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        return super().read_range(offset, length)


class SourceStore(AssetStore):
    def __init__(self):
        self.root = root
        source = root / '.local/dota/source'
        paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [SourceArchive(path, root) for path in paths if path.is_file()]
        self.sources = {}


report = {'passed': False, 'scope': 'Authenticated original map JASS creep aggro and independent native UnitWeapons/Misc fields', 'cases': [], 'nativeRuntimeObserved': False}
try:
    store = SourceStore()
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    raw = store.read(r'scripts\war3map.j')
    assert hashlib.sha256(raw).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    text = raw.decode('latin1').replace('\r\n', '\n').replace('\r', '\n')
    functions = {match[1]: match[0] for match in re.finditer(r'^function (\w+) takes[^\n]*\n.*?^endfunction', text, re.M | re.S)}
    assert 'TriggerRegisterEnterRegion(t,S5O,Condition(function ULI))' in functions['main'] and 'Condition(function CJ2)' in functions['main']
    assert 'RRI(GetTriggerUnit())' in functions['CJ2'] and 'IsUnitIllusion(SFI)==false' in functions['RRI']
    excluded_heroes = [int(value).to_bytes(4, 'big').decode('ascii') for value in re.findall(r'GetUnitTypeId\(SFI\)!=(\d+)', functions['RRI'])]
    assert excluded_heroes == ['H00M', 'N0MM', 'H00Y', 'H07G', 'H0B8']
    assert 'EVENT_UNIT_ISSUED_TARGET_ORDER' in functions['CY2'] and 'EVENT_UNIT_ATTACKED' in functions['CY2']
    report['cases'].append('authenticated-real-hero-world-entry-registers-target-order-and-attacked-with-five-helper-exclusions')
    orders = [int(value) for value in re.findall(r'CW2==(\d+)', functions['CV2'])]
    assert orders == [851983, 851971]
    for fragment in ['IsUnitType(P8I,UNIT_TYPE_HERO)==true', 'IsUnitIllusion(P8I)==false', 'IsUnitEnemy(P8I,GetOwningPlayer(SFI))', 'IsUnitVisible(SFI,GetOwningPlayer(P8I))', 'RC0[CF2]==null or RC0[CF2]==P8I or IC1(RC0[CF2])']:
        assert fragment in functions['CV2']
    assert 'if C92(SFI)==false then' in functions['CX2'] and 'GetAttacker()' in functions['CX2']
    assert 'GetOwningPlayer(SWI)==BO[0]' in functions['C92'] and 'GetOwningPlayer(SWI)==CO[0]' in functions['C92']
    report['cases'].append('attack-or-smart-target-order-visible-issuer-enemy-real-hero-and-separate-non-faction-attacked-event')
    radius = int(re.search(r'GroupEnumUnitsInRange\(g,GetUnitX\(Z4O\),GetUnitY\(Z4O\),(\d+)', functions['CH2'])[1])
    excluded_units = [int(value).to_bytes(4, 'big').decode('ascii') for value in re.findall(r'id==(\d+)', functions['CC2'])]
    assert radius == 500 and excluded_units == ['ebal', 'e026', 'umtw', 'u00R']
    assert 'GetUnitUserData(GetFilterUnit())==0' in functions['CC2'] and 'IsUnitEnemy(GetFilterUnit(),GetOwningPlayer(RE0))' in functions['CC2']
    assert 'IsUnitVisible' not in functions['CC2'] and 'UNIT_TYPE_STRUCTURE' not in functions['CC2']
    assert 'IssueTargetOrder(GetEnumUnit(),"attack",RE0)' in functions['CB2'] and 'SetUnitUserData(GetEnumUnit(),RF0)' in functions['CB2']
    report['cases'].append('attacker-centered500-group-faction-computer-userdata-zero-and-four-original-siege-exclusions')
    duration_ms = int(Decimal(re.search(r'TimerStart\(.*?,([\d.]+),false,function CE2\)', functions['CH2'])[1]) * 1000)
    assert duration_ms == 2000 and 'set RC0[CF2]=Z4O' in functions['CH2']
    assert 'if CZ2!=null and CZ2!=Z4O then' in functions['CH2'] and 'set RC0[CF2]=null' in functions['CE2']
    assert 'ForGroup(CG2,function CA2)' in functions['CE2'] and 'GroupClear(CG2)' in functions['CE2']
    assert 'SetUnitUserData(GetEnumUnit(),0)' in functions['CA2'] and 'IssuePointOrderLoc(GetEnumUnit(),"attack",(O2[GetUnitAbilityLevel((GetEnumUnit()),I2)]))' in functions['CA2']
    assert 'GetUnitCurrentOrder(GetEnumUnit())==0' in functions['CD2'] and 'GetUnitAcquireRange(GetEnumUnit())' in functions['CD2']
    assert 'set I2=1093678663' in functions['main']
    report['cases'].append('per-defender-two-second-target-lock-old-group-release-and-original-a06g-lane-return-not-three-second-cooldown')
    weapons = slk(store.read(r'Units\UnitWeapons.slk'))
    assert 'PLAYER_STATE_OBSERVER' in functions['Z91'] and 'set C2=true' in functions['Z91']
    assert 'if C2 then' in functions['DO2'] and 'TriggerRegisterUnitInRange(t,u,600' in functions['DO2']
    assert text.count('set C2=true') == 1
    towers = {row['type'] for row in json.loads((root / '.local/dota/assets/combat.json').read_bytes())['structures'] if row['role'] == 'tower'}
    assert len(towers) == 8 and {int(weapons[key]['acquire']) for key in towers} == {700}
    ids = ['esen', 'ugho', 'edry', 'unec', 'e00V', 'u001', 'e00W', 'u002', *excluded_units]
    acquire = {ident: int(Decimal(weapons[ident]['acquire'])) for ident in ids}
    assert acquire == {'esen': 500, 'ugho': 500, 'edry': 800, 'unec': 600, 'e00V': 500, 'u001': 500, 'e00W': 800, 'u002': 600, 'ebal': 800, 'e026': 800, 'umtw': 800, 'u00R': 800}
    native_misc = string_sections(store.read(r'Units\MiscGame.txt'))['Misc']
    map_misc = string_sections(store.read('war3mapMisc.txt'))['Misc']
    assert native_misc['CallForHelp'] == '600' and native_misc['CreepCallForHelp'] == '600'
    assert map_misc['GuardDistance'] == '600.0' and map_misc['MaxGuardDistance'] == '600.0' and map_misc['GuardReturnTime'] == '3.0'
    assert not store.archives[0].contains('war3map.w3u')
    report['cases'].append('native-acquisition500800600-and-map-guard600-three-seconds-remain-distinct-from-custom-help')
    assert 'CW2==851983 or CW2==851971' in functions['CV2'] and 'EVENT_PLAYER_UNIT_SPELL_CAST' in functions['H55']
    assert '((4277))' in functions['H55'] and 'GetAttacker()' in functions['H55']
    report['cases'].append('manual-orb-cast-is-not-target-attack-order-while-native-attacked-emission-remains-explicitly-unproven')
    expected = {'radius': radius, 'durationMs': duration_ms, 'attackOrderId': orders[0], 'smartOrderId': orders[1], 'excludedUnitTypes': excluded_units, 'excludedHeroTypes': excluded_heroes, 'acquireRanges': acquire}
    (out / 'data.json').write_text(json.dumps({'expectedProfile': expected, 'functions': {name: functions[name] for name in ['RRI', 'CJ2', 'CY2', 'CV2', 'CX2', 'CH2', 'CC2', 'CB2', 'CD2', 'CE2', 'CA2', 'C92']}, 'nativeRuntimeObserved': False}, indent=2) + '\n')
    module_url = (root / 'games/dota/shared/creep-aggro.mjs').as_uri()
    result = subprocess.run(['node', '--input-type=module', '-e', 'const {creepAggroProfile}=await import(' + json.dumps(module_url) + ');console.log(JSON.stringify(creepAggroProfile));'], capture_output=True, text=True, cwd=root)
    assert result.returncode == 0, result.stderr
    profile = json.loads(result.stdout)
    assert all(profile[key] == value for key, value in expected.items())
    assert profile['nativeRuntimeObserved'] is False and profile['nativeManualOrbAttackEventVerified'] is False
    report['cases'].append('exported-independent-profile-matches-original-source-and-preserves-native-unknown-flags')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
