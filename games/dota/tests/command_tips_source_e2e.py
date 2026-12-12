import hashlib
import csv
import gzip
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
OUT = BASE / 'validation/command-tips/source'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData


def digest(body):
    return hashlib.sha256(body).hexdigest()


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


class ScopedArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        cache = BASE / 'cache/mpq'
        body, record = cache / (key + '.bin'), cache / (key + '.json')
        if body.is_file() and record.is_file():
            data, meta = body.read_bytes(), json.loads(record.read_bytes())
            if len(data) == length and digest(data) == meta['sha256']:
                self.evidence[key] = meta['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class ScopedStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        names = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
        self.archives = [ScopedArchive(file, OUT) for file in [BASE / 'provided/DotA v6.83d.w3x', *(BASE / 'source' / name for name in names)]]
        self.sources = {}


def rank(values, index):
    return values[min(index, len(values) - 1)]


def native(row, key):
    value = next((v for k, v in row.items() if k.lower() == key.lower()), '')
    return value.strip('"').encode('latin1').decode('utf-8')


def ranked(row, key, count):
    return next(csv.reader([row[key].encode('latin1').decode('utf-8')], strict=True))[:count]


def strings(table):
    return [value for record in table.values() for field in record.values() for value in (field if isinstance(field, list) else [field]) if isinstance(value, str)]


def encode(record):
    return json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')


report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    catalog = (BASE / 'assets/combat.json').read_bytes()
    data = json.loads(catalog)
    packed = data.pop('commandTips', None)
    report['combatSha256'] = digest(catalog)
    c = CombatData(ScopedStore())
    report['mapSha256'] = c.store.archives[0].sha256
    report['scriptSha256'] = digest(c.read(r'scripts\war3map.j'))
    assert report['mapSha256'] == data['source']['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    commands = c.read(r'Units\CommandStrings.txt')
    native_abilities = dict(c.ability_strings)
    for kind in ['Item', 'Common']:
        raw_abilities = c.read('Units\\' + kind + 'AbilityStrings.txt').decode('latin1')
        for code, section in re.findall(r'(?m)^\[(\w+)\]([\s\S]*?)(?=^\[|\Z)', raw_abilities):
            native_abilities.setdefault(code, dict(re.findall(r'(?m)^(\w+)=([^\r\n]*)', section)))
    assert commands.startswith(b'\xef\xbb\xbf[CmdMove]')
    assert c.members[r'Units\CommandStrings.txt']['archive'] == 'War3Patch.mpq'
    assert all(v['archive'] == 'DotA v6.83d.w3x' for k, v in c.members.items() if k.endswith('Strings.txt') and not k.endswith('CommandStrings.txt'))
    assert len(data['heroes']) == 112 and len(data['itemCatalog']) == 313
    report['cases'].append('Original map and script identity, English custom text and installed localized command file')
    from command_tips import build_command_tips
    before = set(c.resources)
    result = build_command_tips(c, data)
    assert data['commandTips'] == result
    assert set(result) == {'schema', 'abilities', 'items', 'shops', 'heroes', 'commands'} and result['schema'] == 1
    assert before == c.resources
    basic = result['commands']
    assert set(basic) == set(c.scene['commands'])
    for key, hotkey in [('CmdMove', 'M'), ('CmdStop', 'S'), ('CmdAttack', 'A'), ('CmdHoldPos', 'H'), ('CmdPatrol', 'P'), ('CmdSelectSkill', 'O'), ('CmdCancel', '512')]:
        original = commands.decode('utf-8-sig').split('[' + key + ']')[1].split('\n[')[0]
        assert basic[key]['tip'] == re.search(r'(?m)^Tip=([^\r\n]+)', original)[1].strip('"')
        assert basic[key]['ubertip'] == re.search(r'(?m)^Ubertip=([^\r\n]+)', original)[1].strip('"')
        assert basic[key]['hotkey'] == hotkey
    assert basic['CmdAttack']['tip'] == '攻击(|cffffcc00A|r)'
    assert basic['CmdMove']['ubertip'].endswith('则你的部队会跟着这个部队移动。')
    assert 'ESC' in basic['CmdCancel']['tip']
    report['cases'].append('Seven original command cards including BOM header and intact UTF-8 command descriptions')
    abilities = result['abilities']
    primary = {key for hero in data['heroes'].values() for key in hero['abilities']}
    attrs = {hero['attributeAbility']['id'] for hero in data['heroes'].values() if hero.get('attributeAbility')}
    aux = {value['abilityId'] for hero in data['heroes'].values() for value in hero.get('auxiliaryAbilities', [])}
    assert len(primary) == 448 and attrs == {'Aamk', 'A0NR'}
    assert set(data['abilities']) <= set(abilities)
    assert primary | attrs | aux <= set(abilities)
    for key in primary | attrs:
        native_row = native_abilities[key]
        card = abilities[key]
        assert card['researchTip'] == native(native_row, 'Researchtip'), key
        assert '%d' in card['researchTip'] and card['researchUbertip']
        if '<' not in native_row['Researchubertip']:
            assert card['researchUbertip'] == native(native_row, 'Researchubertip'), key
        assert card.get('researchHotkey', '') == native(native_row, 'Researchhotkey'), key
        assert all(str(t).strip() for t in card['tip'] + card['ubertip']), key
        assert 'Channels powerful warding magic.' not in card['ubertip']
        limit = int(c.tables['AbilityData'][key]['levels'])
        if native_row.get('Tip') and native_row.get('Ubertip'):
            source_titles = ranked(native_row, 'Tip', limit)
            bodies = ranked(native_row, 'Ubertip', limit)
            if source_titles[0].strip() and bodies[0] != 'Channels powerful warding magic.':
                for level in range(limit):
                    assert rank(card['tip'], level) == rank(source_titles, level), (key, level)
                    original = rank(bodies, level)
                    if '<' not in original:
                        assert rank(card['ubertip'], level) == original, (key, level)
    assert {k for k, card in abilities.items() if 'researchTip' in card} == primary | attrs
    assert len(abilities['Aamk']['tip']) == len(abilities['A0NR']['tip']) == 10
    assert '20 points' in abilities['Aamk']['ubertip'][-1]
    assert 'Icon will not show' in abilities['A0NR']['researchUbertip']
    report['cases'].append('All 448 learnable hero commands, auxiliary commands and two genuine 10-rank attribute bonuses')
    for key, row in abilities.items():
        count = int(c.tables['AbilityData'][key].get('levels', 1))
        for field in ['tip', 'ubertip', 'mana', 'cooldownMs', 'unTip', 'unUbertip']:
            if field not in row and field in ['unTip', 'unUbertip']:
                continue
            values = row[field]
            assert isinstance(values, list) and 1 <= len(values) <= count, (key, field)
            assert len(values) < 2 or values[-1] != values[-2], (key, field)
            if field in ['mana', 'cooldownMs']:
                assert all(type(v) is int and v >= 0 for v in values)
    storm = abilities['A190']
    assert storm['tip'][0] == 'S|cffffcc00t|rorm Bolt - [|cffffcc00Level 1|r]'
    assert storm['tip'] == ranked(native_abilities['A190'], 'Tip', 4)
    assert storm['ubertip'] == ranked(native_abilities['A190'], 'Ubertip', 4)
    assert all(f'{n} damage' in storm['ubertip'][i] for i, n in enumerate([100, 175, 250, 325]))
    assert storm['mana'] == [140] and storm['cooldownMs'] == [13000]
    assert abilities['A2IS']['mana'] == [25] and abilities['A2IS']['cooldownMs'] == [32000, 26000, 20000, 14000]
    assert 'QZI-PD2>16-SUI*3' in c.function('PC2')
    assert abilities['A13T']['cooldownMs'] == [13000, 10000, 7000, 4000]
    assert abilities['A04P']['cooldownMs'] == [20000, 15000, 10000] and len(abilities['A04P']['tip']) == 3
    assert '655 damage at 3000 range' in abilities['A04P']['ubertip'][2]
    assert 'Grâce' in abilities['A03Q']['tip'][0]
    assert 'Jakiro’s' in abilities['A0O7']['ubertip'][0]
    for charge, key in enumerate(data['abilities']['A2ZO']['runtimeAbilities']):
        assert abilities[key]['ubertip'][0].endswith('Charges: |r ' + str(charge))
        assert abilities[key]['mana'] == [50 if charge else 0]
    assert abilities['A2ZO']['ubertip'] == abilities['A2ZP']['ubertip']
    for key, source in [('A2AI', 'A0AR'), ('A21L', 'A21M'), ('A08E', 'A08C'), ('A086', 'S00A'), ('A2UO', 'AHfa'), ('A2VO', 'A2UM'), ('A2XI', 'A1SA'), ('A2XQ', 'A11T')]:
        assert abilities[key]['tip'][0] == abilities[source]['tip'][0], (key, source)
        assert abilities[key]['ubertip'][0] == abilities[source]['ubertip'][0]
    assert abilities['A0CG']['cooldownMs'] == [6000, 5000, 4000, 3000]
    assert '30%' in abilities['A0BK']['ubertip'][0] and '60%' in abilities['A0BK']['ubertip'][3]
    assert '72 bonus damage.' in abilities['A0CQ']['ubertip'][36]
    assert 'Shrapnel' not in str(abilities['A2ZS']) and 'Illusory Orb' not in str(abilities['A2JK'])
    assert abilities['A1P7']['tip'] == ['Frost Attack (Lucy)'] and abilities['A1P7']['ubertip'] == ['']
    report['cases'].append('Exact Storm Bolt, Sniper ranks, charge objects, form changes, passive wrappers, UTF-8 and empty originals')
    invoked = data['heroes']['invoker']['auxiliaryAbilities']
    assert len(invoked) == 10
    for command in invoked:
        key = command['abilityId']
        card = abilities[key]
        assert card['tip'][0] == ranked(native_abilities[key], 'Tip', 1)[0], key
        assert card['ubertip'][0] == ranked(native_abilities[key], 'Ubertip', 1)[0], key
    assert abilities['A0VS']['tip'][0] == 'EMP [|cff00ffffW|r|cff00ffffW|r|cff00ffffW|r] - [|cffffcc00C|r]'
    assert 'Deafening Blast' in abilities['A21Y']['ubertip'][0]
    assert abilities['A1GU']['cooldownMs'][0] == 16000
    assert len(abilities['A21W']['ubertip']) == 1
    for key in ['A0VV', 'A2UO', 'A08R', 'A1OZ', 'A002']:
        assert 'activate auto-casting' in abilities[key]['unTip'][0]
        assert 'deactivate auto-casting' in abilities[key]['unUbertip'][0]
    assert 'Deactivate' in abilities['A0NE']['unTip'][0]
    for key in ['A0A7', 'A2LK', 'A2NI', 'A0VV', 'A0GV', 'A0JV', 'A0JW', 'A1AS', 'A138', 'A0OT', 'A2KS', 'A0JZ']:
        assert abilities[key]['tip'][0].strip() and abilities[key]['ubertip'][0].strip(), key
    report['cases'].append('Invoker combinations, scepter, toggle and autocast text, Forge Spirit, bear, courier and book summons')
    assert '15% chance' in abilities['AOcr']['ubertip'][0]
    assert abilities['AOcr']['researchUbertip'].count('15% chance') == 4
    assert all(f'{v} damage' in abilities['A0DM']['ubertip'][i] for i, v in enumerate([125, 200, 275]))
    assert '50% faster' in abilities['ANwk']['ubertip'][0] and '100' in abilities['ANwk']['ubertip'][0]
    assert '2 skeletons' in abilities['A1P5']['ubertip'][0]
    assert '20 seconds' in abilities['ACcy']['ubertip'][0]
    assert not re.search(r'<[^<>\r\n]+>', '\n'.join(strings(abilities)))
    report['cases'].append('All displayed rawcode references resolved with original fields, separate percent suffix and percent conversions')
    items, shops, heroes = result['items'], result['shops'], result['heroes']
    assert set(heroes) == set(data['heroes'])
    for key, definition in data['heroes'].items():
        code = definition['id']
        assert heroes[key]['tip'] == native(c.strings[code], 'Tip') and heroes[key]['ubertip'] == native(c.strings[code], 'Ubertip')
        assert heroes[key]['cost'] == int(c.tables['UnitBalance'][code]['goldcost'])
    assert heroes['sven']['tip'] == 'Rogue Knight' and '|c00ff0303Strength|r - 23 + 2.7' in heroes['sven']['ubertip']
    assert 'Ner’Zhul' in heroes['invoker']['ubertip']
    assert set(items) == set(data['itemCatalog'])
    for key, item in data['itemCatalog'].items():
        assert items[key]['tip'] == native(c.items[key], 'Name')
        assert items[key]['ubertip'] == native(c.items[key], 'Ubertip'), key
        assert items[key]['cost'] == item['nativeCost']
    assert 'Normal|r' in items['I067']['tip'] and items['I0PE']['ubertip'] == ''
    assert items['I09H']['mana'] == 75 and items['I09H']['cooldownMs'] == 28000
    offers = [v for shop in data['shopCatalog'] for v in shop['offers'] + shop['proxyOnlyOffers']]
    assert set(shops) == {v['proxyId'] for v in offers}
    for entry in offers:
        code = entry['proxyId']
        assert shops[code]['tip'] == native(c.strings[code], 'Tip') and shops[code]['ubertip'] == native(c.strings[code], 'Ubertip')
        assert shops[code]['cost'] == entry['cost']
    assert shops['h08K']['tip'] == 'Purchase Stout Shield - 250'
    assert '10 for ranged' in shops['h08K']['ubertip'] and '10 for ranged' not in items['I051']['ubertip']
    assert 'Total Cost: 6200' in shops['h03C']['ubertip'] and shops['h03C']['cost'] == 0
    report['cases'].append('112 tavern heroes, 313 inventory objects, actual shop and recipe proxies with distinct native costs and color markup')
    raw = encode(result)
    assert build_command_tips(c, data) == result and encode(data['commandTips']) == raw
    if '--registered' in sys.argv:
        assert packed == result
    report['registered'] = packed == result
    report['counts'] = {k: len(v) for k, v in result.items() if isinstance(v, dict)}
    report['reportSha256'] = digest(raw)
    report['jsonBytes'] = len(raw)
    report['gzipBytes'] = len(gzip.compress(raw, mtime=0))
    report['sourceMembers'] = {k: v for k, v in c.members.items() if k.endswith(('Strings.txt', 'AbilityData.slk', 'UnitBalance.slk', 'war3map.w3a'))}
    examples = ['A190', 'A2IS', 'A2ZO', 'A04P', 'A0VS', 'A0VV', 'AOcr', 'Aamk', 'ANwk']
    report['examples'] = {k: abilities[k] for k in examples}
    manifest = json.loads((BASE / 'assets/manifest.json').read_bytes())['assets']
    samples = []
    for key in examples:
        icon = data['attributeBonus']['icon'] if key == 'Aamk' else data['abilities'][key]['icon']
        samples.append((key, icon, abilities[key]['tip'][0]))
    for key in ['sven', 'sniper', 'invoker']:
        samples.append((key, data['heroes'][key]['icon'], heroes[key]['tip']))
    for key in ['I05G', 'I051', 'I09H']:
        samples.append((key, data['itemCatalog'][key]['icon'], items[key]['tip']))
    samples.append(('CmdAttack', c.scene['commands']['CmdAttack']['icon'], basic['CmdAttack']['tip']))
    report['iconSamples'] = []
    for code, path, title in samples:
        asset = manifest[path]
        icon = (BASE / 'assets' / asset['file']).read_bytes()
        assert icon[:4] == b'BLP1' and digest(icon) == asset['sha256']
        report['iconSamples'].append({'code': code, 'title': title, 'path': path, 'sha256': asset['sha256']})
    report['cases'].append('Repeatable content digest, one shared card per rawcode, rank deduplication and unchanged visual dependency set')
    (OUT / 'data.json').write_bytes(raw)
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({k: v for k, v in report.items() if k in ['passed', 'registered', 'counts', 'jsonBytes', 'gzipBytes', 'combatSha256']}))
