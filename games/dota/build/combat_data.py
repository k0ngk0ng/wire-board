import hashlib
import json
from decimal import Decimal
from pathlib import Path
import re
import struct

from archive import AssetStore, normalize
from economy_data import build_economy
from extract import model_path, placed_root, root_facing, slk, string_sections

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/assets'
HEROES = {'sven': 'H001', 'sniper': 'Usyl'}
SKILLS = {'sven': ['A190', 'A01K', 'A2IS', 'A1WH'], 'sniper': ['A2ZO', 'A03S', 'A03U', 'A04P']}
BASIC_ITEMS = {
    'Boots of Speed', 'Gloves of Haste', 'Circlet of Nobility', 'Belt of Giant Strength',
    'Blade of Alacrity', 'Blades of Attack', 'Broadsword', 'Chainmail', 'Claymore',
    'Energy Booster', 'Gauntlets of Strength', 'Helm of Iron Will', 'Ironwood Branch',
    'Mantle of Intelligence', 'Mithril Hammer', 'Ogre Axe', 'Plate Mail', 'Platemail',
    'Point Booster', 'Quarterstaff', 'Ring of Health', 'Ring of Protection',
    'Ring of Regeneration', 'Robe of the Magi', 'Slippers of Agility', 'Sobi Mask',
    'Staff of Wizardry', 'Vitality Booster', 'Void Stone', 'Boots of Elvenskin',
}


def clean(value):
    text = re.sub(r'\|c[0-9a-fA-F]{8}|\|r', '', str(value).strip('"'))
    try:
        return text.encode('latin1').decode('utf-8')
    except (UnicodeDecodeError, UnicodeEncodeError):
        return text


def integer(value, scale=1):
    return int(Decimal(str(value)) * scale)


def code(value):
    return int(value).to_bytes(4, 'big').decode('ascii')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def sound_events(data):
    result = set()
    offset = 4
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'EVTS':
            cursor = offset + 8
            end = cursor + size
            while cursor < end:
                node_size = struct.unpack_from('<I', data, cursor)[0]
                name = data[cursor + 4:cursor + 84].partition(b'\0')[0]
                track = cursor + node_size
                if node_size < 96 or data[track:track + 4] != b'KEVT':
                    raise ValueError('Invalid original model sound event')
                frames = struct.unpack_from('<I', data, track + 4)[0]
                if name[:3] == b'SND':
                    result.add(name[4:].decode('ascii').strip())
                cursor = track + 12 + frames * 4
            if cursor != end:
                raise ValueError('Model event records exceed chunk bounds')
        offset += size + 8
    return result


def apply_abilities(data, rows, metadata):
    offset = 4
    for table in range(2):
        count = struct.unpack_from('<I', data, offset)[0]
        offset += 4
        for _ in range(count):
            base = data[offset:offset + 4].decode('latin1')
            custom = data[offset + 4:offset + 8].decode('latin1')
            ident = custom if table else base
            count = struct.unpack_from('<I', data, offset + 8)[0]
            offset += 12
            row = dict(rows.get(ident, rows.get(base, {})))
            for _ in range(count):
                field = data[offset:offset + 4].decode('ascii')
                kind, level, pointer = struct.unpack_from('<III', data, offset + 4)
                offset += 16
                if kind == 3:
                    end = data.index(0, offset)
                    value = data[offset:end].decode('latin1')
                    offset = end + 1
                else:
                    value = struct.unpack_from('<i' if kind == 0 else '<f', data, offset)[0]
                    offset += 4
                offset += 4
                meta = metadata.get(field, {})
                if meta.get('slk') == 'AbilityData':
                    key = meta['field']
                    if key == 'Data':
                        key += chr(64 + int(meta['data']))
                    if int(meta.get('repeat', 0)) > 0:
                        key += str(level)
                    row[key] = str(value)
            rows[ident] = row
    if offset != len(data):
        raise ValueError('Ability override trailing bytes')


