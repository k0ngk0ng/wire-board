from combat_data import sound_events
from extract import slk


def build_model_sounds(combat):
    lookup_path = r'UI\SoundInfo\AnimLookups.slk'
    sounds_path = r'UI\SoundInfo\AnimSounds.slk'
    lookups = slk(combat.read(lookup_path))
    definitions = slk(combat.read(sounds_path))
    events = {}
    sounds = {}
    for model in sorted(combat.resources):
        if not model.endswith('.mdx'):
            continue
        for event in sorted(sound_events(combat.read(model))):
            lookup = lookups.get(event)
            if not lookup or lookup.get('SoundLabel') in [None, '', '_']:
                continue
            key = 'model:' + event
            definition = definitions.get(lookup['SoundLabel'])
            if definition is None:
                events.setdefault(event, {'key': key, 'models': [], 'lookup': lookup, 'definition': None, 'source': [lookup_path, sounds_path], 'missingFiles': [], 'available': False, 'missingDefinition': True})['models'].append(model)
                continue
            if event not in events:
                declared = [definition['DirectoryBase'].rstrip('\\') + '\\' + name for name in definition['FileNames'].split(',') if name and name != '_']
                paths = [combat.resource(path) for path in declared if combat.store.contains(path)]
                missing = [path for path in declared if not combat.store.contains(path)]
                if paths:
                    sounds[key] = paths
                events[event] = {'key': key, 'models': [], 'lookup': lookup, 'definition': definition, 'source': [lookup_path, sounds_path], 'missingFiles': missing, 'available': bool(paths)}
            events[event]['models'].append(model)
    return {'events': events, 'sounds': sounds}
