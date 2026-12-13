import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import zipfile

from prepare_server import verified_inputs

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / '.local/redalert'
OUTPUT = LOCAL / 'verification/ci'
BUDGET_MS = 27 * 60 * 1000


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--frontend-only', action='store_true')
    parser.add_argument('--extended', action='store_true')
    args = parser.parse_args()
    if args.frontend_only and args.extended:
        parser.error('frontend-only and extended are mutually exclusive')
    for path in [OUTPUT, LOCAL / 'tmp/go', LOCAL / 'cache/go-build', LOCAL / 'cache/go-mod']:
        path.mkdir(parents=True, exist_ok=True)
    environment = dict(os.environ, GOCACHE=str(LOCAL / 'cache/go-build'), GOMODCACHE=str(LOCAL / 'cache/go-mod'), GOTMPDIR=str(LOCAL / 'tmp/go'), TMPDIR=str(LOCAL / 'tmp'), GOTOOLCHAIN='local', GOTELEMETRY='off', GOENV='off')
    started = time.monotonic_ns()
    standard = [(2, False), (8, False), (8, True)]
    deferred = [(players, False) for players in range(3, 8)]
    cases = [] if args.frontend_only else standard + (deferred if args.extended else [])
    report = {'passed': False, 'frontendOnly': args.frontend_only, 'suite': 'extended' if args.extended else 'standard', 'budgetMS': BUDGET_MS, 'botCases': [{'players': players, 'teams': teams} for players, teams in cases], 'deferredBotCases': [{'players': players, 'teams': teams} for players, teams in deferred] if not args.frontend_only and not args.extended else [], 'workers': 2 if args.extended else 1, 'downloadedBytes': 0, 'checks': []}
    report_lock = threading.Lock()

    def run(command, extra=None):
        with report_lock:
            index = len(report['checks'])
            row = {'command': command, 'passed': False, 'log': str((OUTPUT / (str(index) + '.log')).relative_to(ROOT))}
            report['checks'].append(row)
        print('RUN ' + ' '.join(command), flush=True)
        try:
            with (ROOT / row['log']).open('w') as log:
                remaining = BUDGET_MS - (time.monotonic_ns() - started) // 1000000
                if remaining <= 0:
                    raise TimeoutError('redalert CI total budget exhausted')
                result = subprocess.run(command, cwd=ROOT, env={**environment, **(extra or {})}, stdout=log, stderr=subprocess.STDOUT, timeout=remaining / 1000)
            if result.returncode != 0:
                print((ROOT / row['log']).read_text()[-16000:], flush=True)
                raise ValueError('redalert CI failed: ' + row['log'])
            row['passed'] = True
        except Exception as failure:
            row['error'] = str(failure)
            raise

    try:
        bodies, identity = verified_inputs()
        report['coreSHA256'] = identity['core']['sha256']
        core = LOCAL / 'verification/world-build/core/world.wasm'
        core.parent.mkdir(parents=True, exist_ok=True)
        core.write_bytes(bodies['core'])
        archive = LOCAL / 'verification/rules-data/resources'
        archive.mkdir(parents=True, exist_ok=True)
        (archive / 'rules.zip').write_bytes(bodies['rules'])
        rules = OUTPUT / 'rules'
        rules.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive / 'rules.zip') as package:
            expected_rules = sorted(['LOCAL.MIX', 'EIGHT.MPR', 'PATHBYND.MPR', 'CENTRAL.MPR', 'OREGARDN.MPR', 'NEARFAR.MPR', 'OPENWAR.MPR', 'DESOLATE.MPR', 'NORTHNW.MPR', 'SUPORE.MPR', 'ARENAVAL.MPR', 'BRIDGEHD.MPR', 'COMBATZN.MPR', 'THEBERG.MPR', 'WATCHSTP.MPR'])
            if sorted(package.namelist()) != expected_rules:
                raise ValueError('unexpected redalert CI rules')
            for name in package.namelist():
                (rules / name).write_bytes(package.read(name))
                (archive / name).write_bytes(package.read(name))
        world = LOCAL / 'verification/world'
        world.mkdir(parents=True, exist_ok=True)
        environment.update(REDALERT_WORLD_WASM=str(core), REDALERT_WORLD_ASSETS=str(rules), REDALERT_RULES_ASSETS=str(archive), REDALERT_WORLD_REPORT=str(world / 'result.json'), REDALERT_PRODUCTION_DIR=str(OUTPUT / 'server'))
        run([sys.executable, '-B', 'games/redalert/build/lint.py'])
        run([sys.executable, '-B', 'games/redalert/tests/lint_e2e_test.py'])
        run([sys.executable, '-B', 'games/redalert/tests/ci_config_test.py'])
        run([sys.executable, '-B', 'games/redalert/tests/ci_budget_e2e_test.py'])
        run(['node', 'games/redalert/tests/assets_runtime_e2e_test.mjs'])
        run(['node', 'games/redalert/tests/radar_geometry_test.mjs'])
        run(['node', 'games/redalert/tests/cursors_e2e_test.mjs'])
        run(['node', 'games/redalert/tests/input_e2e_test.mjs'])
        run(['node', 'games/redalert/tests/publication_e2e_test.mjs'])
        if not args.frontend_only:
            run([sys.executable, '-B', 'games/redalert/build/prepare_server.py', '--out', str(OUTPUT / 'server')])
            direct = '^Test(?:Bot|UnitReference|PlacementBitmaskBoundaries|Original(?:EightHouse|OwnedStructureSale|ObjectTargetCommand|WorldCheckpointIsolation|WorldRestoreAllocation|ConstructionYardFirstHit|CompositeCommandOwnership|AudioEventsAreBoundedAndSeatFiltered|ResourceTerrainRespectsSeatVision|ShroudAndNonZeroAnchorPlacement|ProductionHoldResumeAndCancel|CombatFramesWithinClassicBounds))'
            run(['go', 'test', '-json', '-count=1', '-timeout=5m', './games/redalert/engine', '-run', direct], {'REDALERT_RULES_ASSETS': str(rules)})
            zipped = '^TestOriginal(?:ConfiguredEightSeats|PlayerCountStartCandidates|CommandReplayWithDifferentRenderSchedules|NuclearProductionAndLaunch|ChronosphereTwoStage|MultiMapConfiguredStart)E2E$'
            run(['go', 'test', '-json', '-count=1', '-timeout=10m', './games/redalert/engine', '-run', zipped], {'REDALERT_WORLD_ASSETS': str(archive)})
            run(['go', 'test', '-json', '-count=1', '-timeout=3m', './games/redalert/server', './internal/production', './internal/server', '-run', '^Test(?:ProductionBundleIdentityAndLifecycleE2E|RedalertProductionRegistryLifecycleE2E|RedalertUnfilledRoomStartE2E|RedalertAuthenticatedEightSeatStreamE2E|RedalertEightSeatNetworkBudgetE2E|RedalertOneVsThreeStreamEfficiencyE2E|RedalertConcurrentRoomsWithSlowSeatE2E|ModuleDefaultFullscreenPreservesAdminChoiceE2E|RealtimePrivateClockPreservesCommandCursorE2E|TeamResultBoundaries)'])
            run(['go', 'test', '-race', '-json', '-count=1', '-timeout=5m', './internal/server', '-run', '^Test(?:RedalertAuthenticatedEightSeatStreamE2E|RealtimePrivateClockPreservesCommandCursorE2E)$'])
            for name in ['lockstep', 'prediction', 'eight_seat_playback', 'client_perf_and_art', 'audio_runtime', 'special_replay', 'observation_runtime']:
                run(['node', 'games/redalert/tests/' + name + '_e2e_test.mjs'])
            def complete_game(case):
                players, teams = case
                folder = OUTPUT / ('bots-' + str(players) + ('-teams' if teams else ''))
                folder.mkdir(parents=True, exist_ok=True)
                run(['go', 'test', '-json', '-count=1', '-timeout=15m', './games/redalert/engine', '-run', '^TestOriginalEightBotsNaturalGameE2E$'], {'REDALERT_BOT_PLAYERS': str(players), 'REDALERT_BOT_TEAMS': '1' if teams else '0', 'REDALERT_WORLD_REPORT': str(folder / 'result.json')})
            if args.extended:
                with ThreadPoolExecutor(max_workers=2) as executor:
                    pending = [executor.submit(complete_game, case) for case in cases]
                    try:
                        for future in as_completed(pending):
                            future.result()
                    except Exception:
                        for future in pending:
                            future.cancel()
                        raise
            else:
                for case in cases:
                    complete_game(case)
        report['passed'] = True
    finally:
        report['elapsedMS'] = (time.monotonic_ns() - started) // 1000000
        (OUTPUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'passed': True, 'checks': len(report['checks']), 'downloadedBytes': 0}))


if __name__ == '__main__':
    main()
