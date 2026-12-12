import re

from economy_data import ability_ids, clean, integer, rawcode
from extract import string_sections


def registration(main):
    aliases,rows = {},[]
    for line in main.splitlines():
        if line=='set GO0=GO0+1':
            rows.append({})
        value = re.fullmatch(r'set (FR0|FT0|FQ0|GI0|G10)\[GO0\]=(\w+)',line)
        if value:
            key,field = value.groups()
            rows[-1][key] = aliases.get(field) if key=='G10' else int(field)
        alias = re.fullmatch(r'set (\w+)=GO0',line)
        if alias:
            aliases[alias[1]] = len(rows)-1
    if len(rows)!=364:
        raise ValueError('Unexpected inventory registration size')
    return {name:rawcode(rows[index].get('FR0',0)) for name,index in aliases.items()},rows


def shared_profile(combat,ident,inventory):
    row = combat.tables['ItemData'][ident]
    if row['class']!='Campaign':
        raise ValueError('Unexpected borrowed item type '+ident)
    texture = clean(combat.item_func[ident]['Art'])
    if texture.lower().endswith('.tga') and not combat.store.contains(texture):
        texture = texture[:-4]+'.blp'
    icon = combat.resource(texture) if combat.store.contains(texture) else None
    return {'id':ident,'inventoryId':inventory,'name':clean(combat.items[ident].get('Name',ident)),
            'icon':icon,'usable':row.get('usable')=='1','droppable':row.get('droppable')=='1',
            'pawnable':row.get('pawnable')=='1','perishable':row.get('perishable')=='1',
            'nativeCost':integer(row.get('goldcost',0)),'initialCharges':integer(row.get('uses',0)),
            'abilities':ability_ids(row.get('abilList','')),'cooldownGroup':row.get('cooldownID')}


def build_inventory_orders(combat):
    files = [r'Units\MiscGame.txt','war3mapMisc.txt']
    misc = {}
    for file in files:
        misc.update(string_sections(combat.read(file))['Misc'])
    functions = 'main FYO F9O F61 EDO E8O DBO D9O EK1 EW1 EQ1 EZ1 EV1 ET1 ER1 E91 E71 EB1 F01 F11 G7O G8O G9O GDO DP5 ED1 EF1 EH1 EUO RWI RXI B61 GWO GVO GZO F3O XC2'.split()
    bodies = {name:combat.function(name) for name in functions}
    ids,rows = registration(bodies['main'])

    def items(name):
        return [ids[key] for key in re.findall(r'E81==(\w+)',bodies[name])]

    def units(name):
        return [rawcode(value) for value in re.findall(r'GetUnitTypeId\(\w+\)==(\d+)',bodies[name])]

    stack,charges = items('EZ1'),items('EV1')
    shared_stack = [ids[name] for name in re.findall(r'E81==(\w+)',bodies['ER1'])]
    if shared_stack!=items('ET1') or 'set DCO[0]=E81' not in bodies['DBO'] or 'exitwhen y==7' not in bodies['DBO']:
        raise ValueError('Original item combination or shared charge rule changed')
    profiles,shared = {},{}
    for row in rows:
        item = rawcode(row.get('FR0',0))
        if not item:
            continue
        alias = rawcode(row.get('FQ0',0))
        ground = rawcode(row['FT0'])
        canonical = rawcode(rows[row['G10']]['FR0']) if row.get('G10') is not None else item
        native = combat.tables['ItemData'][item]
        if item not in profiles:
            profiles[item] = {'sharedId':alias,'groundId':ground,'lockSeconds':row.get('GI0',0),'stackable':canonical in stack,
                              'crossOwnerStack':item in shared_stack,'preserveCharges':canonical in charges or canonical in stack or native['class']=='Artifact',
                              'permanent':native['class']=='Permanent'}
        if alias and alias not in shared:
            shared[alias] = shared_profile(combat,alias,item)
    scepters = {}
    for condition,alias in re.findall(r'(?m)^(?:if|elseif) (EE1==[^\n]+?) then\nreturn (\w+)',bodies['ED1']):
        for code in re.findall(r'EE1==(\d+)',condition):
            scepters[rawcode(code)] = ids[alias]
    base = ids[re.search(r'endif\nreturn (\w+)\nendfunction',bodies['ED1'])[1]]
    groups = []
    for line in bodies['EUO'].splitlines():
        if 'EM1(u,FR0[' in line:
            group = [ids[name] for name in re.findall(r'EM1\(u,FR0\[(\w+)\]',line)]
            if group and group not in groups:
                groups.append(group)
    move = [int(v) for v in re.findall(r'id==(85200[2-7])',bodies['DP5'])]
    use = [int(v) for v in re.findall(r'GetIssuedOrderId\(\)==(\d+)',bodies['GDO'])]
    if len(move)!=6 or len(use)!=6 or len(groups)!=3 or len(scepters)!=74:
        raise ValueError('Inventory slot or unit rules changed')
    return {
        'dropRange':integer(misc['DropItemRange']),'giveRange':integer(misc['GiveItemRange']),
        'pickupRange':integer(misc['PickupItemRange']),'pawnRange':integer(misc['PawnItemRange']),
        'moveOrders':move,'useOrders':use,'profiles':profiles,'shared':shared,
        'scepterByUnit':scepters,'scepterBase':base,'scepterIds':items('EH1'),'scepterForms':sorted(set(scepters.values())|{base}),
        'uniqueGroups':groups,'courierIds':units('RWI')+units('RXI'),'bearIds':units('B61'),
        'lockExemptUnit':rawcode(re.search(r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)',bodies['G9O'])[1]),
        'source':{'members':files+[r'Units\ItemData.slk',r'Units\ItemFunc.txt',r'Units\ItemStrings.txt',r'scripts\war3map.j'],
                  'functions':{name:combat.functions[name]['sha256'] for name in functions},'nativeRuntimeObserved':False},
    }
