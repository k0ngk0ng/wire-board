from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/protection-items'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from economy_data import EconomyData
from extract import model_dependencies, string_sections


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


class ProtectionArchive(Archive):
    def read_range(self, offset, length):
        key = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = ROOT / '.local/dota/cache/mpq'
        body = cache / (key + '.bin')
        record = cache / (key + '.json')
        if body.is_file() and record.is_file():
            data = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(data) == length and digest(data) == metadata['sha256']:
                self.evidence[key] = metadata['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class ProtectionStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        base = ROOT / '.local/dota'
        supplied = base / 'provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
        paths = [english, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [ProtectionArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = ProtectionStore()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['script'] = digest(combat.read(r'scripts\war3map.j'))
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['script'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for suffix, target in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                target.setdefault(ident, row)
    for name, token in [('YWO', 'YGO(GetSpellAbilityId())>0'), ('YVO', 'call O21(SFI,N90,DC1)'), ('YHO', 'return 4'), ('YGO', 'return N80'), ('IQ1', 'NPI/40'), ('IS1', 'NPI/40'), ('NYO', 'FR0[VJ0]'), ('EUO', '(4345)'), ('YPO', 'UnitResetCooldown(GetTriggerUnit())'), ('VWO', 'NNI(SFI)==false'), ('VYO', 'call VEO(P7I,W20)'), ('VXO', 'R2I(MV0/0.1)'), ('VVO', 't,MV0,false'), ('VZO', 'call VEO(SFI,WO0)')]:
        assert token in combat.function(name)
    economy = EconomyData(combat)
    economy.registration()
    report['checks'].append('supplied 6.83d map, original item aliases and script dispatch')
    from protection_items import build_protection_items
    data = build_protection_items(combat, economy.catalog)
    stages = ['I0FZ', 'I0G0', 'I0FY', 'I0FS', 'I09D', 'I0G1', 'I0P8']
    assert set(data) == set(stages + ['I09Z', 'I0HJ', 'I0AJ'])
    assert [data[item]['abilityId'] for item in stages] == ['A11F', 'A11E', 'A0S3', 'A11D', 'A11G', 'A11H', 'A2LI']
    assert [data[item]['shell'] for item in stages] == ['A11B', 'A11A', 'A0S2', 'A119', 'A11C', 'A118', 'A2LH']
    assert [data[item]['durationMs'] for item in stages] == list(range(10000, 3999, -1000))
    assert [data[item]['cooldownMs'] for item in stages] == list(range(80000, 49999, -5000))
    assert [data[item].get('nextItem') for item in stages] == stages[1:6] + [None, None]
    for item in stages:
        entry = data[item]
        native = economy.catalog[item]['nativeAbilities'][entry['abilityId']]
        assert native['code'] == 'AHwe' and native['HeroDur1'] == '9'
        assert entry['type'] == 'blackKingBar' and entry['target'] == 'self' and entry['manaCostHundredths'] == 0
        assert entry['playerKey'] == 4345 and entry['book'] == 'A0FY' and entry['immunity'] == 'A0S6' and entry['buff'] == 'B041'
        assert entry['scaleBasisPoints'] == 14000 and entry['specialScaleBasisPoints'] == 30000
        assert entry['scalePeriodUs'] == 25000 and entry['scaleSteps'] == 40
        assert entry['cleanse'] == ['BHtc', 'B02U']
        assert entry['avatarEffect']['model'] == r'abilities\spells\human\avatar\avatarcaster.mdx'
        assert entry['avatarEffect']['sequence'] == 'spell' and entry['avatarEffect']['attachment'] == 'origin'
    report['checks'].append('seven Avatar pairs, scripted floor at five, immunity marker, timed size and native AvatarCaster sequence')
    refresh = data['I0AJ']
    assert refresh['target'] == 'self' and refresh['type'] == 'refresherOrb' and refresh['abilityId'] == 'A02W'
    assert refresh['cooldownMs'] == 195000 and refresh['manaCostHundredths'] == 37500
    assert refresh['refreshEffect']['model'].endswith('feralspiritdone.mdx')
    report['checks'].append('Refresher Orb active timer, price in mana, YPO and native effect')
    ready, locked = data['I09Z'], data['I0HJ']
    assert ready['abilityId'] == 'A2VE' and ready['castRange'] == 700 and ready['target'] == 'ally'
    assert ready['cooldownMs'] == ready['durationMs'] == 17000 and ready['manaCostHundredths'] == 0
    assert locked['abilityId'] == 'A1A4' and locked['automatic'] and locked['cooldownMs'] == 18000
    for entry in [ready, locked]:
        assert entry['type'] == 'linkensSphere' and entry['readyItem'] == 'I09Z' and entry['lockedItem'] == 'I0HJ'
        assert entry['buff'] == 'B0BI' and entry['shieldAbility'] == 'A1A2' and entry['powerup'] == 'I0HM'
        assert entry['watchMs'] == 500 and entry['transferWatchMs'] == 100 and entry['rechargeMs'] == 17000
        assert entry['busyKey'] == 102 and entry['suppressionKey'] == 129
        assert entry['linkEffect']['model'] == r'effects\linkens_main.mdx' and entry['linkEffect']['attachment'] == 'chest'
        assert entry['breakEffect']['model'].endswith('dispelmagictarget.mdx')
    report['checks'].append('Linken ready and dummy aliases, shield power-up, recipient and owner polling and transfer model')
    resources = set()
    for item, entry in data.items():
        for key in ['cooldownMs', 'manaCostHundredths', 'castRange']:
            assert type(entry[key]) is int and entry[key] >= 0
        assert entry['managesVisuals'] and entry['effects'] and entry['sourceFunctions']
        assert all(combat.function(name) for name in entry['sourceFunctions'])
        for model in entry['effects']:
            resources.add(model)
            for dependency in model_dependencies(combat.read(model)):
                path = combat.resource(dependency)
                if path:
                    resources.add(path)
                    assert combat.read(path)
    report.update(models=len(set(model for entry in data.values() for model in entry['effects'])), resources=sorted(resources), sources=combat.functions)
    report['checks'].append('all original model paths and material dependencies read through the source archives')
    write('data.json', data)
    write('sources.json', {'members': combat.members, 'evidence': {archive.path.name: archive.evidence for archive in store.archives}})
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'checks': report['checks'], 'models': report['models']}))
