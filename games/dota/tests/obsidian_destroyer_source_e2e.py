import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/obsidian-destroyer'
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
    report['scriptSha256'] = sha(combat.read(r'scripts\war3map.j'))
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert 'call TriggerAddAction(t,function QP1)' in combat.function('main') and 'call WF1(PKI)' in combat.function('QP1')
    assert 'set DC0[87]=1429221456' in combat.function('ZE1')
    dispatch = combat.function('WF1').split('elseif(WG1==87)then\n')[1].split('elseif')[0]
    assert all('call ExecuteFunc("' + name + '")' in dispatch for name in ['N21', 'N31', 'N41', 'N51'])
    report['cases'].append('verified 6.83d archive and U00P registration')
    from obsidian_destroyer_data import build_obsidian_destroyer
    bundle = build_obsidian_destroyer(combat)
    spec = bundle['heroSpec']
    assert spec == {'key': 'obsidianDestroyer', 'id': 'U00P', 'button': [0, 2], 'tavern': 'n01D', 'abilities': ['A0OI', 'A0OJ', 'A0IF', 'A0OK']}
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Harbinger'] and hero['animationProperties'] == ['alternate']
    assert hero['model'].endswith(r'obsidianstatue\obsidianstatue.mdx') and hero['portrait'].endswith('obsidianstatue_portrait.mdx')
    assert hero['projectile'].endswith('avengermissile.mdx') and hero['defaultFlyHeightFixed'] == 38400
    assert hero['attributeGainHundredths'] == {'STR': 185, 'AGI': 200, 'INT': 330}
    assert [hero[k] for k in ['range', 'moveSpeed', 'castPointMs', 'baseAttackPointMs', 'attackProjectileSpeed']] == [450, 315, 250, 460, 900]
    slots = [bundle['abilities'][ident] for ident in spec['abilities']]
    orb, astral, aura, eclipse = slots
    assert [row['button'] for row in slots] == [[n, 2] for n in range(4)]
    assert [row['target'] for row in slots] == ['unit', 'unit', 'passive', 'point']
    assert [row['hotkey'] for row in slots] == list('RTEC')
    assert [[level['mana'] for level in row['levels']] for row in slots] == [[100] * 4, [120, 140, 160, 180], [0] * 4, [175, 250, 325]]
    assert [[level['cooldownMs'] for level in row['levels']] for row in slots] == [[0] * 4, [18000, 16000, 14000, 12000], [0] * 4, [160000] * 3]
    report['cases'].append('alternate model pose, airborne height, weapon, hotkeys, mana costs, rank slots and cooldowns')
    assert orb['nativeFields']['code'] == 'AEpa' and orb['buff']['id'] == 'B06Y'
    assert [orb[k] for k in ['orderOn', 'orderOff', 'order']] == ['poisonarrows', 'unpoisonarrows', 'poisonarrowstarg']
    assert orb['projectile']['model'].endswith('illidanmissile.mdx') and orb['projectile']['speed'] == 1500
    assert orb['manaAddHundredths'] == 10000 and orb['autoRestoreBasisPoints'] == 2500
    assert [rank['manaDamageBasisPoints'] for rank in orb['levels']] == [600, 700, 800, 900]
    assert [rank['summonBonusHundredths'] for rank in orb['levels']] == [10000, 20000, 30000, 40000]
    assert orb['excludedTypes'] == ['n004', 'n018', 'n01C', 'n01G', 'n00U', 'n00Y', 'n00Z']
    assert orb['damageProfile']['attackType'] == 'ATTACK_TYPE_HERO' and orb['damageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert orb['floatingText']['colorRgba'] == [191, 64, 255, 216]
    report['cases'].append('AEpa attack orders, original missile, current remaining mana formula, summons, feedback color and autocast restoration')
    assert [rank['durationMs'] for rank in astral['levels']] == [1000, 2000, 3000, 4000]
    assert [rank['exchange'] for rank in astral['levels']] == [4, 7, 10, 13]
    assert [rank['viewerMs'] for rank in astral['levels']] == [2000, 3000, 4000, 5000]
    assert [astral[k] for k in ['returnMs', 'pauseKey', 'unitKey', 'disableHelpKey', 'timedLifeBuff']] == [50000, 4303, 748, 139, 'BTLF']
    assert astral['viewer']['id'] == 'o019' and astral['viewer']['model'] is None
    assert astral['viewer']['sight'] == {'day': 1800, 'night': 800} and astral['viewer']['movementType'] == 'foot'
    assert astral['effect']['model'].endswith('zombifytarget.mdx')
    assert astral['error']['text'] == 'This target has disablehelp on'
    report['cases'].append('HL4 target-owned ground viewer, HK4 release, disablehelp and HY4 independent exchange timer')
    assert aura['buff']['id'] == 'B06X' and aura['proc']['attachment'] == 'overhead'
    assert aura['radius'] == 1000 and aura['strictRange'] == 1400 and aura['chance'] == 40
    assert [level['helper'] for level in aura['levels']] == ['A0OL', 'A0OM', 'A0ON', 'A0OH']
    assert all(level['extraManaHundredths'] == 7500 for level in aura['levels'])
    assert [level['restoreBasisPoints'] for level in aura['levels']] == [1000, 1500, 2000, 2500]
    assert [level['orbChance'] for level in aura['levels']] == [10, 20, 30, 40]
    assert len(aura['timedExclusions']) == 72 and len(aura['itemExclusions']) == 74 and len(aura['nativeExclusions']) == 43
    assert 'A0OI' in aura['timedExclusions'] and 'A1C0' in aura['explicitExclusions'] and 'A0MP' in aura['nativeExclusions']
    report['cases'].append('HG4 distinct 75-mana helpers, HE4 and HH4 different rolls and original TQI/HB4/V81 exclusion tables')
    assert [rank['radius'] for rank in eclipse['levels']] == [400, 500, 600]
    assert [rank['ringRadius'] for rank in eclipse['levels']] == [250, 300, 350]
    assert [rank['multiplier'] for rank in eclipse['levels']] == [8, 9, 10]
    assert [rank['drainThreshold'] for rank in eclipse['levels']] == [10, 30, 50]
    assert eclipse['remainingManaBasisPoints'] == 2500 and eclipse['angleStep'] == 45
    assert eclipse['scepter']['holderItem'] == 'I0ML' and eclipse['scepter']['book'] == 'A1VY' and eclipse['scepter']['upgrade'] == 'A1VX'
    assert 'F9O' in combat.functions and 'I0AY' in eclipse['scepter']['itemIds']
    upgraded = bundle['abilities']['A1VW']
    assert [rank['castRange'] for rank in upgraded['levels']] == [700, 750, 800]
    assert [rank['multiplier'] for rank in upgraded['levels']] == [9, 10, 11]
    assert eclipse['effect']['model'].endswith('markofchaostarget.mdx') and eclipse['feedback']['model'].endswith('spellbreakerattack.mdx')
    report['cases'].append('Z04 enemy hero filter, ZI4 orbit and hidden target, HR4 intelligence thresholds and ANeg Scepter replacement')
    assert len(bundle['voiceFiles']) == 8 and bundle['explicitSounds']['obsidianDestroyerDisableHelp']['source']['label'] == 'InterfaceError'
    for path in [hero['model'], hero['projectile'], hero['portrait'], hero['icon'], orb['projectile']['model'], astral['effect']['model'], aura['buff']['model'], aura['proc']['model'], eclipse['effect']['model'], eclipse['feedback']['model'], *bundle['voiceFiles']]:
        assert path in bundle['resources'], path
    for path in bundle['resources']:
        assert store.contains(path)
        combat.read(path)
    report['cases'].append('original Arcane Orb, Astral, aura and Sanity assets, alternate animation, voices and UI error')
    bundle['hero'] = hero
    save('data.json', bundle)
    save('source-members.json', combat.members)
    save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
    report.update(passed=True, functions=combat.functions, resources=len(bundle['resources']), voices=len(bundle['voiceFiles']), dataSha256=sha((OUT / 'data.json').read_bytes()))
finally:
    save('source.json', report)
print(json.dumps(report))
