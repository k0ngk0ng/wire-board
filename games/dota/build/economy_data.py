from decimal import Decimal, ROUND_HALF_UP
import re

from extract import string_sections


def integer(value, scale=1):
    return int((Decimal(str(value)) * scale).to_integral_value(rounding=ROUND_HALF_UP))


def rawcode(value):
    return int(value).to_bytes(4, 'big').decode('ascii') if int(value) else None


def clean(value):
    return re.sub(r'\|c[0-9a-fA-F]{8}|\|r', '', str(value).strip('"'))


def ability_ids(value):
    return [ident for ident in value.split(',') if ident and ident != '_']


def shop_teams(combat):
    groups = []
    for name, axis in [('EKO', 'X'), ('ELO', 'Y'), ('EXO', 'X'), ('EJO', 'Y')]:
        script = combat.function(name)
        matches = re.findall(r'(?m)^(?:else)?if (EEO==\w+(?: or EEO==\w+)*) then\nreturn ([^\n]+)$', script)
        if len(matches) < 2:
            raise ValueError('Missing original base shop groups in ' + name)
        if name in ['EKO', 'ELO'] and [value for _, value in matches] != ['GetRectCenter' + axis + '(O4)', 'GetRectCenter' + axis + '(S3)']:
            raise ValueError('Inconsistent base shop destinations in ' + name)
        current = [re.findall(r'EEO==(\w+)', condition) for condition, _ in matches[:2]]
        if [len(group) for group in current] != [10, 10] or len(set(current[0] + current[1])) != 20 or groups and current != groups:
            raise ValueError('Inconsistent base shop membership in ' + name)
        groups = current
    return {ident: team for team, group in enumerate(groups) for ident in group}


