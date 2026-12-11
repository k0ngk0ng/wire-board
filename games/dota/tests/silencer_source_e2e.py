import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/silencer'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic Silencer four skills, native control objects and independent permanent intelligence source; not native runtime acceptance', 'cases': [], 'nativeRuntimeObserved': False, 'selectableReady': False}
try:
    from archive import Archive, AssetStore
    from combat_data import CombatData
    from silencer_data import build_silencer
    from hero_data import build_hero

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached = shared / (prefix + '.bin')
            record_path = shared / (prefix + '.json')
            if cached.is_file() and record_path.is_file():
                data = cached.read_bytes()
                record = json.loads(record_path.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    data = build_silencer(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'silencer', 'id': 'N01A', 'abilities': ['A14L', 'A0LZ', 'A2NT', 'A0L3'], 'tavern': 'n008', 'button': [3, 1]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properNames'] == ['Nortrom'] and hero['primary'] == 'INT' and hero['range'] == 600
    assert hero['attributesLevel1'] == {'STR': 17, 'AGI': 16, 'INT': 27} and hero['attributeGainHundredths'] == {'STR': 220, 'AGI': 300, 'INT': 250}
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['point', 'unit', 'unit', 'none']
    curse = skills['A14L']
    assert curse['radius'] == 375 and curse['levels'][0]['aoe'] == 350 and curse['periodUs'] == 1000000 and curse['ticks'] == 6 and curse['cleanupEvaluation'] == 7
    assert [rank['damageHundredths'] for rank in curse['levels']] == [2000, 3500, 5000, 6500]
    assert [rank['manaDrainHundredths'] for rank in curse['levels']] == [800, 1600, 2400, 3200]
    assert curse['marker'] == 'A1PS' and curse['buff'] == 'B0CQ' and curse['effect']['model'] == r'abilities\spells\human\manaflare\manaflaretarget.mdx'
    assert curse['groundEffect']['model'] == r'war3mapimported\cots.mdx' and curse['groundHandleUs'] == 5000000
    assert curse['capturedRank'] and not curse['stopsOnCasterDeath'] and not curse['checksMarkerOnTick'] and len(curse['explicitSpellExclusions']) == 6
    report['cases'].append('375-script-six-one-second-hp-mana-ticks-seventh-cleanup-exact-spell-exclusions-and-original-cots-manaflare')
    glaives = skills['A0LZ']
    assert glaives['nativeFields']['code'] == 'AEpa' and all(rank['mana'] == 15 for rank in glaives['levels'])
    assert [rank['intelligenceDamageBasisPoints'] for rank in glaives['levels']] == [3000, 5000, 7000, 9000]
    assert glaives['projectile']['model'] == r'effects\glaivesofwisdommissile_2.mdx' and glaives['projectile']['speed'] == 1500 and glaives['projectile']['arcBasisPoints'] == 5300
    assert glaives['buff'] == 'B05X' and glaives['autocast']['onOrder'] == 'poisonarrows' and glaives['autocast']['offOrder'] == 'unpoisonarrows' and glaives['autocast']['defaultEnabled'] is False
    assert glaives['damageProfile']['p6iMode'] == 3 and glaives['liveRank'] and glaives['liveTotalIntelligence'] and glaives['realFirstLearnOnly']
    report['cases'].append('native-aepa15mana-real-first-learn-live-total-int30-50-70-90-percent-native1500missile-and-damage-observer-buff')
    word = skills['A2NT']
    assert word['watchUs'] == 5000000 and word['followPeriodUs'] == 20000 and word['maximumFollowEvaluation'] == 250 and word['silenceDelayUs'] == 10000 and word['damageDelayUs'] == 10000
    assert word['marker'] == 'A2NU' and word['grantedAbility'] == 'A2NV' and word['initialBuff'] == 'B05V'
    assert word['silence']['ability'] == 'A0LS' and word['silence']['nativeFields']['code'] == 'ANso'
    assert word['disarm']['ability'] == 'A2NW' and word['disarm']['nativeFields']['code'] == 'ANdh' and word['disarm']['attackPreventionFlags'] == 3
    assert word['disarm']['attackPreventionTypeBits'] == {'melee': 1, 'ranged': 2, 'special': 4, 'spells': 8}
    assert [rank['durationMs'] for rank in word['silence']['levels']] == [3000, 4000, 5000, 6000]
    assert [rank['damageHundredths'] for rank in word['levels']] == [15000, 20000, 25000, 30000]
    assert word['specialImmediateEndAbilities'] == ['A0RV', 'A0LN'] and word['liveRankAtEveryStage'] and word['proxy']['id'] == 'o019' and word['proxy']['model'] is None
    report['cases'].append('five-second-container-spell-effect-filter-endcast-two10ms-live-rank-native-soulburn-and-timeout-only-independent-disarm')
    silence = skills['A0L3']
    assert silence['nativeSilence']['ability'] == 'A0L2' and silence['nativeSilence']['nativeFields']['reqLevel'] == '6'
    assert silence['nativeSilence']['levels'][0]['castRange'] == 99999 and [rank['durationMs'] for rank in silence['nativeSilence']['levels'][:3]] == [4000, 5000, 6000]
    assert 'invulnerable' in silence['nativeSilence']['targetTypes'] and 'organic' in silence['nativeSilence']['targetTypes']
    admission = silence['nativeSilence']['admission']
    assert admission['allowInvulnerable'] and admission['allowMagicImmune'] and admission['requirementLevel'] == 6
    assert admission['magicImmunesResistUltimates'] == 0 and admission['nativeRuntimeObserved'] is False
    assert admission['baseMiscSha256'] == '2228cf869991d6ec5133e6115c3457903c2f0da9f0d70acc3d2518fe91e5f5bf'
    assert admission['mapMiscSha256'] == '75d1a959a5ca1469df1531eb3837f1b5abc61f2fb031bcc4d61d7a3068a55ab8'
    assert silence['scepter']['upgradeAbility'] == 'A2QB' and silence['scepter']['castAbility'] == 'A2QC' and silence['scepter']['itemIds']
    assert silence['audioResetExtraUs'] == 2000000 and len(silence['audioGroups']) == 4 and silence['scepter']['curseRequiresLearnedRank']
    assert all(rank['cooldownMs'] == 130000 for rank in silence['levels']) and [rank['mana'] for rank in silence['levels']] == [250, 375, 500]
    report['cases'].append('native-global-ultimate-admission-4-5-6seconds-scepter-current-curse-and-rank-plus-two-independent-audio-reset')
    innate = data['intelligence']
    assert innate['amount'] == 2 and innate['radius'] == 900 and innate['enumerationRadius'] == 1000 and not innate['requiresLearnedSkill'] and not innate['checksVictimVisibility']
    assert innate['excludedHeroIds'] == ['H00J', 'N0MM'] and not innate['sourceMinimumClampPresent']
    assert innate['projectile']['id'] == 'h0CP' and innate['projectile']['modelScale'] == '1.5' and innate['speed'] == 450 and innate['periodUs'] == 30000 and not innate['disjointable']
    assert innate['lossBeforeFlight'] and innate['gainOnArrivalOnly'] and innate['cancelGainIfRecipientDead']
    assert data['runtimeDependencies']['permanentAttributes']['integrated'] is False
    assert data['runtimeDependencies']['permanentAttributes']['api'] == 'changeNativeIntelligence'
    assert data['runtimeDependencies']['independentDisarm']['integrated'] is True
    assert data['runtimeDependencies']['nativeSilenceAdmission']['integrated'] is True
    assert data['runtimeDependencies']['globalAudioGroups']['integrated'] is False
    report['cases'].append('original-innate-dead-enemy-base-int-loss-900-or-killer-owner30ms450-h0cp-delayed-gain-no-fake-one-floor-and-explicit-shared-runtime-gates')
    assert all(combat.store.contains(resource) for resource in data['resources'])
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, hero=hero, sourceMapSha256=combat.store.archives[0].sha256, sourceObjects=data['sourceObjects'], runtimeDependencies=data['runtimeDependencies'], resources=len(data['resources']))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases'])}))
