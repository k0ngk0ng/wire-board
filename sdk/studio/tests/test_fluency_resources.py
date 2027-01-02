import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[3]
PARENT = ROOT / '.local/kakutou/latency/tmp/fluency-resource-tests'
PARENT.mkdir(parents=True, exist_ok=True)
SPEC = importlib.util.spec_from_file_location('fluency_resources', Path(__file__).with_name('fluency_resources.py'))
RESOURCE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RESOURCE)


class ResourceTests(unittest.TestCase):
    def test_cpu_counters_preserve_real_zero_and_units(self):
        raw = 'usage_usec 123\nuser_usec 80\nsystem_usec 43\nnr_periods 4\nnr_throttled 0\nthrottled_usec 0\n'
        self.assertEqual(RESOURCE.cpu_counters(raw), {'usage_usec': 123, 'user_usec': 80, 'system_usec': 43, 'nr_periods': 4, 'nr_throttled': 0, 'throttled_usec': 0})
        for bad in [raw.replace('usage_usec 123', 'usage_usec -1'), raw.replace('123', '1.5'), raw.replace('nr_periods 4\n', ''), raw + 'nr_periods 4\n']:
            with self.subTest(raw=bad), self.assertRaises(ValueError):
                RESOURCE.cpu_counters(bad)

    def test_cpu_affinity_records_the_effective_set_and_never_substitutes_zero(self):
        with tempfile.TemporaryDirectory(dir=PARENT) as folder:
            path = Path(folder) / 'cpuset.cpus.effective'
            self.assertIsNone(RESOURCE.cpu_affinity(path))
            for text, expected in [('0-1\n', [0, 1]), ('2,4\n', [2, 4]), ('0-1,4\n', [0, 1, 4]), ('3\n', [3])]:
                path.write_text(text)
                self.assertEqual(RESOURCE.cpu_affinity(path), expected)
            for text in ['', '0,0', '2-1', '-1', '0-65535', '1.5', 'max']:
                path.write_text(text)
                self.assertIsNone(RESOURCE.cpu_affinity(path), text)

    def test_live_snapshot_binds_cgroup_and_process_identity_without_command_or_environment(self):
        with tempfile.TemporaryDirectory(dir=PARENT) as folder:
            root = Path(folder)
            proc, groups = root / 'proc', root / 'cgroup'
            (proc / '17').mkdir(parents=True)
            (proc / '17/cgroup').write_text('0::/owned\n')
            (proc / '17/comm').write_text('fluency-host\n')
            (proc / '17/stat').write_text('17 (fluency-host) S ' + ' '.join(str(n) for n in range(1, 31)))
            (proc / '17/status').write_text('VmRSS:\t125 kB\nThreads:\t7\n')
            (groups / 'owned').mkdir(parents=True)
            (groups / 'owned/cpu.stat').write_text('usage_usec 1\nuser_usec 1\nsystem_usec 0\nnr_periods 2\nnr_throttled 1\nthrottled_usec 50\n')
            (groups / 'owned/cgroup.procs').write_text('17\n')
            (groups / 'owned/memory.current').write_text('456\n')
            (groups / 'owned/memory.peak').write_text('789\n')
            (groups / 'owned/pids.current').write_text('192\n')
            (groups / 'owned/pids.peak').write_text('192\n')
            (groups / 'owned/pids.max').write_text('192\n')
            (groups / 'owned/pids.events').write_text('max 5\n')
            result = RESOURCE.snapshot(17, proc, groups)
            self.assertEqual(result['cpu']['throttled_usec'], 50)
            self.assertEqual(result['memoryCurrentBytes'], 456)
            self.assertEqual(result['memoryPeakBytes'], 789)
            self.assertEqual(result['pidsCurrent'], 192)
            self.assertEqual(result['pidsPeak'], 192)
            self.assertEqual(result['pidsLimit'], 192)
            self.assertEqual(result['pidsRejected'], 5)
            self.assertEqual(result['processes'], [{'pid': 17, 'role': 'rules', 'startTicks': 19, 'cpuTicks': 23, 'rssKiB': 125, 'threads': 7}])
            self.assertNotIn('cmdline', json.dumps(result))
            self.assertNotIn('environ', json.dumps(result))
            (groups / 'owned/cpu.stat').unlink()
            with self.assertRaises((OSError, ValueError)):
                RESOURCE.snapshot(17, proc, groups)

    def test_missing_or_invalid_pid_evidence_is_unknown_and_never_zero(self):
        with tempfile.TemporaryDirectory(dir=PARENT) as folder:
            path = Path(folder) / 'pids.events'
            self.assertIsNone(RESOURCE.pids_rejections(path))
            for text, expected in [('max 0\n', 0), ('max 19\n', 19), ('max -1\n', None), ('max 1.5\n', None), ('max 1\nmax 2\n', None), ('', None)]:
                path.write_text(text)
                self.assertEqual(RESOURCE.pids_rejections(path), expected)

    def test_cgroup_traversal_never_reads_outside_the_declared_root(self):
        with tempfile.TemporaryDirectory(dir=PARENT) as folder:
            root = Path(folder)
            (root / 'proc/1').mkdir(parents=True)
            (root / 'proc/1/cgroup').write_text('0::/../escape\n')
            (root / 'cgroup').mkdir()
            with self.assertRaises(ValueError):
                RESOURCE.snapshot(1, root / 'proc', root / 'cgroup')

    def test_process_roles_use_only_known_executable_names_and_never_expose_paths(self):
        with tempfile.TemporaryDirectory(dir=PARENT) as folder:
            root = Path(folder)
            for executable, expected in [('node', 'node'), ('headless_shell', 'chrome'), ('chrome', 'chrome'), ('fluency-host', 'rules'), ('unknown', 'other')]:
                process = root / executable
                process.mkdir()
                (process / 'comm').write_text('MainThread\n')
                (process / 'exe').symlink_to(root / 'bin' / executable)
                self.assertEqual(RESOURCE.process_role(process), expected)
            (root / 'node/exe').unlink()
            self.assertEqual(RESOURCE.process_role(root / 'node'), 'other')

    def test_container_filter_rejects_other_commands_or_invalid_limits(self):
        value = {'pid': 17, 'nanoCPUs': 2000000000, 'memoryBytes': 2147483648, 'args': ['/kit/tool/fluency-host.mjs']}
        self.assertEqual(RESOURCE.container_metadata(json.dumps(value)), value)
        self.assertIsNone(RESOURCE.container_metadata(json.dumps(dict(value, args=['/kit/tool/build.mjs']))))
        for field, replacement in [('pid', 0), ('pid', True), ('nanoCPUs', '2'), ('memoryBytes', -1)]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                RESOURCE.container_metadata(json.dumps(dict(value, **{field: replacement})))

    def test_output_is_confined_to_the_task_and_does_not_overwrite(self):
        with tempfile.TemporaryDirectory(dir=PARENT) as folder:
            root = Path(folder)
            output = root / '.local/kakutou/latency/evidence/ci-v123/cpu.jsonl'
            self.assertEqual(RESOURCE.output_path(output, root), output.resolve())
            for other in [root / 'outside.jsonl', root / '.local/kakutou/latency/evidence/ci-v123/cpu.txt']:
                with self.assertRaises(ValueError):
                    RESOURCE.output_path(other, root)


if __name__ == '__main__':
    unittest.main()
