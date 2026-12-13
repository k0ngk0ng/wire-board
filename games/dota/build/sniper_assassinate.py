import re

from economy_data import integer, rawcode


def require(valid, field):
    if not valid:
        raise ValueError('Unexpected Assassinate field ' + field)


def one(text, pattern):
    found = re.findall(pattern, text, re.MULTILINE)
    require(len(found) == 1, pattern)
    return found[0]


def attach_flight(combat, spell, timeout):
    code = spell['id']
    table = combat.tables['AbilityData'][code]
    native = combat.ability_func[code]
    speed = integer(native['Missilespeed'])
    require(table['code'] == 'AHtb' and len(spell['levels']) == 3, code)
    require(native['MissileHoming'] == '1' and speed == 2500 and native['Order'] == 'thunderbolt', 'flight')
    model = combat.resource(native['Missileart'])
    require(model == r'abilities\weapons\cannontowermissile\cannontowermissile.mdx', 'missile model')
    spell.update({'projectile': model, 'arcBasisPoints': integer(native.get('Missilearc', 0), 10000),
                  'projectileSpeed': speed, 'homing': True, 'stunBuff': table['BuffID1']})
    for index, level in enumerate(spell['levels']):
        n = str(index + 1)
        damage = integer(table['DataA' + n])
        stun = integer(table['Dur' + n], 1000)
        require(table['BuffID' + n] == 'BPSE' and level['durationMs'] == stun == 10, 'mini stun')
        require(table['targs' + n] == 'air,ground,organic,enemy,neutral', 'target mask')
        require(damage == 355 + index * 150 and level['mana'] == 175 + index * 100, 'damage and cost')
        require(level['castTimeMs'] == ([1700, 1650, 1500][index] if code == 'A04P' else 10), 'cast')
        require(level['castRange'] == (2000 if code == 'A04P' else 2500) + index * 500, 'range')
        require(level['cooldownMs'] == 20000 - index * 5000, 'cooldown')
        level.update({'damage': damage, 'stunMs': stun, 'targetVisionMs': timeout, 'damageType': 'magic'})


def attach_assassinate(combat, spell):
    functions = 'YR1 SO3 S13 SI3 P0I P25 P05 RZ5 EF1 ED1'.split()
    script = {name: combat.function(name) for name in functions}
    require('call UMI(t,EVENT_PLAYER_UNIT_SPELL_CHANNEL)\ncall TriggerAddCondition(t,Condition(function SO3))' in script['YR1'], 'channel')
    ids = one(script['SO3'], r'if GetSpellAbilityId\(\)==(\d+) or GetSpellAbilityId\(\)==(\d+) then\ncall S13\(\)')
    require(tuple(map(rawcode, ids)) == ('A04P', 'A1AU') and spell['id'] == 'A04P', 'channel abilities')
    require(f'call RZ5({ids[0]},{ids[1]})' in script['P25'] and 'set P15=YRI[PI5]' in script['P05'], 'spell steal')
    require(all(str(int.from_bytes(b'Usyl', 'big')) not in script[k] for k in ['EF1', 'ED1']), 'normal Scepter mapping')
    start, end = script['S13'], script['SI3']
    require('local player p=GetOwningPlayer(SFI)' in start and 'local unit P8I=GetSpellTargetUnit()' in start, 'participants')
    require('if IsPlayerAlly(GetLocalPlayer(),p)==false and P0I(GetLocalPlayer())==false then\nset s=""' in start, 'audience')
    require('return C2 and(D60==p or D70==p)' in script['P0I'], 'observer')
    model = combat.resource(one(start, r'local string s="([^"]+)"').replace('\\\\', '\\'))
    require(model == r'effects\snipe target.mdx', 'original crosshair')
    require('call UnitShareVision(P8I,p,true)' in start and 'call UnitShareVision(P8I,p,false)' in end, 'vision')
    dummy, aura = map(rawcode, one(start, r'set I01=CreateUnit\(GetOwningPlayer\(P8I\),(\d+),0,0,0\)\ncall IA1\(I01,(\d+)\)'))
    buff = rawcode(one(end, r'call UnitRemoveAbility\(P8I,(\d+)\)'))
    require((dummy, aura, buff) == ('e01R', 'A0NI', 'B06H'), 'target aura')
    row = combat.tables['AbilityData'][aura]
    require(row['code'] == 'AOac' and row['BuffID1'] == buff and row['targs1'] == 'hero,player' and integer(row['Area1']) == 99999, 'aura filter')
    attachment = one(start, r'AddSpecialEffectTarget\(s,P8I,"(\w+)"\)')
    timeout = integer(one(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)'), 1000)
    require(attachment == 'overhead' and timeout == 4000 and 'TriggerRegisterUnitEvent(t,SFI,EVENT_UNIT_SPELL_ENDCAST)' in start, 'end cast')
    require('TriggerAddCondition(t,Condition(function SI3))' in start and 'call DestroyEffect(FX)' in end and 'call RemoveUnit(I01)' in end, 'cleanup')
    variant = combat.ability('A1AU')
    attach_flight(combat, spell, timeout)
    attach_flight(combat, variant, timeout)
    spell.update({'scriptFunctions': functions, 'variants': [variant], 'aimEffect': model,
                  'assassinate': {'timeoutMs': timeout, 'attachment': attachment, 'dummy': dummy, 'aura': aura, 'targetBuff': buff}})
    spell['effects'].append(model)
