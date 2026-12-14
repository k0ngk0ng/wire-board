import re

from economy_data import clean, integer, rawcode


def build_kill_announcements(combat, sounds, sources):
    bodies = {name: combat.function(name) for name in 'main B1O BIO QRI QTI OPO OP1 OQ1 IUO IPO IRO ISO'.split()}

    def require(name, pattern):
        found = re.search(pattern, bodies[name])
        if not found:
            raise ValueError('Unexpected kill announcement in ' + name + ' ' + pattern)
        return found

    require('B1O', r'GetOwningPlayer\(GetKillingUnit\(\)\)!=DO and GetKillingUnit\(\)!=null')
    require('B1O', r'IsPlayerEnemy\(GetOwningPlayer\(GetTriggerUnit\(\)\),GetOwningPlayer\(GetKillingUnit\(\)\)\)==true')
    require('B1O', r'if UN1\(GetTriggerUnit\(\),GetKillingUnit\(\)\)>0 then\ncall BIO\(\)\nendif\nelse\ncall BIO\(\)')
    award = int(require('BIO', r'call UT1\(GetTriggerUnit\(\),GetKillingUnit\(\),(\d+)\)')[1])
    require('BIO', rf'call AA1\(AB1,{award},K1\[GetPlayerId\(AB1\)\]\)')
    duration = integer(require('BIO', r'call QRI\(P2,(10),N7I\)')[1], 1000)
    require('QRI', r'call ForForce\(N0I,function QTI\)')
    require('QTI', r'call DisplayTimedTextToPlayer\(GetEnumPlayer\(\),0,U2,MJ,LJ\)')
    words = require('BIO', r'GetObjectName\((\d+)\)\+" \|c00([0-9a-f]{6})"\+GetObjectName\((\d+)\)\+GetObjectName\((\d+)\)\+"\|r "')
    split = require('BIO', rf'if ACO>1 then\nset N7I=N7I\+"\(\+{award} "\+GetObjectName\((\d+)\).*?\nelse\nset N7I=N7I\+"\(\+{award} "\+GetObjectName\((\d+)\)')

    def text(code):
        return clean(combat.strings[rawcode(code)]['Name'])

    message = {'verb': text(words[1]), 'phrase': text(words[3]) + text(words[4]), 'color': '#' + words[2],
               'shared': text(split[1]), 'gold': text(split[2]), 'durationMs': duration}
    first = require('BIO', r'call OP1\((\w+)\)\ncall S0I\(t\)')[1]
    require('OP1', r'HM\[GetPlayerId\(GetLocalPlayer\(\)\)\]==false then\ncall StartSound\(I11\)')
    require('OQ1', r'GetLocalPlayer\(\)==PVI and HM\[GetPlayerId\(PVI\)\]==false then\ncall StartSound\(I11\)')
    window = integer(require('OPO', r'StartTimerBJ\(E0\[GetPlayerId\(AB1\)\],false,([\d.]+)\)')[1], 1000)
    delay = integer(require('IUO', r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000)
    team_delay = integer(require('IRO', r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000)
    for team in [0, 1]:
        require('OPO', rf'if I0\[{team + 1}\]>4 then\ncall IRO\({team}\)')
    team_handle = require('ISO', r'call OQ1\((\w+),p\)')[1]
    if [award, window, delay, team_delay] != [150, 18000, 1500, 1500]:
        raise ValueError('Unexpected original award or kill timer')
    multiple = re.findall(r'if IQO==(\d+) then\ncall OP1\((\w+)\)', bodies['IPO'])
    streak = re.findall(r'(?:if x==(\d+) then|else)\ncall OP1\((\w+)\)', bodies['OPO'])
    if [v[0] for v in multiple] != list('1234') or [v[0] for v in streak] != [*list('3456789'), '']:
        raise ValueError('Unexpected kill announcement order')
    for index, gate in enumerate(['==2', '==3', '==4', '>4'], 1):
        require('OPO', rf'if Q\[GetPlayerId\(AB1\)\]{gate} then\n[^\n]+\ncall IUO\([^\n]+,{index}\)')
    handles = [first, *(v[1] for v in multiple), *(v[1] for v in streak), team_handle]
    names = 'firstBlood doubleKill tripleKill ultraKill rampage killingSpree dominating megaKill unstoppable wickedSick monsterKill godLike holyShit ownage'.split()
    for key, handle in zip(names, handles, strict=True):
        row = require('main', rf'set {handle}=CreateSound\("([^"]+)",false,false,false,10,10,"([^"]*)"\)\ncall SetSoundDuration\({handle},(\d+)\)\ncall SetSoundChannel\({handle},0\)\ncall SetSoundVolume\({handle},127\)\ncall SetSoundPitch\({handle},1.0\)')
        path = combat.resource(row[1].replace('\\\\', '\\'))
        if path != 'sounds\\' + {'wickedSick': 'whickedsick', 'killingSpree': 'killing_spree', 'doubleKill': 'double_kill', 'tripleKill': 'triple_kill'}.get(key, key.lower()) + '.mp3':
            raise ValueError('Unexpected kill sound ' + key)
        combat.read(path)
        sounds[key] = [path]
        sources[key] = {'source': r'scripts\war3map.j', 'handle': handle, 'file': path, 'files': [path],
                        'durationMs': int(row[3]), 'volume': 127, 'channel': 0, 'pitch': 1, 'global': True,
                        'looping': False, 'is3d': False, 'stopWhenOutOfRange': False, 'eax': row[2]}
    return {'firstBloodGold': award, 'firstBloodText': message, 'multiKillWindowMs': window, 'delayMs': delay,
            'streak': names[5:13], 'multiple': names[1:5], 'teamThreshold': 5}
