from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/unit-panel/source'
for name in ['HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME']:
    folder = out / 'tmp' / name
    folder.mkdir(parents=True, exist_ok=True)
    os.environ[name] = str(folder)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from extract import string_sections


class SourceArchive(Archive):
    def read_range(self, offset, length):
        prefix = f'{self.sha256}-{offset}-{length}'
        cache = base / 'cache/mpq'
        payload, meta = cache / (prefix + '.bin'), cache / (prefix + '.json')
        if payload.is_file() and meta.is_file():
            data, record = payload.read_bytes(), json.loads(meta.read_bytes())
            if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256'] and record.get('evidence_id'):
                self.evidence[prefix] = record['evidence_id']
                return data
        return super().read_range(offset, length)


def native_sources(combat, panel):
    body = (base / 'source/Game.dll').read_bytes()
    digest = hashlib.sha256(body).hexdigest()
    assert digest == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    skins = string_sections(combat.read(r'UI\War3skins.txt'))
    default = skins['Default']
    tables = {}

    def keys(offset, count):
        pointers = struct.unpack_from(f'<{count}I', body, offset)
        starts = [p - 0x6f000000 for p in pointers]
        return [body[pos:body.index(b'\0', pos)].decode('ascii') for pos in starts]

    attack = 'normal melee pierce siege magic chaos hero'.split()
    armor = 'small medium large fort normal hero divine none'.split()
    for name, offset, fields in [
        ('attack', 0xa77358, attack),
        ('neutralAttack', 0xa77374, attack),
        ('armor', 0xa773c8, armor),
        ('neutralArmor', 0xa773e8, armor),
        ('bars', 0x93a01c, ['mana', 'hp', 'xp', 'hpSmall', 'manaSmall', 'hpSmall']),
    ]:
        entries = keys(offset, len(fields))
        tables[name] = {'address': hex(0x6f000000 + offset), 'keys': entries}
        for field, entry in zip(fields, entries):
            assert panel[name][field] == default[entry].lower(), (name, field)
    assert body[0x359ec9:0x359ed7] == bytes.fromhex('c64424328b885c2431c644243083')
    assert body[0x359d92:0x359d96] == bytes.fromhex('000000ff')
    assert panel['bars']['xpColor'] == [body[0x359ecd], 0, body[0x359ed6]]
    assert panel['bars']['xpBorder'] == default['SimpleXpBarBorder'].lower()
    assert panel['inventoryCover'] == skins['NightElf']['ConsoleInventoryCoverTexture'].lower()
    assert panel['inventoryNoCapacity'] == skins['NightElf']['ConsoleInventoryNoCapacity'].lower()
    for field, path in panel['primary'].items():
        assert path == default['InfoPanelIconHeroIcon' + field].lower()
    template = combat.read(r'UI\FrameDef\UI\SimpleInfoPanel.fdf')
    for key in (b'SimpleInfoPanelIconDamage', b'SimpleInfoPanelIconArmor', b'SimpleInfoPanelIconHero', b'SimpleHeroLevelBar'):
        assert key in template
    return {'gameSha256': digest, 'tables': tables}


def unit_sources(combat, original, panel):
    heroes = original['heroes']
    assert len(heroes) == 112
    counts = Counter(hero['primary'] for hero in heroes.values())
    assert counts == {'STR': 37, 'AGI': 35, 'INT': 40}
    for hero in heroes.values():
        assert hero['attackType'] == hero['armorType'] == 'hero'
        assert combat.tables['UnitBalance'][hero['id']]['Primary'] == hero['primary']
    expected = {
        'H001': None, 'Usyl': None, 'Ucrl': 'R00E', 'e00R': 'R004',
        'esen': 'R008', 'ugho': 'R003', 'edry': 'R007', 'unec': 'R00A', 'ebal': None, 'umtw': None,
    }
    for raw_id, upgrade in expected.items():
        assert panel['upgrades'][raw_id] == {'attack': upgrade, 'armor': None}, raw_id
    profiles = {}
    ignored = []
    groups = [
        heroes.values(), original['structures'], original['fountains'], original['neutralCamps']['units'].values(),
        original['summonedUnits'].values(), [original['roshan']['unit']],
        *(team.values() for team in original['creeps'].values()),
        *(team.values() for team in original['rules']['creepGrowth']['superUnits'].values()),
    ]
    for group in groups:
        for unit in group:
            ident = unit.get('type', unit.get('id'))
            if not ident:
                continue
            assert ident in panel['upgrades'], ident
            weapon = combat.tables['UnitWeapons'][ident]
            if 'attackType' not in unit or unit['attackType'] == 'spells':
                assert 'Aloc' in unit['nativeAbilityIds']
                ignored.append(ident)
                continue
            attack = weapon['atkType' + str(unit.get('weaponIndex', 1))]
            armor = combat.tables['UnitBalance'][ident]['defType']
            assert attack == unit['attackType'] and attack in panel['attack'], ident
            assert armor == unit['armorType'] and armor in panel['armor'], ident
            profiles[ident] = {'attack': attack, 'armor': armor, 'weapsOn': int(weapon.get('weapsOn', 0))}
    assert profiles['e00R'] == {'attack': 'siege', 'armor': 'fort', 'weapsOn': 2}
    assert not any(profiles[key]['weapsOn'] for key in ['eaoe', 'eaom', 'etol', 'unpl'])
    return {'primaryCounts': counts, 'units': profiles, 'untargetable': sorted(ignored)}


