import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/chaos-knight'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from chaos_knight_data import build_chaos_knight

    combat = CombatData(AssetStore(root))
    kit = build_chaos_knight(combat)
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    report['mapSha256'] = source.sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec == {'id': 'U00A', 'key': 'chaosKnight', 'abilities': ['A055', 'A0RW', 'A03N', 'A03O'], 'tavern': 'n0GK', 'button': [1, 0]}
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Chaos Knight' and hero['properName'] == 'Nessaj'
    assert hero['model'] == r'units\demon\chaoswarlord\chaoswarlord.mdx' and hero['portrait'].endswith('chaoswarlord_portrait.mdx')
    assert hero['castPointMs'] == 400 and hero['baseAttackPointMs'] == 500
    assert hero['baseAttackTimeMs'] == 1700 and hero['range'] == 128 and hero['moveSpeed'] == 325
    assert [hero['attackMin'], hero['attackMax']] == [49, 79]
    assert hero['attributesLevel1'] == {'STR': 20, 'AGI': 14, 'INT': 16}
    assert hero['attributeGainHundredths'] == {'STR': 290, 'AGI': 210, 'INT': 120}
    report['cases'].append('U00A, n0GK[1,0], four skills, original ChaosWarlord model and stats')
    bolt, rift, critical, phantasm = [kit['abilities'][key] for key in spec['abilities']]
    assert all(rank['castRange'] == 500 and rank['mana'] == 140 and rank['cooldownMs'] == 10000 for rank in bolt['levels'])
    assert [rank['bands'] for rank in bolt['levels']] == [
        [[1, 100, 200], [2, 1, 100]],
        [[1, 170, 225], [2, 110, 170], [3, 50, 110]],
        [[1, 195, 250], [2, 155, 195], [3, 115, 155], [4, 75, 115]],
        [[2, 225, 275], [3, 175, 225], [4, 100, 175]],
    ]
    assert bolt['projectile']['model'] == r'war3mapimported\chaosbolt.mdx'
    assert bolt['projectile']['speed'] == 1000 and bolt['projectile']['arcBasisPoints'] == 3000
    assert [bolt['proxyId'], bolt['stunId'], bolt['buffId']] == ['e00E', 'A04U', 'BPSE']
    assert bolt['stunDurationsMs'] == [1000, 2000, 3000, 4000] and bolt['watchMs'] == 10000
    assert bolt['stunOrder'] == 'thunderbolt'
    assert bolt['damageProfile']['attackType'] == 'ATTACK_TYPE_NORMAL' and bolt['damageProfile']['damageType'] == 'DAMAGE_TYPE_FIRE'
    assert bolt['stunText']['colorRgba'] == [127, 127, 255, 255] and bolt['stunText']['height'] == 64
    assert bolt['damageText']['colorRgba'] == [255, 0, 0, 255] and bolt['damageText']['height'] == 10
    assert bolt['damageText']['fontSizeMillionths'] == 25000 and bolt['damageText']['lifetimeMs'] == 2000
    report['cases'].append('GM4 and GL4, all 12 paired damage ranges, hidden A04U and original text')
    assert [rank['mana'] for rank in rift['levels']] == [50]*4
    assert [rank['castRange'] for rank in rift['levels']] == [550, 600, 650, 700]
    assert [rank['cooldownMs'] for rank in rift['levels']] == [24000, 18000, 12000, 6000]
    assert [rank['bonusDamage'] for rank in rift['levels']] == [60, 80, 100, 120]
    assert rift['percentBasisPoints'] == [3000, 8000] and rift['offset'] == 25
    assert rift['copyRadius'] == 1400 and rift['excludedType'] == 'n00L'
    assert rift['flag'] == 4405 and rift['flagMs'] == 1000 and rift['bonusMs'] == 1200
    assert rift['castEffectMs'] == 300 and rift['effectUnit'] == 'h06J'
    assert rift['special']['model'] == r'abilities\spells\nightelf\blink\blinkcaster.mdx'
    assert [entry['bonus'] for entry in rift['bits']] == [1, 2, 4, 8, 16, 32, 64, 128, 256]
    assert kit['explicitSounds']['chaosKnightRift']['paths'][0].endswith('blinkarrival1.wav')
    assert kit['explicitSounds']['chaosKnightRift']['source']['pitchMilli'] == 1600
    report['cases'].append('H04 GQ4 GR4 GT4 and GS4, paired positions, G21 bits and original CC effect')
    assert critical['kind'] == 'passive' and critical['nativeFields']['code'] == 'AOcr'
    assert [rank['chanceBasisPoints'] for rank in critical['levels']] == [1000]*4
    assert [rank['criticalBasisPoints'] for rank in critical['levels']] == [15000, 20000, 25000, 30000]
    assert critical['weapon']['attachment'] == 'weapon' and critical['weapon']['model'].endswith('flamestrikedamagetarget.mdx')
    report['cases'].append('A03N original AOcr chance and multipliers and native A00R attachment')
    assert phantasm['nativeFields']['code'] == 'AOmi' and phantasm['buffId'] == 'B012'
    assert [rank['images'] for rank in phantasm['levels']] == [1, 2, 3]
    assert [rank['mana'] for rank in phantasm['levels']] == [125, 200, 275]
    for level in phantasm['levels']:
        assert [level[key] for key in ['cooldownMs','durationMs','splitMs','outgoingBasisPoints','incomingBasisPoints']] == [140000,42000,500,10000,20000]
    extra = phantasm['extra']
    assert [extra['ability'],extra['buffId'],extra['orderId'],extra['delayMs']] == ['A2X7','B0H8',852274,650]
    assert [extra['durationMs'],extra['outgoingBasisPoints'],extra['incomingBasisPoints']] == [42000,10000,20000]
    assert phantasm['disjointKey'] == 4422 and phantasm['disjointMs'] == 200
    assert phantasm['caster']['model'] == r'war3mapimported\mirrorimageckcaster_7.mdx'
    assert phantasm['death']['model'].endswith('mirrorimagedeathcaster.mdx')
    assert phantasm['missile']['speed'] == 1000
    report['cases'].append('AOmi and AIil, B11 disjoint, H14 optional image, original native split and impact art')
    for key, digest in kit['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(key).encode('latin1')).hexdigest() == digest
    for path in kit['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    report['resourceCount'] = len(kit['resources'])
    report['sourceFunctions'] = kit['sourceFunctions']
    report['archiveEvidence'] = source.evidence
    kit['hero'] = hero
    (out / 'data.json').write_text(json.dumps(kit, indent=2, ensure_ascii=False) + '\n')
    (out / 'members.json').write_text(json.dumps(combat.members, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report['cases']))
