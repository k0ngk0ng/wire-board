import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/jakiro'
out.mkdir(parents=True, exist_ok=True)
for variable, directory in [('TMPDIR', 'runtime-tmp'), ('XDG_CONFIG_HOME', 'runtime-config'), ('XDG_CACHE_HOME', 'runtime-cache')]:
    path = out / directory
    path.mkdir(parents=True, exist_ok=True)
    os.environ[variable] = str(path)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Jakiro learning/actual identities, source timers, native tuples and original resource closure', 'cases': [], 'nativeRuntimeObserved': False, 'selectableReady': False}


def validation_asset_store(workspace, output):
    from archive import Archive, AssetStore
    reader = output / 'reader'
    cache = reader / '.local/dota/cache/mpq'
    cache.mkdir(parents=True, exist_ok=True)
    shared = workspace / '.local/dota/cache/mpq'

    class ValidationArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            cached = shared / (prefix + '.bin')
            metadata = shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                body = cached.read_bytes()
                record = json.loads(metadata.read_bytes())
                if len(body) == length and hashlib.sha256(body).hexdigest() == record['sha256'] and record.get('evidence_id'):
                    self.evidence[prefix] = record['evidence_id']
                    return body
            return super().read_range(offset, length)

    source = workspace / '.local/dota/source'
    supplied = workspace / '.local/dota/provided/DotA v6.83d.w3x'
    original = supplied if supplied.is_file() else workspace / '.local/dota/research/DotA v6.83d.w3x'
    paths = [original, *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = workspace
    store.archives = [ValidationArchive(path, reader) for path in paths if path.is_file()]
    store.sources = {}
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    return store


def isolated_candidate(combat, kit):
    from hero_data import build_hero
    from model_sound_data import build_model_sounds
    target = out / 'isolated'
    target.mkdir(parents=True, exist_ok=True)
    assets = root / '.local/dota/assets'
    original = [assets / 'combat.json', assets / 'manifest.json', root / 'games/dota/shared/hero-kits/registry.mjs']
    hashes = {file.name: hashlib.sha256(file.read_bytes()).hexdigest() for file in original}
    candidate = json.loads(original[0].read_bytes())
    manifest = json.loads(original[1].read_bytes())
    assert candidate['source']['mapSha256'] == combat.store.archives[0].sha256
    count = len(candidate['heroes'])
    hero = build_hero(combat, kit['heroSpec'])
    candidate['heroes']['jakiro'] = hero
    candidate['abilities'].update(kit['abilities'])
    candidate['heroKits']['jakiro'] = {field: kit[field] for field in ['nativeRuntimeObserved', 'pendingNativeChecks', 'resources']}
    candidate['heroKits']['jakiro']['appearance'] = {'sequences': kit['appearance']['sequences']}
    candidate['explicitSounds'].update(kit['explicitSounds'])
    candidate['sounds'].update({name: entry['paths'] for name, entry in kit['explicitSounds'].items()})
    model_sounds = build_model_sounds(combat)
    for ident, entry in model_sounds['events'].items():
        merged = set(candidate['modelSounds'].get(ident, {}).get('models', [])) | set(entry['models'])
        candidate['modelSounds'][ident] = {**entry, 'models': sorted(merged)}
    candidate['sounds'].update(model_sounds['sounds'])
    candidate['resources'] = sorted(set(candidate['resources']) | combat.resources)
    added = {}
    for name in sorted(combat.resources):
        body = combat.store.read(name)
        digest = hashlib.sha256(body).hexdigest()
        if name in manifest['assets']:
            assert manifest['assets'][name]['sha256'] == digest, name
            continue
        filename = digest + Path(name).suffix.lower()
        (target / filename).write_bytes(body)
        entry = {'file': filename, 'bytes': len(body), 'sha256': digest, 'source': combat.store.sources[name]}
        manifest['assets'][name] = added[name] = entry
        group = 'audio' if filename.endswith(('.wav', '.mp3')) else 'models'
        manifest['groups'][group].append(name)
    for name, body in [('combat.json', candidate), ('manifest.json', manifest)]:
        (target / name).write_text(json.dumps(body, separators=(',', ':'), allow_nan=False) + '\n')
    assert hashes == {file.name: hashlib.sha256(file.read_bytes()).hexdigest() for file in original}
    receipt = {'passed': True, 'scope': 'isolated-overlay', 'baseline': hashes, 'baselineHeroes': count, 'candidateHeroes': len(candidate['heroes']), 'added': added, 'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256}
    (target / 'candidate.json').write_text(json.dumps(receipt, indent=2) + '\n')


try:
    from combat_data import CombatData
    from jakiro_data import build_jakiro
    combat = CombatData(validation_asset_store(root, out))
    data = build_jakiro(combat)
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'jakiro', 'id': 'E00P', 'abilities': ['A0O7', 'A0O6', 'A2VO', 'A0O5'], 'tavern': 'n0GJ', 'button': [2, 0]}
    hero = data['appearance']['definition']
    assert hero['model'] == r'units\nightelf\chimaera\chimaera.mdx' and hero['defaultFlyHeightFixed'] == 38400
    assert hero['range'] == 400 and hero['moveSpeed'] == 290 and hero['attackTimeMs'] == 1700 and hero['attackPointMs'] == 400
    assert hero['attackProjectileSpeed'] == 1100 and hero['movementType'] == 'hover'
    assert data['appearance']['properNames'] == ['Jakiro', 'Jakiro', 'Jakiro', 'Jakiro', 'Double Dragon', 'Jakiro']
    assert data['appearance']['rawHeroAbilityOrder'] == ['A0O7', 'A0O6', 'A2VO', 'A0O5', 'Aamk']
    assert {key: data['appearance']['nativeBalance'][key] for key in ['STR', 'AGI', 'INT', 'STRplus', 'AGIplus', 'INTplus']} == {'STR': '24', 'AGI': '10', 'INT': '28', 'STRplus': '2.3', 'AGIplus': '1.2', 'INTplus': '2.8'}
    report['cases'].append('authenticated-E00P-original-four-learning-slots-Chimaera-hover-attack-and-proper-names')
    skills = data['abilities']
    dual = skills['A0O7']
    assert dual['target'] == 'unit-or-point' and dual['nativeFields']['code'] == 'AUcs'
    assert 'GetSpellTargetUnit()==null' in combat.function('VF3') and 'GetUnitLoc(GetSpellTargetUnit())' in combat.function('VF3')
    assert [level['mana'] for level in dual['levels']] == [135, 140, 155, 170]
    assert all(level['cooldownMs'] == 10000 and level['castRange'] == 500 for level in dual['levels'])
    assert dual['slow']['ability'] == 'A2ZE' and dual['slow']['buff']['id'] == 'Bfro'
    assert [level['moveSlowBasisPoints'] for level in dual['levels']] == [2800, 3200, 3600, 4000]
    assert [level['attackSlowBasisPoints'] for level in dual['levels']] == [2800, 3200, 3600, 4000]
    assert [level['damagePerSecondHundredths'] for level in dual['levels']] == [1600, 3600, 5600, 7600]
    assert all(level['slowDurationMs'] == 5000 and level['burnDurationMs'] == 5000 for level in dual['levels'])
    assert dual['triangle']['searchRadius'] == 2000 and dual['triangle']['rearApex'] == 2400 and dual['triangle']['farDistance'] == 850 and dual['triangle']['strictEdges']
    assert dual['frost']['ability'] == 'A0OB' and dual['frost']['speed'] == 1050 and dual['fire']['ability'] == 'A0OC' and dual['fire']['speed'] == 850
    assert dual['fire']['delayUs'] == 300000 and dual['fire']['sourceOffset'] == 50
    assert dual['frost']['issuedOrder'] == 'breathoffire' and dual['fire']['issuedOrder'] == 'breathoffrost'
    assert all(part['distance'] == 550 and part['initialRadius'] == 200 and part['finalRadius'] == 250 for part in [dual['frost'], dual['fire']])
    assert all(not any(dual['nativeDamageFieldsPresent'][ident]) for ident in ['A0O7', 'A0OB', 'A0OC'])
    report['cases'].append('separate-strict-source-triangle-slow-and-original1050frost850fire-delayed300ms-captured50offset-native-omissions')
    ice = skills['A0O6']
    assert [level['cooldownMs'] for level in ice['levels']] == [12000, 11000, 10000, 9000]
    assert all(level['mana'] == 90 and level['castRange'] == 1100 and level['damageHundredths'] == 5000 for level in ice['levels'])
    assert [level['pathDurationUs'] for level in ice['levels']] == [1000000, 1400000, 1800000, 2200000]
    assert ice['periodUs'] == 50000 and ice['activationEvaluation'] == 10 and ice['activationDelayUs'] == 500000 and ice['initialEvaluation'] == 0
    assert ice['visualCount'] == 10 and ice['centerCount'] == 11 and ice['spacing'] == 100 and ice['radius'] == 175
    assert ice['usesLiveRank'] and ice['innerStopComparison'] == 'equal' and ice['outerStopComparison'] == 'greater-or-equal'
    assert ice['stun']['ability'] == 'A0X6' and len(ice['stun']['tiers']) == 24 and ice['stun']['proxyOwnedByVictim']
    assert ice['effect']['model'] == r'effects\icepath.mdx'
    assert ice['ubersplat']['id'] == 'IPTH' and ice['ubersplat']['texture'] == r'textures\icepath.blp' and ice['ubersplat']['scale'] == 160
    assert ice['ubersplat']['birthUs'] == 400000 and ice['ubersplat']['pauseUs'] == 30000000 and ice['ubersplat']['decayUs'] == 200000
    assert ice['ubersplat']['createColor'] == [255, 255, 255, 255] and ice['ubersplat']['forcePaused'] is False and ice['ubersplat']['noBirthTime'] is False
    assert ice['ubersplat']['renderAlways'] is True and ice['ubersplat']['finishCalled'] is False
    report['cases'].append('source-immediate-evaluation500ms-inner-clock-discrete-DD1-stun-once-live-rank11centers-and-original-IPTH')
    liquid = skills['A2VO']
    assert liquid['castAbility'] == 'A2UM' and liquid['minHeroLevel'] == 1 and liquid['levelSkip'] == 2 and liquid['target'] == 'unit'
    assert [level['cooldownMs'] for level in liquid['levels']] == [20000, 15000, 10000, 4000]
    assert [level['damagePerTickHundredths'] for level in liquid['levels']] == [600, 800, 1000, 1200]
    assert [level['attackSlowBasisPoints'] for level in liquid['levels']] == [2000, 3000, 4000, 5000]
    assert [level['slowAbility'] for level in liquid['levels']] == ['A1G5', 'A1G3', 'A1G6', 'A1G4']
    assert all(level['mana'] == 0 and level['castRange'] == 400 for level in liquid['levels'])
    assert liquid['markerBuff'] == 'B0GX' and liquid['radius'] == 325 and liquid['periodUs'] == 500000 and liquid['damageEvaluations'] == 10 and liquid['cleanupEvaluation'] == 11
    assert liquid['specialCollateralTypes'] == ['ebal', 'umtw'] and liquid['forceAutocastOff'] and liquid['watchHasSourceExpiry'] is False
    assert liquid['effect']['model'] == r'abilities\spells\other\breathoffire\breathoffiredamage.mdx' and liquid['effect']['attachment'] == 'chest'
    assert liquid['hitEffect']['model'] == r'abilities\spells\other\doom\doomdeath.mdx'
    report['cases'].append('A2VO-learning-A2UM-actual-AEpa-marker-watcher325union-ten-half-second-script-damage-and-all-four-slow-cleanup')
    macro = skills['A0O5']
    assert [level['mana'] for level in macro['levels']] == [220, 330, 440]
    assert all(level['cooldownMs'] == 60000 and level['castRange'] == 850 for level in macro['levels'])
    assert macro['periodUs'] == 100000 and macro['normalOrderCount'] == 6 and macro['upgradedOrderCount'] == 11 and macro['spacing'] == 150 and macro['sharedProxyByOriginalOwner']
    assert macro['scepter']['ability'] == 'A1B1' and macro['scepter']['periodUs'] == 50000
    assert all(level['castRange'] == 1600 for level in macro['scepter']['levels'])
    for definition, ident, duration, amounts in [(macro['flame'], 'A0OE', 7000000, [5000, 7000, 9000]), (macro['scepter']['flame'], 'A1B2', 14000000, [6250, 8750, 11250])]:
        assert definition['ability'] == ident and definition['periodUs'] == 500000 and definition['durationUs'] == duration and definition['radius'] == 225
        assert [level['damagePerTickHundredths'] for level in definition['levels']] == amounts
        assert definition['effect']['model'] == r'effects\flamestrike1.mdx' and definition['embers']['model'] == r'effects\flamestrikeembers_lowq.mdx'
        assert definition['maximumTreeDamageHundredths'] == 9999900
    report['cases'].append('six-or-eleven-source-orders-shared-original-owner-proxy-and-original-AHfs-half-second-damage-tuples-Scepter')
    expected = {'VF3', 'VE3', 'VD3', 'VC3', 'VG3', 'WL1', 'V43', 'ZT3', 'ZU3', 'ZN3', 'ZM3', 'ZL3', 'ZJ3', 'ZS3', 'ZX3', 'ZY3', 'ZW3', 'ZV3', 'ZZ3', 'ZH3', 'ZG3', 'ZF3', 'ZE3', 'ZB3', 'Z93', 'ZD3', 'WS1', 'DD1', 'DB1', 'CA1', 'CZ1', 'C41', 'CI1', 'IC1', 'P6I', 'EF1', 'ED1', 'EH1', 'P25', 'main'}
    assert expected <= combat.functions.keys()
    assert data['resourceClosure']['models'] and data['modelSoundDependencies']
    for path in data['resources']:
        assert path in combat.resources and combat.store.contains(path), path
    assert data['appearance']['portrait'] in data['resources'] and data['resourceClosure']['missingFiles'] == []
    assert data['explicitSounds']['jakiroMacropyreLoop']['source']['looping'] and data['explicitSounds']['jakiroMacropyreLoop']['source']['loopRequestedBy'] == 'XHfs.Effectsoundlooped'
    assert not data['nativeRuntimeObserved'] and not data['releaseReady'] and len(data['pendingNativeChecks']) >= 10
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in sorted(combat.functions)) + '\n')
    if '--isolated' in sys.argv:
        isolated_candidate(combat, data)
    report.update(passed=True, source={'mapSha256': combat.store.archives[0].sha256, 'jassSha256': hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest(), 'members': combat.members, 'functions': combat.functions, 'archiveEvidence': {archive.path.name: archive.evidence for archive in combat.store.archives}}, resources=data['resources'], pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
