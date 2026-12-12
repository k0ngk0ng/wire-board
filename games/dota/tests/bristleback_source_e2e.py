import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/bristleback'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from bristleback_data import build_bristleback
    combat = CombatData(AssetStore(ROOT))
    data = build_bristleback(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'bristleback', 'id': 'H008', 'abilities': ['A0FW', 'A0GP', 'A0M3', 'A0FV'], 'tavern': 'n01P', 'button': [3, 0]}
    assert data['registrationOrder'] == ['WU1', 'X01', 'XI1', 'X11']
    assert data['nativeContracts']['directionalDamage']['script'] == ['OT3','OQ3','OP3','OR3','UDI']
    hero = data['hero']
    assert hero['model'] == r'units\creeps\razormane\razormane.mdx' and hero['properNames'] == ['Rigwarl']
    assert [hero['moveSpeed'], hero['baseAttackTimeMs'], hero['baseAttackPointMs']] == [295, 1700, 300]
    goo, spray, back, war = [data['abilities'][id] for id in hero['abilities']]
    assert [row['nativeFields']['code'] for row in [goo, spray, back, war]] == ['ANcl', 'AEfk', 'AEev', 'AEev']
    assert all((r['castRange'], r['mana'], r['cooldownMs']) == (600, 30, 1500) for r in goo['levels'])
    assert goo['acid']['id'] == 'A0FZ' and goo['acid']['buff']['id'] == 'B02U'
    assert [r['moveSlowBasisPoints'] for r in goo['acid']['levels']] == [2300, 2600, 2900, 3200, 2600, 3200, 3800, 4400, 2900, 3800, 4700, 5600, 3200, 4400, 5600, 6800]
    assert [r['armorHundredths'] for r in goo['acid']['levels']] == [-100,-200,-300,-400,-100,-200,-300,-400,-200,-400,-600,-800,-200,-400,-600,-800]
    assert [r['rank'] for r in goo['acid']['levels'] if not r['armorFieldPresent']] == [8, 10, 14]
    assert goo['acid']['projectile']['speed'] == 1000 and goo['acid']['buff']['attachment'] == 'chest'
    assert all((r['durationMs'], r['unitDurationMs']) == (5000, 10000) for r in goo['acid']['levels'])
    assert 'GetOwningPlayer(GetSpellTargetUnit()),Condition(function OY3)' in combat.function('OL3')
    report['cases'].append('H008 ranked quartet, Rigwarl, target-player Goo proxy, sixteen native slow ranks and explicit armor provenance')
    assert spray['radius'] == 650 and spray['durationMs'] == 14000 and spray['cap'] == 400
    assert [r['baseDamage'] for r in spray['levels']] == [20,40,60,80]
    assert spray['stackBase'] == 28 and spray['stackPerProxyRank'] == 2
    assert 'GetUnitAbilityLevel(XO,1093683024)' in combat.function('OE3')
    assert spray['excludedMarker'] == 'A04R' and 'A0GP' not in data['summonedUnits']['e00E']['nativeAbilityIds']
    assert all(r['aoe'] == 700 and r['mana'] == 35 and r['cooldownMs'] == 3000 for r in spray['levels'])
    assert back['angles'] == [70,110] and back['triggerDamage'] == 250 and back['doom'] == 'BNdo'
    assert [r['rearBasisPoints'] for r in back['levels']] == [1600,2400,3200,4000]
    assert [r['sideBasisPoints'] for r in back['levels']] == [800,1200,1600,2000]
    assert 'if E01+PAI>250 then' in combat.function('OP3') and 'UDI(Z4O,OU3)' in combat.function('OQ3')
    assert combat.function('OQ3').index('call OP3') < combat.function('OQ3').index('call SetUnitState')
    assert 'IssueImmediateOrder(I01,"fanofknives")' in combat.function('OR3')
    report['cases'].append('OV3/E3 650/700 split, distinct e00E damage source, physical profile, OT3/OQ3/OP3 order and strict thresholds')
    assert war['durationMs'] == 14000 and [r['cap'] for r in war['levels']] == [5,6,7]
    assert [r['damagePerStack'] for r in war['levels']] == [20,25,30]
    assert war['aura']['id'] == 'A0EF' and war['aura']['buff']['id'] == 'B04M'
    assert [r['moveBasisPoints'] for r in war['aura']['levels']] == [0,300,600,900,1200,1500,400,800,1200,1600,2000,2400,500,1000,1500,2000,2500,3000,3500]
    assert len(war['damageGroup']['bits']) == 9 and war['damageGroup']['mask'] == 511
    assert data['summonedUnits']['e00E']['globalEntryProfile']['actions'][-1]['durationMs'] == 20000
    assert 'A0P4' in data['summonedUnits']['e02E']['nativeAbilityIds']
    assert set(data['summonedUnits']) == {'e00X', 'e00E', 'e02E'}
    assert all(hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == digest for name, digest in data['sourceFunctions'].items())
    assert all(combat.read(path) for path in data['resources'])
    assert all(not event['missingFiles'] for event in data['modelSoundEvents'].values())
    assert sorted(data['explicitSounds']) == ['bristlebackAttack', 'bristlebackReady']
    assert all(sound['paths'] == data['sounds'][name] for name, sound in data['explicitSounds'].items())
    assert sorted(data['sounds']) == ['bristlebackAttack', 'bristlebackMove', 'bristlebackReady', 'bristlebackSelect']
    assert all(len(data['sounds'][key]) == length for key, length in [('bristlebackAttack', 3), ('bristlebackMove', 3), ('bristlebackReady', 1), ('bristlebackSelect', 3)])
    assert all(path in data['resources'] for paths in data['modelDependencies'].values() for path in paths)
    native = (ROOT / '.local/dota/source/Game.dll').read_bytes()
    proof = data['nativeRankClamp']
    assert hashlib.sha256(native).hexdigest() == proof['sha256']
    assert native[proof['fileOffset']:proof['fileOffset'] + 15].hex() == '8b6c241483fd01577d05bd01000000'
    assert native[0x3d6a32:0x3d6a3c].hex() == 'baa87b946fb9b0713c6f'
    assert native[0x947ba8:0x947ba8 + 20].startswith(b'SetUnitAbilityLevel')
    assert proof['minimumRank'] == 1
    report['nativeRankClamp'] = proof
    report['cases'].append('1.26.0.6401 native function binding, signed request below 1 raised to 1 before dispatch')
    report['cases'].append('O13/O43/O83 aura ranks, G21 nine bits, original proxy life, dependency closure, command acknowledgements and authenticated archives')
    (OUT / 'data.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, ensure_ascii=False, indent=2) + '\n')
    report.update({'passed': True, 'resources': len(data['resources']), 'sources': data['sourceFunctions'], 'pendingNativeChecks': data['pendingNativeChecks']})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'resources': report['resources']}))
