from collections import Counter, defaultdict, deque
import hashlib
import json
from pathlib import Path
import re

from archive import AssetStore
from combat_data import CombatData, ROOT, code
from economy_data import integer
from extract import model_path, string_sections

IMPLEMENTED = {'A190', 'A01K', 'A2IS', 'A1WH', 'A2ZO', 'A03S', 'A03U', 'A04P'}
SHARED_BOUNDARIES = {'P6I', 'NTI', 'NSI', 'S0I', 'SCI'}
REGISTRY_FUNCTIONS = {'main', 'ZE1', 'V71', 'VA1', 'P25'}
PASSIVE_CODES = {'AOcr', 'AHbh', 'AEev', 'AHca', 'AHad', 'AHab', 'AUav', 'AUau', 'AOae', 'ANca', 'AEar', 'AEah', 'AOre', 'Aamk', 'AIcd', 'AIde', 'AIas', 'AIat', 'AIab', 'ANeg'}
UNIT_CODES = {'AHtb', 'AOcl', 'AOhx', 'AEer', 'AUfn', 'AUfu', 'ANfb', 'ANfd', 'ANdo', 'ANab', 'ANdr', 'AHhb', 'AUdc', 'Ainf', 'Acri', 'AUsl'}
POINT_CODES = {'AOsh', 'ANin', 'AHbz', 'AHfs', 'AUcs', 'AEbl', 'ACbf', 'AOeq', 'AHmt', 'AOwd', 'Asta', 'AIpm'}
IMMEDIATE_CODES = {'AHtc', 'Aroa', 'AOww', 'AEfk', 'AEme', 'AHav', 'AHwe', 'ANsg', 'ANms', 'Abrf', 'Arpm', 'Asds', 'AHds'}
COMMON_CANDIDATES = ['NC00', 'H004', 'Hjai', 'Ulic', 'Nbbc', 'Ewar', 'Harf', 'Hmbr', 'UC01', 'H000', 'Opgh', 'Nfir']


def digest(value):
    return hashlib.sha256(value).hexdigest()


def display(value):
    text = re.sub(r'\|c[0-9a-fA-F]{8}|\|r', '', str(value).strip('"'))
    try:
        return text.encode('latin1').decode('utf8')
    except (UnicodeEncodeError, UnicodeDecodeError):
        return text


def csv(value):
    return [part for part in value.split(',') if part and part != '_']


def property_value(row, name, default=None):
    return next((value for key, value in row.items() if key.lower() == name.lower()), default)