def shop_command(combat, proxy, occupied):
    fields = combat.func[proxy]
    icon = combat.resource(fields.get('Art', ''))
    if not icon or not re.fullmatch(r'[0-3],[0-2]', fields.get('Buttonpos', '')) or len(occupied) >= 12:
        raise ValueError('Invalid shop command ' + proxy)
    column, row = map(int, fields['Buttonpos'].split(','))
    slot = column + 4 * row
    while slot in occupied:
        slot = (slot + 1) % 12
    occupied.add(slot)
    return {'icon': icon, 'button': [slot % 4, slot // 4]}


class EconomyData:
    def __init__(self, combat):
        self.combat = combat
        self.main = combat.function('main')
        self.rows = []
        self.aliases = {}
        self.catalog = {}
        self.rects = {name: [integer(value) for value in values.split(',')] for name, values in re.findall(r'(?m)^set (\w+)=Rect\(([-\d.,]+)\)$', combat.jass)}

    def registration(self):
        for line in self.main.splitlines():
            if line == 'set GO0=GO0+1':
                self.rows.append({'index': len(self.rows) + 1, 'aliases': []})
            match = re.fullmatch(r'set (F[RTPQ]0|FU0|GI0|G10|G00)\[GO0\]=(.*)', line)
            if match:
                key, value = match.groups()
                self.rows[-1][key] = clean(value).replace('\\\\', '\\') if key == 'G00' else self.aliases.get(value, 0) if key == 'G10' else int(value)
            match = re.fullmatch(r'set (\w+)=GO0', line)
            if match:
                self.aliases[match[1]] = len(self.rows)
                self.rows[-1]['aliases'].append(match[1])
        if len(self.rows) != 364:
            raise ValueError('Unexpected inline item registration count')
        for name in ['E71', 'EB1', 'EC1', 'FO1', 'FI1', 'F51', 'EZ1', 'EV1', 'EDO', 'E8O', 'DBO', 'D9O']:
            self.combat.function(name)
        stack_indices = {self.aliases[name] for name in re.findall(r'E81==(\w+)', self.combat.function('EZ1'))}
        for row in self.rows:
            row.update({'inventoryId': rawcode(row.get('FR0', 0)), 'groundId': rawcode(row.get('FT0', 0)), 'sharedId': rawcode(row.get('FQ0', 0)), 'shopProxyId': rawcode(row.get('FP0', 0)), 'canonicalIndex': row.get('G10') or row['index']})
            ident = row['inventoryId']
            if not ident:
                continue
            native = self.combat.tables['ItemData'][ident]
            if ident not in self.catalog:
                abilities = ability_ids(native.get('abilList', ''))
                flattened = self.flatten_abilities(abilities)
                effects, passives, unresolved = self.passive_effects(flattened)
                icon_path = self.combat.item_func[ident].get('Art') or row.get('G00')
                missing_icon = None
                if icon_path.lower().endswith('.blp') and not self.combat.store.contains(icon_path):
                    missing_icon = icon_path
                    if row.get('G00') and self.combat.store.contains(row['G00']):
                        icon = self.combat.resource(row['G00'])
                    elif ident in ['I0N3', 'I0N6', 'I0BD']:
                        icon = None
                    else:
                        raise ValueError('Unexpected missing original item icon ' + ident)
                else:
                    icon = self.combat.resource(icon_path)
                canonical = self.rows[row['canonicalIndex'] - 1]
                cost = canonical.get('FU0', row.get('FU0', int(native.get('goldcost', 0))))
                self.catalog[ident] = {'id': ident, 'name': clean(self.combat.items[ident].get('Name', ident)), 'description': clean(self.combat.items[ident].get('Ubertip', '')), 'icon': icon, 'cost': cost, 'nativeCost': int(native.get('goldcost', 0)), 'initialCharges': int(native.get('uses', 0)), 'usable': native.get('usable') == '1', 'perishable': native.get('perishable') == '1', 'pawnable': native.get('pawnable') == '1', 'droppable': native.get('droppable') == '1', 'stackable': row['canonicalIndex'] in stack_indices, 'cooldownGroup': native.get('cooldownID', ident), 'abilities': abilities, 'nativeAbilities': {key: self.combat.tables['AbilityData'][key] for key in flattened}, 'effects': effects, 'passives': passives, 'unresolvedAbilities': unresolved, 'nativeFields': native, 'registrationIndices': [], 'aliases': [], 'shopProxyIds': [], 'source': ['Units\\ItemData.slk', 'Units\\ItemStrings.txt', 'Units\\ItemFunc.txt', 'Units\\AbilityData.slk', 'war3map.w3a', 'scripts\\war3map.j:main']}
                ground = self.combat.tables['ItemData'].get(row['groundId'], native)
                self.catalog[ident].update({'groundId': row['groundId'] or ident, 'groundModel': self.combat.resource(ground['file']), 'groundScale': ground.get('scale', '1'), 'groundColor': [int(ground.get('color' + channel, 255)) for channel in ['R', 'G', 'B']], 'nativeGroundFields': ground})
                if missing_icon:
                    self.catalog[ident]['missingOriginalIcon'] = missing_icon
            item = self.catalog[ident]
            item['registrationIndices'].append(row['index'])
            item['aliases'].extend(row['aliases'])
            if row['shopProxyId'] and row['shopProxyId'] not in item['shopProxyIds']:
                item['shopProxyIds'].append(row['shopProxyId'])
        self.catalog[self.rows[self.aliases['WM0'] - 1]['inventoryId']]['craftedCharges'] = 8
        if len(self.catalog) != 313:
            raise ValueError('Unexpected positive inventory rawcode count')
        return {'initialization': 'main-inline', 'rows': self.rows, 'aliases': self.aliases, 'canonicalMapping': 'one-level G10; E71', 'sourceFunctions': ['main', 'CHO', 'CGO', 'E71', 'EB1', 'EC1', 'FO1', 'FI1']}

    def flatten_abilities(self, ids, ancestors=frozenset()):
        result = []
        for ident in ids:
            if ident in ancestors:
                continue
            result.append(ident)
            row = self.combat.tables['AbilityData'][ident]
            if row['code'] == 'Aspb':
                result.extend(self.flatten_abilities(ability_ids(row.get('DataA1', '')), ancestors | {ident}))
        return result

    def passive_effects(self, ids):
        effects, passives, unresolved = {}, [], []
        simple = {'AIab', 'AIat', 'AIde', 'AIms', 'AIml', 'AImm', 'AIas', 'Arel', 'AIrm'}
        applied = set()
        for ident in ids:
            row = self.combat.tables['AbilityData'][ident]
            base = row['code']
            if ident in applied and base not in {'AIat', 'AIab'}:
                continue
            applied.add(ident)
            if base in simple:
                for key, value in self.combat.item_effects([ident]).items():
                    effects[key] = effects.get(key, 0) + value
            elif base == 'AIva':
                passives.append({'type': 'lifesteal', 'abilityId': ident, 'basisPoints': integer(row.get('DataA1', 0), 10000)})
            elif base == 'AEev':
                passives.append({'type': 'evasion', 'abilityId': ident, 'basisPoints': integer(row.get('DataA1', 0), 10000)})
            elif base == 'AIdd':
                passives.append({'type': 'magicResistance', 'abilityId': ident, 'damageTakenBasisPoints': integer(row.get('DataE1', 1), 10000)})
            elif base == 'Assk':
                passives.append({'type': 'damageBlock', 'abilityId': ident, 'chanceBasisPoints': integer(row.get('DataA1', 0), 100), 'damageHundredths': integer(row.get('DataC1', 0), 100)})
            elif base == 'AOcr':
                passives.append({'type': 'critical', 'abilityId': ident, 'chanceBasisPoints': integer(row.get('DataA1', 0), 100), 'multiplierBasisPoints': integer(row.get('DataB1', 1), 10000), 'neverMiss': row.get('DataE1') == '1'})
            elif base == 'ANca':
                passives.append({'type': 'cleave', 'abilityId': ident, 'damageBasisPoints': integer(row.get('DataA1', 0), 10000), 'radius': integer(row.get('Area1', 0))})
            elif base == 'AOae' and row.get('targs1') == 'self':
                passives.append({'type': 'selfSpeedAura', 'abilityId': ident, 'moveBasisPoints': integer(row.get('DataA1', 0), 10000), 'attackBasisPoints': integer(row.get('DataB1', 0), 10000), 'stacks': False})
            elif base != 'Aspb':
                unresolved.append(ident)
        return effects, passives, unresolved

    def recipes(self):
        source = self.combat.function('CGO')
        blocks = source.split('set JC0=JC0+1\n')[1:]
        recipes = []
        for index, block in enumerate(blocks, 1):
            names = dict(re.findall(r'(?m)^set (J[56789AB]0)\[JC0\]=(\w+)$', block))
            components = [self.rows[self.aliases[names[key]] - 1]['inventoryId'] for key in ['J50', 'J60', 'J70', 'J80', 'J90', 'JA0'] if key in names]
            result = self.rows[self.aliases[names['JB0']] - 1]['inventoryId']
            recipes.append({'index': index, 'components': components, 'effectiveComponents': components[:5], 'result': result, 'resultIndex': self.aliases[names['JB0']], 'sourceFunctions': ['main', 'CGO', 'DBO', 'D9O']})
        inline = self.main[self.main.index('set JC0=JC0+1'):self.main.index('set JB0[JC0]=XH0') + len('set JB0[JC0]=XH0')]
        if inline != source[source.index('set JC0=JC0+1'):source.rindex('\nendfunction')] or len(recipes) != 92:
            raise ValueError('Inline recipes differ from retained CGO declarations')
        return recipes

    def shops(self):
        teams = shop_teams(self.combat)
        proxy_rows = {}
        for row in self.rows:
            if row['shopProxyId']:
                proxy_rows.setdefault(row['shopProxyId'], row)
        dynamic = {}
        for shop_id, value, initial, maximum in re.findall(r'call AddUnitToStock\((\w+),(\d+),(\d+),(\d+)\)', self.combat.function('VU2')):
            dynamic.setdefault(shop_id, {})[rawcode(value)] = {'initial': int(initial), 'maximum': int(maximum)}
        result = []
        for unit in self.combat.scene['units']:
            stock = self.combat.func.get(unit['type'], {}).get('Sellunits', '')
            if not stock:
                continue
            offers = []
            proxy_ids = list(dict.fromkeys(ability_ids(stock) + list(dynamic.get(unit['id'], {}))))
            if not any(proxy in proxy_rows for proxy in proxy_ids):
                continue
            occupied = set()
            for proxy in proxy_ids:
                row = proxy_rows.get(proxy)
                native = self.combat.tables['UnitBalance'][proxy]
                command = shop_command(self.combat, proxy, occupied)
                item_id = self.rows[row['canonicalIndex'] - 1]['inventoryId'] if row else None
                cost = int(native.get('goldcost', 0))
                if not item_id and (cost or 'Requires:' not in self.combat.strings[proxy].get('Ubertip', '')):
                    raise ValueError('Unrecognized shop display proxy ' + proxy)
                stock_rule = {'initial': int(native.get('stockMax', 0)), 'maximum': int(native.get('stockMax', 0)), 'regenerationMs': integer(native.get('stockRegen', 0), 1000), 'clockOrigin': 'VU2', 'nativeTimingRequiresRuntimeCheck': True}
                stock_rule.update(dynamic.get(unit['id'], {}).get(proxy, {}))
                offers.append({**command, 'proxyId': proxy, 'itemId': item_id, 'registrationIndex': row['index'] if row else None, 'cost': cost, 'stock': stock_rule, 'sourceFunctions': ['main', 'VU2'] if proxy in dynamic.get(unit['id'], {}) else [], 'nativeFields': native})
            real = [offer for offer in offers if offer['itemId']]
            if real:
                result.append({'id': unit['id'], 'team': teams.get(unit['id'], -1), 'type': unit['type'], 'name': clean(self.combat.strings.get(unit['type'], {}).get('Name', unit['type'])), 'xy': [unit['x'], unit['y']], 'stock': list(dict.fromkeys(offer['itemId'] for offer in real)), 'offers': real, 'proxyOnlyOffers': [offer for offer in offers if not offer['itemId']]})
        if set(teams).difference(shop['id'] for shop in result):
            raise ValueError('Missing placed base shop')
        return result

    def consumables(self):
        result = {}
        for ident, item in self.catalog.items():
            if not item['usable'] or not item['perishable']:
                continue
            for ability, row in item['nativeAbilities'].items():
                active = {'abilityId': ability, 'cooldownMs': integer(row.get('Cool1', 0), 1000), 'manaHundredths': integer(row.get('Cost1', 0), 100), 'castRange': integer(row.get('Rng1', 0)), 'target': 'self', 'sourceFunctions': []}
                if row['code'] == 'AIrg':
                    active.update({'type': 'regenerate', 'hpHundredths': integer(row.get('DataA1', 0), 100), 'manaHundredthsRestored': integer(row.get('DataB1', 0), 100), 'durationMs': integer(row.get('Dur1', 0), 1000), 'target': 'ally', 'nativeDispelMask': int(row.get('DataC1', 0))})
                    active['manaCostHundredths'] = active.pop('manaHundredths')
                    active['manaHundredths'] = active.pop('manaHundredthsRestored')
                elif row['code'] == 'AIra':
                    active.update({'type': 'restore', 'hpHundredths': integer(row.get('DataA1', 0), 100), 'manaCostHundredths': active.pop('manaHundredths'), 'manaHundredths': integer(row.get('DataB1', 0), 100)})
                elif ident in ['I05C', 'I0Q6']:
                    for name in ['XEO', 'XFO', 'XGO']:
                        self.combat.function(name)
                    active.update({'type': 'tango', 'target': 'treeOrAlly', 'tickMs': 1000, 'ticks': 16, 'hpNumerator': 115, 'hpDenominator': 16, 'refreshesDuration': True, 'sourceFunctions': ['XEO', 'XFO', 'XGO'], 'nativeDivisionRequiresRuntimeCheck': True})
                elif ident in ['I05G', 'I05H']:
                    self.combat.function('M6O')
                    active.update({'type': 'ward', 'target': 'pointOrAlly', 'unitId': rawcode(1865429044 if ident == 'I05G' else 1868921189), 'durationMs': 420000 if ident == 'I05G' else 240000, 'sourceFunctions': ['M6O']})
                elif row['code'] == 'AItb':
                    active.update({'type': 'reveal', 'radius': integer(row.get('Area1', 0)), 'durationMs': integer(row.get('Dur1', 0), 1000)})
                elif ident == 'I0NG':
                    for name in ['LEO', 'LDO', 'LCO', 'LAO', 'L8O', 'L9O']:
                        self.combat.function(name)
                    active.update({'type': 'smoke', 'radius': 1225, 'durationMs': 35100, 'revealRadius': 1050, 'checkPeriodMs': 100, 'endsOnAttack': True, 'sourceFunctions': ['LEO', 'LDO', 'LCO', 'LAO', 'L8O', 'L9O']})
                elif row['code'] == 'AHwe' and ident in ['I05J', 'I01D']:
                    pool_function = 'W6O' if ident == 'I05J' else 'W7O'
                    values = [rawcode(value) for value in re.findall(r'(?m)^return (\d+)$', self.combat.function(pool_function)) if int(value)]
                    pools = {'sentinel': values[:6], 'scourge': values[6:]} if ident == 'I05J' else {'sentinel': [values[0], values[1], values[1]], 'scourge': [values[0], values[2], values[2]]}
                    source_functions = ['WBO', 'W8O' if ident == 'I05J' else 'WAO', pool_function, 'COO']
                    for name in source_functions:
                        self.combat.function(name)
                    active.update({'type': 'courier', 'nativeUnitId': row['UnitID1'], 'unitPools': pools, 'sourceFunctions': source_functions, 'spawnOffsetDistance': 25 if ident == 'I05J' else 0, 'pendingMechanics': ['Courier inventory, delivery and revival commands require match integration of COO/C1O/CIO.']})
                elif row['code'] == 'AIrc':
                    active.update({'type': 'aegis', 'automatic': True, 'reviveMs': 5000})
                elif ident == 'I05I':
                    from town_portal import build_town_portal
                    active.update(build_town_portal(self.combat, item))
                else:
                    continue
                if 'manaCostHundredths' not in active:
                    active['manaCostHundredths'] = active.pop('manaHundredths')
                result[ident] = {'itemId': ident, 'charges': item['initialCharges'], 'active': active}
                item['active'] = active
                item['unresolvedAbilities'] = [value for value in item['unresolvedAbilities'] if value != ability]
                break
        for before, after in [('I0AP', 'I0AO'), ('I0AO', 'I0AN'), ('I0AN', 'I0AM')]:
            row = self.combat.tables['AbilityData']['A0FO']
            self.catalog[before]['active'] = {'type': 'regenerate', 'abilityId': 'A0FO', 'target': 'ally', 'castRange': integer(row.get('Rng1', 0)), 'durationMs': integer(row['Dur1'], 1000), 'cooldownMs': integer(row['Cool1'], 1000), 'manaCostHundredths': 0, 'hpHundredths': integer(row['DataA1'], 100), 'manaHundredths': integer(row['DataB1'], 100), 'nativeDispelMask': int(row.get('DataC1', 0)), 'transformTo': after, 'sourceFunctions': ['W0O']}
        self.combat.function('W0O')
        self.combat.function('EUO')
        self.catalog['I0AV']['purchaseTransform'] = 'I0AP'
        return result

    def active_items(self):
        verified = {'AIbk': ('blink', 'point'), 'A0JY': ('chargedRestore', 'self'), 'A0K7': ('restoreArea', 'self'), 'AChx': ('hex', 'unit'), 'A2K7': ('stun', 'unit'), 'A02O': ('damage', 'unit'), 'A08Y': ('damage', 'unit'), 'A08Z': ('damage', 'unit'), 'A090': ('damage', 'unit'), 'A092': ('damage', 'unit')}
        for ident, item in self.catalog.items():
            for ability, row in item['nativeAbilities'].items():
                if ability not in verified:
                    continue
                kind, target = verified[ability]
                active = {'type': kind, 'abilityId': ability, 'target': target, 'castRange': integer(row.get('Rng1', 0)), 'cooldownMs': integer(row.get('Cool1', 0), 1000), 'manaCostHundredths': integer(row.get('Cost1', 0), 100), 'durationMs': integer(row.get('HeroDur1', row.get('Dur1', 0)), 1000), 'sourceFunctions': []}
                if kind == 'damage':
                    source = self.combat.function('MSO')
                    decimal_code = str(int.from_bytes(ability.encode('ascii'), 'big'))
                    rank = int(re.search(r'GetSpellAbilityId\(\)==' + decimal_code + r' then\nset MTO=(\d+)', source)[1])
                    base, increment = map(int, re.search(r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)', self.combat.function('MNO')).groups())
                    active.update({'damageHundredths': (base + increment * rank) * 100, 'damageType': 'magic', 'sourceFunctions': ['MSO', 'MNO', 'NNI']})
                    self.combat.function('NNI')
                elif kind == 'restoreArea':
                    for name in ['N9O', 'N8O', 'N7O', 'CT1']:
                        self.combat.function(name)
                    amount = int(re.search(r'UNIT_STATE_MANA\)\+(\d+)\)', self.combat.function('N7O'))[1])
                    radius = sum(map(int, re.search(r'GetUnitY\(P7I\),(\d+)\+(\d+),', self.combat.function('N8O')).groups()))
                    active.update({'manaHundredths': amount * 100, 'radius': radius, 'sourceFunctions': ['N9O', 'N8O', 'N7O', 'CT1'], 'exceptionUnitId': rawcode(1211117642), 'exceptionSelfManaHundredths': 2500})
                elif kind == 'chargedRestore':
                    source = self.combat.function('JHO')
                    amount = int(re.search(r'UNIT_STATE_MANA\)\+(\d+)\*EY1', source)[1])
                    active.update({'hpHundredthsPerCharge': amount * 100, 'manaHundredthsPerCharge': amount * 100, 'consumeAllCharges': True, 'sourceFunctions': ['JHO', 'JFO']})
                    self.combat.function('JFO')
                elif kind == 'blink':
                    active.update({'maximumDistance': integer(row['DataA1']), 'nativeMinimumRange': integer(row['DataB1']), 'playerDamageLockMs': 3000, 'sourceFunctions': ['HKO'], 'pendingMechanics': ['Native overrange blink placement requires runtime comparison.']})
                    self.combat.function('HKO')
                if ident == 'I04I':
                    active['transformTo'] = 'I04H'
                visuals = []
                for field, value in self.combat.ability_func.get(ability, {}).items():
                    if field.lower().endswith('art'):
                        for path in value.split(','):
                            if path.lower().endswith(('.mdl', '.mdx')):
                                visuals.append(self.combat.resource(path))
                active['effects'] = list(dict.fromkeys(visuals))
                item['active'] = active
                item['unresolvedAbilities'] = [value for value in item['unresolvedAbilities'] if value != ability]
                break

    def active_resources(self):
        units = {}
        for item in self.catalog.values():
            active = item.get('active')
            if not active:
                continue
            active['nativeVisualFields'] = self.combat.ability_func.get(active.get('abilityId'), {})
            effects = list(active.get('effects', []))
            functions = [] if active.get('managesVisuals') else active.get('sourceFunctions', [])
            for name in functions:
                source = self.combat.function(name)
                for path in re.findall(r'"([^"\n]+\.(?:mdl|mdx))"', source, flags=re.I):
                    effects.append(self.combat.resource(path.replace('\\\\', '\\')))
            for field, value in self.combat.ability_func.get(active.get('abilityId'), {}).items():
                if field.lower().endswith('art'):
                    for path in value.split(','):
                        if path.lower().endswith(('.mdl', '.mdx')):
                            effects.append(self.combat.resource(path))
            active['effects'] = list(dict.fromkeys(effects))
            ids = [active['unitId']] if active.get('unitId') else []
            ids.extend(ident for pool in active.get('unitPools', {}).values() for ident in pool)
            for ident in ids:
                if ident in units:
                    continue
                record = self.combat.unit(ident)
                record['role'] = 'courier' if active['type'] == 'courier' else 'ward'
                record['abilities'] = ability_ids(self.combat.tables['UnitAbilities'][ident].get('abilList', ''))
                record['nativeAbilities'] = {ability: self.combat.tables['AbilityData'][ability] for ability in record['abilities']}
                record['sourceFunctions'] = functions
                units[ident] = record
        return units

    def neutral_camps(self):
        source = self.combat.function('P3O')
        mappings = re.findall(r'set r1=(\w+)\nset r2=(\w+)[\s\S]*?if P2O\(g\)then\ncall (\w+)\(GetRectCenterX', source)
        camps, groups = [], {}
        for block_rect, spawn_rect, pool in mappings:
            body = self.combat.function(pool)
            camp_id, minimum, maximum = map(int, re.search(r'R1O\((\d+),(\d+),(\d+)\)', body).groups())
            group_ids = re.findall(r'call (\w+)\(x,y\)', body)
            if minimum != 1 or maximum != len(group_ids):
                raise ValueError('Unexpected native camp random pool')
            rect = self.rects[spawn_rect]
            camps.append({'id': camp_id, 'poolFunction': pool, 'spawnRect': rect, 'spawn': [(rect[0] + rect[2]) // 2, (rect[1] + rect[3]) // 2], 'blockRect': self.rects[block_rect], 'groups': group_ids})
            for group in group_ids:
                group_body = self.combat.function(group)
                groups[group] = [rawcode(value) for value in re.findall(r'CreateUnit\(DO,(\d+),x,y,0\)', group_body)]
                if not groups[group]:
                    raise ValueError('Missing native neutral group ' + group)
        exclusions = self.combat.function('POO')
        ignore_units = set(rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetEnumUnit\(\)\)==(\d+)', exclusions))
        for name in ['RWI', 'RXI']:
            ignore_units.update(rawcode(value) for value in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', self.combat.function(name)))
        ignore_abilities = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(GetEnumUnit\(\),(\d+)\)', exclusions)]
        for name in ['IU2', 'IQ2', 'P2O', 'N1I', 'IC1', 'RYI', 'R1O']:
            self.combat.function(name)
        units = {ident: self.combat.unit(ident) for ident in sorted({ident for group in groups.values() for ident in group})}
        for ident, unit in units.items():
            balance = self.combat.tables['UnitBalance'][ident]
            unit['bountyDice'] = {'base': int(balance.get('bountyplus', 0)), 'count': int(balance.get('bountydice', 0)), 'sides': int(balance.get('bountysides', 0))}
            unit['abilities'] = ability_ids(self.combat.tables['UnitAbilities'][ident].get('abilList', ''))
            unit['nativeAbilities'] = {ability: self.combat.tables['AbilityData'][ability] for ability in unit['abilities']}
        return {'firstSpawnMs': 30000, 'periodMs': 60000, 'avoidConsecutiveGroup': True, 'camps': camps, 'groups': groups, 'units': units, 'blocking': {'ignoreDead': True, 'ignoreRemoved': True, 'ignoreUnitIds': sorted(ignore_units), 'ignoreAbilityIds': ignore_abilities, 'rectangleBoundary': 'inclusive', 'sourceFunctions': ['P2O', 'POO', 'IC1', 'RYI', 'RWI', 'RXI', 'N1I']}, 'sourceFunctions': ['IU2', 'IQ2', 'P3O', 'R1O'], 'nativePlacement': 'CreateUnit followed by SetUnitPosition at the same center; collision spreading requires runtime comparison'}

    def roshan_combat(self, native, unit):
        from jakiro_data import original_buff, original_effect
        from troll_warlord_data import bash_data

        combat = self.combat
        combat.ability_func.setdefault('BPSE', string_sections(combat.read(r'Units\CommonAbilityFunc.txt'))['BPSE'])
        bash = {'id': 'A14B', 'nativeFields': native['A14B'], 'levels': [{'rank': 1}]}
        bash_data(combat, bash)
        shield = native['ANss']
        shield_art = string_sections(combat.read(r'Units\ItemAbilityFunc.txt'))['ANss']
        slam = native['ACtc']
        art = combat.ability_func['ACtc']
        weapons = combat.tables['UnitWeapons'][unit['id']]
        animation = ' '.join(art['Animnames'].split(','))
        clip = original_effect(combat, unit['model'])['nativeSequences'][animation]
        levels = []
        for rank in range(1, int(slam['levels']) + 1):
            n = str(rank)
            if slam['targs' + n] != slam['targs1'] or slam['BuffID' + n] != slam['BuffID1'] or integer(slam.get('Cost' + n, 0)):
                raise ValueError('Unexpected Roshan Slam targets, slow or mana cost')
            levels.append({'rank': rank, 'damageHundredths': integer(slam['DataA' + n], 100), 'aoe': integer(slam['Area' + n]),
                           'cooldownMs': integer(slam['Cool' + n], 1000), 'heroDurationMs': integer(slam['HeroDur' + n], 1000),
                           'unitDurationMs': integer(slam['Dur' + n], 1000), 'moveBasisPoints': integer(slam['DataC' + n], 10000),
                           'attackBasisPoints': integer(slam['DataD' + n], 10000)})

        def caster(fields):
            effect = original_effect(combat, fields['Casterart'], fields['Casterattach'])
            effect['nativeSequences'] = {effect['sequence']: effect['nativeSequences'][effect['sequence']]}
            return effect

        if '1112437619' not in combat.function('NNI') or shield['BuffID1'] != rawcode(1112437619):
            raise ValueError('Unexpected Roshan spell shield indicator')
        return {
            'bash': bash,
            'shield': {'id': shield['alias'], 'buff': shield['BuffID1'], 'cooldownMs': integer(shield['Cool1'], 1000), 'effect': caster(shield_art)},
            'aura': {'id': native['A142']['alias'], 'buff': native['A142']['BuffID1']},
            'slam': {'id': slam['alias'], 'order': art['Order'], 'levels': levels, 'targetTypes': slam['targs1'].split(','),
                     'castPointMs': integer(weapons['castpt'], 1000), 'castBackswingMs': integer(weapons['castbsw'], 1000),
                     'animation': animation, 'animationMs': clip['durationMs'], 'effect': caster(art), 'buff': original_buff(combat, slam['BuffID1']),
                     'ai': {'normalCount': 3, 'lowLifeCount': 2, 'lowLifeExclusive': 400, 'nativeRuntimeObserved': False},
                     'packet': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_SONIC', 'nativeDamageFlags': 64, 'attack': False, 'ranged': False},
                     'nativeSource': ['Game.dll 1.26.0.6401 CAbilityCreepThunderClap', '0x6f14c400', '0x6f1607b0', '0x6f18f880', '0x6f18aa90']},
        }

    def roshan(self):
        for name in ['NQO', 'B2O', 'B3O', 'B4O', 'B5O', 'B6O', 'B7O', 'B8O', 'B9O', 'BEO', 'BGO', 'X8O', 'NGO', 'NEO', 'NCO']:
            self.combat.function(name)
        unit = self.combat.unit('n00L')
        balance = self.combat.tables['UnitBalance']['n00L']
        unit['bountyDice'] = {'base': int(balance.get('bountyplus', 0)), 'count': int(balance.get('bountydice', 0)), 'sides': int(balance.get('bountysides', 0))}
        native = self.combat.tables['UnitAbilities']['n00L']
        ids = ability_ids(native.get('abilList', '')) + ['A142']
        upgrade = self.combat.tables['UpgradeData']['R00F']
        if upgrade['effect2'] != 'rhpx' or upgrade['effect3'] != 'ratx':
            raise ValueError('Unexpected native Roshan growth effects')
        pit = self.rects['P4']
        abilities = {ident: self.combat.tables['AbilityData'][ident] for ident in ids}
        combat = self.roshan_combat(abilities, unit)
        aura = abilities['A142']
        growth_trigger, update_rank = self.combat.function('IU2'), self.combat.function('B4O')
        period = integer(re.search(r'TriggerRegisterTimerEvent\(FL0,([\d.]+),true\)', growth_trigger)[1], 1000)
        slam_period = integer(re.search(r'TimerGetElapsed\(M\)\)/([\d.]+)', update_rank)[1], 1000)
        growth = {'periodMs': period, 'clock': 'firstWave', 'hpPerLevel': integer(upgrade['base2']), 'damagePerLevel': integer(upgrade['base3']),
                  'maxLevel': int(upgrade['maxlevel']), 'initialUpgradeLevel': 0, 'auraInitialRank': 1,
                  'auraArmorHundredthsPerRank': integer(aura['DataA1'], 100), 'auraMaxRank': int(aura['levels']),
                  'slamPeriodMs': slam_period, 'slamClock': 'mapElapsedIncludingPregame', 'slamMaxRank': len(combat['slam']['levels']),
                  'nativeUpgrade': upgrade, 'sourceFunctions': ['IU2', 'B8O', 'BEO', 'B4O']}
        if upgrade['base2'] != upgrade['mod2'] or upgrade['base3'] != upgrade['mod3']:
            raise ValueError('Roshan upgrade increments changed')
        for n in range(1, growth['auraMaxRank'] + 1):
            if aura['targs' + str(n)] != 'self' or aura['BuffID' + str(n)] != combat['aura']['buff']:
                raise ValueError('Roshan defensive aura changed')
            if 'DataA' + str(n) in aura and integer(aura['DataA' + str(n)], 100) != growth['auraArmorHundredthsPerRank'] * n:
                raise ValueError('Roshan defensive armor progression changed')
        return {'unit': unit, 'spawn': [(pit[0] + pit[2]) // 2, (pit[1] + pit[3]) // 2], 'pitRect': pit, 'acquireRange': 150,
                'leashRegions': [self.rects[name] for name in ['PA', 'QA', 'PB']], 'leashCheckMs': 10000, 'outsideChecksBeforeReturn': 2,
                'respawnMinMs': 480000, 'respawnMaxMs': 660000, 'teamGold': 200, 'nativeAbilities': abilities, 'combat': combat, 'growth': growth,
                'aegis': {'itemId': self.rows[self.aliases['VL0'] - 1]['inventoryId'], 'reviveMs': 5000, 'restoreHpAndMana': True,
                          'expireAfterDeathMs': 300000, 'expiryScope': 'heldByOneOfTenHeroes', 'expiresAgainOnRespawn': True,
                          'expiryRegeneration': {'periodMs': 1000, 'ticks': 5, 'maxHpBasisPointsPerTick': 2000, 'maxManaBasisPointsPerTick': 2000,
                                                 'damageInterruptAlsoAppliesOneTick': True}, 'sourceFunctions': ['BEO', 'B9O', 'B3O', 'B2O', 'NGO', 'NEO', 'NCO']},
                'cheese': {'itemId': self.rows[self.aliases['ZE0'] - 1]['inventoryId'], 'firstLifetime': 3, 'sourceFunctions': ['BEO']},
                'sourceFunctions': ['NQO', 'B4O', 'B5O', 'B8O', 'BEO', 'BGO', 'NNI'],
                'pendingMechanics': ['Native AI callback selection, spatial filters, shield timing and Bash seed require runtime comparison.',
                                     'Ground Aegis is not removed by B9O; late pickup behavior needs runtime comparison.']}

    def build(self):
        registration = self.registration()
        recipes = self.recipes()
        shops = self.shops()
        consumables = self.consumables()
        self.active_items()
        summoned_units = self.active_resources()
        camps = self.neutral_camps()
        roshan = self.roshan()
        self.catalog[roshan['aegis']['itemId']]['active'] = {'type': 'aegis', 'automatic': True, 'reviveMs': roshan['aegis']['reviveMs']}
        misc = string_sections(self.combat.read(r'Units\MiscGame.txt'))['Misc']
        experience = {'table': list(map(int, self.combat.misc.get('GrantNormalXP', misc['GrantNormalXP']).split(','))), 'previousMultiplier': integer(self.combat.misc.get('GrantNormalXPFormulaA', misc['GrantNormalXPFormulaA'])), 'levelMultiplier': integer(self.combat.misc.get('GrantNormalXPFormulaB', misc['GrantNormalXPFormulaB'])), 'add': integer(self.combat.misc.get('GrantNormalXPFormulaC', misc['GrantNormalXPFormulaC'])), 'source': ['Units\\MiscGame.txt', 'war3mapMisc.txt']}
        for ident, unit in {**camps['units'], roshan['unit']['id']: roshan['unit']}.items():
            level = int(self.combat.tables['UnitBalance'][ident]['level'])
            values = list(experience['table'])
            for rank in range(len(values) + 1, level + 1):
                values.append(values[-1] * experience['previousMultiplier'] + rank * experience['levelMultiplier'] + experience['add'])
            if unit['experience'] != values[level - 1]:
                raise ValueError('Native neutral experience formula differs for ' + ident)
        check, start, attacked = (self.combat.function(name) for name in ['B4O', 'B5O', 'AD2'])
        if 'call SaveBoolean(LY,(S5I),(91),(true))' not in start or 'if(LoadBoolean(LY,(S5I),(91)))==true then\ncall SaveBoolean(LY,(S5I),(91),(false))\nelse\ncall SetUnitX(u,GetRectCenterX(P4))\ncall SetUnitY(u,GetRectCenterY(P4))' not in check:
            raise ValueError('Roshan return flag or pit changed')
        if 'IsUnitInRegion(R60,GetAttacker())==false' not in attacked or 'call KillUnit(GetAttacker())' not in attacked:
            raise ValueError('Roshan attack region changed')
        error = rawcode(re.search(r'PZI\(GetOwningPlayer\(GetAttacker\(\)\),GetObjectName\((\d+)\)\)', attacked)[1])
        style = re.search(r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([\d.]+),"\|c([0-9a-fA-F]+)"', self.combat.function('PZI'))
        roshan['attackError'] = {'text': clean(self.combat.strings[error]['Name']), 'sound': 'supportError', 'durationMs': integer(style[3], 1000), 'position': [integer(value, 100) for value in style.group(1, 2)], 'color': list(bytes.fromhex(style[4]))}
        roshan['sourceFunctions'].extend(['AD2', 'PZI'])
        roshan['leashPolicy'] = 'secondOutsideThenAlternatingOutsideChecksWithoutInsideReset'
        roshan['acquireRange'] = integer(re.search(r'SetUnitAcquireRange\(N0,([\d.]+)\)', self.main)[1])
        roshan['leashCheckMs'] = integer(re.search(r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', start)[1], 1000)
        roshan['leashRegions'] = [self.rects[name] for name in re.findall(r'RegionAddRect\(r,(\w+)\)', check)]
        roshan['attackRegions'] = [self.rects[name] for name in re.findall(r'RegionAddRect\(R60,(\w+)\)', self.main)]
        roshan['guardDistance'] = integer(self.combat.misc['GuardDistance'])
        roshan['maxGuardDistance'] = integer(self.combat.misc['MaxGuardDistance'])
        roshan['guardReturnMs'] = integer(self.combat.misc['GuardReturnTime'], 1000)
        purchase_ability = self.combat.tables['AbilityData']['Aneu']
        purchase_range = integer(purchase_ability['DataA1'])
        if purchase_range != integer(purchase_ability['Rng1']):
            raise ValueError('Native shop select and activation ranges differ')
        for name in ['EBO', 'EAO', 'E9O', 'EXO', 'EJO', 'EDO']:
            self.combat.function(name)
        recipient = {'own': [1300, 1600], 'ownHeroHasPriority': True, 'sharedCourier': [1100, 1400], 'sharedCourierRequiresExactlyOne': True, 'sourceFunctions': ['EBO', 'EAO', 'E9O', 'EDO']}
        initial = self.combat.function('HD1')
        destinations = []
        for player, handle in re.findall(r'(?m)^set D30\[(\d+)\]=(\w+)$', initial):
            player_id = int(player)
            if not re.search(r'(?m)^set D40\[' + player + r'\]=GetUnitX\(' + handle + r'\)$', initial) or not re.search(r'(?m)^set D50\[' + player + r'\]=GetUnitY\(' + handle + r'\)$', initial):
                raise ValueError('Initial item destination axes differ')
            unit = next(unit for unit in self.combat.scene['units'] if unit['id'] == handle)
            if unit['team'] != player_id:
                raise ValueError('Initial item destination owner differs')
            destinations.append({'sourcePlayerId': player_id, 'unit': handle, 'unitType': unit['type'], 'xy': [integer(unit['x']), integer(unit['y'])], 'sourceFunctions': ['main', 'HD1']})
        if [value['sourcePlayerId'] for value in destinations] != [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]:
            raise ValueError('Initial item destination roster differs')
        self.combat.function('ZO1')
        remote = {'allowed': True, 'destination': 'baseGroundItem', 'positionVariables': ['D40[playerId]', 'D50[playerId]'], 'initialDestinations': destinations, 'remappingFunction': 'ZO1', 'sourceFunctions': ['EXO', 'EJO', 'EDO', 'HD1', 'ZO1']}
        return {'itemRegistration': registration, 'itemCatalog': self.catalog, 'recipes': recipes, 'shopCatalog': shops, 'consumables': consumables, 'summonedUnits': summoned_units, 'neutralCamps': camps, 'roshan': roshan, 'economyRules': {'pawnBasisPoints': integer(misc['PawnItemRate'], 10000), 'pawnRateSource': r'Units\MiscGame.txt:PawnItemRate', 'pawnRateRuntimeVerified': False, 'normalExperience': experience, 'pendingMechanics': ['Native charge-dependent item pawn scaling requires runtime comparison.'], 'pawnRange': integer(self.combat.misc.get('PawnItemRange', misc['PawnItemRange'])), 'purchaseRange': purchase_range, 'purchaseNativeAbility': purchase_ability, 'recipientSearch': recipient, 'remotePurchase': remote, 'goldUnit': 1, 'healthUnit': 'hundredth', 'timeUnit': 'millisecond', 'source': ['Units\\MiscGame.txt', 'war3mapMisc.txt']}}


def build_economy(combat):
    return EconomyData(combat).build()
