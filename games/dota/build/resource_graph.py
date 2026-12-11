from archive import normalize


def build_resource_graph(manifest, combat, read, model_dependencies):
    assets = manifest['assets']
    dependencies = {path: set(normalize(value) for value in model_dependencies(read(path))) if path.endswith('.mdx') else set() for path in sorted(assets)}
    for event in combat['modelSounds'].values():
        if event['available']:
            for model in event['models']:
                if model in dependencies:
                    dependencies[model].update(combat['sounds'][event['key']])

    def collect(value, result):
        if isinstance(value, str):
            path = value.replace('/', '\\').lower()
            if path in assets:
                result.add(path)
        elif isinstance(value, dict):
            for item in value.values():
                collect(item, result)
        elif isinstance(value, list):
            for item in value:
                collect(item, result)

    heroes = {}
    for key, definition in combat['heroes'].items():
        roots = set()
        collect(definition, roots)
        collect([combat['abilities'][ability] for ability in definition['abilities']], roots)
        collect(combat['heroKits'].get(key, {}).get('resources', []), roots)
        for sound, source in combat['source']['sounds'].items():
            if source.get('unit') == definition['id']:
                collect(combat['sounds'][sound], roots)
        heroes[key] = sorted(roots)
    return {'version': 1, 'dependencies': {path: sorted(values) for path, values in dependencies.items()}, 'heroRoots': {key: heroes[key] for key in sorted(heroes)}, 'unavailableDependencies': sorted({value for values in dependencies.values() for value in values if value not in assets})}