class HeroCatalog:
    def __init__(self):
        self.combat = CombatData(AssetStore(ROOT))
        self.runtime_bytes = (ROOT / '.local/dota/assets/combat.json').read_bytes()
        self.runtime = json.loads(self.runtime_bytes)
        self.manifest = json.loads((ROOT / '.local/dota/assets/manifest.json').read_bytes())
        self.strings = dict(self.combat.ability_strings)
        self.functions = dict(self.combat.ability_func)
        for suffix, destination in [('Strings', self.strings), ('Func', self.functions)]:
            for kind in ['Item', 'Common']:
                for ident, row in string_sections(self.combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                    destination.setdefault(ident, row)
        self.bodies = {}
        self.segments = {}
        self.calls = {}
        self.references = defaultdict(list)
        self.missing = []
        self.abilities = {}
        self.heroes = {}
        self.groups = {}
        self.selection_resources = set()

    def source_index(self, skill_ids):
        decimals = {str(int.from_bytes(ident.encode('ascii'), 'big')): ident for ident in skill_ids}
        jass = self.combat.jass
        for match in re.finditer(r'(?m)^(?:constant[ \t]+)?function[ \t]+(\w+)[ \s\S]*?^endfunction$', jass):
            name, body = match[1], match[0]
            self.bodies[name] = body
            self.segments[name] = {'sha256': digest(body.encode('latin1')), 'startLine': jass.count('\n', 0, match.start()) + 1, 'endLine': jass.count('\n', 0, match.end()) + 1, 'normalizedOffset': match.start(), 'text': body, 'constant': body.startswith('constant ')}
        assignments = defaultdict(list)
        for name, value in re.findall(r'(?m)^set (\w+)=(.*)$', jass):
            assignments[name].append(value)
        aliases = {}
        for name, token in re.findall(r'(?m)^(?:constant )?integer (\w+)=(\d+|\x27[A-Za-z0-9]{4}\x27)$', jass[:jass.index('endglobals')]):
            ident = decimals.get(token) if token.isdigit() else token[1:-1]
            if ident in skill_ids and all(value == token for value in assignments[name]):
                aliases[name] = ident
        self.aliases = aliases
        constant_functions = {}
        for name, body in self.bodies.items():
            if not body.startswith('constant '):
                continue
            value = re.search(r'(?m)^return (\d+|\x27[A-Za-z0-9]{4}\x27)$', body)
            if value:
                ident = decimals.get(value[1]) if value[1].isdigit() else value[1][1:-1]
                if ident in skill_ids:
                    constant_functions[name] = ident
        for name, body in self.bodies.items():
            header_size = body.index('\n') + 1
            inner = body[header_size:body.rindex('\n')]
            masked = re.sub(r'"(?:\\.|[^"\\])*"', lambda match: ' ' * len(match[0]), inner)
            used = defaultdict(list)
            for match in re.finditer(r'\b\d{9,10}\b', masked):
                if match[0] in decimals:
                    used[decimals[match[0]]].append({'kind': 'integer', 'token': match[0], 'offset': header_size + match.start()})
            for match in re.finditer(r"'([A-Za-z0-9]{4})'", masked):
                if match[1] in skill_ids:
                    used[match[1]].append({'kind': 'fourcc', 'token': match[0], 'offset': header_size + match.start()})
            for token in set(re.findall(r'\b[A-Za-z]\w*\b', masked)) & aliases.keys():
                used[aliases[token]].append({'kind': 'constantAlias', 'token': token, 'offset': header_size + masked.index(token)})
            for token in set(re.findall(r'\b([A-Za-z]\w*)\(', masked)) & constant_functions.keys():
                used[constant_functions[token]].append({'kind': 'constantFunction', 'token': token, 'offset': header_size + masked.index(token)})
            shared = len(used) >= 12 or name in REGISTRY_FUNCTIONS
            for ident, locations in used.items():
                self.references[ident].append({'function': name, 'shared': shared, 'locations': locations})
            called = set(re.findall(r'\b([A-Za-z]\w*)\(', masked)) - {'if', 'elseif', 'not', 'and', 'or', 'return'}
            callbacks = set(re.findall(r'\bfunction (\w+)', masked))
            executions = set(re.findall(r'\bExecuteFunc\("(\w+)"\)', inner))
            edges = [(target, 'call') for target in called if target in self.bodies]
            edges.extend((target, 'callback') for target in callbacks if target in self.bodies)
            edges.extend((target, 'execute') for target in executions if target in self.bodies)
            dynamic = [line for line in inner.splitlines() if 'ExecuteFunc(' in line and not re.search(r'ExecuteFunc\("\w+"\)', line)]
            self.calls[name] = {'edges': sorted(set(edges), key=lambda value: ({'callback': 0, 'execute': 1, 'call': 2}[value[1]], value[0])), 'externalCalls': sorted(called - self.bodies.keys()), 'dynamicExecutions': dynamic}
        return {'constantAliases': aliases, 'constantFunctionAliases': constant_functions, 'referenceCoverage': 'Integer literals, FourCC constants, immutable integer aliases and constant-function rawcode getters; dynamic dispatch remains explicit.'}

    def record_function(self, name):
        segment = self.segments[name]
        self.combat.functions[name] = {'sha256': segment['sha256'], 'source': r'scripts\war3map.j', 'startLine': segment['startLine'], 'endLine': segment['endLine']}

    def graph(self, ident):
        references = sorted(self.references[ident], key=lambda value: value['function'])
        entries = [row['function'] for row in references if not row['shared']]
        queue = deque((name, 0) for name in entries)
        depths, boundaries, reasons = {}, [], set()
        while queue:
            name, depth = queue.popleft()
            if name in depths:
                continue
            if len(depths) == 128:
                reasons.add('node-limit')
                continue
            depths[name] = depth
            self.record_function(name)
            if name in SHARED_BOUNDARIES:
                boundaries.append(name)
                continue
            for target, kind in self.calls[name]['edges']:
                if depth == 6:
                    if target not in depths:
                        reasons.add('depth-limit')
                else:
                    queue.append((target, depth + 1))
        edges = [{'from': name, 'to': target, 'kind': kind} for name in sorted(depths) for target, kind in self.calls[name]['edges'] if target in depths]
        external = sorted({api for name in depths for api in self.calls[name]['externalCalls']})
        dynamic = [{'function': name, 'expression': line} for name in sorted(depths) for line in self.calls[name]['dynamicExecutions']]
        return {'entryFunctions': entries, 'nodes': sorted(depths), 'depths': depths, 'edges': edges, 'externalCalls': external, 'dynamicExecutions': dynamic, 'sharedBoundaries': sorted(boundaries), 'maxDepth': 6, 'maxNodes': 128, 'truncated': bool(reasons), 'truncationReasons': sorted(reasons), 'literalReferences': references, 'sharedRouterFunctions': [row['function'] for row in references if row['shared']], 'executionObserved': False}

    def resource(self, value, owner, field):
        if not value or value == '_':
            return None
        try:
            return self.combat.resource(value)
        except ValueError as error:
            self.missing.append({'owner': owner, 'field': field, 'declaredPath': value, 'reason': str(error)})
            return None

    def behavior(self, row):
        native = row['code']
        if native == 'ANcl':
            return {0: 'immediate', 1: 'unit', 2: 'point', 3: 'unit-or-point'}.get(integer(row.get('DataB1', 0)), 'unknown'), 'script-defined'
        if native in PASSIVE_CODES:
            return 'passive', 'native-passive'
        if native in UNIT_CODES:
            return 'unit', 'native-projectile' if native in ['AHtb', 'AUcs', 'AOcl', 'AUdc', 'AUsl'] else 'native-unit'
        if native in POINT_CODES:
            return 'point', 'native-area'
        if native in IMMEDIATE_CODES:
            return 'immediate', 'native-area'
        return 'unknown', 'native-unclassified'

    def primitive(self, row):
        native = row['code']
        fields = {
            'AHtb': ('projectileDamageStun', [('damageHundredths', 'DataA', 100), ('stunMs', 'HeroDur', 1000)]),
            'AOcl': ('chainDamage', [('damageHundredths', 'DataA', 100), ('targets', 'DataB', 1), ('damageLossBasisPoints', 'DataC', 10000)]),
            'AOsh': ('lineDamage', [('damageHundredths', 'DataA', 100), ('maximumDistance', 'DataC', 1), ('finalWidth', 'DataD', 1)]),
            'ANin': ('delayedAreaDamageStun', [('damageHundredths', 'DataA', 100), ('delayMs', 'DataC', 1000), ('stunMs', 'HeroDur', 1000)]),
            'AEer': ('root', [('durationMs', 'HeroDur', 1000)]),
            'AHtc': ('areaDamageSlow', [('damageHundredths', 'DataA', 100), ('moveSlowBasisPoints', 'DataC', 10000), ('attackSlowBasisPoints', 'DataD', 10000)]),
            'AHbz': ('areaWaveDamage', [('waves', 'DataA', 1), ('damageHundredths', 'DataB', 100)]),
            'AOcr': ('critical', [('chanceBasisPoints', 'DataA', 100), ('multiplierBasisPoints', 'DataB', 10000)]),
            'AHbh': ('bash', [('chanceBasisPoints', 'DataA', 100), ('bonusDamageHundredths', 'DataC', 100), ('stunMs', 'HeroDur', 1000)]),
            'AUav': ('lifestealAura', [('lifestealBasisPoints', 'DataA', 10000), ('radius', 'Area', 1)]),
            'AHab': ('manaRegenerationAura', [('manaHundredthsPerSecond', 'DataA', 100), ('radius', 'Area', 1)]),
            'AHad': ('armorAura', [('armorHundredths', 'DataA', 100), ('radius', 'Area', 1)]),
            'AEev': ('evasion', [('evasionBasisPoints', 'DataA', 10000)]),
            'Aamk': ('attributes', [('agility', 'DataA', 1), ('intelligence', 'DataB', 1), ('strength', 'DataC', 1)]),
            'AOre': ('reincarnate', [('reviveMs', 'DataA', 1000)]),
            'ANca': ('cleave', [('damageBasisPoints', 'DataA', 10000), ('radius', 'Area', 1)]),
        }
        if native not in fields:
            return None
        operation, columns = fields[native]
        levels = [{key: integer(row.get(prefix + str(rank), 0), scale) for key, prefix, scale in columns} for rank in range(1, int(row['levels']) + 1)]
        effect_keys = {key for key, _, _ in columns} - {'targets', 'radius', 'maximumDistance', 'finalWidth', 'delayMs', 'waves', 'damageLossBasisPoints'}
        nonzero = any(any(value for key, value in values.items() if key in effect_keys) for values in levels)
        return {'type': operation, 'levels': levels, 'effectFields': sorted(effect_keys), 'hasNonzeroNativeFields': nonzero, 'scope': 'Native object effect fields; script supplements still require implementation.'}

    def mechanisms(self, graph, primitive):
        names = set(graph['externalCalls'])
        result = []
        groups = {
            'timer': {'TriggerRegisterTimerEvent', 'TimerStart', 'TriggerRegisterTimerExpireEvent'},
            'summon-or-dummy': {'CreateUnit', 'CreateUnitAtLoc', 'CreateUnitAtLocSaveLast'},
            'forced-position': {'SetUnitX', 'SetUnitY', 'SetUnitPosition', 'SetUnitPositionLoc'},
            'damage': {'UnitDamageTarget', 'UnitDamagePoint'},
            'health-or-mana': {'SetUnitState', 'SetWidgetLife'},
            'ability-mutation': {'UnitAddAbility', 'UnitRemoveAbility', 'SetUnitAbilityLevel'},
            'area-query': {'GroupEnumUnitsInRange', 'GroupEnumUnitsInRect'},
            'visual-effect': {'AddSpecialEffect', 'AddSpecialEffectTarget', 'DestroyEffect'},
            'lightning': {'AddLightning', 'AddLightningEx', 'MoveLightningEx', 'DestroyLightning'},
            'inventory': {'UnitAddItem', 'UnitRemoveItem', 'RemoveItem', 'SetItemCharges'},
            'order-control': {'IssueTargetOrder', 'IssuePointOrder', 'IssueImmediateOrder', 'PauseUnit'},
            'revive': {'ReviveHero', 'ReviveHeroLoc'},
            'visibility': {'FogModifierStart', 'CreateFogModifierRadius', 'SetUnitVertexColor', 'SetUnitInvulnerable'},
        }
        for name, apis in groups.items():
            if names & apis:
                result.append(name)
        if any(api.startswith(('Save', 'Load')) for api in names):
            result.append('persistent-context')
        if graph['dynamicExecutions']:
            result.append('dynamic-execution')
        if primitive and primitive['hasNonzeroNativeFields']:
            result.append('native-effect')
        return sorted(result)

    def ability(self, ident):
        row = self.combat.tables['AbilityData'][ident]
        functions, strings = self.functions.get(ident, {}), self.strings.get(ident, {})
        target, hit_type = self.behavior(row)
        order = property_value(functions, 'order')
        order_source = 'AbilityFunc.Order' if order else 'engine-default-unresolved'
        if row['code'] == 'ANcl':
            order = row.get('DataF1', order)
            order_source = 'AbilityData.DataF1'
        levels = []
        for rank in range(1, int(row['levels']) + 1):
            native_data = {}
            for key, value in row.items():
                match = re.fullmatch(r'(Data[A-Z]|Dur|HeroDur|Cool|Cost|Rng|Area|Cast|targs|BuffID|EfctID|UnitID)(\d+)', key)
                if match and int(match[2]) == rank:
                    native_data[match[1]] = value
            levels.append({'rank': rank, 'mana': integer(row.get('Cost' + str(rank), 0)), 'cooldownMs': integer(row.get('Cool' + str(rank), 0), 1000), 'castRange': integer(row.get('Rng' + str(rank), 0)), 'aoe': integer(row.get('Area' + str(rank), 0)), 'castTimeMs': integer(row.get('Cast' + str(rank), 0), 1000), 'durationMs': integer(row.get('HeroDur' + str(rank), row.get('Dur' + str(rank), 0)), 1000), 'targetFilters': csv(row.get('targs' + str(rank), '')), 'order': row.get('DataF' + str(rank), order) if row['code'] == 'ANcl' else order, 'nativeData': native_data})
        graph = self.graph(ident)
        primitive = self.primitive(row)
        research = property_value(functions, 'researchbuttonpos')
        icon = self.resource(property_value(functions, 'art'), ident, 'Art')
        research_icon = self.resource(property_value(functions, 'researchart', property_value(functions, 'art')), ident, 'ResearchArt')
        resources = [icon, research_icon]
        for field, value in functions.items():
            if field.lower().endswith('art'):
                for path in value.split(','):
                    if path.lower().endswith(('.mdl', '.mdx')):
                        resources.append(self.resource(path, ident, field))
        if ident in self.runtime['abilities']:
            current = self.runtime['abilities'][ident]
            resources.extend(current.get('effects', []))
            for key in ['projectile', 'aimEffect']:
                resources.append(current.get(key))
            if current.get('transform'):
                resources.extend(current['transform'].get(key) for key in ['model', 'portrait'])
        result = {'id': ident, 'name': display(strings.get('Name', ident)), 'nativeCode': row['code'], 'nativeFields': row, 'nativeVisualFields': functions, 'nativeStrings': strings, 'levels': levels, 'minHeroLevel': int(row.get('reqLevel', 1)), 'levelSkip': int(row.get('levelSkip', 2)), 'target': {'kind': target, 'filters': csv(row.get('targs1', '')), 'nativeChannelTargetMode': integer(row.get('DataB1', 0)) if row['code'] == 'ANcl' else None}, 'hitType': hit_type, 'order': order, 'orderSource': order_source, 'button': list(map(int, property_value(functions, 'buttonpos', '0,0').split(','))), 'researchButton': list(map(int, (research or '0,0').split(','))), 'researchButtonExplicit': research is not None, 'hotkey': display(strings.get('Hotkey', '')), 'researchHotkey': display(strings.get('Researchhotkey', '')), 'icon': icon, 'researchIcon': research_icon, 'resources': sorted({value for value in resources if value}), 'nativePrimitive': primitive, 'hasNativeEffect': bool(primitive and primitive['hasNonzeroNativeFields']), 'implementedInCurrentRuntime': ident in IMPLEMENTED, 'ownedSegments': graph['entryFunctions'], 'scriptGraph': graph, 'mechanisms': self.mechanisms(graph, primitive), 'source': ['Units\\AbilityData.slk', 'Units\\AbilityMetaData.slk', 'war3map.w3a', 'scripts\\war3map.j'], 'executionObserved': False}
        result['nativeEffectStatus'] = 'declared-effect' if result['hasNativeEffect'] else 'carrier-only' if primitive else 'script-channel' if row['code'] == 'ANcl' else 'unclassified-native'
        self.abilities[ident] = result
        return result

    def hero(self, index, ident, registration, taverns):
        balance = self.combat.tables['UnitBalance'][ident]
        weapon = self.combat.tables['UnitWeapons'][ident]
        graphics = self.combat.tables['UnitUI'][ident]
        profile, strings = self.combat.func[ident], self.combat.strings[ident]
        raw_abilities = csv(self.combat.tables['UnitAbilities'][ident]['heroAbilList'])
        attribute_name = display(self.strings['Aamk']['Name'])
        skills = [ability for ability in raw_abilities if display(self.strings[ability]['Name']) != attribute_name]
        if len(skills) != 4:
            raise ValueError('Hero does not declare four skills: ' + ident)
        baseline = self.combat.resources
        self.combat.resources = set()
        skill_data = [self.ability(ability) for ability in skills]
        skills = [skill['id'] for skill in sorted(skill_data, key=lambda skill: (skill['researchButton'][1], skill['researchButton'][0]))]
        for ability in skills:
            self.combat.resources.update(self.abilities[ability]['resources'])
        model = self.resource(model_path(graphics['file']), ident, 'UnitUI.file')
        portrait = model
        if model and self.combat.store.contains(model[:-4] + '_portrait.mdx'):
            portrait = self.resource(model[:-4] + '_portrait.mdx', ident, 'portrait')
        icon = self.resource(profile['Art'], ident, 'UnitFunc.Art')
        for path in csv(profile.get('Missileart', '')):
            self.resource(path, ident, 'Missileart')
        roots = sorted(self.combat.resources)
        self.combat.resources = baseline
        self.selection_resources.add(icon)
        attributes = {key: int(balance[key]) for key in ['STR', 'AGI', 'INT']}
        gain = {key: integer(balance[key + 'plus'], 100) for key in attributes}
        primary = balance['Primary']
        base_hp = int(balance.get('HP', 0))
        base_mana = int(balance.get('manaN', 0))
        armor_base = integer(balance.get('def', 0), 100) + integer(self.combat.misc['AgiDefenseBase'], 100)
        armor_per_agility = integer(self.combat.misc['AgiDefenseBonus'], 100)
        damage = int(weapon.get('dmgplus1', 0)) + attributes[primary]
        count, sides = int(weapon.get('dice1', 0)), int(weapon.get('sides1', 0))
        known = next((key for key, value in self.runtime['heroes'].items() if value['id'] == ident), None)
        hero = {'id': ident, 'index': index, 'name': display(strings['Name']), 'properNames': csv(display(strings.get('Propernames', ''))), 'primary': primary, 'runtimeKey': known, 'selectable': known is not None, 'implementedInCurrentRuntime': known is not None, 'taverns': taverns[ident], 'button': list(map(int, profile.get('Buttonpos', '0,0').split(','))), 'abilities': skills, 'rawHeroAbilityOrder': raw_abilities, 'attributeAbilities': [ability for ability in raw_abilities if ability not in skills], 'attributesLevel1': attributes, 'attributeGainHundredths': gain, 'baseHp': base_hp, 'baseMana': base_mana, 'hpPerStrength': integer(self.combat.misc['StrHitPointBonus']), 'manaPerIntelligence': integer(self.combat.misc['IntManaBonus']), 'armorBaseHundredths': armor_base, 'armorPerAgilityHundredths': armor_per_agility, 'level1': {'hp': base_hp + attributes['STR'] * integer(self.combat.misc['StrHitPointBonus']), 'mana': base_mana + attributes['INT'] * integer(self.combat.misc['IntManaBonus']), 'attackMin': damage + count, 'attackMax': damage + count * sides, 'armorHundredths': armor_base + attributes['AGI'] * armor_per_agility}, 'moveSpeed': int(balance['spd']), 'range': integer(weapon.get('rangeN1', 0)), 'attackTimeMs': integer(weapon.get('cool1', 0), 1000), 'attackPointMs': integer(weapon.get('dmgpt1', 0), 1000), 'collision': integer(balance.get('collision', 0)), 'model': model, 'portrait': portrait, 'icon': icon, 'modelScale': graphics.get('modelScale', '1'), 'soundSet': graphics.get('unitSound'), 'registration': registration, 'nativeBalance': balance, 'nativeWeapons': weapon, 'nativeGraphics': graphics, 'nativeAbilities': self.combat.tables['UnitAbilities'][ident], 'nativeStrings': strings, 'nativeProfile': profile}
        if len({tuple(self.abilities[ability]['researchButton']) for ability in skills}) != 4:
            hero['layoutWarning'] = 'Native profiles contain a research-position collision; runtime comparison required.'
        self.heroes[ident] = hero
        self.groups[ident] = {'roots': roots, 'selection': [icon], 'alreadyPreparedRoots': [path for path in roots if path in self.manifest['assets']], 'dependencyClosurePrepared': False, 'coverage': 'Declared model, portrait, weapon and skill art roots. Script-created dummy, sound, texture and lightning closure requires selected-hero expansion.', 'missingDeclarations': [record for record in self.missing if record['owner'] in [ident, *skills]]}
        return hero

    def build(self):
        source = self.combat.function('ZE1')
        registry = [(int(index), code(value)) for index, value in re.findall(r'(?m)^set DC0\[(\d+)\]=(\d+)$', source)]
        if len(registry) != 112 or len({ident for _, ident in registry}) != 112 or [index for index, _ in registry] != list(range(1, 113)):
            raise ValueError('Original hero registry differs')
        ids = {ident for _, ident in registry}
        taverns, by_hero = [], defaultdict(list)
        for unit in self.combat.scene['units']:
            stock = [ident for ident in csv(self.combat.func.get(unit['type'], {}).get('Sellunits', '')) if ident in ids]
            if not stock:
                continue
            record = {'id': unit['id'], 'type': unit['type'], 'name': display(self.combat.strings[unit['type']]['Name']), 'xy': [unit['x'], unit['y']], 'stock': stock}
            taverns.append(record)
            for ident in stock:
                by_hero[ident].append({'id': unit['id'], 'type': unit['type'], 'name': record['name']})
        if len(taverns) != 12 or any(len(by_hero[ident]) != 1 for ident in ids):
            raise ValueError('Hero tavern membership differs')
        attribute_name = display(self.strings['Aamk']['Name'])
        skill_ids = {ability for ident in ids for ability in csv(self.combat.tables['UnitAbilities'][ident]['heroAbilList']) if display(self.strings[ability]['Name']) != attribute_name}
        index_info = self.source_index(skill_ids)
        for name in ['main', 'ZE1', 'SYI', 'SNI']:
            self.record_function(name)
        for index, ident in registry:
            registration = {}
            for field in ['DD0', 'DT0', 'DS0']:
                match = re.search(r'(?m)^set ' + field + r'\[' + str(index) + r'\]=(.*)$', source)
                if match:
                    registration[field] = code(match[1]) if match[1].isdigit() else match[1].strip('"').replace('\\\\', '\\')
            scale = re.search(r'call SYI\(DC0\[' + str(index) + r'\],([\d.]+),DT0\[' + str(index) + r'\]\)', source)
            animation = re.search(r'call SNI\(DC0\[' + str(index) + r'\],"([^"]+)"\)', source)
            registration.update({'scale': scale[1] if scale else None, 'animation': animation[1] if animation else None, 'sourceFunction': 'ZE1'})
            self.hero(index, ident, registration, by_hero)
        candidates = []
        for priority, ident in enumerate(COMMON_CANDIDATES):
            hero = self.heroes[ident]
            skills = [self.abilities[ability] for ability in hero['abilities']]
            native_count = sum(skill['hasNativeEffect'] for skill in skills)
            candidates.append({'id': ident, 'name': hero['name'], 'commonPriority': priority, 'nativeSkillCount': native_count, 'readyToEnable': False, 'skills': [{'id': skill['id'], 'name': skill['name'], 'nativeCode': skill['nativeCode'], 'nativePrimitive': skill['nativePrimitive'], 'ownedFunctions': skill['ownedSegments'], 'mechanisms': skill['mechanisms']} for skill in skills], 'requiredWork': 'Implement and test all four skills, their script supplements and resource closure before enabling this hero.'})
        candidates.sort(key=lambda value: (-value['nativeSkillCount'], value['commonPriority']))
        summary = {'nativeCodes': dict(sorted(Counter(ability['nativeCode'] for ability in self.abilities.values()).items())), 'mechanisms': dict(sorted(Counter(mechanism for ability in self.abilities.values() for mechanism in ability['mechanisms']).items())), 'truncatedGraphs': sum(ability['scriptGraph']['truncated'] for ability in self.abilities.values()), 'implementedSkills': sum(ability['implementedInCurrentRuntime'] for ability in self.abilities.values()), 'sourceFunctions': len(self.segments), 'missingResourceDeclarations': len(self.missing)}
        return {'schema': 1, 'source': {'mapSha256': self.combat.store.archives[0].sha256, 'combatSha256': digest(self.runtime_bytes), 'members': self.combat.members, 'functions': self.combat.functions, 'scripts': '.local/dota/research/hero-scripts.json', 'scriptNormalization': 'Latin1 source bytes with line endings normalized to LF', **index_info}, 'heroes': self.heroes, 'abilities': self.abilities, 'taverns': taverns, 'resourceGroups': self.groups, 'selectionResources': sorted(path for path in self.selection_resources if path), 'candidates': candidates, 'summary': summary, 'limitations': ['Static source indexing does not establish execution or a complete runtime implementation.', 'Graphs stop at depth 6, 128 nodes and explicit shared engine boundaries; dynamic ExecuteFunc expressions remain unresolved.', 'Native field values can be UI or trigger carriers; nativeCode alone never marks a skill implemented.', 'Per-hero resource roots have not been expanded or downloaded; the current combat preload remains unchanged.']}

    def scripts(self):
        return {'schema': 1, 'sourceMember': r'scripts\war3map.j', 'sourceSha256': self.combat.members[r'scripts\war3map.j']['sha256'], 'normalization': 'Latin1 source bytes and LF line endings', 'functions': {name: {**self.segments[name], **self.calls[name]} for name in sorted(self.segments)}}


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + '\n')


