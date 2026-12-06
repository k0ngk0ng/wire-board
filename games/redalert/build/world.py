import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from source import DEFAULT_SOURCE, LOCAL, ROOT, local_path, read_manifest, verify


def cmake_sources(source, name, variable):
    text = (source / name / 'CMakeLists.txt').read_text()
    match = re.search(r'set\(' + variable + r'\s+([\s\S]*?)\n\)', text)
    if match is None:
        raise ValueError('source list not found: ' + variable)
    return [name + '/' + item for item in match[1].split() if item.endswith('.cpp') and '$' not in item]


def replace_function(text, signature, body):
    start = text.index(signature)
    opening = text.index('{', start)
    position = opening + 1
    depth = 1
    while depth:
        if text[position] == '{':
            depth += 1
        elif text[position] == '}':
            depth -= 1
        position += 1
    return text[:opening] + '{\n' + body + '\n}' + text[position:]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--out', type=Path, default=LOCAL / 'build/world')
    args = parser.parse_args()
    source = local_path(args.source)
    output = local_path(args.out)
    compiler = Path(os.environ.get('REDALERT_WASI_CXX', ''))
    if not compiler.is_file():
        raise ValueError('set REDALERT_WASI_CXX to a WASI SDK clang++')
    verify(source, read_manifest())
    commit = subprocess.check_output(['git', '-C', str(source), 'rev-parse', 'HEAD'], text=True).strip()
    if commit != read_manifest()['commit'] or subprocess.check_output(['git', '-C', str(source), 'status', '--porcelain'], text=True).strip():
        raise ValueError('complete source identity changed or is dirty')
    for directory in [output, output / 'objects', output / 'generated', output / 'tmp']:
        local_path(directory).mkdir(parents=True, exist_ok=True)
    generated = output / 'generated'
    units = cmake_sources(source, 'redalert', 'REDALERT_SRC') + cmake_sources(source, 'common', 'COMMON_SRC') + cmake_sources(source, 'common', 'COMMONR_SRC')
    units = [name for name in units if name not in ['common/wwkeyboard_win32.cpp']]
    units += ['redalert/dllinterface.cpp', 'redalert/sidebarglyphx.cpp', 'common/file_posix.cpp']
    git_info = (source / 'common/gitinfo.cpp.in').read_text()
    for name, value in {'GIT_HEAD_SHA1': commit, 'GIT_HEAD_SHORT_SHA1': commit[:8], 'GIT_COMMIT_DATE_ISO8601': '', 'GIT_AUTHOR_NAME': '', 'GIT_TAG': '', 'GIT_COMMIT_TSTAMP': '0', 'GIT_IS_DIRTY': 'false', 'GIT_RETRIEVED_STATE': 'true', 'GIT_REV_LIST_COUNT': '0'}.items():
        git_info = git_info.replace('@' + name + '@', value)
    (generated / 'gitinfo.cpp').write_text(git_info)
    startup = (source / 'redalert/startup.cpp').read_text()
    startup = replace_function(startup, 'int DLL_Startup(const char* command_line_in)', 'RunningAsDLL = true;\nchar name[] = "/game/vanillara";\nchar* args[] = {name};\nreturn main(1, args);')
    startup = startup.replace('int main(int argc, char* argv[])', 'int raOriginalStartup(int argc, char* argv[])').replace('int main(int, char*[]);', 'int raOriginalStartup(int, char*[]);').replace('return main(1, args);', 'return raOriginalStartup(1, args);')
    (generated / 'startup.cpp').write_text(startup)
    interface = (source / 'redalert/dllinterface.cpp').read_text()
    interface += '\nextern "C" void raWorldAdjustView() { DLLExportClass::Adjust_Internal_View(true); }\nextern "C" void raWorldResetPlayerContext() { DLLExportClass::Set_Player_Context(1, true); }\n'
    (generated / 'dllinterface.cpp').write_text(interface)
    rules = (source / 'redalert/rules.cpp').read_text()
    rules += '\nextern "C" void raWorldInitDifficulty() { const char* sections[] = {"Easy", "Normal", "Difficult"}; for (int index = 0; index < 3; ++index) { CCINIClass defaults; defaults.Put_Fixed(sections[index], "Firepower", 1); Difficulty_Get(defaults, Rule.Diff[index], sections[index]); Difficulty_Get(RuleINI, Rule.Diff[index], sections[index]); } }\n'
    (generated / 'rules.cpp').write_text(rules)
    queue = (source / 'redalert/queue.cpp').read_text()
    queue += '\nextern "C" unsigned int raWorldCRC() { Compute_Game_CRC(); return GameCRC; }\n'
    (generated / 'queue.cpp').write_text(queue)
    anim = (source / 'redalert/anim.cpp').read_text(encoding='latin-1')
    anim_patches = [
        ('bool render_legacy = !IsInvisible && (Class->VirtualAnim == ANIM_NONE || window != WINDOW_VIRTUAL);', 'bool render_legacy = !IsInvisible;'),
        ('bool render_virtual = Target_Legal(VirtualAnimTarget) && window == WINDOW_VIRTUAL;', 'bool render_virtual = false;'),
        ('if ((window == WINDOW_VIRTUAL) || (Fetch_Stage() < Class->Stages)) {', 'if (Fetch_Stage() < Class->Stages) {'),
    ]
    for before, after in anim_patches:
        if anim.count(before) != 1:
            raise ValueError('expected anim classic render patch target: ' + before)
        anim = anim.replace(before, after, 1)
    (generated / 'anim.cpp').write_text(anim, encoding='latin-1')
    infantry = (source / 'redalert/infantry.cpp').read_text(encoding='latin-1')
    infantry_target = 'const DoInfoStruct* do_controls = (window == WINDOW_VIRTUAL) ? Class->DoControlsVirtual : Class->DoControls;'
    if infantry.count(infantry_target) != 1:
        raise ValueError('expected infantry classic controls target')
    infantry = infantry.replace(infantry_target, 'const DoInfoStruct* do_controls = Class->DoControls;', 1)
    (generated / 'infantry.cpp').write_text(infantry, encoding='latin-1')
    conquer = (source / 'redalert/conquer.cpp').read_text(encoding='latin-1')
    conquer_guard = 'if (shapefile == NULL || shapenum < 0 || shapenum >= Get_Build_Frame_Count(shapefile)) { return; }\n'
    conquer_patches = [
        ('    if (window == WINDOW_VIRTUAL) {\n        if (width == 0)', '    if (window == WINDOW_VIRTUAL) {\n        ' + conquer_guard + '        if (width == 0)'),
        ('    if (window == WINDOW_VIRTUAL) {\n        int width = Get_Build_Frame_Width(shapefile);', '    if (window == WINDOW_VIRTUAL) {\n        ' + conquer_guard + '        int width = Get_Build_Frame_Width(shapefile);'),
    ]
    for before, after in conquer_patches:
        if conquer.count(before) != 1:
            raise ValueError('expected conquer classic shape bounds target')
        conquer = conquer.replace(before, after, 1)
    (generated / 'conquer.cpp').write_text(conquer, encoding='latin-1')
    sdk = compiler.resolve().parent.parent / 'share/wasi-sysroot'
    includes = sdk / 'include/wasm32-wasip1/noeh/c++/v1'
    if not (includes / 'string').is_file():
        raise ValueError('WASI C++ standard headers are missing')
    flags = ['--target=wasm32-wasip1', '-std=c++11', '-O1', '-g0', '-DENGLISH=1', '-DREMASTER_BUILD=1', '-DTRUE_FALSE_DEFINED=1', '-DFIXIT_FAST_LOAD=1', '-DNDEBUG', '-fno-exceptions', '-fno-rtti', '-fms-extensions', '-fdeclspec', '-fsigned-char', '-ffunction-sections', '-fdata-sections', '-fno-delete-null-pointer-checks', '-Wno-ignored-attributes', '-Wno-register', '-Wno-switch', '-Wno-tautological-undefined-compare', '-I' + str(source), '-I' + str(source / 'common'), '-I' + str(source / 'redalert'), '-isystem', str(includes), '-include', str(ROOT / 'games/redalert/native/world-compat.h')]
    environment = dict(os.environ)
    environment.update({'TMPDIR': str(output / 'tmp'), 'TEMP': str(output / 'tmp'), 'TMP': str(output / 'tmp')})
    replacements = {'redalert/startup.cpp': generated / 'startup.cpp', 'redalert/dllinterface.cpp': generated / 'dllinterface.cpp', 'redalert/rules.cpp': generated / 'rules.cpp', 'redalert/queue.cpp': generated / 'queue.cpp', 'redalert/anim.cpp': generated / 'anim.cpp', 'redalert/infantry.cpp': generated / 'infantry.cpp', 'redalert/conquer.cpp': generated / 'conquer.cpp'}
    paths = [(name, replacements.get(name, source / name)) for name in units]
    paths.append(('generated/gitinfo.cpp', generated / 'gitinfo.cpp'))
    paths.append(('native/world-host.cpp', ROOT / 'games/redalert/native/world-host.cpp'))
    paths.append(('native/world-bridge.cpp', ROOT / 'games/redalert/native/world-bridge.cpp'))
    paths.append(('native/world-assets.cpp', ROOT / 'games/redalert/native/world-assets.cpp'))
    records = []

    def compile_unit(item):
        name, path = item
        target = output / 'objects' / (name.replace('/', '-') + '.o')
        result = subprocess.run([str(compiler), *flags, '-c', str(path), '-o', str(target)], env=environment, capture_output=True, text=True)
        return {'file': name, 'passed': result.returncode == 0, 'diagnostics': result.stderr}, target

    objects = []
    for record, target in concurrent.futures.ThreadPoolExecutor(max_workers=4).map(compile_unit, paths):
        records.append(record)
        objects.append(target)
        print(('PASS ' if record['passed'] else 'FAIL ') + record['file'], flush=True)
    (output / 'compile-results.json').write_text(json.dumps(records, indent=2) + '\n')
    failures = [item for item in records if not item['passed']]
    if failures:
        for item in failures:
            print(item['file'] + '\n' + item['diagnostics'][-5000:], file=sys.stderr)
        raise ValueError(str(len(failures)) + ' original translation units failed')
    exports = ['raWorldSetClock', 'raWorldInitialize', 'raWorldStart', 'raWorldAdvance', 'raWorldOverview', 'raWorldLastMessage', 'raWorldView', 'raWorldAction', 'CNC_Version', 'CNC_Init', 'CNC_Set_Multiplayer_Data', 'CNC_Start_Custom_Instance', 'CNC_Advance_Instance', 'CNC_Get_Game_State', 'CNC_Handle_Input', 'CNC_Handle_Game_Request', 'CNC_Save_Load', 'CNC_Clear_Object_Selection', 'CNC_Handle_Player_Switch_To_AI']
    exports += ['raWorldFileName', 'raWorldReadFile', 'raWorldFileData', 'raWorldDecodeAsset', 'raWorldAssetPixels', 'raWorldPalette', 'raWorldRemaps']
    exports += ['raWorldMap']
    exports += ['raWorldControlView', 'raWorldCRC', 'raWorldDebugUnits', 'raWorldAudio', 'raWorldConfigurePlayer', 'raWorldConfigureMap']
    common_objects = [target for record, target in zip(records, objects) if record['file'].startswith(('common/', 'generated/'))]
    redalert_objects = [target for record, target in zip(records, objects) if not record['file'].startswith(('common/', 'generated/'))]
    archive = output / 'libcommon.a'
    subprocess.run([str(compiler.resolve().parent / 'llvm-ar'), 'rcs', str(archive), *map(str, common_objects)], env=environment, check=True)
    target = output / 'world.pending.wasm'
    command = [str(compiler), '--target=wasm32-wasip1', '-fno-exceptions', '-nostartfiles', *map(str, redalert_objects), str(archive), '-L' + str(sdk / 'lib/wasm32-wasip1/noeh'), '-lc++', '-lc++abi', '-Wl,--no-entry', '-Wl,--error-limit=0', '-Wl,--export=__wasm_call_ctors', '-Wl,--initial-memory=67108864', '-Wl,--max-memory=134217728', '-Wl,--stack-first', '-Wl,-z,stack-size=1048576', *['-Wl,--export=' + name for name in exports], '-o', str(target)]
    subprocess.run(command, env=environment, check=True)
    target.replace(output / 'world.wasm')
    data = (output / 'world.wasm').read_bytes()
    identity = {'schema': 1, 'sourceCommit': commit, 'playable': False, 'translationUnits': [item['file'] for item in records], 'exports': exports, 'wasmSHA256': hashlib.sha256(data).hexdigest(), 'wasmSize': len(data)}
    (output / 'world-build.json').write_text(json.dumps(identity, indent=2) + '\n')
    print(json.dumps(identity))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
