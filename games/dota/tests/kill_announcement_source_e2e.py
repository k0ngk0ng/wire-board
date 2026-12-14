import hashlib
import json
from pathlib import Path
import sys
from unittest.mock import patch

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/tp-62/announcer'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from kill_announcement_data import build_kill_announcements

combat = CombatData(AssetStore(root))
assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
sounds, sources = {}, {}
rules = build_kill_announcements(combat, sounds, sources)
assert rules == {'firstBloodText': {'verb': 'just drew', 'phrase': 'first blood!', 'gold': 'gold!', 'shared': 'gold is split',
                                    'color': '#ff0303', 'durationMs': 10000},
                 'firstBloodGold': 150, 'multiKillWindowMs': 18000, 'delayMs': 1500,
                 'streak': ['killingSpree', 'dominating', 'megaKill', 'unstoppable', 'wickedSick', 'monsterKill', 'godLike', 'holyShit'],
                 'multiple': ['doubleKill', 'tripleKill', 'ultraKill', 'rampage'], 'teamThreshold': 5}
expected = dict(zip(['firstBlood', *rules['multiple'], *rules['streak'], 'ownage'],
                    'firstblood double_kill triple_kill ultrakill rampage killing_spree dominating megakill unstoppable whickedsick monsterkill godlike holyshit ownage'.split()))
assert set(sounds) == set(sources) == set(expected)
clips = {}
for key, name in expected.items():
    member = 'sounds' + chr(92) + name + '.mp3'
    assert sounds[key] == [member] and member in combat.resources
    raw = combat.read(member)
    source = sources[key]
    assert source['global'] and not source['is3d'] and not source['looping']
    assert source['volume'] == 127 and source['channel'] == 0 and source['pitch'] == 1
    assert source['file'] == member and 1000 < source['durationMs'] < 5000
    assert raw[:2] in [b'\xff\xf3', b'\xff\xfb']
    clips[key] = {**combat.members[member], **source}
    assert clips[key]['archive'] == 'DotA v6.83d.w3x'
if '--registered' in sys.argv:
    packed = json.loads((base / 'assets/combat.json').read_bytes())
    manifest = json.loads((base / 'assets/manifest.json').read_bytes())['assets']
    assert packed['rules']['killAnnouncements'] == rules
    for key, (member,) in sounds.items():
        assert packed['sounds'][key] == [member] and packed['source']['sounds'][key] == sources[key]
        assert hashlib.sha256((base / 'assets' / manifest[member]['file']).read_bytes()).hexdigest() == clips[key]['sha256']
rejected = []
for fn, before, after in [
    ('main', 'firstblood.mp3', 'other.mp3'), ('main', 'triple_kill.mp3",false,false', 'triple_kill.mp3",false,true'),
    ('BIO', 'call S0I(t)', ''), ('BIO', 'P2,10,N7I', 'P2,5,N7I'), ('QTI', 'DisplayTimedTextToPlayer', 'BJDebugMsg'), ('BIO', 'AB1,150,', 'AB1,151,'), ('B1O', 'GetKillingUnit())>0', 'GetKillingUnit())>1'),
    ('OPO', 'false,18)', 'false,19)'), ('OPO', 'OP1(RC)', 'OP1(HC)'), ('OPO', 'I0[1]>4', 'I0[1]>3'),
    ('IPO', 'OP1(HC)', 'OP1(AE)'), ('IUO', '1.5,false', '1.4,false'), ('ISO', 'OQ1(JD,p)', 'OP1(JD)'),
    ('IRO', '1.5,false', '1.6,false'), ('OP1', 'StartSound(I11)', 'StopSound(I11)'), ('OQ1', 'GetLocalPlayer()==PVI', 'true')
]:
    body = combat.function(fn)
    assert before in body, (fn, before)
    with patch.object(combat, 'jass', combat.jass.replace(body, body.replace(before, after))):
        try:
            build_kill_announcements(combat, {}, {})
        except ValueError:
            rejected.append([fn, before])
        else:
            raise AssertionError((fn, before))
report = {'passed': True, 'registered': '--registered' in sys.argv, 'map': combat.store.archives[0].sha256,
          'rules': rules, 'clips': clips, 'evidence': combat.store.archives[0].evidence, 'rejected': rejected,
          'functions': combat.functions, 'nativeRuntimeObserved': False}
(out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'clips': len(clips), 'bytes': sum(row['bytes'] for row in clips.values()), 'rejected': len(rejected)}))
