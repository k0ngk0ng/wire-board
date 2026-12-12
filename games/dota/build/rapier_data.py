import re


def build_rapier(combat, data):
    from economy_data import ability_ids, clean, integer, rawcode
    from venomancer_data import original_effect
    names = 'main CGO DBO D9O EDO E8O EBO EAO E9O EB1 F11 F61 FYO F9O EUO EK1 EW1 F41 RO3 R13 RI3 R03 B61 RWI RXI GZO GWO GVO CYO CIO D06 SN2 SS2 VO2'.split()
    scripts = {name: combat.function(name) for name in names}
    registration = data['itemRegistration']
    forms = {}

    def find(name, pattern):
        match = re.search(pattern, scripts[name])
        if not match:
            raise ValueError('Divine Rapier original rule changed ' + name + ' ' + pattern)
        return match

    def family(alias):
        index = registration['aliases'][alias]
        record = registration['rows'][index - 1]
        if record['index'] != index or record['shopProxyId']:
            raise ValueError('Unexpected Rapier registration ' + alias)
        result = {'index': index, 'alias': alias}
        for field in ['inventoryId', 'groundId', 'sharedId']:
            ident = record[field]
            result[field] = ident
            native = combat.tables['ItemData'][ident]
            abilities = ability_ids(native.get('abilList', ''))
            form = {'id': ident, 'class': native['class'], 'icon': combat.resource(combat.item_func[ident]['Art']),
                    'deathDrop': native.get('drop') == '1', 'droppable': native.get('droppable') == '1', 'pawnable': native.get('pawnable') == '1',
                    'abilities': abilities, 'damage': combat.item_effects(abilities).get('damage', 0), 'hp': integer(native['HP'])}
            if field == 'groundId':
                form['model'] = combat.resource(native['file'])
            forms[ident] = form
        return result

    source, destination = find('EUO', r'if\(E81==(\w+) and IsPlayerEnemy\(GetItemPlayer\(BA1\),GetOwningPlayer\(u\)\)\)then\nset JK=GetItemPlayer\(BA1\)\ncall EL1\(BA1\)\nset VK=UnitAddItemById\(u,FR0\[(\w+)\]\)\ncall SetItemPlayer\(VK,JK,false\)').groups()
    original, captured = family(source), family(destination)
    recipe, = [row for row in data['recipes'] if row['resultIndex'] == original['index']]
    components = recipe['effectiveComponents']
    prices = []
    for key in components:
        price, = {offer['cost'] for shop in data['shopCatalog'] for offer in shop['offers'] if offer['itemId'] == key}
        prices.append(price)
    message_id = rawcode(find('D9O', r'elseif DAO==' + source + r' then\n[^\n]*GetObjectName\((\d+)\)')[1])
    effect = find('D9O', r'AddSpecialEffectTarget\("([^"]+)",SWI,"([^"]+)"\)')
    art = original_effect(combat, effect[1], effect[2])
    resources = {art['model']}
    for record in forms.values():
        resources.add(record['icon'])
        if 'model' in record:
            resources.add(record['model'])
    find('D9O', r'UnitAddItemById\(SWI,FR0\[DAO\]\)\ncall SetItemPlayer\(BA1,MDI,true\)')
    find('F9O', r'UnitAddItemById\(B71,FQ0\[E81\]\)')
    find('F9O', r'EK1\(FT0\[E81\],GetItemX\(BA1\),GetItemY\(BA1\),FCO,EX1,EY1\)')
    find('D06', r'FR0\[' + source + r'\]or GetItemTypeId\(BA1\)==FR0\[' + destination + r'\][^\n]*\ncall SetItemDropOnDeath\(BA1,false\)')
    find('F41', r'EB1\(AO1\)==' + source + r' or EB1\(AO1\)==' + destination)
    find('CYO', r'GetItemPlayer\(BA1\)==p and EG1\(BA1\)==false')
    rules = {'preserveItemPlayer': True, 'firstEnemyUnlocks': True,
             'bearTypes': [rawcode(value) for value in re.findall(r'==(\d{10})', scripts['B61'])],
             'bearSearchSize': integer(find('RO3', r'RectFromCenterSizeBJ\(BFO,([\d.]+),')[1]),
             'courierTypes': [rawcode(value) for name in ['RWI', 'RXI'] for value in re.findall(r'==(\d{10})', scripts[name])],
             'courierDeliveryUsesItemPlayer': True,
             'doubleType': rawcode(find('D06', r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]),
             'noDeathDropCopies': [original['inventoryId'], captured['inventoryId']],
             'deathDropIds': [key for key, form in forms.items() if form['deathDrop']],
             'teamOnlyAnnouncement': 'if IsPlayerAlly(GetLocalPlayer(),MDI)==true then' in scripts['D9O']}
    return {'original': original, 'captured': captured, 'forms': forms, 'rules': rules, 'recipeIndex': recipe['index'],
            'components': components, 'componentPrices': prices, 'price': sum(prices), 'damage': forms[original['inventoryId']]['damage'],
            'combineArt': art, 'messageId': message_id, 'message': clean(combat.strings[message_id]['Name']),
            'resources': sorted(resources), 'sourceFunctions': names, 'nativeRuntimeObserved': False}
