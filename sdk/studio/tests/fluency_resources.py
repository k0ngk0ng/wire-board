import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import time

CPU_KEYS = ('usage_usec', 'user_usec', 'system_usec', 'nr_periods', 'nr_throttled', 'throttled_usec')


def cpu_counters(raw):
    values = {}
    for line in raw.splitlines():
        parts = line.split()
        if not parts or parts[0] not in CPU_KEYS:
            continue
        if len(parts) != 2 or parts[0] in values or not re.fullmatch(r'[0-9]+', parts[1]):
            raise ValueError('invalid CPU counter')
        values[parts[0]] = int(parts[1])
    if set(values) != set(CPU_KEYS):
        raise ValueError('missing CPU counter')
    return values


def optional_integer(path):
    try:
        value = path.read_text().strip()
        return int(value) if re.fullmatch(r'[0-9]+', value) else None
    except OSError:
        return None


def pids_rejections(path):
    try:
        value = path.read_text().strip()
        match = re.fullmatch(r'max\s+([0-9]+)', value)
        return int(match[1]) if match else None
    except OSError:
        return None


def cpu_affinity(path):
    try:
        raw = path.read_text().strip()
    except OSError:
        return None
    if len(raw) > 4096 or not re.fullmatch(r'[0-9]+(?:-[0-9]+)?(?:,[0-9]+(?:-[0-9]+)?)*', raw):
        return None
    values = set()
    for part in raw.split(','):
        limits = [int(value) for value in part.split('-')]
        first, last = limits[0], limits[-1]
        if first > last or last > 65535 or last - first >= 1024:
            return None
        current = set(range(first, last + 1))
        if values & current or len(values) + len(current) > 1024:
            return None
        values.update(current)
    return sorted(values)


def process_role(process):
    name = (process / 'comm').read_text().strip()
    try:
        executable = (process / 'exe').readlink().name
    except OSError:
        executable = name
    if executable == 'fluency-host':
        return 'rules'
    if executable.startswith(('chrome', 'chromium', 'headless_shell')):
        return 'chrome'
    return 'node' if executable == 'node' else 'other'


def snapshot(pid, proc_root=Path('/proc'), cgroup_root=Path('/sys/fs/cgroup')):
    lines = (proc_root / str(pid) / 'cgroup').read_text().splitlines()
    groups = [line[3:] for line in lines if line.startswith('0::')]
    if len(groups) != 1:
        raise ValueError('unavailable cgroup2')
    group = (cgroup_root / groups[0].lstrip('/')).resolve()
    if not group.is_relative_to(cgroup_root.resolve()):
        raise ValueError('cgroup outside declared root')
    cpu = cpu_counters((group / 'cpu.stat').read_text())
    processes = []
    for text in (group / 'cgroup.procs').read_text().splitlines():
        if not re.fullmatch(r'[1-9][0-9]*', text):
            continue
        child = proc_root / text
        try:
            role = process_role(child)
            stat = (child / 'stat').read_text().rpartition(') ')[2].split()
            status = (child / 'status').read_text()
            rss = re.search(r'^VmRSS:\s+([0-9]+) kB$', status, re.M)
            threads = re.search(r'^Threads:\s+([0-9]+)$', status, re.M)
            processes.append({'pid': int(text), 'role': role, 'startTicks': int(stat[19]), 'cpuTicks': int(stat[11]) + int(stat[12]), 'rssKiB': int(rss[1]) if rss else None, 'threads': int(threads[1]) if threads else None})
        except (OSError, ValueError, IndexError):
            continue
    return {'cpu': cpu, 'effectiveCPUs': cpu_affinity(group / 'cpuset.cpus.effective'), 'memoryCurrentBytes': optional_integer(group / 'memory.current'), 'memoryPeakBytes': optional_integer(group / 'memory.peak'), 'pidsCurrent': optional_integer(group / 'pids.current'), 'pidsPeak': optional_integer(group / 'pids.peak'), 'pidsLimit': optional_integer(group / 'pids.max'), 'pidsRejected': pids_rejections(group / 'pids.events'), 'processes': processes}


def container_metadata(raw):
    value = json.loads(raw)
    if not isinstance(value, dict) or any(type(value.get(key)) is not int or value[key] < 0 for key in ['pid', 'nanoCPUs', 'memoryBytes']) or value['pid'] == 0:
        raise ValueError('invalid container limits')
    if value.get('args') != ['/kit/tool/fluency-host.mjs']:
        return None
    return value


def output_path(path, workspace):
    target = path.resolve()
    base = workspace.resolve() / '.local/kakutou/latency/evidence'
    if not target.is_relative_to(base) or target.name != 'cpu.jsonl' or not re.fullmatch(r'ci-v[1-9][0-9]*', target.parent.name):
        raise ValueError('resource output outside task evidence')
    return target


def docker(command):
    return subprocess.check_output(['docker', *command], text=True, stderr=subprocess.DEVNULL, timeout=2)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    parser.add_argument('--seconds', type=int, default=900)
    args = parser.parse_args()
    if not 1 <= args.seconds <= 900:
        parser.error('resource observer requires 1..900 seconds')
    target = output_path(args.output, Path.cwd())
    target.parent.mkdir(parents=True, exist_ok=True)
    os.umask(0o077)
    deadline = time.monotonic_ns() + args.seconds * 1000000000
    containers = {}
    iteration = 0
    with target.open('x', encoding='utf8', buffering=1) as stream:
        stream.write(json.dumps({'version': 1, 'diagnosticOnly': True, 'hostLogicalCPUs': os.cpu_count(), 'clockTicksPerSecond': os.sysconf('SC_CLK_TCK')}) + '\n')
        while time.monotonic_ns() < deadline and stream.tell() < 8 << 20:
            if iteration % 5 == 0:
                containers = {}
                try:
                    identifiers = docker(['ps', '--no-trunc', '--filter', 'name=joyverse-verify-', '--format', '{{.ID}}']).splitlines()
                    pattern = '{"pid":{{.State.Pid}},"nanoCPUs":{{.HostConfig.NanoCpus}},"memoryBytes":{{.HostConfig.Memory}},"cpusetCPUs":{{json .HostConfig.CpusetCpus}},"args":{{json .Args}}}'
                    for identifier in identifiers:
                        if not re.fullmatch(r'[0-9a-f]{64}', identifier):
                            continue
                        try:
                            value = container_metadata(docker(['inspect', '--format', pattern, identifier]))
                            if value is not None:
                                containers[identifier] = value
                        except (OSError, ValueError, subprocess.SubprocessError):
                            continue
                except (OSError, subprocess.SubprocessError):
                    stream.write(json.dumps({'atUnixNS': time.time_ns(), 'unavailable': 'docker'}) + '\n')
            for identifier, metadata in containers.items():
                row = {'atUnixNS': time.time_ns(), 'container': identifier[:16], 'nanoCPUs': metadata['nanoCPUs'], 'requestedCPUs': metadata.get('cpusetCPUs'), 'memoryLimitBytes': metadata['memoryBytes']}
                try:
                    row.update(snapshot(metadata['pid']))
                except (OSError, ValueError):
                    row['unavailable'] = 'cgroup'
                stream.write(json.dumps(row) + '\n')
            iteration += 1
            time.sleep(0.1)


if __name__ == '__main__':
    main()
