import hashlib
import json
import os
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore, normalize
from extract import slk, string_sections

base = root / '.local/dota'
out = base / 'validation/native-command-keys'
map_hash = '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
aliases = {'A2AI':'A0AR','A08E':'A08C','A2UO':'AHfa','A2VO':'A2UM'}
basic = {'CmdMove':'M','CmdAttack':'A','CmdStop':'S','CmdHoldPos':'H','CmdPatrol':'P','CmdSelectSkill':'O'}


def digest(body):
    return hashlib.sha256(body).hexdigest()


class SourceArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        cache = base / 'cache/mpq'
        payload, meta = cache / (key+'.bin'), cache / (key+'.json')
        if payload.is_file() and meta.is_file():
            body = payload.read_bytes()
            record = json.loads(meta.read_bytes())
            if len(body)==length and digest(body)==record['sha256'] and record.get('evidence_id'):
                self.evidence[key] = record['evidence_id']
                return body
        return super().read_range(offset,length)


def source_store():
    for name in ['HOME','TMPDIR','XDG_CONFIG_HOME','XDG_CACHE_HOME']:
        location = out / 'tmp' / name
        location.mkdir(parents=True,exist_ok=True)
        os.environ[name] = str(location)
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.sources = {}
    files = [base/'provided/DotA v6.83d.w3x',*(base/'source'/name for name in ('War3Patch.mpq','War3xLocal.mpq','War3x.mpq','war3.mpq'))]
    store.archives = [SourceArchive(file,out/'archive-workspace') for file in files]
    assert store.archives[0].sha256==map_hash
    return store


def overrides(data):
    offset = 4
    result = []
    for table in range(2):
        count, = struct.unpack_from('<I',data,offset)
        offset += 4
        for _ in range(count):
            old,new,fields = struct.unpack_from('<4s4sI',data,offset)
            offset += 12
            for _ in range(fields):
                field,kind,level,pointer = struct.unpack_from('<4sIII',data,offset)
                offset += 16
                end = data.index(0,offset)+1 if kind==3 else offset+4
                if field in (b'ahky',b'arhk',b'auhk'):
                    result.append({'id':(new if table else old).decode('ascii'),'field':field.decode('ascii'),'level':level,'kind':kind,'pointer':pointer,'raw':data[offset:end].hex()})
                offset = end+4
    assert offset==len(data)
    return result


def clean(value):
    return value.strip().strip('"').upper() if isinstance(value,str) else None


def source(report, combat):
    store = source_store()
    assert combat['source']['mapSha256']==map_hash
    report['archives'] = {a.path.name:{'sha256':a.sha256,'evidence':a.evidence} for a in store.archives}
    report['members'] = {}

    def read(name):
        body = store.read(name)
        row = {'sha256':digest(body),'bytes':len(body),'archive':store.sources[normalize(name)]}
        report['members'][name] = row
        if name in combat['source']['members']:
            assert row==combat['source']['members'][name],name
        return body

    keys = {}
    for race in ('Human','Orc','Undead','NightElf','Neutral','Campaign','Item','Common'):
        path = 'Units\\'+race+'AbilityStrings.txt'
        for ident,fields in string_sections(read(path)).items():
            raw = {k.lower():v for k,v in fields.items()}
            if not any(k in raw for k in ('hotkey','researchhotkey','unhotkey')):
                continue
            if ident in keys:
                assert ident not in combat['abilities'],ident
            keys[ident] = {'path':path,'cast':clean(raw.get('hotkey')),'learn':clean(raw.get('researchhotkey')),
                           'off':clean(raw.get('unhotkey')),'learnTip':raw.get('researchtip')}
    metadata = slk(read(r'Units\AbilityMetaData.slk'))
    report['profile'] = {key:metadata[key]['field'] for key in ['ahky','arhk','auhk']}
    assert report['profile']=={'ahky':'Hotkey','arhk':'Researchhotkey','auhk':'Unhotkey'}
    report['keyOverrides'] = overrides(read('war3map.w3a'))
    assert not report['keyOverrides'],report['keyOverrides']
    commands = string_sections(read(r'Units\CommandStrings.txt').removeprefix(b'\xef\xbb\xbf'))
    report['commands'] = {key:clean(commands[key]['Hotkey']) for key in basic}
    assert report['commands']==basic
    assert keys['A03S']['cast'] is None and keys['A03S']['learn']=='O'
    assert keys['A1IQ']['cast']=='D' and keys['A1IQ']['learn']=='J'
    assert keys['A0NR']['learn']==keys['Aamk']['learn']=='U'
    return keys,slk(read(r'Units\UnitAbilities.slk'))