def verify():
    from unit_panel import build_unit_panel
    from combat_data import CombatData
    archives = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
    files = [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / name for name in archives)]
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.sources = {}
    store.archives = [SourceArchive(path, out / 'archive-workspace') for path in files]
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    combat = CombatData(store)
    original = json.loads((base / 'assets/combat.json').read_bytes())
    assert original['source']['mapSha256'] == store.archives[0].sha256
    panel = build_unit_panel(combat, original)
    (out / 'data.json').write_text(json.dumps(panel, indent=2, ensure_ascii=False) + '\n')
    assert set(panel['attack']) == set(panel['neutralAttack']) == set('unknown normal melee pierce siege magic chaos hero'.split())
    assert set(panel['armor']) == set(panel['neutralArmor']) == set('unknown small medium large fort normal hero divine none'.split())
    assert set(panel['primary']) == {'STR', 'AGI', 'INT'}
    assert panel['neutralArmor']['hero'] == panel['armor']['hero'] == panel['neutralArmor']['divine']
    assert panel['neutralAttack']['hero'].endswith('infocard-neutral-attack-hero.blp')
    assert panel['attack']['siege'].endswith('infocard-attack-siege.blp')
    bars = panel['bars']
    assert bars['xpColor'] == [139, 0, 131] and bars['hpColor'] == [0, 255, 0] and bars['manaColor'] == [0, 0, 255]
    assert bars['backgroundColor'] == [0, 0, 0] and bars['hp'] == bars['mana'] == bars['hpSmall'] == bars['manaSmall']
    assert panel['labels'] == dict(
        damage='攻击力：', armor='护甲：', strength='力量：', agility='敏捷度：', intellect='智力：', status='状态：',
        invulnerable='无敌的', invulnerableColor='#ff0000', level='等级', levelClass='等级 %u %s', inventory='物品栏',
    )
    dimensions = {v: (64, 64) for key in ('attack', 'neutralAttack', 'armor', 'neutralArmor', 'primary') for v in panel[key].values()}
    dimensions.update({
        bars['hp']: (128, 16), bars['xp']: (256, 32), bars['xpBorder']: (256, 32),
        panel['inventoryCover']: (256, 512), panel['inventoryNoCapacity']: (64, 64),
    })
    assert set(dimensions) == combat.resources
    textures = {}
    for path, size in sorted(dimensions.items()):
        raw = combat.read(path)
        assert raw[:4] == b'BLP1' and struct.unpack_from('<II', raw, 12) == size, path
        textures[path] = {**combat.members[path], 'size': size}
    result = {
        'heroes': len(original['heroes']), 'profiles': len(panel['upgrades']), 'textures': textures,
        'mapSha256': store.archives[0].sha256, 'engine': native_sources(combat, panel),
        'unitSources': unit_sources(combat, original, panel),
    }
    sources = [
        r'UI\War3skins.txt', 'war3mapSkin.txt', r'UI\FrameDef\GlobalStrings.fdf', r'UI\FrameDef\InfoPanelStrings.fdf',
        r'UI\FrameDef\UI\SimpleInfoPanel.fdf', r'Units\UnitBalance.slk', r'Units\UnitWeapons.slk', r'Units\UpgradeData.slk',
    ]
    result['members'] = {name: combat.members[name] for name in sources}
    assert panel == original['unitPanel'] and set(dimensions).issubset(original['resources'])
    result['verifiedIntegratedPanel'] = True
    (out / 'result.json').write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n')
    print('verified', result['heroes'], 'heroes', len(textures), 'textures', result['profiles'], 'units')


if __name__ == '__main__':
    verify()
