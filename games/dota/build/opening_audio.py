import io
import re
import struct
import wave

from economy_data import integer
from extract import slk


def find(body, pattern):
    found = re.search(pattern, body)
    if not found:
        raise ValueError('Original opening sound declaration changed ' + pattern)
    return found


def build_opening_audio(combat):
    startup = 'SPO GL1 CBO FL1 BW1 S0I O02 BK1 SSO SVO SWO SXO SZO GK1 C9O CAO N1I RTI T3I NUI SHO IC1 SGO GV1 C8O AX1 IA1'.split()
    names = ['main', 'VU2', 'IU2', 'ModeCM_SpawnSound', *startup]
    bodies = {name: combat.function(name) for name in names}
    main, timer, tick = bodies['main'], bodies['VU2'], bodies['IU2']
    poll = integer(find(timer, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function IU2\)\)')[1], 1000)
    start = find(timer, r'TimerStart\((\w+),BL\+(\d+),false,null\)')
    hook = find(tick, r'elseif BQO<([\d.]+) and (\w+)==false then\nset \2=true\ncall PlaySoundBJ\((\w+)\)')
    threshold, latch, handle = integer(hook[1], 1000), hook[2], hook[3]
    find(combat.jass, rf'(?m)^boolean {latch}=false$')
    find(tick, rf'local real r=TimerGetRemaining\({start[1]}\)\nlocal real BQO=r')
    prior = [integer(s, 1000) for s in re.findall(r'(?m)^(?:if|elseif) r==([\d.]+) then', tick[:hook.start()])]
    if not poll or 1000 % poll or prior != [0, 7000] or combat.jass.count('ModeCM_SpawnSound') != 1:
        raise ValueError('Unexpected opening timer priority or extra sound trigger')
    lead = (threshold - 1) // poll * poll
    while lead > 0 and lead in prior:
        lead -= poll
    first = tick.split('if r==0 then', 1)[1].split('elseif r==7 then', 1)[0]
    wave_period = integer(find(first, r'TriggerRegisterTimerEventPeriodic\(ZG,([\d.]+)\)\ncall TriggerExecute\(ZG\)')[1], 1000)
    if 'call FL1("GameStart",1)' not in first or 'call StoreInteger(OS,"Data",FM1,U0I)' not in bodies['FL1'] or 'call TriggerAddAction(ZG,function SPO)' not in main:
        raise ValueError('Opening wave or GameStart registration changed')
    if any(re.search(r'\b(?:PlaySound\w*|StartSound|PlayMusic|PlayThematicMusic|PlayCinematic)\(', body) for body in [first, *(bodies[name] for name in startup)]):
        raise ValueError('Unexpected additional sound during the first wave')
    library = combat.read(r'Scripts\Blizzard.j').decode('latin1').replace('\r\n', '\n')
    play = find(library, r'(?m)^function PlaySoundBJ [\s\S]*?^endfunction')[0]
    if 'call StartSound(soundHandle)' not in play:
        raise ValueError('Unexpected PlaySoundBJ behavior')
    setup = find(main, rf'set {handle}=CreateSound\("([^"]+)",(true|false),(true|false),(true|false),(\d+),(\d+),"([^"]+)"\)\ncall SetSoundParamsFromLabel\({handle},"([^"]+)"\)\ncall SetSoundDuration\({handle},(\d+)\)\ncall SetSoundVolume\({handle},(\d+)\)')
    member, label = setup[1].replace('\\\\', '\\'), setup[8]
    duration, volume = int(setup[9]), int(setup[10])
    table = r'UI\SoundInfo\AmbienceSounds.slk'
    row = slk(combat.read(table))[label]
    if member.lower() != (row['DirectoryBase'].rstrip('\\') + '\\' + row['FileNames']).lower():
        raise ValueError('Opening sound label and file differ')
    if setup.groups()[1:4] != ('false', 'false', 'false') or setup[7] != row['EAXFlags'] or not 0 <= volume <= 127:
        raise ValueError('Unexpected opening horn playback flags')
    path = combat.resource(member)
    payload = combat.read(member)
    with wave.open(io.BytesIO(payload)) as clip:
        frames = clip.getnframes()
        if struct.unpack_from('<I', payload, 4)[0] + 8 != len(payload) or round(frames * 1000 / clip.getframerate()) != duration:
            raise ValueError('Opening sound duration or file size differs from the original')
    source = {
        'source': table, 'label': label, 'handle': handle, 'function': 'main/IU2', 'file': path, 'files': [path],
        'global': True, 'ownerOnly': False, 'looping': False, 'is3d': False, 'stopWhenOutOfRange': False,
        'fadeInMs': int(setup[5]), 'fadeOutMs': int(setup[6]), 'eax': setup[7],
        'channel': int(row['Channel']), 'pitch': float(row['Pitch']), 'durationMs': duration,
        'volume': volume, 'nativeFields': row,
    }
    return {
        'soundKey': 'openingHorn', 'soundPath': path, 'soundSource': source, 'global': True,
        'durationMs': duration, 'volume': volume, 'pollMs': poll, 'thresholdMs': threshold, 'leadMs': lead,
        'timer': start[1], 'timerStartExtraMs': integer(start[2], 1000), 'skipRemainingMs': prior, 'latch': latch,
        'wavePeriodMs': wave_period, 'firstWaveSoundKeys': [], 'sourceFunctions': names, 'nativeRuntimeObserved': False,
    }
