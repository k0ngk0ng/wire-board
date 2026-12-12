import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/inventory-orders/source'
for name in ['HOME','TMPDIR','XDG_CACHE_HOME','XDG_CONFIG_HOME']:
    folder = out/'tmp'/name
    folder.mkdir(parents=True,exist_ok=True)
    os.environ[name] = str(folder)
sys.path.insert(0,str(root/'games/dota/build'))
from archive import Archive, AssetStore


class SourceArchive(Archive):
    def read_range(self,offset,length):
        prefix = f'{self.sha256}-{offset}-{length}'
        cache = base/'cache/mpq'
        payload,meta = cache/(prefix+'.bin'),cache/(prefix+'.json')
        if payload.is_file() and meta.is_file():
            data,record = payload.read_bytes(),json.loads(meta.read_bytes())
            if len(data)==length and hashlib.sha256(data).hexdigest()==record['sha256'] and record.get('evidence_id'):
                self.evidence[prefix] = record['evidence_id']
                return data
        return super().read_range(offset,length)


def verify(result):
    from inventory_orders import build_inventory_orders
    from combat_data import CombatData
    files = [base/'provided/DotA v6.83d.w3x',*(base/'source'/s for s in ['War3Patch.mpq','War3xLocal.mpq','War3x.mpq','war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.sources = {}
    store.archives = [SourceArchive(p,out/'archive-workspace') for p in files]
    assert store.archives[0].sha256=='326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    combat = CombatData(store)
    original = json.loads((base/'assets/combat.json').read_bytes())
    assert original['source']['mapSha256']==store.archives[0].sha256
    rules = build_inventory_orders(combat)
    (out/'data.json').write_text(json.dumps(rules,indent=2)+'\n')
    verify_script(combat,rules,result)
    verify_engine(rules,result)
    assert [rules[k+'Range'] for k in ['drop','give','pickup','pawn']]==[100,150,150,150]
    assert rules['pawnRange']==original['economyRules']['pawnRange']
    assert rules['moveOrders']==list(range(852002,852008)) and rules['useOrders']==list(range(852008,852014))
    profiles,shared = rules['profiles'],rules['shared']
    assert len(profiles)==313 and set(profiles)==set(original['itemCatalog'])
    assert len(shared)==297 and not set(shared).intersection(profiles)
    rows = original['itemRegistration']['rows']
    for ident,profile in profiles.items():
        row = next(v for v in rows if v['inventoryId']==ident)
        assert row['sharedId']==profile['sharedId'] and row['groundId']==profile['groundId']
        assert profile['lockSeconds']==(row.get('GI0') or 0)
        assert profile['permanent']==(combat.tables['ItemData'][ident]['class']=='Permanent')
        assert combat.tables['ItemData'][profile['groundId']]['powerup']=='1'
    assert sum(p['stackable'] for p in profiles.values())==12
    assert sorted(k for k,p in profiles.items() if p['crossOwnerStack'])==['I05G','I05H']
    assert profiles['I0AW']['preserveCharges'] and not profiles['I0AW']['sharedId']
    assert not original['itemCatalog']['I0AW']['droppable'] and not original['itemCatalog']['I0AW']['pawnable']
    assert profiles['I04H']['lockSeconds']==12 and profiles['I0AJ']['lockSeconds']==210
    assert len(rules['bearIds'])==4 and len(rules['courierIds'])==21
    assert rules['scepterBase']=='I0AY' and len(rules['scepterIds'])==64 and len(rules['scepterByUnit'])==74
    assert set(rules['scepterForms'])-set(rules['scepterIds'])=={'I0L5','I0QP'}
    assert sorted(k for k in rules['scepterForms'] if not original['itemCatalog'][k]['droppable'])==sorted(['I00D','I0MG','I0MP','I0NX','I0QP','I0R0','I0RK','I0RN'])
    assert sum(bool(s['abilities']) for s in shared.values())==19
    assert shared['I0BP']['abilities']==[] and shared['I0LK']['abilities']==['A04O']*4
    assert shared['I0DG']['abilities']==['A14K'] and shared['I0DO']['abilities']==['A0FO']
    assert {k for k,v in shared.items() if not v['icon']}=={'I0N5','I0N8','I00C','I0OD'}
    for ident,entry in shared.items():
        raw = combat.tables['ItemData'][ident]
        assert raw['class']=='Campaign' and entry['id']==ident
        for flag in ('usable','droppable','pawnable'):
            assert entry[flag]==(raw.get(flag)=='1')
        assert entry['abilities']==[k for k in raw.get('abilList','').split(',') if k not in ('','_')]
        if entry['icon']:
            assert entry['icon'] in combat.resources
            assert combat.read(entry['icon'])[:4]==b'BLP1'
    result.update(passed=True,members=combat.members,hashes=rules['source'],profiles=len(profiles),shared=len(shared),
                  resources=len(combat.resources),archives={a.path.name:{'sha256':a.sha256,'evidence':a.evidence} for a in store.archives})


def verify_script(combat,rules,result):
    from extract import string_sections
    assert not combat.store.archives[0].contains('war3map.w3t')
    misc = {}
    for path in [r'Units\MiscData.txt',r'UI\MiscData.txt',r'Units\MiscGame.txt',r'UI\MiscUI.txt','war3mapMisc.txt']:
        raw = combat.read(path)
        values = string_sections(raw).get('Misc',{})
        misc[path] = {k:v for k,v in values.items() if re.fullmatch(r'(?:Drop|Pickup|Give|Pawn)ItemRange|PawnItemRate|FollowItemRange',k)}
    assert misc[r'Units\MiscGame.txt']=={'DropItemRange':'100','GiveItemRange':'150','PickupItemRange':'150','PawnItemRange':'300','PawnItemRate':'0.50'}
    assert misc['war3mapMisc.txt']=={'PawnItemRange':'150.0'}
    scripts = {
        'FYO':['EVENT_PLAYER_UNIT_PICKUP_ITEM','EVENT_PLAYER_UNIT_DROP_ITEM','EVENT_PLAYER_UNIT_PAWN_ITEM','TriggerRegisterTimerEvent(t,0,false)','Condition(function F9O)','SetItemUserData(BA1,-2)'],
        'F9O':['ITEM_TYPE_CAMPAIGN','ITEM_TYPE_PERMANENT and p!=FCO and FQ0[EB1(BA1)]!=0','UnitAddItemById(B71,FQ0[E81])','SetItemPlayer(EJ1,FCO,false)','UnitAddItemById(B71,FR0[E81])','GetPlayerSlotState((FCO))==PLAYER_SLOT_STATE_LEFT','EQ1(B71)==0 and ER1(FCO,B71,E81)==null','SetItemCharges(FFO,EY1+GetItemCharges(FFO))','IsItemOwned(BA1)==false'],
        'F61':['ITEM_TYPE_PURCHASABLE'],
        'EDO':['E8O(MDI,EGO,E71(E81))==false or KK==false','EQ1(EGO)==0','EK1(FT0[E81]'],
        'DBO':['set DCO[0]=E81','exitwhen y==7','set KK=FB1[0]==1','call D9O(MDI,SWI'],
        'EUO':['E81==VL0)and(RXI(u)or B61(u))','CreateItem(FT0[E81],GetRectCenterX(P4),GetRectCenterY(P4))','E81==W30 and IsPlayerEnemy','UnitAddItemById(u,FR0[W40])'],
        'G8O':['GI0[(F01(BA1))]','SetItemDroppable(BA1,false)'],
        'G7O':['M30[i]=M30[i]-1','SetItemDroppable(M40[i],true)'],
        'GWO':['ITEM_TYPE_PERMANENT','GZO(F01(GetManipulatedItem()))and RYI(GetTriggerUnit())'],
        'GVO':['SetItemPawnable(GetManipulatedItem(),false)','SetItemPawnable(GetManipulatedItem(),true)'],
    }
    for name,fragments in scripts.items():
        body = combat.function(name)
        assert all(text in body for text in fragments),name
    assert combat.function('EDO').index('E8O(')<combat.function('EDO').index('EQ1(')
    assert combat.function('DBO').count('==MDI or ZL or')==6
    assert 'boolean ZL=false' in combat.jass and 'set ZL=true' in combat.function('XC2')
    assert 'TriggerRegisterTimerEvent(t,1,true)\ncall TriggerAddCondition(t,Condition(function G7O))' in combat.function('main')
    assert 'Condition(function ItemCooldown_CheckOrderID)' not in combat.jass
    assert not any(v.get('powerup')=='1' for key,v in combat.tables['ItemData'].items() if key in rules['profiles'] or key in rules['shared'])
    inventory = combat.tables['AbilityData']
    labels = combat.read(r'UI\WorldEditStrings.txt').decode('utf-8-sig','replace')
    words = dict(re.findall(r'WESTRING_AEVAL_INV([1-5])=([^\r\n]+)',labels))
    assert len(words)==5
    capacities = {ident:[int(inventory[ident].get('Data'+letter+'1','0')) for letter in 'ABCDE'] for ident in ('AInv','Aien')}
    assert capacities=={'AInv':[6,0,1,1,1],'Aien':[6,1,1,1,1]}
    units = combat.tables['UnitAbilities']
    assert all('AInv' in units[ident]['abilList'].split(',') for ident in rules['courierIds'])
    assert all('Aien' in units[ident]['abilList'].split(',') for ident in rules['bearIds'])
    result['mapEvidence'] = {'misc':misc,'inventoryAbilityFields':words,'inventoryFlags':capacities,'scriptChecks':scripts}


def verify_engine(rules,result):
    target = base/'source/Game.dll'
    expected = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    body = target.read_bytes()
    assert hashlib.sha256(body).hexdigest()==expected
    base_address = 0x6f000000
    errors = {0x11:'Inventoryfull',0x12:'Needinventory',0x57:'Cantpawn',0x6d:'Targetally',0x85:'Notself',0x88:'Notenemy',
              0x98:'Notcorpse',0xa2:'Notillusion',0xa9:'Notcargo',0xaa:'Nothidden',0xd3:'Cantdropitem',0xd4:'Canttakeitem',0xd6:'Notpowerup'}

    def number(offset):
        return struct.unpack_from('<I',body,offset-base_address)[0]

    def address(order):
        index = body[0xf92f4+order-0xd0003]
        return number(0x6f0f92e4+index*4)

    branches = {str(order):hex(address(order)) for order in [0xd0003,0xd0021,*rules['moveOrders']]}
    assert branches['851971']=='0x6f0f9161' and branches['852001']=='0x6f0f925d'
    assert all(branches[str(code)]=='0x6f0f91aa' for code in rules['moveOrders'])
    commands = ['e scr.color=0','e asm.sub.var=false','px 53 @ 0x6f0f92e4','px 868 @ 0x6f2f394c','pd 24 @ 0x6f1026d0']
    for code,label in errors.items():
        site = number(0x6f2f394c+4*(code-3))
        index = number(site+1)-base_address
        assert body[site-base_address]==0xb8 and body[index:index+len(label)+1]==label.encode()+b'\0'
        commands.append(f'pd 2 @ {site:#x}')
    for entry in [0x6f0f9100,0x6f0f0f00,0x6f0f8e80,0x6f0f8ec0,0x6f0f8f60,0x6f0f9320,0x6f0f9360,0x6f0f1810,
                  0x6f0f9450,0x6f0f10e0,0x6f0f1220,0x6f282ca0,0x6f0f0e80,0x6f0e3db0,0x6f3c9010,0x6f3c4d30,0x6f3c4d60]:
        commands.extend([f'af @ {entry:#x}',f'pdr @ {entry:#x}'])
    command = ';'.join(commands)
    fixture = out/'native-check.json'
    record = json.loads(fixture.read_bytes()) if fixture.exists() else None
    if not record or record['parameters']['command']!=command:
        data = subprocess.check_output(['rea','execute-rizin-command',str(target),command,'--format','json'],cwd=root,timeout=120)
        record = json.loads(data)
        fixture.write_bytes(data)
    assert record['subject']['digest']['sha256']==expected
    evidence = record['normalized_result']
    assert evidence['completion_status']=='complete' and evidence['exit_code']==0 and not evidence['output_truncated']
    assert not evidence['artifact_changed'] and evidence['artifact_sha256_after']==expected
    text = evidence['stdout']
    patterns = {
        '0x6f0f117c':'PickupItemRange','0x6f0f9568':'PawnItemRange','0x6f0f9589':'GiveItemRange','0x6f0f9668':'DropItemRange',
        '0x6f3c9065':'0xd0022','0x6f0f91ad':'6f0f0f00','0x6f0f91b9':'6f0f8f60','0x6f0f9215':'6f0f8e80',
        '0x6f0f18da':'ebx, edi','0x6f0f1954':'0xd0028','0x6f0f195b':'0xd002d','0x6f0f19ad':'6f0419c0','0x6f0f19c6':'6f0419c0',
        '0x6f3c4d44':'0x400','0x6f3c4d74':'0x2000','0x6f0f9040':'0x400','0x6f0f909e':'0xd3','0x6f0f1473':'0x2000',
        '0x6f0f14b6':'0x57','0x6f0f15dd':'0x6d','0x6f0f131b':'0xa2','0x6f0f128f':'0x85','0x6f0f1646':'0x12',
        '0x6f0f166b':'0x0b','0x6f0f1675':'6f282ca0','0x6f0f8f37':'0x0b','0x6f0f8f44':'6f282ca0',
        '0x6f282d08':'6f0f0e80','0x6f282d1f':'0x11','0x6f0f0e84':'6f0e3db0','0x6f0f0e8d':'6f0e4050',
    }
    for address,word in patterns.items():
        assert re.search(address+r'\s+[^\n]*'+re.escape(word),text),(address,word)
    assert all(label in text for label in errors.values())
    result['engine'] = {'sha256':expected,'evidenceId':record['evidence_id'],'branches':branches,'errors':errors,'checkedInstructions':patterns,
                        'limits':['No live game window','Camera cursor admission and edge-distance rounding were not observed','Unit flag 0x04 exception to the full inventory check remains unresolved']}


if __name__=='__main__':
    report = {'passed':False,'nativeRuntimeObserved':False}
    try:
        verify(report)
    finally:
        (out/'result.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({k:report[k] for k in ('passed','profiles','shared','resources')}))
