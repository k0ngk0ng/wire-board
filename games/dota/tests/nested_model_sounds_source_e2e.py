import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/combat-framework/nested-model-sounds'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Actual classic MDX dependency closure and every original nested SND variant with dangling-label preservation; no main asset writes or playback observation', 'cases': [], 'models': {}, 'events': {}, 'nativeRuntimeObserved': False}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData, sound_events
    from extract import model_dependencies, model_path, slk
    from model_sound_data import build_model_sounds
    from resource_graph import build_resource_graph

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
    reference = CombatData(LocalStore())
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    declared = [r'buildings\nightelf\ancientoflore\ancientoflore.mdx', r'buildings\undead\crypt\crypt.mdx', r'buildings\undead\ziggurat\ziggurat.mdx', model_path(combat.tables['UnitUI']['h092']['file']), model_path(combat.tables['UnitUI']['Hvwd']['file'])]
    roots = sorted(combat.resource(path) for path in declared)
    pending = [reference.resource(path) for path in declared]
    closure = set()
    parents = {}
    while pending:
        path = pending.pop()
        if path in closure:
            continue
        closure.add(path)
        body = reference.read(path)
        dependencies = [reference.resource(value) for value in model_dependencies(body)]
        dependencies = [value for value in dependencies if value]
        parents[path] = sorted(set(dependencies))
        pending.extend(value for value in dependencies if value.endswith('.mdx') and value not in closure)
    expected_models = {path for path in reference.resources if path.endswith('.mdx')}
    expected_dependencies = set(reference.resources)
    samples = {r'sharedmodels\nebirth.mdx': ['ASWE'], r'sharedmodels\ubirth.mdx': ['AUB1', 'AUB2', 'AUB3', 'AUB4'], r'buildings\undead\ziggurat\ubirth.mdx': ['AUB1', 'AUB2', 'AUB3', 'AUB4'], r'war3mapimported\bluemissile.mdx': ['MANG', 'MANL']}
    for model, events in samples.items():
        assert model in expected_models and model not in combat.resources
        body = combat.read(model)
        original_events = sound_events(body)
        assert set(events).issubset(original_events), (model, sorted(original_events))
        report['models'][model] = {'sha256': hashlib.sha256(body).hexdigest(), 'bytes': len(body), 'originalSndEvents': sorted(original_events), 'dependencies': parents[model]}
    bindings = build_model_sounds(combat)
    for model, events in samples.items():
        for event in events:
            assert model in bindings['events'].get(event, {}).get('models', []), 'Original nested MDX SND must be bound: ' + model + ' / ' + event
    report['cases'].append('original-nebirth-aswe-ubirth-aub1-through4-and-bluemissile-mang-manl-are-bound-from-actual-atch-closure')
    assert {path for path in combat.resources if path.endswith('.mdx')} == expected_models
    assert expected_dependencies.issubset(combat.resources)
    unused = normalize(model_path(combat.tables['UnitUI']['Hblm']['file']))
    assert combat.store.contains(unused) and unused not in combat.resources
    report['cases'].append('actual-model-and-texture-closure-enters-combat-resources-without-an-unreferenced-original-bloodmage-model')
    lookups = slk(combat.read(r'UI\SoundInfo\AnimLookups.slk'))
    definitions = slk(combat.read(r'UI\SoundInfo\AnimSounds.slk'))
    for event in sorted({event for values in samples.values() for event in values}):
        record = bindings['events'][event]
        definition = definitions.get(lookups[event]['SoundLabel'])
        assert record['lookup'] == lookups[event] and record['definition'] == definition
        assert record['models'] == sorted(set(record['models']))
        if definition is None:
            assert record['missingDefinition'] and not record['available'] and record['key'] not in bindings['sounds']
            report['events'][event] = record
            continue
        declared_files = [definition['DirectoryBase'].rstrip('\\') + '\\' + name for name in definition['FileNames'].split(',') if name and name != '_']
        expected_paths = [reference.resource(path) for path in declared_files if reference.store.contains(path)]
        missing_paths = [path for path in declared_files if not reference.store.contains(path)]
        assert bindings['sounds'].get(record['key'], []) == expected_paths
        assert record['missingFiles'] == missing_paths and record['available'] == bool(expected_paths)
        originals = []
        for path in expected_paths:
            assert path in combat.resources
            body = combat.read(path)
            assert body[:4] == b'RIFF' and body[8:12] == b'WAVE' and len(body) > 44
            originals.append({'path': path, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()})
        report['events'][event] = {**record, 'originalVariants': originals}
    report['cases'].append('every-nested-event-retains-the-exact-original-files-variants-and-unavailable-file-declarations-without-guessed-audio')
    dangling = [record for record in bindings['events'].values() if record.get('missingDefinition')]
    assert any(record['lookup']['SoundLabel'] == 'VengeanceDeath' for record in dangling)
    assert all(not record['available'] and record['definition'] is None and not record['missingFiles'] and record['key'] not in bindings['sounds'] for record in dangling)
    report['danglingDefinitions'] = dangling
    report['cases'].append('original-dangling-vengeance-label-remains-explicitly-unavailable-without-a-fabricated-clip')
    manifest = {'assets': {path: {} for path in sorted(combat.resources)}}
    data = {'modelSounds': bindings['events'], 'sounds': bindings['sounds'], 'heroes': {}, 'abilities': {}, 'heroKits': {}, 'source': {'sounds': {}}}
    graph = build_resource_graph(manifest, data, combat.read, model_dependencies)
    for model, values in samples.items():
        for event in values:
            for path in bindings['sounds'].get('model:' + event, []):
                assert path in graph['dependencies'][model]
    for parent, dependencies in parents.items():
        for dependency in dependencies:
            if dependency.endswith('.mdx'):
                assert dependency in graph['dependencies'][parent]
    before = sorted(combat.resources)
    assert build_model_sounds(combat) == bindings
    assert sorted(combat.resources) == before
    report['cases'].extend(['resource-graph-keeps-original-parent-child-and-child-all-sound-variant-edges', 'repeated-source-extraction-is-idempotent-with-unique-stable-model-bindings'])
    report.update(passed=True, roots=roots, modelCount=len(expected_models), totalResources=len(combat.resources), eventCount=len(bindings['events']), soundVariantCount=sum(len(paths) for paths in bindings['sounds'].values()), unavailableGraphDependencies=graph['unavailableDependencies'], sourceMembers=combat.members)
    (out / 'bindings.json').write_text(json.dumps(bindings, ensure_ascii=False, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'models': report.get('modelCount'), 'events': report.get('eventCount'), 'variants': report.get('soundVariantCount')}))
