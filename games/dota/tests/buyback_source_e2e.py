from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
OUT = BASE / 'validation/buyback'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from extract import model_dependencies


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


class BuybackArchive(Archive):
    def read_range(self, offset, length):
        key = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = BASE / 'cache/mpq'
        body = cache / (key + '.bin')
        record = cache / (key + '.json')
        if body.is_file() and record.is_file():
            data = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(data) == length and digest(data) == metadata['sha256']:
                self.evidence[key] = metadata['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class BuybackStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        paths = [BASE / 'provided/DotA v6.83d.w3x', *(BASE / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [BuybackArchive(path, OUT) for path in paths]
        self.sources = {}


def localized(archive, category, unit_id):
    data = archive.read('Units\\' + category + 'UnitStrings.txt').decode('utf-8')
    body = data.split('[' + unit_id + ']', 1)[1].split('\n[', 1)[0]
    return dict(line.split('=', 1) for line in body.splitlines() if '=' in line)


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = BuybackStore()
    combat = CombatData(store)
    cn = BuybackArchive(BASE / 'provided/DotA v6.83d CN.w3x', OUT)
    report['map'] = store.archives[0].sha256
    report['chineseMap'] = cn.sha256
    report['jass'] = digest(combat.read(r'scripts\war3map.j'))
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['chineseMap'] == 'c06547206849f7931ad61509e21b76d22d63ae38d05fe7f35dab48c3dff56ddf'
    assert report['jass'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['chinese'] = {unit_id: localized(cn, category, unit_id) for category, unit_id in [('Human', 'h09G'), ('Human', 'h0D4'), ('Neutral', 'ncop'), ('Campaign', 'n0N4'), ('Campaign', 'n0FO')]}
    assert report['chinese']['h09G']['Tip'] == '复活英雄[|cffffcc00R|r]'
    assert report['chinese']['h0D4']['Ubertip'] == '买活选项正处于冷却时间内'
    assert report['chinese']['ncop']['Name'] == '能量环'
    report['checks'].append('original English 6.83d map and JASS identity, Chinese map command strings')
    for name, token in [('D7O', 'GetOwningPlayer(GetSoldUnit())==GetOwningPlayer(GetSellingUnit())'), ('GN1', 'TriggerRegisterTimerEvent(t,360,false)'), ('GV1', '(R2I(GW1)/60)-(1/2)'), ('HD1', 'set D30[1]=CT0'), ('ZO1', 'set D30[GetPlayerId(CO[5])]=D20'), ('BQ2', 'call GK1(GetOwningPlayer(GetTriggerUnit()))'), ('IU2', 'TriggerRegisterTimerEvent(HS,30,true)'), ('WD1', 'TimerGetRemaining(F0[GetPlayerId(T4I)])*0.25'), ('OPO', 'set ABO=ABO+YS[GetPlayerId(I6O)]'), ('UB1', 'if JS[id]<(TimerGetElapsed(M))then'), ('UD1', 'if UC1<EL0[id]then'), ('U91', 'set EK0[id]=GetPlayerState(Player(id),PLAYER_STATE_RESOURCE_GOLD)')]:
        assert token in combat.function(name), name
    from buyback_data import build_buyback
    data = build_buyback(combat)
    assert len(data['sellers']) == 10
    for index, seller in enumerate(data['sellers']):
        team, member = divmod(index, 5)
        assert seller['id'] == 'ncop' and seller['name'] == 'Circle of Power'
        assert seller['team'] == team and seller['seat'] == team * 6 + 1 + member
        assert seller['icon'] == r'replaceabletextures\commandbuttons\btncop.blp'
        assert seller['model'] == r'buildings\other\circleofpower\circleofpower.mdx'
        assert seller['modelScale'] == 1 and seller['selectionScale'] == 3.5 and seller['hideOnMinimap']
        assert seller['ownerAlpha'] == 255 and seller['otherAlpha'] == 25 and seller['facing'] == 270
        assert (seller['x'], seller['y']) == ((7040, 6272 - member * 128) if team else (-7424, -6976 + member * 128))
    assert data['respawnCenters'] == [[-6864, -6784], [6400, 6096]]
    report['checks'].append('ten private ncop circles, source map coordinates, facing, vertex alpha and WD1 spawn rectangles')
    assert len(data['tiers']) == 60 and len({entry['unitId'] for entry in data['tiers']}) == 60
    assert [data['tiers'][i]['unitId'] for i in (0, 1, 2, 59)] == ['h09G', 'h09T', 'h09F', 'h0AW']
    for i, entry in enumerate(data['tiers']):
        price = 50 * (i + 1)
        assert entry['cost'] == price and entry['name'] == 'Revive Hero (' + str(price) + ')'
        assert int(combat.tables['UnitBalance'][entry['unitId']]['goldcost']) == price
    assert data['pricing'] == {'base': 100, 'levelSquaredTenths': 15, 'minuteSeconds': 60, 'perMinute': 15, 'divisor': 50, 'first': 0, 'last': 59, 'minuteOffset': 0}
    assert data['stockRefreshMs'] == 30000 and data['cooldownMs'] == 360000
    assert data['hotkey'] == 'R' and data['button'] == [0, 0]
    assert data['icon'] == r'replaceabletextures\commandbuttons\btnlesserrejuvscroll.blp'
    assert data['disabledIcon'] == r'replaceabletextures\commandbuttonsdisabled\disbtnlesserrejuvscroll.blp'
    assert data['tip'] == '|cffffcc00R|revive Hero' and data['ubertip'] == 'Click to revive your hero immediately.'
    locked = data['cooldownUnit']
    assert locked['unitId'] == 'h0D4' and locked['name'] == 'Revive Hero - Cooldown'
    assert locked['tip'] == 'Revive Cooldown' and locked['ubertip'] == 'Buyback is in cooldown'
    assert data['messages']['revived'] == '$hero has revived (buy back)'
    assert data['messages']['blocked'] == "Cannot buy back due to Reaper's Scythe"
    assert data['messages']['owner'] == 'Your hero has respawned'
    assert data['announcementMs'] == 15000 and data['ownerMessageMs'] == 1000
    report['checks'].append('all 60 unit and price pairs, R hotkey, original button and cooldown slot, native text')
    assert data['aegisFlag'] == 4304 and data['scytheFlag'] == 4418
    assert data['nextDeathBasisPoints'] == 2500 and data['goldPollMs'] == 100 and data['reliablePollMs'] == 500
    assert data['sightPollMs'] == 100 and data['vision']['default'] == 'o01P'
    assert data['vision']['byUnit'] == {'Udre': 'o01N', 'Emoo': 'o01O', 'H00I': 'o01O', 'H071': 'o01O', 'E005': 'o01O'}
    assert data['vision']['dummies'] == {'o01N': [1200, 1800], 'o01O': [1800, 1800], 'o01P': [1800, 800]}
    assert set(data['sourceFunctions']) <= set(combat.functions)
    assert not data['nativeRuntimeObserved']
    report['checks'].append('Aegis and Scythe exclusions, next-death penalty, UB1 UD1 timers and GH1 dummy vision')
    circle = data['sellers'][0]
    assert data['soundPath'] == r'abilities\spells\human\revivehuman\revivehuman.wav'
    assert data['soundKey'] == 'buybackRevive'
    audio = data['soundSource']
    assert audio['file'] == data['soundPath'] and audio['channel'] == 8 and audio['durationMs'] == 3196
    assert audio['ownerOnly'] and not audio['is3d'] and audio['label'] == 'ReviveHuman'
    assert data['silentUnits'] == ['H00J', 'H00I']
    assert {'A0AZ', 'A0FY', 'A1DK', 'A1DO', 'A179', 'B067', 'B08L', 'A2WL'} <= set(data['reviveCleanup'])
    assert 'A237' not in data['reviveCleanup']
    resources = {data['icon'], data['disabledIcon'], circle['icon'], circle['model'], data['soundPath']}
    assert resources <= combat.resources
    resources.update(combat.resource(path) for path in model_dependencies(combat.read(circle['model'])))
    report['resources'] = {path: digest(combat.read(path)) for path in sorted(resources)}
    assert len(resources) == 8
    report['checks'].append('VS1 cleanup, original KE channel and eight resources including disabled icon, circle MDX and materials')
    native = combat.tables['UnitBalance']['h09G']
    old = native['goldcost']
    native['goldcost'] = '1'
    try:
        build_buyback(combat)
        raise AssertionError('Mismatched source price was accepted')
    except ValueError:
        pass
    finally:
        native['goldcost'] = old
    report['checks'].append('reject inconsistent unit price and JASS WS mapping')
    report['functions'] = combat.functions
    write('data.json', data)
    write('sources.json', {'members': combat.members, 'evidence': {archive.path.name: archive.evidence for archive in [*store.archives, cn]}})
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'checks': report['checks']}))
