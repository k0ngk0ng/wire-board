import hashlib
import json
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive

base = root / '.local/dota'
out = base / 'validation/feedback-64/ai'
out.mkdir(parents=True, exist_ok=True)
archive = Archive(base / 'provided/DotA v6.83dAI PMV 1.42 EN.w3x', root)
assert archive.sha256 == '55d87bfddc8814ad52373a52a24a3edaead4dbf10a2d67f06be664df10cb5c45'
raw = archive.read(r'scripts\war3map.j')
digest = hashlib.sha256(raw).hexdigest()
assert digest == 'abf6f8f38f7a2785687da9715b1657a10cd789f286014fa6a76118b0a4eca86c'
bodies = dict(re.findall(r'(?ms)^function (\w+) takes (.*?)^endfunction', raw.decode('latin1').replace('\r', '\n')))
checks = {
    'A87': ['300+(GetHeroLevel(it)*25)', 'GetUnitLifePercent(it)<35.', 'GetUnitManaPercent(it)<8.'],
    'AF7': ['300+(GetHeroLevel(it)*30)', 'GetUnitLifePercent(it)<40.', '10.*GetHeroLevel(IB)'],
    'E8G': ['GetAttacker()', 'GetUnitLifePercent(E9G)>10.', '400+(GetHeroLevel(m5)*30)', '851986', 'TriggerSleepAction(1.)'],
    'DSG': ['AO7(1250.,m5', 'UP<3', 'UP<2', 'GetUnitLifePercent(m5)>30.', 'IsUnitVisible'],
    'GZG': ['B02Z'],
    'D8G': ['1800.']
}
for name, snippets in checks.items():
    for fragment in snippets:
        assert fragment in bodies[name], (name, fragment)
report = {'passed': True, 'map': archive.sha256, 'script': digest, 'source': archive.path.name,
          'evidence': archive.evidence, 'functions': {name: len(parts) for name, parts in checks.items()},
          'nativeRuntimeObserved': False, 'usedFor': 'decision criteria only'}
(out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report['functions']))
