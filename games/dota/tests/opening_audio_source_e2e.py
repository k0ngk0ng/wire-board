import hashlib
import io
import json
from pathlib import Path
import re
import struct
import sys
import wave

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
OUT = BASE / 'validation/opening-audio'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from extract import slk


def digest(body):
    return hashlib.sha256(body).hexdigest()


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


class ScopedArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        cache = BASE / 'cache/mpq'
        body, record = cache / (key + '.bin'), cache / (key + '.json')
        if body.is_file() and record.is_file():
            data, meta = body.read_bytes(), json.loads(record.read_bytes())
            if len(data) == length and digest(data) == meta['sha256']:
                self.evidence[key] = meta['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class ScopedStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        names = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
        self.archives = [ScopedArchive(file, OUT) for file in [BASE / 'provided/DotA v6.83d.w3x', *(BASE / 'source' / name for name in names)]]
        self.sources = {}


def walk_calls(bodies, roots):
    todo = list(roots)
    graph = {}
    for name in todo:
        if name in graph:
            continue
        body = bodies[name]
        calls = set(re.findall(r'\b(\w+)\(', body))
        for line in body.splitlines():
            if 'ForGroup(' in line or 'EnumItemsInRect(' in line:
                calls.update(re.findall(r'function (\w+)', line))
        calls.update(re.findall(r'ExecuteFunc\("(\w+)"\)', body))
        graph[name] = sorted(calls.intersection(bodies))
        todo.extend(graph[name])
        assert not re.search(r'\b(?:PlaySound\w*|StartSound|PlayMusic|PlayThematicMusic|PlayCinematic)\(', body), name
    return graph


report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    store = ScopedStore()
    c = CombatData(store)
    script = c.read(r'scripts\war3map.j')
    report['mapSha256'] = store.archives[0].sha256
    report['scriptSha256'] = digest(script)
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert script == (BASE / 'cache/war3map.j').read_bytes()
    bodies = {m[1]: m[0] for m in re.finditer(r'(?m)^(?:constant )?function (\w+) [\s\S]*?^endfunction$', c.jass)}
    library = c.read(r'Scripts\Blizzard.j').decode('latin1').replace('\r\n', '\n')
    native = {m[1]: m[0] for m in re.finditer(r'(?m)^function (\w+) [\s\S]*?^endfunction', library)}
    assert 'call StartSound(soundHandle)' in native['PlaySoundBJ'] and 'soundHandle != null' in native['PlaySoundBJ']
    assert 'set bj_lastPlayedSound = soundHandle' in native['PlaySoundBJ']
    assert [name for name, body in bodies.items() if 'PlaySoundBJ(OE)' in body] == ['IU2', 'ModeCM_SpawnSound']
    assert c.jass.count('ModeCM_SpawnSound') == 1
    assert 'call FL1("GameStart",1)' in bodies['IU2']
    assert 'call StoreInteger(OS,"Data",FM1,U0I)' in bodies['FL1']
    assert 'call TriggerAddAction(ZG,function SPO)' in bodies['main']
    assert 'call TriggerAddCondition(t,Condition(function CBO))\nset J20=t' in bodies['main']
    assert 'call TriggerAddCondition(HS,Condition(function GL1))' in bodies['main']
    first = bodies['IU2'].split('if r==0 then\n')[1].split('elseif r==7 then')[0]
    assert re.findall(r'TriggerExecute\((\w+)\)', first) == ['ZG']
    assert re.findall(r'TriggerEvaluate\((\w+)\)', first) == ['J20', 'HS']
    assert re.findall(r'ExecuteFunc\("(\w+)"\)', first) == ['O02']
    assert 'Sound' not in first
    graph = walk_calls(bodies, ['SPO', 'GL1', 'CBO', 'FL1', 'BW1', 'S0I', 'O02'])
    assert {'SGO', 'SHO', 'AX1', 'IA1', 'C9O', 'C8O', 'GK1', 'RTI', 'T3I'} <= set(graph)
    for name in ['CreateNUnitsAtLoc', 'CreateUnitAtLocSaveLast', 'DetectGameStarted', 'MarkGameStarted']:
        assert 'Sound' not in native[name]
    for key in ['A2V0', 'A2V1', 'B0H1', 'B0H2']:
        assert not any('sound' in field.lower() and value for field, value in c.ability_func[key].items())
    report['firstWaveCalls'] = graph
    report['cases'].append('Verified English source and cached JASS, native PlaySoundBJ, no direct second cue in GameStart, ZG, J20, HS or O02')
    table = r'UI\SoundInfo\AmbienceSounds.slk'
    label = 'HornOfCenariusSound'
    record = slk(c.read(table))[label]
    assert record['Volume'] == '127' and record['Channel'] == '10' and record['Pitch'] == '1'
    assert record['Flags'] == 'CHANNELFULLPREEMPT,NODUPLICATES'
    member = r'Sound\Ambient\DoodadEffects\TheHornOfCenarius.wav'
    assert record['DirectoryBase'] + record['FileNames'] == member
    assert [a.path.name for a in store.archives if a.contains(member)] == ['war3.mpq']
    payload = c.read(member)
    assert digest(payload) == '9341c9300ef57fcab6bc945a7bc5fb5b0018dc91c4be72bfcd7e60096f5a834d'
    assert len(payload) == struct.unpack_from('<I', payload, 4)[0] + 8 == 1069096
    with wave.open(io.BytesIO(payload)) as channel:
        assert channel.getcomptype() == 'NONE'
        count, hz, channels, width = channel.getnframes(), channel.getframerate(), channel.getnchannels(), channel.getsampwidth()
        assert (count, hz, channels, width) == (267263, 22050, 2, 2)
        pcm = channel.readframes(count)
        assert len(pcm) == count * channels * width
        assert digest(pcm) == 'b70f4b24f47a44a16c3a1fa5ab4a3541892e60831ca732e7b0e3f9c0cbf34d44'
    report['wave'] = {'member': member, 'sha256': digest(payload), 'bytes': len(payload), 'pcmSha256': digest(pcm), 'sampleRate': hz, 'channels': channels, 'bitsPerSample': width * 8, 'sampleFrames': count, 'durationMs': count * 1000 / hz}
    report['cases'].append('Matched war3.mpq, AmbienceSounds label, WAV length, stereo format, frame count and lossless PCM digest')
    from opening_audio import build_opening_audio
    before = set(c.resources)
    audio = build_opening_audio(c)
    assert c.resources - before == {member.lower()}
    assert audio['soundKey'] == 'openingHorn' and audio['soundPath'] == member.lower()
    assert audio['pollMs'] == 250 and audio['thresholdMs'] == 12000 and audio['leadMs'] == 11750
    assert audio['timerStartExtraMs'] == 1000 and audio['skipRemainingMs'] == [0, 7000]
    assert audio['latch'] == 'DL' and audio['timer'] == 'OL' and audio['wavePeriodMs'] == 30000
    assert audio['firstWaveSoundKeys'] == [] and audio['global'] is True
    assert set(graph) <= set(audio['sourceFunctions'])
    assert 'VU2' in audio['sourceFunctions'] and 'IU2' in audio['sourceFunctions']
    starts = sorted({int(n) for n in re.findall(r'(?m)^(?:set|integer) BL=(\d+)$', c.jass)})
    assert starts == [90, 120, 150, 180]
    triggers = {}
    for seconds in starts:
        length = seconds * 1000 + audio['timerStartExtraMs']
        polls = range(length - audio['pollMs'], -1, -audio['pollMs'])
        entered = [v for v in polls if v < audio['thresholdMs'] and v not in audio['skipRemainingMs']]
        assert entered[0] == audio['leadMs']
        assert 12000 not in entered and 7000 not in entered and 0 not in entered
        triggers[seconds] = {'lengthMs': length, 'triggerAfterMs': length - entered[0], 'remainingMs': entered[0]}
    report['countdowns'] = triggers
    report['cases'].append('Verified strict countdown threshold, prior branches, latch and all four source timer lengths')
    source = audio['soundSource']
    assert source['source'] == table and source['label'] == label and source['handle'] == 'OE'
    assert source['file'] == audio['soundPath'] and source['nativeFields'] == record
    assert source['volume'] == audio['volume'] == 115
    assert source['channel'] == 10 and source['pitch'] == 1 and source['global'] is True
    assert source['durationMs'] == audio['durationMs'] == round(report['wave']['durationMs']) == 12121
    assert not source['looping'] and not source['is3d'] and not source['stopWhenOutOfRange'] and not source['ownerOnly']
    assert source['fadeInMs'] == source['fadeOutMs'] == 10 and source['eax'] == 'DefaultEAXON'
    assert 'definition' not in source and 'labelFields' not in source
    assert json.loads(json.dumps(audio)) == audio
    assert build_opening_audio(c) == audio and c.resources - before == {member.lower()}
    report['cases'].append('One global non-looping file, script overrides volume and repeat extraction is stable')
    report['members'] = {key: c.members[key] for key in [r'scripts\war3map.j', r'Scripts\Blizzard.j', table, member]}
    report['sourceFunctions'] = {name: c.functions[name] for name in audio['sourceFunctions']}
    report['evidence'] = {name: key for a in store.archives for name, key in a.evidence.items() if len(name.split('-')) == 3 and name.endswith('-124023822-329352')}
    assert report['evidence']
    write('data.json', audio)
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'wave': report['wave']}))