def main():
    builder = HeroCatalog()
    data = builder.build()
    write_json(ROOT / '.local/dota/research/hero-catalog.json', data)
    write_json(ROOT / '.local/dota/research/hero-scripts.json', builder.scripts())
    index = {'schema': 1, 'mapSha256': data['source']['mapSha256'], 'heroes': []}
    for hero in sorted(data['heroes'].values(), key=lambda row: row['index']):
        ident = hero['id']
        index['heroes'].append({key: hero[key] for key in ['id', 'index', 'name', 'properNames', 'primary', 'taverns', 'button', 'abilities', 'icon', 'selectable', 'runtimeKey']})
        abilities = {ability: {key: value for key, value in data['abilities'][ability].items() if key not in ['scriptGraph', 'ownedSegments']} for ability in hero['abilities']}
        write_json(ROOT / '.local/dota/assets/heroes' / (ident + '.json'), {'schema': 1, 'hero': hero, 'abilities': abilities, 'resources': data['resourceGroups'][ident], 'mapSha256': data['source']['mapSha256']})
    write_json(ROOT / '.local/dota/assets/hero-index.json', index)
    print(json.dumps({'heroes': len(data['heroes']), 'skills': len(data['abilities']), 'taverns': len(data['taverns']), 'nativeCodeKinds': len(data['summary']['nativeCodes']), 'sourceFunctions': data['summary']['sourceFunctions'], 'truncatedGraphs': data['summary']['truncatedGraphs'], 'missingResourceDeclarations': data['summary']['missingResourceDeclarations']}))


if __name__ == '__main__':
    main()