def cast_source(ident, definition):
    if ident in aliases:
        replacement = aliases[ident]
        if ident=='A08E':
            assert any(row['id']==replacement for row in definition['variants'])
        else:
            assert definition['castAbility']==replacement
        return replacement
    return ident


def visible_action(definition):
    col,row = definition['button']
    return definition.get('kind')!='passive' and definition.get('target')!='passive' and 0<=col<4 and 0<=row<3


def verify(report, body):
    combat = json.loads(body)
    report.update(combatSha256=digest(body),heroCount=len(combat['heroes']),main=[],auxiliary=[],attributes=[],conflicts=[],mismatches=[])
    keys,units = source(report,combat)
    assert report['heroCount']==112
    for hero,definition in combat['heroes'].items():
        native = units[definition['id']]['heroAbilList'].split(',')
        main = definition['abilities']
        assert len(main)==4 and sorted(main)==sorted(i for i in native if i not in {'Aamk','A0NR'}),hero
        attributes = definition.get('attributeAbility')
        learned = set()
        if attributes:
            ident = attributes['id']
            assert ident in native
            required = keys[ident]['learn']
            assert clean(attributes.get('hotkey'))==required
            learned.add(required)
            report['attributes'].append({'hero':hero,'id':ident,'key':required})
        else:
            assert not set(native).intersection({'Aamk','A0NR'})
        for command,ident in [*enumerate(main),*((row['command'],row['abilityId']) for row in definition.get('auxiliaryAbilities',[]))]:
            ability = combat['abilities'][ident]
            profile = keys.get(ident,{})
            active = visible_action(ability)
            source_id = cast_source(ident,ability) if active else ident
            expected = keys.get(source_id,{}).get('cast') if active else None
            hotkey = clean(ability.get('hotkey'))
            original = profile.get('learn')
            explicit = clean(ability.get('researchHotkey'))
            actual = explicit if explicit is not None else hotkey
            row = {'hero':hero,'id':ident,'name':ability['name'],'command':command,'profile':profile,'active':active,
                   'hotkey':hotkey,'castSource':source_id,'castPath':keys.get(source_id,{}).get('path'),'expectedCast':expected,
                   'researchHotkey':explicit,'effectiveResearch':actual if command<4 else None}
            if command<4:
                assert original and len(original)==1 and original not in learned,(hero,ident,original)
                learned.add(original)
                if actual!=original:
                    report['mismatches'].append({'hero':hero,'slot':command+1,'id':ident,'field':'researchHotkey','actual':actual,'expected':original,'path':profile['path']})
                if original in basic.values():
                    report['conflicts'].append({'hero':hero,'slot':command+1,'id':ident,'context':'learn','key':original})
                report['main'].append(row)
            else:
                report['auxiliary'].append(row)
            if active:
                if not expected or expected!=hotkey:
                    report['mismatches'].append({'hero':hero,'command':command,'id':ident,'field':'hotkey','actual':hotkey,'expected':expected,'sourceId':source_id})
                if expected in basic.values():
                    report['conflicts'].append({'hero':hero,'command':command,'id':ident,'context':'cast','key':expected})
    troll = [r for r in report['auxiliary'] if r['hero']=='trollWarlord' and r['id'] in ('A21M','A21N')]
    assert len(troll)==2 and all(row['active'] and row['expectedCast']=='E' for row in troll)
    report['counts'] = {name:len(report[name]) for name in ('main','auxiliary','attributes','mismatches')}
    report['counts'].update(activeMain=sum(r['active'] for r in report['main']),activeAuxiliary=sum(r['active'] for r in report['auxiliary']),
                            missingExplicitResearch=sum(r['researchHotkey'] is None for r in report['main']))
    assert report['counts']['main']==448
    assert not report['mismatches'],report['mismatches']
    report['passed'] = True


if __name__=='__main__':
    out.mkdir(parents=True,exist_ok=True)
    result = {'passed':False,'scope':'Original map research keys, visible active cast keys, registered auxiliary commands and base control contexts','nativeRuntimeObserved':False}
    try:
        verify(result,(base/'assets/combat.json').read_bytes())
    finally:
        (out/'source.json').write_text(json.dumps(result,indent=2,ensure_ascii=False)+'\n')
        print(json.dumps({key:result.get(key) for key in ('passed','counts','mismatches','conflicts')}))
