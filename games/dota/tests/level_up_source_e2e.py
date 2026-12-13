import hashlib
import io
import json
import os
from pathlib import Path
import struct
import sys
from unittest.mock import patch
import wave

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/level-up/source'
for key in ('HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME'):
    directory = out / 'tmp' / key
    directory.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(directory)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore, normalize
from combat_data import CombatData, sound_events
from extract import model_dependencies, slk, string_sections

common = r'Units\CommonAbilityFunc.txt'
skin = r'UI\War3skins.txt'
lookups = r'UI\SoundInfo\AnimLookups.slk'
sounds = r'UI\SoundInfo\AnimSounds.slk'
caster = r'abilities\spells\other\levelup\levelupcaster.mdx'
audio = r'abilities\spells\other\levelup\levelupcaster.wav'
quick = r'ui\buttons\herolevel\herolevel.mdx'
border = r'ui\buttons\herolevel\herolevel-border.blp'
particle = r'textures\herolevel-particle.blp'
overlay = r'ui\widgets\console\human\commandbutton\human-button-lvls-overlay.blp'
misc = r'UI\MiscUI.txt'
additions = {quick, border, particle, overlay}


def digest(content):
    return hashlib.sha256(content).hexdigest()


def encoded(value):
    return json.dumps(value, separators=(',', ':'), sort_keys=True).encode()