class CombatData:
    def __init__(self, store):
        self.store = store
        self.members = {}
        self.resources = set()
        self.generated_assets = {}
        self.functions = {}
        self.death_models = {}
        self.jass = re.sub(r'\r\n?', '\n', self.read(r'scripts\war3map.j').decode('latin1'))
        self.tables = {name: slk(self.read('Units\\' + name + '.slk')) for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities', 'AbilityData', 'AbilityMetaData', 'ItemData', 'UpgradeData']}
        self.strings = {}
        self.func = {}
        self.ability_strings = {}
        self.ability_func = {}
        for race in ['Human', 'Orc', 'Undead', 'NightElf', 'Neutral', 'Campaign']:
            for suffix, destination in [('UnitStrings', self.strings), ('UnitFunc', self.func), ('AbilityStrings', self.ability_strings), ('AbilityFunc', self.ability_func)]:
                try:
                    destination.update(string_sections(self.read('Units\\' + race + suffix + '.txt')))
                except KeyError:
                    pass
        self.items = string_sections(self.read(r'Units\ItemStrings.txt'))
        self.item_func = string_sections(self.read(r'Units\ItemFunc.txt'))
        self.misc = string_sections(self.read('war3mapMisc.txt'))['Misc']
        self.rooted_angle = root_facing(self.read)
        apply_abilities(self.read('war3map.w3a'), self.tables['AbilityData'], self.tables['AbilityMetaData'])
        self.scene = json.loads((OUT / 'scene.json').read_bytes())

    def read(self, path):
        data = self.store.read(path)
        self.members[path] = {'sha256': sha(data), 'bytes': len(data), 'archive': self.store.sources[normalize(path)]}
        return data

    def function(self, name):
        match = re.search(r'(?m)^(?:constant )?function ' + re.escape(name) + r' [\s\S]*?^endfunction$', self.jass)
        if not match:
            raise ValueError('Missing source function ' + name)
        body = match[0]
        self.functions[name] = {'sha256': sha(body.encode('latin1')), 'source': r'scripts\war3map.j'}
        return body

    def resource(self, path):
        path = clean(path)
        if not path or path.lower() in ['_', '.mdl', '.mdx', 'none'] or not path.isascii():
            return None
        if path.lower().endswith(('.mdl', '.mdx')):
            path = model_path(path)
        elif path.lower().endswith('.tga') and not self.store.contains(path):
            path = path[:-4] + '.blp'
        elif not Path(path.replace('\\', '/')).suffix and not self.store.contains(path) and self.store.contains(path + '.blp'):
            path += '.blp'
        if not self.store.contains(path):
            raise ValueError('Missing declared original combat resource ' + path)
        path = normalize(path)
        self.resources.add(path)
        return path

    def unit(self, ident):
        balance = self.tables['UnitBalance'][ident]
        attack = self.tables['UnitWeapons'].get(ident, {})
        graphics = self.tables['UnitUI'][ident]
        unit_data = self.tables['UnitData'].get(ident, {})
        default_fly_height = int((Decimal(str(unit_data.get('moveHeight', 0))) * 256 + Decimal('0.5')).to_integral_value(rounding='ROUND_FLOOR'))
        from interaction_data import unit_shadow
        shadow = unit_shadow(graphics)
        if shadow and shadow['width'] > 0 and shadow['height'] > 0:
            self.resource(shadow['texture'])
        else:
            shadow = None
        display = self.strings.get(ident, {})
        functions = self.func.get(ident, {})
        native_abilities = [value for value in self.tables['UnitAbilities'].get(ident, {}).get('abilList', '').split(',') if value and value != '_']
        spell_resistances = [{'ability': ability, 'damageTakenBasisPoints': 10000 - integer(self.tables['AbilityData'][ability]['DataB1'], 10000)} for ability in native_abilities if self.tables['AbilityData'].get(ability, {}).get('code') == 'AIsr']
        roots = [self.tables['AbilityData'][ability] for ability in native_abilities if self.tables['AbilityData'].get(ability, {}).get('code') == 'Aroo']
        properties = [value.lower() for value in clean(functions.get('animProps', '')).replace(',', ' ').split() if value != '_']
        pose = placed_root((row['alias'] for row in roots), unit_data.get('targType', '').split(','), self.rooted_angle, properties)
        sight_abilities = [self.tables['AbilityData'].get(ability, {}) for ability in native_abilities]
        true_sight = max((integer(row['Rng1']) for row in sight_abilities if row.get('code') == 'Atru'), default=0)
        sight_art = {}
        if 'Adts' in native_abilities:
            ability = self.tables['AbilityData']['Adts']
            caster = self.ability_func['Adts']
            if ability['code'] != 'Adts' or clean(caster.get('Requires', '')):
                raise ValueError('Original Tower Truesight requirements changed')
            true_sight = max(true_sight, integer(ability['Rng1']))
            sight_art['trueSightEffect'] = {'ability': 'Adts', 'model': self.resource(caster['Casterart']), 'attachment': clean(caster['Casterattach'])}
        enabled_weapons = int(roots[0].get('DataA1', attack.get('weapsOn', 1))) if roots else int(attack.get('weapsOn', 1))
        weapon_index = 2 if enabled_weapons == 2 else 1
        weapon_suffix = str(weapon_index)
        dice, sides = int(attack.get('dice' + weapon_suffix, 0)), int(attack.get('sides' + weapon_suffix, 0))
        damage = int(attack.get('dmgplus' + weapon_suffix, 0))
        level = int(balance.get('level', 1))
        experience = [0, 25, 41, 62, 88, 119, 155][level] if level <= 6 else integer(Decimal('2.5') * level * level + Decimal('8.5') * level + 14)
        model = self.resource(model_path(graphics['file']))
        from native_death_data import native_death_sequences
        if model not in self.death_models:
            self.death_models[model] = native_death_sequences(self.read(model) if model else None)
        death_visual = {'deathType': int(unit_data['deathType']) if 'deathType' in unit_data else None, 'animations': [dict(sequence) for sequence in self.death_models[model]], 'nativeTimingObserved': False}
        icon = self.resource(functions.get('Art', ''))
        projectiles = [self.resource(path) for path in functions.get('Missileart', '').split(',') if path]
        missile = projectiles[min(weapon_index - 1, len(projectiles) - 1)] if projectiles else None
        arcs = functions.get('Missilearc', '0').split(',')
        speeds = str(functions.get('Missilespeed', 1500)).split(',')
        declared_speed = int(speeds[min(weapon_index - 1, len(speeds) - 1)])
        projectile_weapon = attack.get('weapTp' + weapon_suffix, '') in ['missile', 'msplash', 'mbounce', 'mline', 'aline', 'artillery']
        weapon_visual = {'launchX': integer(attack.get('launchX', 0)), 'launchY': integer(attack.get('launchY', 0)), 'launchZ': integer(attack.get('launchZ', 0)), 'impactZ': integer(attack.get('impactZ', 0)), 'arcBasisPoints': integer(arcs[min(weapon_index - 1, len(arcs) - 1)], 10000), 'scale': graphics.get('modelScale', '1') if graphics.get('scaleBull') == '1' else '1'}
        return {
            'id': ident, 'name': clean(display.get('Name', graphics.get('name', ident))),
            'hp': int(balance.get('HP', 0)), 'mana': integer(balance.get('mana0', 0)), 'maxMana': integer(balance.get('manaN', 0)), 'range': int(attack.get('rangeN' + weapon_suffix, 0)),
            'vertexColor': [integer(graphics.get(channel, 255)) for channel in ['red', 'green', 'blue']], 'defaultFlyHeightFixed': default_fly_height, 'defaultFlyHeight': default_fly_height / 256,
            'deathMs': integer(unit_data.get('death', 0), 1000),
            'deathVisual': death_visual,
            'moveSpeed': int(balance.get('spd', 0)), 'armor': integer(balance.get('def', 0)),
            'armorHundredths': integer(balance.get('def', 0), 100), 'armorType': balance.get('defType', 'none'),
            'collision': int(balance.get('collision', 0)), 'experience': experience,
            'attackMin': damage + dice, 'attackMax': damage + dice * sides,
            'attackDice': {'base': damage, 'count': dice, 'sides': sides},
            'attackTimeMs': integer(attack.get('cool' + weapon_suffix, 0), 1000),
            'attackPointMs': integer(attack.get('dmgpt' + weapon_suffix, 0), 1000), 'attackType': attack.get('atkType' + weapon_suffix, 'normal'), 'weaponVisual': weapon_visual,
            'weaponIndex': weapon_index, 'weaponType': attack.get('weapTp' + weapon_suffix, ''), 'targetTypes': [value for value in self.tables['UnitData'].get(ident, {}).get('targType', '').lower().split(',') if value and value != '_'],
            'attackTargetTypes': [value for value in attack.get('targs' + weapon_suffix, '').lower().split(',') if value and value != '_'],
            'weaponBounce': {'maximumTargets': integer(attack.get('targCount' + weapon_suffix, 1)), 'radius': integer(attack.get('Farea' + weapon_suffix, 0)), 'targetTypes': [value for value in attack.get('splashTargs' + weapon_suffix, '').lower().split(',') if value and value != '_'], 'damageLossFieldPresent': 'damageLoss' + weapon_suffix in attack, 'retainedDamageBasisPoints': 10000 - integer(attack.get('damageLoss' + weapon_suffix, 0), 10000), 'nativeObserved': False, 'simulationProfile': {'missingDamageLoss': 'retain-all-pending-native-default', 'targets': 'primary-inclusive-nearest-visible-unvisited-stable-id', 'miss': 'stop-chain-pending-native'}} if attack.get('weapTp' + weapon_suffix) == 'mbounce' else None,
            'splash': {'radii': [integer(attack.get(field + weapon_suffix, 0)) for field in ['Farea', 'Harea', 'Qarea']], 'factorsBasisPoints': [10000, integer(attack.get('Hfact' + weapon_suffix, 0), 10000), integer(attack.get('Qfact' + weapon_suffix, 0), 10000)], 'targetTypes': [value for value in attack.get('splashTargs' + weapon_suffix, '').lower().split(',') if value and value != '_']} if attack.get('weapTp' + weapon_suffix) == 'msplash' else None,
            'unitTypes': [value for value in balance.get('type', '').lower().split(',') if value and value != '_'],
            'rootedTurning': bool(int(roots[0].get('DataC1', 0))) if roots else False,
            **pose,
            'nativeAbilityIds': native_abilities, 'spellResistances': spell_resistances, 'trueSightRadius': true_sight, **sight_art,
            'attackProjectileSpeed': declared_speed if projectile_weapon else 0, 'nativeAttackProjectileSpeed': declared_speed, 'projectile': missile, 'projectileVariants': projectiles,
            'bountyMin': int(balance.get('bountyplus', 0)) + int(balance.get('bountydice', 0)),
            'bountyMax': int(balance.get('bountyplus', 0)) + int(balance.get('bountydice', 0)) * int(balance.get('bountysides', 0)),
            'model': model, 'modelScale': str(graphics.get('modelScale', '1')), 'icon': icon,
            'shadow': shadow,
            'sight': {'day': integer(balance.get('sight', 0)), 'night': integer(balance.get('nsight', 0))},
            'movementType': self.tables['UnitData'].get(ident, {}).get('movetp', '_'),
            'hpRegenHundredths': integer(balance.get('regenHP', 0), 100),
            'manaRegenHundredths': integer(balance.get('regenMana', 0), 100),
            'source': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitUI.slk'],
        }

    def ability(self, ident):
        row = self.tables['AbilityData'][ident]
        functions = self.ability_func[ident]
        strings = self.ability_strings[ident]
        levels = []
        for rank in range(1, int(row['levels']) + 1):
            levels.append({'rank': rank, 'mana': integer(row.get('Cost' + str(rank), 0)), 'cooldownMs': integer(row.get('Cool' + str(rank), 0), 1000), 'castRange': integer(row.get('Rng' + str(rank), 0)), 'aoe': integer(row.get('Area' + str(rank), 0)), 'castTimeMs': integer(row.get('Cast' + str(rank), 0), 1000), 'durationMs': integer(row.get('HeroDur' + str(rank), row.get('Dur' + str(rank), 0)), 1000)})
        result = {'id': ident, 'name': clean(strings['Name']), 'levels': levels, 'minHeroLevel': int(row.get('reqLevel', 1)), 'levelSkip': int(row.get('levelSkip', 2)), 'icon': self.resource(functions['Art']), 'researchIcon': self.resource(functions.get('ResearchArt', functions.get('Researchart', functions['Art']))), 'button': list(map(int, functions['Buttonpos'].split(','))), 'hotkey': clean(strings.get('Hotkey', strings.get('Researchhotkey', ''))), 'order': functions.get('Order', functions.get('order')), 'kind': 'passive' if ident in ['A01K', 'A03S', 'A03U'] else 'active', 'nativeFields': row, 'description': clean(strings.get('Researchubertip', strings.get('Ubertip', ''))), 'effects': [], 'source': ['Units\\AbilityData.slk', 'Units\\CampaignAbilityStrings.txt', 'Units\\CampaignAbilityFunc.txt', 'war3map.w3a']}
        result['researchButton'] = list(map(int, next((value for key, value in functions.items() if key.lower() == 'researchbuttonpos'), '0,0').split(',')))
        for key, value in functions.items():
            if key.lower().endswith('art'):
                for path in value.split(','):
                    if path and path.endswith(('.mdl', '.mdx')):
                        result['effects'].append(self.resource(path))
        return result

    def item_effects(self, abilities):
        effects = {}
        def add(name, value):
            effects[name] = effects.get(name, 0) + value
        for ident in abilities:
            row = self.tables['AbilityData'][ident]
            base = row['code']
            amount = Decimal(row.get('DataA1', 0))
            if base == 'AIab':
                for name, field in [('agility', 'DataA1'), ('intelligence', 'DataB1'), ('strength', 'DataC1')]:
                    add(name, integer(row.get(field, 0)))
            elif base in ['AIat', 'AIde', 'AIms', 'AIml', 'AImm']:
                add({'AIat': 'damage', 'AIde': 'armor', 'AIms': 'moveSpeed', 'AIml': 'hp', 'AImm': 'mana'}[base], int(amount))
            elif base == 'AIas':
                add('attackSpeedBasisPoints', int(amount * 10000))
            elif base == 'Arel':
                add('hpRegenHundredths', int(amount * 100))
            elif base == 'AIrm':
                add('manaRegenBasisPoints', int(amount * 10000))
            else:
                raise ValueError('Unverified basic item effect ' + ident + ':' + base)
        return effects

    def sounds(self, heroes, abilities):
        ack_path = r'UI\SoundInfo\UnitAckSounds.slk'
        lookup_path = r'UI\SoundInfo\AnimLookups.slk'
        anim_path = r'UI\SoundInfo\AnimSounds.slk'
        ack = slk(self.read(ack_path))
        ack_labels = {label.casefold(): label for label in ack}
        lookups = slk(self.read(lookup_path))
        animations = slk(self.read(anim_path))
        sounds = {}
        sources = {}

        def add(key, label, row, source, evidence):
            paths = [self.resource(row['DirectoryBase'].rstrip('\\') + '\\' + filename) for filename in row['FileNames'].split(',') if filename and filename != '_']
            for path in paths:
                self.read(path)
            sounds[key] = paths
            sources[key] = {'label': label, 'source': source, 'file': paths[0], 'files': paths, 'definition': row, **evidence}

        for name, hero in heroes.items():
            sound = self.tables['UnitUI'][hero['id']]['unitSound']
            for event, suffix in [('Select', 'What'), ('Move', 'Yes')]:
                requested = sound + suffix
                label = requested if requested in ack else ack_labels[requested.casefold()]
                add(name + event, label, ack[label], ack_path, {'unit': hero['id'], 'unitSound': sound})
        for key, model, event in [('sniperAttack', heroes['sniper']['model'], 'KRIF'), ('stormBoltLaunch', abilities['A190']['projectile'], 'AHSL'), ('stormBoltImpact', abilities['A190']['projectile'], 'AHTB')]:
            if event not in sound_events(self.read(model)):
                raise ValueError('Original model does not declare sound ' + event)
            label = lookups[event]['SoundLabel']
            add(key, label, animations[label], anim_path, {'model': model, 'event': event, 'lookupSource': lookup_path})
        return sounds, sources

    def rules(self, structures):
        functions = {
            'buildingProtection': ['main', 'BK1', 'IC1', 'SPO', 'AJ2', 'AS2', 'AV2', 'AW2', 'AM2', 'AN2'],
            'creepGrowth': ['main', 'IU2', 'SPO', 'SIO', 'SOO', 'TQO', 'TMO', 'TNO', 'TTO', 'TRO', 'T0O', 'T1O', 'T2O', 'T4O', 'T6O', 'T8O', 'TAO', 'TCO', 'TEO', 'TGO', 'TZO', 'TWO'],
            'heroRespawn': ['OPO', 'I3O', 'I7O', 'I5O', 'XF2', 'EM2', 'WD1'],
            'passiveGold': ['main', 'SPO', 'U31', 'X42', 'EM2'],
        }
        bodies = {name: self.function(name) for names in functions.values() for name in names}
        ids = {row['id'] for row in structures}
        protected = [row['id'] for row in structures if 'call BK1(' + row['id'] + ',true)' in bodies['main']]
        if len(protected) != len(structures):
            raise ValueError('Initial building protection is not fully declared')
        first_wave = bodies['SPO'].split('elseif GetTriggerExecCount(ZG)==1')[0]
        first_unlocks = re.findall(r'call BK1\((\w+),false\)', first_wave)
        on_death = {}
        for name in ['AJ2', 'AS2']:
            for ident, body in re.findall(r'(?m)^if\(GetDyingUnit\(\)==(\w+)\)then\n([\s\S]*?)^endif$', bodies[name]):
                targets = [target for target in re.findall(r'call BK1\((\w+),false\)', body) if target in ids]
                if targets:
                    on_death[ident] = targets
        ancient_requirements = {}
        for ancient, checks in [('I60', ['AV2', 'AW2']), ('BQ0', ['AM2', 'AN2'])]:
            pairs = []
            for name in checks:
                dying = re.search(r'GetDyingUnit\(\)==(\w+)', bodies[name])[1]
                other = re.search(r'IC1\((\w+)\)==true', bodies[name])[1]
                pairs.append(sorted([dying, other]))
            if pairs[0] != pairs[1]:
                raise ValueError('Ancient protection conditions disagree')
            ancient_requirements[ancient] = pairs[0]
        mode = {'scope': 'standardThreeLanes', 'sourceFunctions': functions['buildingProtection']}
        protection = {**mode, 'initiallyInvulnerable': protected, 'firstWaveUnlocks': first_unlocks, 'onTowerDeath': on_death, 'ancientRequiresDead': ancient_requirements}
        wave_ms = 30000
        melee_times = [integer(value, 1000) for value in re.findall(r'TriggerRegisterTimerEventSingle\(HG,([\d.]+)\)', bodies['IU2'])]
        ranged_times = [integer(value, 1000) for value in re.findall(r'TriggerRegisterTimerEventSingle\(GG,([\d.]+)\)', bodies['IU2'])]
        stat_period = integer(re.search(r'TriggerRegisterTimerEventPeriodic\(UG,([\d.]+)\)', bodies['IU2'])[1], 1000)
        super_units = {side: {role: self.unit(ident) for role, ident in definitions.items()} for side, definitions in {'sentinel': {'melee': 'e00V', 'ranged': 'e00W', 'siege': 'e026'}, 'scourge': {'melee': 'u001', 'ranged': 'u002', 'siege': 'u00R'}}.items()}
        unit_upgrades = {ident: row.get('upgrades', '_') for ident, row in self.tables['UnitBalance'].items() if ident in ['esen', 'edry', 'ebal', 'ugho', 'unec', 'umtw', 'e00V', 'e00W', 'e026', 'u001', 'u002', 'u00R']}
        upgrades = {}
        for ident in sorted(set(unit_upgrades.values()) - {'_'}):
            row = self.tables['UpgradeData'][ident]
            if row.get('effect1') != 'ratx' or row.get('effect2') != 'rhpx' or integer(row['base1']) != integer(row['mod1']) or integer(row['base2']) != integer(row['mod2']):
                raise ValueError('Unsupported creep upgrade formula ' + ident)
            upgrades[ident] = {'damagePerLevel': integer(row['base1']), 'hpPerLevel': integer(row['base2']), 'maxLevel': int(row['maxlevel']), 'nativeFields': row}
        growth = {'scope': 'standardThreeLanes', 'sourceFunctions': functions['creepGrowth'], 'statPeriodMs': stat_period, 'firstWaveAtMs': 0, 'meleeCount': {'initial': 3, 'incrementsAtMs': melee_times, 'firstAffectedWaveMs': [(time + wave_ms - 1) // wave_ms * wave_ms for time in melee_times]}, 'rangedCount': {'initial': 1, 'incrementsAtMs': ranged_times, 'firstAffectedWaveMs': [(time + wave_ms - 1) // wave_ms * wave_ms for time in ranged_times], 'alsoAppliesToSiege': True}, 'superUnits': super_units, 'unitUpgrades': unit_upgrades, 'upgrades': upgrades, 'superConditionByRole': {'melee': 'enemyMeleeBarracksDestroyed', 'ranged': 'enemyRangedBarracksDestroyed', 'siege': 'enemyRangedBarracksDestroyed'}, 'mega': {'condition': 'allSixEnemyBarracksDestroyed', 'upgradeLevelsAdded': 30, 'roles': ['melee', 'ranged'], 'nativeLevelClampingObserved': False}}
        respawn = {'scope': 'svenAndSniperWithoutSpecialItems', 'sourceFunctions': functions['heroRespawn'], 'baseSeconds': 5, 'perLevelTenths': 38, 'firstLevel': 1, 'secondsAtLevel': [(level * 38 + 50) // 10 for level in range(1, int(self.misc['MaxHeroLevel']) + 1)], 'pollMs': 500, 'deadlineComparison': 'strictlyAfter', 'fastRespawn': {'mode': 'Fast Respawn', 'flag': 'OCI', 'numerator': 1, 'denominator': 2, 'rounding': 'floorAfterBase'}, 'buybackPenalty': {'remainingTimeBasisPoints': 2500, 'rounding': 'floorSeconds', 'appliesToNextDeath': True}}
        gold_period = integer(re.search(r'TriggerRegisterTimerEvent\(EW0,([\d.]+),true\)', bodies['main'])[1], 1000)
        passive = {'sourceFunctions': functions['passiveGold'], 'periodMs': gold_period, 'normal': 1, 'easy': 2, 'easyModeFlag': 'R0', 'startsAtFirstWave': True, 'continuesWhileDead': True}
        return {'wavePeriodMs': wave_ms, 'siegeEveryWaves': 7, 'maxHeroLevel': int(self.misc['MaxHeroLevel']), 'heroExperienceThresholds': list(map(int, self.misc['NeedHeroXP'].split(','))), 'attributeHp': int(Decimal(self.misc['StrHitPointBonus'])), 'attributeMana': int(Decimal(self.misc['IntManaBonus'])), 'armorPerAgilityHundredths': integer(self.misc['AgiDefenseBonus'], 100), 'heroBaseDefenseHundredths': integer(self.misc['AgiDefenseBase'], 100), 'buildingProtection': protection, 'creepGrowth': growth, 'heroRespawn': respawn, 'passiveGold': passive}

    def fountains(self):
        result = []
        aura_ids = ['ACnr', 'ANre', 'A0VL']
        auras = {ident: self.tables['AbilityData'][ident] for ident in aura_ids}
        radii = {integer(row['Area1']) for row in auras.values()}
        if len(radii) != 1 or auras['ACnr']['code'] != 'Aoar' or auras['ANre']['code'] != 'Aarm' or auras['A0VL']['code'] != 'Aarm':
            raise ValueError('Fountain native healing declarations disagree')
        for unit in self.scene['units']:
            ident = unit['type']
            if ident not in ['nfoh', 'ndfl']:
                continue
            declared = self.tables['UnitAbilities'][ident]['abilList'].split(',')
            if not all(ability in declared for ability in aura_ids):
                raise ValueError('Missing declared fountain regeneration ability')
            record = self.unit(ident)
            record.update({'id': unit['id'], 'type': ident, 'team': 'sentinel' if unit['team'] == 0 else 'scourge', 'xy': [unit['x'], unit['y']], 'facing': unit['facing'], 'requiredForVictory': False, 'trueSightRadius': integer(self.tables['AbilityData']['A2ZJ']['Rng1']), 'attackTargets': self.tables['UnitWeapons'][ident]['targs1'].split(','), 'healing': {'radius': next(iter(radii)), 'hpBasisPointsPerSecond': integer(auras['ACnr']['DataA1'], 10000), 'manaBasisPointsPerSecond': integer(auras['ANre']['DataA1'], 10000), 'manaHundredthsPerSecond': integer(auras['A0VL']['DataA1'], 100), 'alliedOrganicOnly': True, 'nativeAbilities': auras, 'source': ['Units\\UnitAbilities.slk', 'Units\\AbilityData.slk', 'Units\\AbilityMetaData.slk', 'war3map.w3a']}})
            result.append(record)
        return result

    def stun_status(self):
        original_duration_ms = integer(re.search(r'call DD1\(EOI,GetEnumUnit\(\),([\d.]+)\)', self.function('SP3'))[1], 1000)
        levels = [(integer(threshold, 1000), int(level)) for threshold, level in re.findall(r'(?:if|elseif) DC1>=([\d.]+) then\nreturn (\d+)', self.function('DB1'))]
        level = next(rank for threshold, rank in levels if original_duration_ms >= threshold)
        ability = code(re.search(r'call UnitAddAbility\(I01,(\d+)\)', self.function('DD1'))[1])
        row = self.tables['AbilityData'][ability]
        buff = next(row['BuffID' + str(rank)] for rank in range(level, 0, -1) if 'BuffID' + str(rank) in row)
        functions = string_sections(self.read(r'Units\CommonAbilityFunc.txt'))[buff]
        strings = string_sections(self.read(r'Units\CommonAbilityStrings.txt'))[buff]
        duration_ms = integer(row['Dur' + str(level)], 1000)
        hero_duration_ms = integer(row['HeroDur' + str(level)], 1000)
        if row['code'] != 'AHtb' or duration_ms != original_duration_ms or hero_duration_ms != duration_ms:
            raise ValueError('Original Storm Bolt stun duration declarations disagree')
        return {buff: {'ability': ability, 'abilityLevel': level, 'durationMs': duration_ms, 'heroDurationMs': hero_duration_ms, 'model': self.resource(functions['Targetart']), 'attachment': clean(functions['Targetattach']), 'icon': self.resource(functions['Buffart']), 'name': clean(strings['Bufftip']), 'description': clean(strings['Buffubertip']), 'sourceFunctions': ['SP3', 'DD1', 'DB1'], 'source': ['Units\\CommonAbilityFunc.txt', 'Units\\CommonAbilityStrings.txt', 'Units\\AbilityData.slk', 'war3map.w3a']}}

    def build(self):
        original = json.loads((ROOT / 'games/dota/research/lane-data.json').read_bytes())
        abilities = {ident: self.ability(ident) for names in SKILLS.values() for ident in names}
        statuses = self.stun_status()
        stun_buff, stun = next(iter(statuses.items()))
        for rank in abilities['A190']['levels']:
            rank.update({'damage': 25 + rank['rank'] * 75, 'stunMs': stun['durationMs'], 'aoe': 280, 'damageType': 'magic'})
        abilities['A190'].update({'order': self.tables['AbilityData']['A190']['DataF1'], 'projectileSpeed': 1000, 'scriptFunctions': ['T03', 'SU3', 'SQ3', 'SP3'], 'projectile': self.resource(r'Abilities\Spells\Human\StormBolt\StormBoltMissile.mdl'), 'stunBuff': stun_buff})
        abilities['A190']['effects'].append(self.resource(r'Abilities\Spells\Human\StormBolt\StormBoltMissile.mdl'))
        hammer_type = code(re.search(r'local unit IG1=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),', self.function('T03'))[1])
        abilities['A190']['flight'] = {'dummy': hammer_type, 'height': int(self.tables['UnitData'][hammer_type]['moveHeight']), 'scale': integer(self.tables['UnitUI'][hammer_type]['modelScale'])}
        for rank in abilities['A01K']['levels']:
            rank.update({'damageBasisPoints': integer(self.tables['AbilityData']['A01K']['DataA' + str(rank['rank'])], 10000), 'aoe': 300})
        for rank in abilities['A2IS']['levels']:
            rank.update({'aoe': 925, 'armorBonus': rank['rank'] * 4, 'moveSpeedBasisPoints': 1200, 'durationMs': 8000})
        abilities['A2IS']['scriptFunctions'] = ['SL3', 'SK3']
        abilities['A2IS']['effects'].append(self.resource(r'Abilities\Spells\NightElf\BattleRoar\RoarCaster.mdl'))
        for rank in abilities['A1WH']['levels']:
            rank.update({'damageBonusBasisPoints': (rank['rank'] + 1) * 5000, 'durationMs': 25000, 'scepterAuraRadius': 900, 'scepterAllyDamageBonusBasisPoints': (rank['rank'] + 1) * 2500})
        abilities['A1WH']['scriptFunctions'] = ['ST3', 'SS3']
        abilities['A1WH']['effects'].append(self.resource(r'war3mapImported\BattleCryCaster.mdx'))
        transformed_id = self.tables['AbilityData']['A1WH']['UnitID1']
        transformed = self.tables['UnitUI'][transformed_id]
        transformed_unit = self.unit(transformed_id)
        transformed_model = self.resource(model_path(transformed['file']))
        transformed_portrait = transformed_model[:-4] + '_portrait.mdx'
        abilities['A1WH']['transform'] = {'type': transformed_id, 'model': transformed_model, 'modelScale': transformed['modelScale'], 'portrait': self.resource(transformed_portrait) if self.store.contains(transformed_portrait) else transformed_model, 'deathMs': transformed_unit['deathMs'], 'deathVisual': transformed_unit['deathVisual'], 'animationProperties': transformed_unit['animationProperties']}
        for rank in abilities['A2ZO']['levels']:
            rank.update({'mana': 50, 'cooldownMs': 0, 'castRange': 1800, 'aoe': 475, 'damagePerSecond': rank['rank'] * 12, 'tickPeriodMs': 1000, 'ticks': 10, 'durationMs': 10000, 'initialDelayMs': 800, 'moveSlowBasisPoints': (rank['rank'] + 2) * 500, 'damageType': 'magic'})
        abilities['A2ZO'].update({'order': 'blizzard', 'maxCharges': 3, 'chargeRestoreMs': 40000, 'runtimeAbilities': ['A2ZR', 'A2ZQ', 'A064', 'A2ZP'], 'scriptFunctions': ['NU3', 'NT3', 'NS3', 'NN3', 'NM3', 'NP3']})
        abilities['A2ZO']['effects'].append(self.resource(r'Abilities\Weapons\FlyingMachine\FlyingMachineImpact.mdl'))
        shell_script = self.function('NS3')
        shell_type = code(re.search(r'set I01=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),GetUnitX\(P7I\)', shell_script)[1])
        shell_func = self.func[shell_type]
        impacts = [[int(distance), int(angle)] for distance, angle in re.findall(r'(?m)^set d=(\d+)\nset a=(\d+)$', self.function('NN3'))]
        abilities['A2ZO']['artillery'] = {'dummy': shell_type, 'count': int(re.search(r'exitwhen i>(\d+)', shell_script)[1]), 'radius': int(re.search(r'GetRandomReal\(0,(\d+)\)', shell_script)[1]), 'delayMs': 400 + integer(self.tables['UnitWeapons'][shell_type]['dmgpt1'], 1000), 'model': self.resource(shell_func['Missileart']), 'speed': int(shell_func['Missilespeed']), 'arcBasisPoints': integer(shell_func['Missilearc'], 10000), 'launchZ': int(self.tables['UnitData'][shell_type]['moveHeight']) + int(self.tables['UnitWeapons'][shell_type]['launchZ']), 'impacts': impacts}
        for rank in abilities['A03S']['levels']:
            rank.update({'damage': rank['rank'] * 25 - 10, 'chanceBasisPoints': 4000, 'moveSlowBasisPoints': 10000, 'attackSlowBasisPoints': 10000, 'durationMs': 500, 'damageType': 'physical'})
        abilities['A03S']['scriptFunctions'] = ['S33', 'S53', 'S43']
        for rank in abilities['A03U']['levels']:
            rank['rangeBonus'] = rank['rank'] * 100
        abilities['A03U']['scriptFunctions'] = ['NK3', 'NL3']
        for rank in abilities['A04P']['levels']:
            rank.update({'damage': int(self.tables['AbilityData']['A04P']['DataA' + str(rank['rank'])]), 'stunMs': 10, 'targetVisionMs': 4000, 'damageType': 'magic'})
        abilities['A04P']['scriptFunctions'] = ['SO3', 'S13', 'SI3']
        abilities['A04P']['projectile'] = self.resource(self.ability_func['A04P']['Missileart'])
        abilities['A04P']['arcBasisPoints'] = integer(self.ability_func['A04P'].get('Missilearc', 0), 10000)
        abilities['A04P']['aimEffect'] = self.resource(r'effects\Snipe Target.mdx')
        abilities['A04P']['effects'].append(self.resource(r'effects\Snipe Target.mdx'))
        for ability in abilities.values():
            for name in ability.get('scriptFunctions', []):
                self.function(name)
        heroes = {}
        from hero_data import build_hero
        for name, ident in HEROES.items():
            specification = {'key': name, 'id': ident, 'abilities': SKILLS[name], 'tavern': 'n01B' if name == 'sven' else 'n01N', 'button': list(map(int, self.func[ident]['Buttonpos'].split(',')))}
            hero = {**original['heroes'][name], **build_hero(self, specification)}
            heroes[name] = hero
        from skeleton_king_data import build_skeleton_king
        skeleton_king = build_skeleton_king(self)
        heroes['skeletonKing'] = build_hero(self, skeleton_king['heroSpec'])
        abilities.update(skeleton_king['abilities'])
        from lich_data import build_lich
        lich = build_lich(self)
        heroes['lich'] = build_hero(self, lich['heroSpec'])
        abilities.update(lich['abilities'])
        from luna_data import build_luna
        luna = build_luna(self)
        heroes['luna'] = build_hero(self, luna['heroSpec'])
        abilities.update(luna['abilities'])
        from zeus_data import build_zeus
        zeus = build_zeus(self)
        heroes['zeus'] = build_hero(self, zeus['heroSpec'])
        abilities.update(zeus['abilities'])
        from axe_data import build_axe
        axe = build_axe(self)
        heroes['axe'] = build_hero(self, axe['heroSpec'])
        abilities.update(axe['abilities'])
        from vengeful_spirit_data import build_vengeful_spirit
        vengeful_spirit = build_vengeful_spirit(self)
        heroes['vengefulSpirit'] = build_hero(self, vengeful_spirit['heroSpec'])
        abilities.update(vengeful_spirit['abilities'])
        from lina_data import build_lina
        lina = build_lina(self)
        heroes['lina'] = build_hero(self, lina['heroSpec'])
        abilities.update(lina['abilities'])
        from bounty_hunter_data import build_bounty_hunter
        bounty_hunter = build_bounty_hunter(self)
        heroes['bountyHunter'] = build_hero(self, bounty_hunter['heroSpec'])
        abilities.update(bounty_hunter['abilities'])
        from anti_mage_data import build_anti_mage
        anti_mage = build_anti_mage(self)
        heroes['antiMage'] = build_hero(self, anti_mage['heroSpec'])
        abilities.update(anti_mage['abilities'])
        from phantom_assassin_data import build_phantom_assassin
        phantom_assassin = build_phantom_assassin(self)
        heroes['phantomAssassin'] = build_hero(self, phantom_assassin['heroSpec'])
        abilities.update(phantom_assassin['abilities'])
        from ursa_data import build_ursa
        ursa = build_ursa(self)
        heroes['ursa'] = build_hero(self, ursa['heroSpec'])
        abilities.update(ursa['abilities'])
        from crystal_maiden_data import build_crystal_maiden
        crystal_maiden = build_crystal_maiden(self)
        heroes['crystalMaiden'] = build_hero(self, crystal_maiden['heroSpec'])
        abilities.update(crystal_maiden['abilities'])
        from lion_data import build_lion
        lion = build_lion(self)
        heroes['lion'] = build_hero(self, lion['heroSpec'])
        abilities.update(lion['abilities'])
        from shadow_shaman_data import build_shadow_shaman
        shadow_shaman = build_shadow_shaman(self)
        heroes['shadowShaman'] = build_hero(self, shadow_shaman['heroSpec'])
        abilities.update(shadow_shaman['abilities'])
        from juggernaut_data import build_juggernaut
        juggernaut = build_juggernaut(self)
        heroes['juggernaut'] = build_hero(self, juggernaut['heroSpec'])
        abilities.update(juggernaut['abilities'])
        from dazzle_data import build_dazzle
        dazzle = build_dazzle(self)
        heroes['dazzle'] = build_hero(self, dazzle['heroSpec'])
        abilities.update(dazzle['abilities'])
        from warlock_data import build_warlock
        warlock = build_warlock(self)
        heroes['warlock'] = build_hero(self, warlock['heroSpec'])
        abilities.update(warlock['abilities'])
        from witch_doctor_data import build_witch_doctor
        witch_doctor = build_witch_doctor(self)
        heroes['witchDoctor'] = build_hero(self, witch_doctor['heroSpec'])
        abilities.update(witch_doctor['abilities'])
        from omniknight_data import build_omniknight
        omniknight = build_omniknight(self)
        heroes['omniknight'] = build_hero(self, omniknight['heroSpec'])
        abilities.update(omniknight['abilities'])
        from centaur_data import build_centaur
        centaur = build_centaur(self)
        heroes['centaur'] = build_hero(self, centaur['heroSpec'])
        abilities.update(centaur['abilities'])
        from shadow_fiend_data import build_shadow_fiend
        shadow_fiend = build_shadow_fiend(self)
        heroes['shadowFiend'] = build_hero(self, shadow_fiend['heroSpec'])
        abilities.update(shadow_fiend['abilities'])
        from leshrac_data import build_leshrac
        leshrac = build_leshrac(self)
        heroes['leshrac'] = build_hero(self, leshrac['heroSpec'])
        abilities.update(leshrac['abilities'])
        from ogre_magi_data import build_ogre_magi
        ogre_magi = build_ogre_magi(self)
        heroes['ogreMagi'] = build_hero(self, ogre_magi['heroSpec'])
        abilities.update(ogre_magi['abilities'])
        from windrunner_data import build_windrunner
        windrunner = build_windrunner(self)
        heroes['windrunner'] = build_hero(self, windrunner['heroSpec'])
        abilities.update(windrunner['abilities'])
        from razor_data import build_razor
        razor = build_razor(self)
        heroes['razor'] = build_hero(self, razor['heroSpec'])
        abilities.update(razor['abilities'])
        from dragon_knight_data import build_dragon_knight
        dragon_knight = build_dragon_knight(self)
        heroes['dragonKnight'] = build_hero(self, dragon_knight['heroSpec'])
        abilities.update(dragon_knight['abilities'])
        from bane_data import build_bane
        bane = build_bane(self)
        heroes['bane'] = build_hero(self, bane['heroSpec'])
        abilities.update(bane['abilities'])
        from drow_ranger_data import build_drow_ranger
        drow_ranger = build_drow_ranger(self)
        heroes['drowRanger'] = build_hero(self, drow_ranger['heroSpec'])
        abilities.update(drow_ranger['abilities'])
        from viper_data import build_viper
        viper = build_viper(self)
        heroes['viper'] = build_hero(self, viper['heroSpec'])
        abilities.update(viper['abilities'])
        from queen_of_pain_data import build_queen_of_pain
        queen_of_pain = build_queen_of_pain(self)
        heroes['queenOfPain'] = build_hero(self, queen_of_pain['heroSpec'])
        abilities.update(queen_of_pain['abilities'])
        from sand_king_data import build_sand_king
        sand_king = build_sand_king(self)
        heroes['sandKing'] = build_hero(self, sand_king['heroSpec'])
        abilities.update(sand_king['abilities'])
        from tidehunter_data import build_tidehunter
        tidehunter = build_tidehunter(self)
        heroes['tidehunter'] = build_hero(self, tidehunter['heroSpec'])
        abilities.update(tidehunter['abilities'])
        from venomancer_data import build_venomancer
        venomancer = build_venomancer(self)
        heroes['venomancer'] = build_hero(self, venomancer['heroSpec'])
        abilities.update(venomancer['abilities'])
        from silencer_data import build_silencer
        silencer = build_silencer(self)
        heroes['silencer'] = build_hero(self, silencer['heroSpec'])
        heroes['silencer']['intelligenceSteal'] = silencer['intelligence']
        abilities.update(silencer['abilities'])
        from earthshaker_data import build_earthshaker
        earthshaker = build_earthshaker(self)
        heroes['earthshaker'] = build_hero(self, earthshaker['heroSpec'])
        abilities.update(earthshaker['abilities'])
        earthshaker_stun = earthshaker['abilities']['A0SK']['stunAbility']['buff']
        statuses[earthshaker_stun['id']] = earthshaker_stun
        from tinker_data import build_tinker
        from riki_data import build_riki
        from death_prophet_data import build_death_prophet
        from night_stalker_data import build_night_stalker
        from bristleback_data import build_bristleback
        from clinkz_data import build_clinkz
        from bloodseeker_data import build_bloodseeker
        from jakiro_data import build_jakiro
        from pudge_data import build_pudge
        from abaddon_data import build_abaddon
        from necrolyte_data import build_necrolyte
        from natures_prophet_data import build_natures_prophet
        from slardar_data import build_slardar
        from faceless_void_data import build_faceless_void
        from huskar_data import build_huskar
        from lifestealer_data import build_lifestealer
        from pugna_data import build_pugna
        from weaver_data import build_weaver
        from spirit_breaker_data import build_spirit_breaker
        from templar_assassin_data import build_templar_assassin
        from skywrath_mage_data import build_skywrath_mage
        from treant_protector_data import build_treant_protector
        from disruptor_data import build_disruptor
        from legion_commander_data import build_legion_commander
        from ancient_apparition_data import build_ancient_apparition
        from nyx_assassin_data import build_nyx_assassin
        from spectre_data import build_spectre
        from kunkka_data import build_kunkka
        from mirana_data import build_mirana
        from puck_data import build_puck
        from chaos_knight_data import build_chaos_knight
        from enchantress_data import build_enchantress
        from dark_seer_data import build_dark_seer
        from tiny_data import build_tiny
        from gyrocopter_data import build_gyrocopter
        from storm_spirit_data import build_storm_spirit
        from chen_data import build_chen
        from undying_data import build_undying
        from slark_data import build_slark
        from batrider_data import build_batrider
        from pit_lord_data import build_pit_lord
        from winter_wyvern_data import build_winter_wyvern
        from phantom_lancer_data import build_phantom_lancer
        from beastmaster_data import build_beastmaster
        from troll_warlord_data import build_troll_warlord
        from keeper_of_the_light_data import build_keeper_of_the_light
        from magnus_data import build_magnus
        from shadow_demon_data import build_shadow_demon
        from lycan_data import build_lycan
        from broodmother_data import build_broodmother
        from tusk_data import build_tusk
        from medusa_data import build_medusa
        from oracle_data import build_oracle
        from elder_titan_data import build_elder_titan
        from lone_druid_data import build_lone_druid
        from clockwerk_data import build_clockwerk
        from terrorblade_data import build_terrorblade
        from phoenix_data import build_phoenix
        from timbersaw_data import build_timbersaw
        from ember_spirit_data import build_ember_spirit
        from earth_spirit_data import build_earth_spirit
        from enigma_data import build_enigma
        from invoker_data import build_invoker
        from brewmaster_data import build_brewmaster
        from morphling_data import build_morphling
        from naga_siren_data import build_naga_siren
        from techies_data import build_techies
        from meepo_data import build_meepo
        from visage_data import build_visage
        from alchemist_data import build_alchemist
        from wisp_data import build_wisp
        from obsidian_destroyer_data import build_obsidian_destroyer
        from doom_data import build_doom
        from arc_warden_data import build_arc_warden
        from rubick_data import build_rubick
        additional_kits = []
        for builder in (build_tinker, build_riki, build_death_prophet, build_night_stalker,
                        build_bristleback, build_clinkz, build_bloodseeker, build_jakiro, build_pudge,
                        build_abaddon, build_necrolyte, build_natures_prophet, build_slardar, build_faceless_void,
                        build_huskar, build_lifestealer, build_pugna, build_weaver,
                        build_spirit_breaker, build_templar_assassin, build_skywrath_mage, build_treant_protector,
                        build_disruptor, build_legion_commander,
                        build_ancient_apparition, build_nyx_assassin, build_spectre, build_kunkka,
                        build_mirana, build_puck, build_chaos_knight, build_enchantress,
                        build_dark_seer, build_tiny, build_gyrocopter, build_storm_spirit,
                        build_chen, build_undying, build_slark, build_batrider,
                        build_pit_lord, build_winter_wyvern, build_phantom_lancer, build_beastmaster,
                        build_troll_warlord, build_keeper_of_the_light, build_magnus, build_shadow_demon,
                        build_lycan, build_broodmother, build_tusk, build_medusa,
                        build_oracle, build_elder_titan, build_lone_druid, build_clockwerk,
                        build_terrorblade, build_phoenix, build_timbersaw, build_ember_spirit,
                        build_earth_spirit, build_enigma, build_invoker, build_brewmaster,
                        build_morphling, build_naga_siren, build_techies, build_meepo,
                        build_visage, build_alchemist, build_wisp, build_obsidian_destroyer,
                        build_doom, build_arc_warden, build_rubick):
            kit = builder(self)
            specification = kit['heroSpec']
            key = specification['key']
            heroes[key] = kit.get('resolvedHero') or build_hero(self, specification)
            abilities.update(kit['abilities'])
            additional_kits.append((key, kit))
        creeps = {team: {role: self.unit(ident) for role, ident in definitions.items()} for team, definitions in {'sentinel': {'melee': 'esen', 'ranged': 'edry', 'siege': 'ebal'}, 'scourge': {'melee': 'ugho', 'ranged': 'unec', 'siege': 'umtw'}}.items()}
        for units in creeps.values():
            for role, unit in units.items():
                unit['initialCount'] = 3 if role == 'melee' else 1
                unit['waveEvery'] = 7 if role == 'siege' else 1
        rects = {name: list(map(Decimal, values.split(','))) for name, values in re.findall(r'(?m)^set (\w+)=Rect\(([-\d.,]+)\)$', self.jass)}
        point = lambda rect: [integer((rects[rect][0] + rects[rect][2]) / 2), integer((rects[rect][1] + rects[rect][3]) / 2)]
        marker = lambda handle: [float(value) for value in re.search(r'(?m)^set ' + handle + r'=CreateUnit\(p,\d+,(-?[\d.]+),(-?[\d.]+),', self.jass).groups()]
        lanes = {}
        for lane, sentinel, scourge, meeting in [('top', 'B4', 'N3', 'BZ'), ('middle', 'C4', 'M3', 'ZZ'), ('bottom', 'A4', 'L3', 'DZ')]:
            lanes[lane] = {team: {'spawn': point(region), 'waypoints': [marker(meeting), marker(enemy)], 'waypointRadius': 300, 'wavePeriodMs': 30000} for team, region, enemy in [('sentinel', sentinel, 'OZ'), ('scourge', scourge, 'CZ')]}
        structures = []
        shops = []
        for unit in self.scene['units']:
            ident = unit['type']
            functions = self.func.get(ident, {})
            if unit['team'] in [0, 6]:
                display = clean(self.strings.get(ident, {}).get('Name', ''))
                role = 'ancient' if ident in ['etol', 'unpl'] else 'tower' if 'Tower' in display or 'Protector - level' in display else 'meleeBarracks' if ident in ['eaom', 'usep'] else 'rangedBarracks' if ident in ['eaoe', 'utod'] else 'building'
                if role != 'building':
                    record = self.unit(ident)
                    record.update({'id': unit['id'], 'type': ident, 'team': 'sentinel' if unit['team'] == 0 else 'scourge', 'role': role, 'xy': [unit['x'], unit['y']], 'facing': unit['facing']})
                    if role == 'tower':
                        handles = [['I70', 'IA0', 'ID0'], ['I80', 'IB0', 'IE0'], ['I90', 'IC0', 'IF0']] if unit['team'] == 0 else [['BU0', 'C10', 'C30'], ['C00', 'CO0', 'C40'], ['CI0', 'C20', 'C50']]
                        for lane_name, names in zip(['top', 'middle', 'bottom'], handles):
                            if unit['id'] in names:
                                record.update({'lane': lane_name, 'tier': names.index(unit['id']) + 1})
                    if unit['id'] in ['IG0', 'IH0', 'C60', 'C70']:
                        record.update({'role': 'tower', 'tier': 4, 'lane': 'base'})
                    if role in ['meleeBarracks', 'rangedBarracks']:
                        barracks = {'IZ0': 'top', 'IV0': 'middle', 'IW0': 'bottom', 'IX0': 'top', 'IY0': 'middle', 'IJ0': 'bottom', 'C80': 'top', 'C90': 'middle', 'CA0': 'bottom', 'CB0': 'top', 'CC0': 'middle', 'CD0': 'bottom'}
                        record['lane'] = barracks[unit['id']]
                    structures.append(record)
            stock = functions.get('Sellunits', '')
            if stock:
                shops.append({'id': unit['id'], 'type': ident, 'name': clean(self.strings.get(ident, {}).get('Name', ident)), 'xy': [unit['x'], unit['y']], 'stockProxyIds': stock.split(','), 'stock': []})
        items = {}
        blocks = re.split(r'(?m)^set FR0\[GO0\]=', self.jass)[1:]
        for block in blocks:
            inv = re.match(r'(\d+)', block)
            proxy = re.search(r'(?m)^set FP0\[GO0\]=(\d+)$', block)
            price = re.search(r'(?m)^set FU0\[GO0\]=(\d+)$', block)
            if not inv or not proxy or not price:
                continue
            ident, proxy_id = code(inv[1]), code(proxy[1])
            name = clean(self.items.get(ident, {}).get('Name', ''))
            if name not in BASIC_ITEMS:
                continue
            row = self.tables['ItemData'][ident]
            if int(price[1]) != int(row['goldcost']) or int(price[1]) != int(self.tables['UnitBalance'][proxy_id]['goldcost']):
                raise ValueError('Original item prices disagree: ' + ident)
            abilities_for_item = row['abilList'].split(',')
            if abilities_for_item == ['_']:
                continue
            effects = self.item_effects(abilities_for_item)
            icon = self.resource(self.item_func[ident]['Art'])
            items[ident] = {'id': ident, 'shopUnitId': proxy_id, 'name': name, 'cost': int(price[1]), 'icon': icon, 'abilities': abilities_for_item, 'effects': effects, 'moveSpeedStacks': False, 'source': ['Units\\ItemData.slk', 'Units\\AbilityData.slk', r'scripts\war3map.j:FR0/FP0/FU0']}
        for shop in shops:
            shop['stock'] = [ident for ident, item in items.items() if item['shopUnitId'] in shop['stockProxyIds']]
        self.function('SPO')
        self.function('NUO')
        self.function('SQI')
        sounds, sound_sources = self.sounds(heroes, abilities)
        from base_buildings import build_base_buildings
        from buyback_data import build_buyback
        from fortify_data import build_fortify
        from setup_modes import build_setup_modes
        structures.extend(build_base_buildings(self))
        from lane_opening import lane_opening
        rules = self.rules(structures)
        rules['laneOpening'] = lane_opening(self, lanes, point)
        rules['buyback'] = build_buyback(self)
        rules['fortify'] = build_fortify(self)
        rules['setupModes'] = build_setup_modes(self)
        from opening_audio import build_opening_audio
        horn = build_opening_audio(self)
        sounds[horn['soundKey']] = [horn['soundPath']]
        sound_sources[horn['soundKey']] = horn['soundSource']
        rules['openingHorn'] = {key: horn[key] for key in ['soundKey', 'leadMs', 'volume', 'durationMs']}
        buyer = rules['buyback']
        sounds[buyer['soundKey']] = [buyer['soundPath']]
        sound_sources[buyer['soundKey']] = buyer['soundSource']
        from native_death_data import build_native_death_rules
        rules['nativeDeath'] = build_native_death_rules(self)
        fountains = self.fountains()
        attribute_row = self.tables['AbilityData']['Aamk']
        if len({integer(attribute_row['Data' + field + '1']) for field in ['A', 'B', 'C']}) != 1:
            raise ValueError('Attribute bonus base values disagree')
        attribute_bonus = {'id': 'Aamk', 'name': clean(self.ability_strings['Aamk']['Name']), 'levels': int(attribute_row['levels']), 'bonus': integer(attribute_row['DataA1']), 'icon': self.resource(self.ability_func['Aamk']['Researchart']), 'hotkey': clean(self.ability_strings['Aamk']['Researchhotkey'])}
        skins = string_sections(self.read(r'UI\War3skins.txt'))
        confirm = self.resource(next(row['TargetPointConfirm'] for row in skins.values() if 'TargetPointConfirm' in row))
        economy = build_economy(self)
        data = {'targetPointConfirm': confirm, 'source': {'mapSha256': self.store.archives[0].sha256, 'members': self.members, 'functions': self.functions, 'sounds': sound_sources}, 'heroes': heroes, 'abilities': abilities, 'attributeBonus': attribute_bonus, 'creeps': creeps, 'lanes': lanes, 'structures': structures, 'fountains': fountains, 'shops': [shop for shop in shops if shop['stock']], 'items': items, 'sounds': sounds, 'resources': sorted(self.resources), 'rules': rules, 'pendingMechanics': ['Native collision/turning and combat timing require matching runtime replay.', 'Spell target filters and native upgrade-level clamping require matching runtime replay.']}
        data.update(economy)
        data['statuses'] = statuses
        from vision_data import build_vision
        data['vision'] = build_vision(self)
        from attack_data import build_attack_rules
        data['attackRules'] = build_attack_rules(self)
        from combat_feedback_data import build_combat_feedback
        data['combatFeedback'] = build_combat_feedback(self)
        from spell_protection_data import build_spell_protection
        data['spellProtection'] = build_spell_protection(self)
        kit_sources = [('skeletonKing', skeleton_king), ('lich', lich), ('luna', luna), ('zeus', zeus), ('axe', axe), ('vengefulSpirit', vengeful_spirit), ('lina', lina), ('bountyHunter', bounty_hunter), ('antiMage', anti_mage), ('phantomAssassin', phantom_assassin), ('ursa', ursa), ('crystalMaiden', crystal_maiden), ('lion', lion), ('shadowShaman', shadow_shaman), ('juggernaut', juggernaut), ('dazzle', dazzle), ('warlock', warlock), ('witchDoctor', witch_doctor), ('omniknight', omniknight), ('centaur', centaur), ('shadowFiend', shadow_fiend), ('leshrac', leshrac), ('ogreMagi', ogre_magi), ('windrunner', windrunner), ('razor', razor), ('dragonKnight', dragon_knight), ('bane', bane), ('drowRanger', drow_ranger), ('viper', viper), ('queenOfPain', queen_of_pain), ('sandKing', sand_king), ('tidehunter', tidehunter), ('venomancer', venomancer), ('silencer', silencer), ('earthshaker', earthshaker)]
        kit_sources.extend(additional_kits)
        for _, value in kit_sources:
            data['summonedUnits'].update(value.get('summonedUnits', {}))
        data['heroKits'] = {key: {field: value[field] for field in ['nativeRuntimeObserved', 'pendingNativeChecks', 'resources']} for key, value in kit_sources}
        for key, value in kit_sources:
            if 'sequences' in value.get('appearance', {}):
                data['heroKits'][key]['appearance'] = {'sequences': value['appearance']['sequences']}
        data['explicitSounds'] = {key: sound for _, value in kit_sources for key, sound in value.get('explicitSounds', {}).items()}
        from active_item_data import build_active_items
        build_active_items(self, data)
        sound_label_path = r'UI\SoundInfo\AbilitySounds.slk'
        sound_labels = slk(self.read(sound_label_path))
        for sound in data['explicitSounds'].values():
            label = sound['source'].get('label')
            if label in sound_labels:
                sound['source']['labelSource'] = sound_label_path
                sound['source']['labelFields'] = sound_labels[label]
        data['sounds'].update({key: value['paths'] for key, value in data['explicitSounds'].items()})
        data['source']['sounds'].update({key: {**value['source'], 'file': value['paths'][0]} for key, value in data['explicitSounds'].items()})
        from destructible_data import build_destructibles
        data['destructibles'] = build_destructibles(self)
        from powerup_data import build_powerups
        data['powerups'] = build_powerups(self)
        from rune_items import build_rune_rules
        data['runeRules'] = build_rune_rules(self, data['powerups'])
        from model_sound_data import build_model_sounds
        model_sounds = build_model_sounds(self)
        data['modelSounds'] = model_sounds['events']
        data['sounds'].update(model_sounds['sounds'])
        data['source']['sounds'].update({record['key']: {**record, 'file': model_sounds['sounds'][record['key']][0]} for record in model_sounds['events'].values() if record['available']})
        from global_entry_data import build_global_entry, attach_global_entry_profiles
        attach_global_entry_profiles(data, build_global_entry(self))
        from top_panel_data import build_top_panel
        data['topPanel'] = build_top_panel(self)
        for hero in data['heroes'].values():
            for ident in hero['abilities']:
                ability = data['abilities'][ident]
                research_key = clean(self.ability_strings[ident]['Researchhotkey'])
                if research_key != ability['hotkey']:
                    ability['researchHotkey'] = research_key
        from inventory_orders import build_inventory_orders
        data['inventoryOrders'] = build_inventory_orders(self)
        from rapier_data import build_rapier
        data['rapier'] = build_rapier(self, data)
        from unit_panel import build_unit_panel
        from command_tips import build_command_tips
        from tooltip_frame import build_tooltip_frame
        from unit_buffs import build_unit_buffs
        data['unitPanel'] = build_unit_panel(self, data)
        data['commandTips'] = build_command_tips(self, data)
        data['tooltipFrame'] = build_tooltip_frame(self, data)
        data['unitBuffs'] = build_unit_buffs(self, data)
        from bounty_table import build_bounty_table
        from faction_rewards import build_faction_rewards
        data['bountyTable'] = build_bounty_table(self)
        data['factionRewards'] = build_faction_rewards(self, data)
        from experience_data import build_experience
        data['experience'] = build_experience(self, data)
        from level_up import build_level_up
        data['levelUp'] = build_level_up(self, data)
        data['resources'] = sorted(self.resources)
        data['source']['members'] = dict(sorted(self.members.items()))
        return data


def build_data(store=None):
    return CombatData(store or AssetStore(ROOT)).build()


def write_combat(path, data):
    text = json.dumps(data, separators=(',', ':'), allow_nan=False)
    path.write_bytes((text + '\n').encode('utf-8'))


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    data = build_data()
    write_combat(OUT / 'combat.json', data)
    print(json.dumps({'heroes': len(data['heroes']), 'abilities': len(data['abilities']), 'items': len(data['items']), 'resources': len(data['resources'])}))
