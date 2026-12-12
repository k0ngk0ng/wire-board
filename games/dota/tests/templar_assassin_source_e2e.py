import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/templar-assassin'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


class InputArchive(Archive):
    def read_range(self, offset, length):
        shared = ROOT / '.local/dota/cache/mpq'
        stem = f'{self.sha256}-{offset}-{length}'
        body = shared / (stem + '.bin')
        record = shared / (stem + '.json')
        if body.is_file() and record.is_file():
            value = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(value) == length and sha(value) == metadata['sha256']:
                self.evidence[stem] = metadata['evidence_id']
                return value
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class Inputs(AssetStore):
    def __init__(self):
        self.root = ROOT
        names = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
        provided = ROOT / '.local/dota/provided/DotA v6.83d.w3x'
        paths = [provided if provided.is_file() else ROOT / '.local/dota/research/DotA v6.83d.w3x', *(ROOT / '.local/dota/source' / name for name in names)]
        self.archives = [InputArchive(path, OUT) for path in paths]
        self.sources = {}


report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    store = Inputs()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['mapSha256'] = store.archives[0].sha256
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    report['scriptSha256'] = sha(combat.read(r'scripts\war3map.j'))
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert 'call TriggerAddAction(t,function QP1)' in combat.function('main')
    assert 'call WF1(PKI)' in combat.function('QP1')
    assert all('call ExecuteFunc("' + name + '")' in combat.function('WF1') for name in ['SV1', 'SW1', 'SX1', 'SY1'])
    report['cases'].append('supplied 6.83d archive, JASS and four registered trigger chains')
    from templar_assassin_data import build_templar_assassin
    bundle = build_templar_assassin(combat)
    spec = bundle['heroSpec']
    assert spec['key'] == 'templarAssassin' and spec['id'] == 'E01Y'
    assert spec['button'] == [1, 0] and spec['tavern'] == 'n007'
    assert spec['abilities'] == ['A1EA', 'A0RV', 'A0RO', 'A0RP']
    assert spec['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A2XJ', 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 4, 'immediateOrder': True}]
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Lanaya'] and hero['range'] == 140
    assert hero['attackProjectileSpeed'] == 900 and hero['baseAttackPointMs'] == hero['castPointMs'] == 300
    assert hero['model'] == r'units\creeps\assassin\assassin.mdx' and hero['portrait'].endswith('assassin_portrait.mdx')
    assert hero['attributeGainHundredths'] == {'STR': 210, 'AGI': 270, 'INT': 200}
    abilities = bundle['abilities']
    refraction, meld, blades, traps = [abilities[ident] for ident in spec['abilities']]
    assert [abilities[ident]['hotkey'] for ident in [*spec['abilities'], 'A2XJ']] == ['R', 'D', 'B', 'C', 'T']
    assert [abilities[ident]['button'] for ident in spec['abilities']] == [[0, 2], [1, 2], [2, 2], [3, 2]]
    report['cases'].append('original hero, weapon, tavern, skill slots, auxiliary button and rank mapping')
    assert [rank['charges'] for rank in refraction['levels']] == [3, 4, 5, 6]
    assert [rank['attackBonusHundredths'] for rank in refraction['levels']] == [2000, 4000, 6000, 8000]
    assert all(rank['mana'] == 100 and rank['cooldownMs'] == rank['durationMs'] == 17000 for rank in refraction['levels'])
    assert refraction['shieldThresholdHundredths'] == 500 and refraction['lifeThresholdHundredths'] == 100
    assert refraction['shieldBuff']['id'] == 'B08J' and refraction['attackBuff']['id'] == 'B08I'
    assert refraction['impact']['attachment'] == 'right hand'
    assert refraction['attackKey'] == 351 and refraction['shieldKey'] == 352
    assert all(rank['mana'] == 50 and rank['cooldownMs'] == 7000 and rank['durationMs'] == 3600000 for rank in meld['levels'])
    assert [rank['damageHundredths'] for rank in meld['levels']] == [5000, 10000, 15000, 20000]
    assert [rank['armorHundredths'] for rank in meld['levels']] == [-200, -400, -600, -800]
    assert meld['buff']['id'] == 'B08K' and meld['armorAbility'] == 'A0RC'
    assert [meld['periodMs'], meld['watchMs'], meld['armorMs']] == [200, 2000, 10000]
    assert meld['damageProfile']['p6iMode'] == 2 and meld['damageProfile']['damageType'] == 'DAMAGE_TYPE_NORMAL'
    assert meld['floatingText']['colorRgba'] == [255, 0, 0, 255]
    report['cases'].append('BA4 defense and attack lifetimes, QGI life phases and BF4 extra damage after armor reduction')
    assert blades['upgrade'] == 'Repb' and blades['kind'] == 'passive'
    assert [rank['rangeBonus'] for rank in blades['levels']] == [60, 120, 180, 240]
    assert [rank['halfLength'] for rank in blades['levels']] == [320, 340, 360, 380]
    assert blades['width'] == 105 and blades['offset'] == 25 and blades['perpendicularMarginHundredths'] == 1
    assert blades['watchMs'] == 2000 and blades['guardMs'] == 400 and blades['minimumHundredths'] == 100
    assert blades['damageProfile']['p6iMode'] == 3 and blades['damageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert blades['targetFilter']['marker'] == traps['targetFilter']['marker'] == 'A04R'
    assert len(blades['targetFilter']['allowedAncients']) == 8
    assert blades['impact']['attachment'] == 'chest' and blades['impact']['model'] == refraction['impact']['model']
    report['cases'].append('Repb research, AR4 circle and both AW4 strips, charge guards and P6I profiles')
    assert [rank['limit'] for rank in traps['levels']] == [5, 8, 11]
    assert [rank['cooldownMs'] for rank in traps['levels']] == [11000, 8000, 5000]
    assert all(rank['castRange'] == 2000 and rank['mana'] == 15 for rank in traps['levels'])
    assert traps['radius'] == 400 and traps['searchRadius'] == 9000
    assert traps['thresholdsMs'] == [1000, 2000, 3000, 4000]
    assert [r['moveBasisPoints'] for r in traps['slow']['levels']] == [3000, 3500, 4000, 4500, 5000]
    assert all(r['durationMs'] == r['heroDurationMs'] == 5000 for r in traps['slow']['levels'])
    assert traps['slow']['id'] == 'A0RU' and traps['slow']['buff']['id'] == 'B08M'
    assert traps['addedWithoutOrder'] == 'A0S7'
    assert abilities['A2XJ']['button'] == [2, 1] and abilities['A2XJ']['levels'][0]['cooldownMs'] == 500
    assert 'Pulse Nova' not in abilities['A2XJ']['description']
    trap = bundle['summonedUnits']['e020']
    assert trap['sight'] == {'day': 400, 'night': 400} and trap['hp'] == 100
    assert trap['fadeMs'] == 2000 and trap['attackMax'] == 0 and trap['moveSpeed'] == 0
    assert trap['detonateAbility'] == 'A0RQ' and trap['model'] == r'effects\mana aura.mdx'
    report['cases'].append('A54, A64 and A94 real trap limits, placement, charge boundaries and actual ordered slow')
    assert all(store.contains(p) for p in bundle['resources'])
    assert all(p in bundle['resources'] for p in [hero['model'], hero['portrait'], hero['icon'], hero['projectile'], trap['model'], trap['icon'], meld['effect']['model'], traps['effect']['model']])
    assert bundle['explicitSounds']['templarAssassinRefraction']['source']['label'] == 'DivineShieldDeath'
    assert bundle['explicitSounds']['templarAssassinMeld']['source']['label'] == 'ShadowMeld'
    assert len(bundle['voiceFiles']) == 14
    for path in bundle['resources']:
        combat.read(path)
    bundle['hero'] = hero
    save('data.json', bundle)
    save('source-members.json', combat.members)
    save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
    report['cases'].append('hero and spell models, texture closure, Maiev voice bank and two original script sound declarations')
    report.update(passed=True, functions=combat.functions, resources=len(bundle['resources']), dataSha256=sha((OUT / 'data.json').read_bytes()))
finally:
    save('source.json', report)
print(json.dumps(report))