def save(name, value):
    (out / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


class SourceArchive(Archive):
    def read_range(self, offset, length):
        prefix = f'{self.sha256}-{offset}-{length}'
        cache = base / 'cache/mpq'
        payload, metadata = cache / (prefix + '.bin'), cache / (prefix + '.json')
        if payload.is_file() and metadata.is_file():
            body, record = payload.read_bytes(), json.loads(metadata.read_bytes())
            if len(body) == length and record.get('evidence_id') and digest(body) == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        return super().read_range(offset, length)


def load_sources():
    if len(sys.argv) > 2:
        raise ValueError('Expected at most one combat.json path')
    path = (Path(sys.argv[1]) if len(sys.argv) == 2 else base / 'assets/combat.json').resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError('Candidate must be inside .local/dota')
    raw = path.read_bytes()
    data = json.loads(raw)
    workspace = out / 'tmp/archive'
    workspace.mkdir(parents=True, exist_ok=True)
    assets = AssetStore.__new__(AssetStore)
    assets.root = root
    assets.sources = {}
    paths = [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / name for name in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]
    assets.archives = [SourceArchive(path, workspace) for path in paths]
    assert assets.archives[0].sha256 == data['source']['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    combat = CombatData(assets)
    combat.resources.update(data['resources'])
    return combat, data, digest(raw)


def check_origin(combat, data):
    expected = {
        r'Units\AbilityData.slk': ('DotA v6.83d.w3x', '78177bba2a5d9ec8cce9a626287ba14d79daf99af0a5af312de1fa6c093cf1ef'),
        common: ('DotA v6.83d.w3x', 'be78118cda741b7f0d41dad993983acd737b9466340f4b7a2c16fc642b28694a'),
        'war3mapSkin.txt': ('DotA v6.83d.w3x', '85b45f07426b637e8831a57cd97bde024884fe6fc41e78f8529276bcbeabb227'),
        skin: ('War3Patch.mpq', '53cedda87d59c6d27ad2d30680d37faa410d37e9917c00b21d473cce9eed70c7'),
        lookups: ('War3Patch.mpq', 'f8038a13e4da86f13c6abdd658e08f92f3cd43925d16686d391a4d5a507cfa8e'),
        sounds: ('War3Patch.mpq', '0ed5fd475ff046e22a7455c77cda3fa39580bfeb0a63e5ce47c64ae9e549905a'),
        caster: ('war3.mpq', '4e4f25308f691e7930b03453f92306765c86afb911ae63d9b0092bd692792400'),
        audio: ('war3.mpq', '3e615d0f1bb905e99d4d28148b456a587cefbabdf9880774cea340b4e5ddabe7'),
        quick: ('war3.mpq', '03f8247aee04d177aae7b23b03e37b54d374fe04826e0f66dc5e3343a52e58c0'),
        border: ('war3.mpq', '604a69c778091b11f1e26294909219bdb07b3b6d1e5a8c366aafa127f845e7d7'),
        particle: ('war3.mpq', '88817b8fed38524842a4d71776e4d4d4dc0099646cc34bdaec11d7660ab8ad10'),
        overlay: ('war3.mpq', '57119bbdc5a85a54c692c29beb60e991b7e3827c678a65219f55f5a0ba826658'),
        misc: ('War3Patch.mpq', 'd9ed958d99793d9cf54b85bc234dff6bbde7ed2bc4686e2d61642ebc24696f3b'),
    }
    bodies = {name: combat.read(name) for name in expected}
    for name, (archive, checksum) in expected.items():
        assert combat.members[name]['archive'] == archive and digest(bodies[name]) == checksum
        if name not in additions or 'levelUp' in data:
            assert data['source']['members'][name] == combat.members[name]
    assert string_sections(bodies[common])['AHer'] == {'Casterart': r'Abilities\Spells\Other\Levelup\LevelupCaster.mdl'}
    assert combat.tables['AbilityData']['AHer']['code'] == 'AHer'
    assert string_sections(bodies[skin])['Default']['HeroBarPointModel'] == r'UI\Buttons\HeroLevel\HeroLevel.mdl'
    assert b'herobarpointmodel' not in bodies['war3mapSkin.txt'].lower()
    assert normalize(string_sections(bodies[skin])['Default']['CommandButtonNumberOverlay']) == overlay
    assert string_sections(bodies[misc])['FontHeights']['CommandButtonNumber'].split()[0] == '0.009'
    return bodies


def check_assets(combat, data, bodies, config):
    assert config['schema'] == 1 and config['nativeRuntimeObserved'] is False
    assert config['ability'] == 'AHer' and config['attachment'] == 'origin' and config['model'] == caster
    assert config['sequence'] == 'Stand' and config['sequenceIndex'] == config['beginMs'] == 0
    assert config['endMs'] == config['durationMs'] == 1867 and config['nonLooping'] is True
    assert config['soundKey'] == 'model:AHER' and config['soundEvent'] == 'AHER' and config['soundAtMs'] == 33
    assert struct.unpack_from('<4sI5s', bodies[caster], 396) == (b'SEQS', 132, b'Stand')
    assert struct.unpack_from('<II4xI', bodies[caster], 484) == (0, 1867, 1)
    assert struct.unpack_from('<4sII8s', bodies[caster], 8965) == (b'EVTS', 112, 96, b'SNDXAHER')
    assert struct.unpack_from('<4sIiI', bodies[caster], 9069) == (b'KEVT', 1, -1, 33)
    assert sound_events(bodies[caster]) == {'AHER'}
    textures = [normalize(path) for path in model_dependencies(bodies[caster])]
    assert textures == [r'textures\yellow_glow_dim2.blp', r'textures\yellow_star_dim.blp', r'textures\firering4.blp']
    assert {caster, audio, *textures} <= set(data['resources'])
    for path in textures:
        assert combat.read(path)[:4] == b'BLP1'
    panel = config['quick']
    assert panel['model'] == quick and panel['sequence'] == 'Cast' and panel['nonLooping'] is False
    assert panel['sequenceIndex'] == panel['beginMs'] == 0
    assert panel['durationMs'] == panel['globalSequenceMs'] == panel['endMs'] == 2000
    assert panel['particle'] == particle and panel['border'] == border
    assert panel['numberOverlay'] == overlay and panel['numberHeightMillionths'] == 9000
    assert panel['overlaySizeMillionths'] == 15625 and panel['numberOffsetYMillionths'] == -600
    assert panel['numberAnchor'] == 4 and panel['overlayAnchor'] == 8
    assert panel['buttonXMillionths'] == 3750 and panel['buttonYMillionths'] == -26250
    assert panel['buttonSizeMillionths'] == 38000
    assert data['topPanel']['font']['file'] == r'fonts\dota-master.ttf'
    assert struct.unpack_from('<4sI4s', bodies[quick], 396) == (b'SEQS', 132, b'Cast')
    assert struct.unpack_from('<II4xI', bodies[quick], 484) == (0, 2000, 0)
    assert struct.unpack_from('<4sII', bodies[quick], 536) == (b'GLBS', 4, 2000)
    assert struct.unpack_from('<I', bodies[quick], 588)[0] == 1
    assert not sound_events(bodies[quick])
    assert [normalize(path) for path in model_dependencies(bodies[quick])] == [particle, border]
    for path, size in [(particle, 16), (border, 64), (overlay, 32)]:
        assert struct.unpack_from('<4s8xII', bodies[path]) == (b'BLP1', size, size)
    emitters = []
    for offset in range(1876, 3360, 371):
        size, node, name = struct.unpack_from('<II80s', bodies[quick], offset)
        assert size == 371 and node == 164 and struct.unpack_from('<I', bodies[quick], offset + 4 + node + 155)[0] == 0
        emitters.append(name.partition(b'\0')[0].decode())
    return {'casterTextures': textures, 'particleNodes': emitters}


def check_audio(data, bodies):
    lookup = slk(bodies[lookups])['AHER']
    sound = slk(bodies[sounds])[lookup['SoundLabel']]
    record = data['modelSounds']['AHER']
    assert lookup['SoundLabel'] == sound['SoundName'] == 'LevelUp'
    assert record['definition'] == sound and record['lookup'] == lookup
    assert record['available'] and record['missingFiles'] == []
    assert set(record['models']) == {caster, r'effects\unholystrikex2c.mdx'}
    assert data['sounds'][record['key']] == [audio] and data['source']['sounds'][record['key']]['file'] == audio
    assert [key for key, group in data['sounds'].items() if audio in group] == ['model:AHER']
    assert sound['Flags'] == 'WANT3D,CHANNELFULLPREEMPT'
    assert [int(sound[key]) for key in ('Volume', 'Pitch', 'PitchVariance', 'Channel', 'MinDistance', 'MaxDistance', 'DistanceCutoff')] == [127, 1, 0, 11, 600, 10000, 3000]
    with wave.open(io.BytesIO(bodies[audio])) as clip:
        assert (clip.getframerate(), clip.getnchannels(), clip.getsampwidth(), clip.getnframes()) == (22050, 1, 2, 60160)
        checksum = digest(clip.readframes(clip.getnframes()))
    assert checksum == '607bfe0aa6544fc324ee75ad69d26cf9dda7e273823de3a2cb0fa4c5fc94d174'
    return {'file': audio, 'pcmSha256': checksum, 'definition': sound, 'lookup': lookup}


def negative_cases(combat, data, bodies, build):
    rejected = []

    def reject(name, context):
        before = set(combat.resources)
        with context:
            try:
                build(combat, data)
            except ValueError as error:
                rejected.append({'case': name, 'error': str(error)})
            else:
                raise AssertionError('Accepted invalid level feedback: ' + name)
        assert before == combat.resources

    read = combat.read

    def damaged(name, path, content):
        assert bodies[path] != content, name
        reject(name, patch.object(combat, 'read', lambda key: content if normalize(key) == normalize(path) else read(key)))

    def replace_integer(name, path, position, value):
        raw = bodies[path]
        damaged(name, path, raw[:position] + struct.pack('<I', value) + raw[position + 4:])

    reject('missing hero ability', patch.dict(combat.tables['AbilityData'], {'AHer': {}}))
    damaged('missing caster art', common, bodies[common].replace(b'[AHer]', b'[Axxx]'))
    damaged('wrong attachment', common, bodies[common].replace(b'[AHer]', b'[AHer]\r\nCasterattach=chest'))
    damaged('other model sharing AHER', common, bodies[common].replace(rb'Abilities\Spells\Other\Levelup\LevelupCaster.mdl', rb'Effects\UnholyStrikeX2C.mdl'))
    raw = bodies[caster]
    damaged('model header', caster, b'BAD!' + raw[4:])
    damaged('truncated event', caster, raw[:-1])
    damaged('duplicate event', caster, raw + raw[8965:])
    damaged('wrong sequence', caster, raw.replace(b'Stand\0', b'Birth\0'))
    damaged('event track', caster, raw.replace(b'KEVT', b'KXXX'))
    damaged('event identity', caster, raw.replace(b'SNDXAHER', b'SNDXAHXX'))
    replace_integer('empty sequence', caster, 488, 0)
    replace_integer('reversed sequence', caster, 484, 1868)
    replace_integer('looping caster', caster, 496, 0)
    replace_integer('event node size', caster, 8973, 97)
    replace_integer('event count', caster, 9073, 2)
    replace_integer('external event clock', caster, 9077, 0)
    replace_integer('event after animation', caster, 9081, 1868)
    record = data['modelSounds']['AHER']
    for name, fields in [
        ('event disabled', {'available': False}),
        ('missing audio', {'missingFiles': [audio]}),
        ('unrelated model', {'models': [r'effects\unholystrikex2c.mdx']}),
        ('wrong sound label', {'lookup': dict(record['lookup'], SoundLabel='SomethingElse')}),
        ('wrong hearing range', {'definition': dict(record['definition'], DistanceCutoff='3001')}),
    ]:
        reject(name, patch.dict(record, fields))
    reject('wrong audio file', patch.dict(data['sounds'], {'model:AHER': [caster]}))
    for resource in (audio, caster, r'textures\yellow_star_dim.blp'):
        reject('unregistered ' + resource, patch.object(combat, 'resources', combat.resources - {resource}))
    damaged('wrong quick model', skin, bodies[skin].replace(b'HeroBarPointModel=', b'OtherModel='))
    damaged('overridden quick model', 'war3mapSkin.txt', bodies['war3mapSkin.txt'].replace(b'[CustomSkin]', b'[CustomSkin]\r\nHeroBarPointModel=other.mdl'))
    damaged('quick sequence', quick, bodies[quick].replace(b'Cast\0', b'Hide\0'))
    replace_integer('quick stopped looping', quick, 496, 1)
    replace_integer('quick clock mismatch', quick, 544, 1999)
    replace_integer('wrong border index', quick, 588, 0)
    replace_integer('wrong particle index', quick, 2199, 1)
    replace_integer('missing emitter size', quick, 1876, 0)
    damaged('incorrect border', quick, bodies[quick].replace(b'HeroLevel-Border', b'HeroLevel-Button'))
    damaged('missing numeric overlay', skin, bodies[skin].replace(b'CommandButtonNumberOverlay=', b'OtherOverlay='))
    damaged('missing number height', misc, bodies[misc].replace(b'CommandButtonNumber=', b'UnusedNumber='))
    return rejected


def main():
    report = {'passed': False, 'nativeRuntimeObserved': False}
    try:
        combat, data, checksum = load_sources()
        bodies = check_origin(combat, data)
        report.update({'mapSha256': data['source']['mapSha256'], 'inputSha256': checksum,
                       'engineSha256': digest((base / 'source/Game.dll').read_bytes())})
        assert report['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
        from level_up import build_level_up
        initial = digest(encoded(data))
        original = set(combat.resources) - additions
        combat.resources = set(original)
        config = build_level_up(combat, data)
        assert combat.resources == original | additions
        assert not combat.generated_assets
        report.update(check_assets(combat, data, bodies, config))
        report['sound'] = check_audio(data, bodies)
        report['rejected'] = negative_cases(combat, data, bodies, build_level_up)
        assert build_level_up(combat, data) == config
        assert combat.resources == original | additions and initial == digest(encoded(data))
        if 'levelUp' in data:
            assert config == data['levelUp'] and set(data['resources']) == combat.resources
        report.update({'candidateRegistered': 'levelUp' in data, 'configSha256': digest(encoded(config)),
                       'added': sorted(additions), 'addedBytes': sum(len(bodies[name]) for name in additions),
                       'members': {k: combat.members[k] for k in [*bodies, *report['casterTextures']]},
                       'evidence': {archive.path.name: archive.evidence for archive in combat.store.archives}})
        save('data.json', config)
        report['passed'] = True
    except Exception as error:
        report['error'] = type(error).__name__ + ': ' + str(error)
        raise
    finally:
        save('result.json', report)
    print(json.dumps({'passed': report['passed'], 'configSha256': report['configSha256'], 'addedBytes': report['addedBytes'], 'rejected': len(report['rejected'])}))


if __name__ == '__main__':
    main()
