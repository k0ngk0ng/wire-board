import ctypes as c
import hashlib
import json
import struct
import sys
from pathlib import Path

from campaign import select
from replay import Replay
from technology import BUILDINGS, HASH, LOCAL, MOBILE, read

OUTPUT = LOCAL / "parity/evidence/rules"
SOURCE = 0xFF1000 + 59 * 140
TARGET = 0xFF1000 + 64 * 140
GRID = 0x7D9C
RETURN = 0x28D6
STACK = 0xFFF600
ROM = read()


def position(x, y):
    return (y * 256 + 128) << 16 | x * 256 + 128


class Cartridge:
    def __init__(self, core):
        self.q = Replay(core)
        self.q.start()
        self.q.tap(3, 120)
        for _ in range(5):
            self.q.tap(5)
        self.q.tap(1, 90)
        select(self.q, ROM[0x20CD6:0x20CE0])
        self.q.step(520)
        self.base = self.q.checkpoint()
        self.reg = self.q.lib.m68k_get_reg
        self.reg.argtypes = [c.c_uint]
        self.reg.restype = c.c_uint
        self.assign = self.q.lib.m68k_set_reg
        self.assign.argtypes = [c.c_uint, c.c_uint]
        self.assign.restype = None
        if (
            ROM[RETURN : RETURN + 2] != bytes.fromhex("60fe")
            or self.byte(SOURCE + 2) != 10
            or self.byte(TARGET + 2) != 10
        ):
            raise ValueError("Unexpected cartridge state")

    def reset(self):
        self.q.restore(self.base)

    def byte(self, address, value=None):
        field = c.c_uint8.from_address(self.q.memory + ((address & 65535) ^ 1))
        if value is not None:
            field.value = value & 255
        return field.value

    def word(self, address, value=None):
        field = c.c_uint16.from_address(self.q.memory + (address & 65535))
        if value is not None:
            field.value = value & 65535
        return field.value

    def long(self, address, value=None):
        if value is not None:
            self.word(address, value >> 16)
            self.word(address + 2, value)
        return self.word(address) << 16 | self.word(address + 2)

    def call(self, address, fmt="", *args):
        self.assign(17, 0x2700)
        self.assign(15, STACK)
        self.long(STACK, RETURN)
        data = struct.pack(">" + fmt, *args)
        for i, (value,) in enumerate(struct.iter_unpack(">H", data)):
            self.word(STACK + 4 + 2 * i, value)
        self.assign(16, address)
        for _ in range(20):
            self.q.step()
            self.q.output.clear()
            if self.reg(16) == RETURN:
                if self.reg(15) != STACK + 4:
                    raise ValueError("unbalanced stack")
                return self.reg(0)
        raise ValueError((hex(address), hex(self.reg(16))))

    def seed(self, n=None):
        if n is not None:
            for i in range(3):
                self.byte(0xE017 + i, n >> (16 - i * 8))
        return self.long(0xE016) & 0xFFFFFF

    def shooter(self, kind, x, y):
        self.long(0xDEA0, SOURCE)
        self.long(0xDE9C, 0x6BC00 + kind * 92)
        self.long(0xC208, SOURCE)
        self.byte(SOURCE + 2, kind)
        self.long(SOURCE + 10, position(x, y))

    def landscape(self, number):
        self.reset()
        if number:
            offset = struct.unpack_from(">I", ROM, 0x1B276 + (number - 1) * 4)[0]
            data = (
                ROM[offset : offset + 4096]
                .replace(b"\xb0", b"\x7f")
                .replace(b"\xc0", b"\xbf")
            )
        else:
            data = bytes([0x8F]) * 4096
        for n, id_ in enumerate(data):
            self.long(GRID + 4 * n, id_ << 16 | 0x800)
        self.word(0xC068, 0)

    def path(self, k, start, goal):
        self.shooter(k, *start)
        self.word(SOURCE + 0x5C, 0xC081 + 256 * goal[1] + 2 * goal[0])
        self.call(
            0x12AAE,
            "HHIHIH",
            64 * start[1] + start[0],
            64 * goal[1] + goal[0],
            0xFFDE5C,
            40,
            0x4526C,
            255,
        )
        result = self.reg(8)
        length = self.word(result + 4)
        if result != 0xFFD6E8 or length > 39:
            raise ValueError("path length")
        steps = [self.byte(0xDE5C + i) for i in range(length)]
        if steps and steps[-1] == 255:
            steps.pop()
        return {
            "kind": MOBILE[k],
            "start": start,
            "goal": goal,
            "steps": steps,
            "score": self.word(result + 2),
        }

    def fire(self, k, dx, dy, hp, seed, volley):
        self.reset()
        self.shooter(k, 32, 32)
        for x in range(20, 45):
            for y in range(20, 45):
                self.long(GRID + 4 * (64 * y + x), 0x8F0800)
        self.long(GRID + 4 * (64 * 32 + 32), 0x8F183C)
        self.long(GRID + 4 * (64 * (32 + dy) + 32 + dx), 0x8F1941)
        self.byte(TARGET + 8, 1)
        self.long(TARGET + 10, position(32 + dx, 32 + dy))
        self.word(SOURCE + 18, hp)
        self.word(SOURCE + 0x5A, 0x4040)
        self.byte(SOURCE + 86, 0)
        self.word(SOURCE + 4, self.word(SOURCE + 4) & 0xFFEF | int(volley) * 16)
        self.seed(seed)
        angle = (
            self.call(0x115F4, "II", self.long(SOURCE + 10), self.long(TARGET + 10))
            & 255
        )
        for off in [105, 106, 108, 109]:
            self.byte(SOURCE + off, angle)
        fired = self.call(0x447E2, "I", 0xFFF820) & 65535
        result = {
            "kind": MOBILE[k],
            "dx": dx,
            "dy": dy,
            "hp": hp,
            "seed": seed,
            "second": volley,
            "fired": bool(fired),
            "angle": angle,
            "delay": self.byte(SOURCE + 86),
            "state": self.seed(),
        }
        if not fired:
            return result
        projectile = 0xFF1000 + 12 * 140
        if not 18 <= self.byte(projectile + 2) <= 24:
            raise ValueError("missing projectile")

        def relative(value):
            return [(value & 65535) - 8320, (value >> 16) - 8320]

        result.update(
            munition=self.byte(projectile + 2),
            damage=self.word(projectile + 18),
            origin=relative(self.long(projectile + 10)),
            impact=relative(self.long(projectile + 78)),
        )
        return result

    def advance(self, projectile, n):
        self.call(0x47FBA, "I", projectile)
        spent = not self.word(projectile + 4) & 1
        remaining = self.byte(projectile + 86)
        if not spent and remaining:
            direction = (
                self.call(
                    0x115F4,
                    "II",
                    self.long(projectile + 10),
                    self.long(projectile + 78),
                )
                & 255
            )
            self.call(0x47E1C, "IHHH", projectile, direction, 0, 0)
            self.byte(projectile + 86, remaining - 1)
        if not spent:
            self.call(0x47E94, "IH", projectile, 0)
            if n % 2:
                self.call(0x47E94, "IH", projectile, 0)
        return spent

    def pair(self, k, dx, dy, seed):
        hp = struct.unpack_from(">H", ROM, 0x6BC00 + k * 92 + 16)[0]
        shot = self.fire(k, dx, dy, hp, seed, False)
        if not shot["fired"]:
            raise ValueError(shot)
        self.byte(TARGET + 2, 9)
        self.word(TARGET + 18, 200)
        bullets = [(0xFF1000 + 12 * 140, 0)]
        impacts = []
        delays = [shot["delay"]]
        ticks = [200]
        second = (shot["delay"] + 1) // 2
        for step in range(1, 22):
            for _ in range(2):
                moving = []
                for p, age in bullets:
                    if self.advance(p, age):
                        effect = self.word(0xD2FC)
                        if not effect:
                            raise ValueError("missing impact")
                        x = self.word(effect + 2) - 8320
                        y = self.word(effect) - 8320
                        if abs(x) > 4096 or abs(y) > 4096:
                            raise ValueError((x, y))
                        impacts.append([step, x, y])
                    else:
                        moving.append((p, age + 1))
                bullets = moving
            ticks.append(self.word(TARGET + 18))
            if step == second:
                self.byte(SOURCE + 86, 0)
                if not self.call(0x447E2, "I", 0xFFF820) & 65535:
                    raise ValueError("no second shot")
                delays.append(self.byte(SOURCE + 86))
                for j in range(12, 16):
                    p = 0xFF1000 + j * 140
                    if (
                        self.word(p + 4) & 1
                        and all(a != p for a, _ in bullets)
                        and self.byte(p + 2) == shot["munition"]
                    ):
                        bullets.append((p, 0))
                        break
                else:
                    raise ValueError("second projectile")
            if not bullets and step >= second:
                break
        if len(impacts) != 2:
            raise ValueError(impacts)
        return {
            "kind": MOBILE[k],
            "dx": dx,
            "dy": dy,
            "seed": seed,
            "ticks": ticks,
            "delays": delays,
            "impacts": impacts,
        }

    def tower(self, k, dx, dy):
        self.reset()
        a = 0xFF51C8
        self.long(0xD5AC, a)
        self.long(0xD5A8, struct.unpack_from(">I", ROM, 0x6B94C + k * 4)[0])
        self.byte(a + 8, 0)
        self.byte(a + 2, k)
        self.long(a + 10, 0x20002000)
        self.word(a + 38, 0x4040)
        self.byte(TARGET + 8, 1)
        self.long(TARGET + 10, position(32 + dx, 32 + dy))
        self.byte(0xF82B, 0)
        self.word(0xF836, 0x1000)
        for x in range(22, 43):
            for y in range(22, 43):
                self.long(GRID + 4 * (64 * y + x), 0x8F0800)
        self.long(GRID + 4 * (64 * (32 + dy) + 32 + dx), 0x8F1941)
        self.seed(0xEC9CC)
        delay = self.call(0xCDD0, "I", 0xFFF820) & 65535
        p = 0xFF1000 + 12 * 140
        if not delay:
            raise ValueError("tower did not fire")
        return {
            "kind": BUILDINGS[k],
            "dx": dx,
            "dy": dy,
            "delay": delay,
            "damage": self.word(p + 18),
            "munition": self.byte(p + 2),
            "angle": self.byte(p + 106),
            "origin": [self.word(p + 12) - 8320, self.word(p + 10) - 8320],
            "impact": [self.word(p + 80) - 8320, self.word(p + 78) - 8320],
            "state": self.seed(),
        }

    def duel(self, k, dx, dy, seed):
        hp = struct.unpack_from(">H", ROM, 0x6BC00 + k * 92 + 16)[0] // 2
        shot = self.fire(k, dx, dy, hp, seed, False)
        if not shot["fired"]:
            raise ValueError((k, dx, dy))
        projectile = 0xFF1000 + 12 * 140
        steps = []
        trace = []
        for n in range(28):
            spent = self.advance(projectile, n)
            trace.append(
                [
                    self.word(projectile + 12) - 8320,
                    self.word(projectile + 10) - 8320,
                    self.byte(projectile + 106),
                    self.word(TARGET + 18),
                ]
            )
            if n % 2 or spent:
                steps.append(self.word(TARGET + 18))
            if spent:
                break
        if not spent:
            raise ValueError((k, dx, dy, trace))
        return {
            "kind": MOBILE[k],
            "dx": dx,
            "dy": dy,
            "seed": seed,
            "steps": steps,
            "trace": trace,
        }

    def damage(self, kind, dx, dy, power):
        self.reset()
        self.word(TARGET + 18, 300)
        self.call(
            0xA934, "HIHH", kind, self.long(TARGET + 10) + (dy << 16) + dx, power, 0
        )
        return [kind, dx, dy, power, 300 - self.word(TARGET + 18)]

    def craters(self, tile, seed):
        self.reset()
        self.seed(seed)
        addr = GRID + 4 * 2080
        self.long(addr, tile << 16 | 0x800)
        ground = self.call(0x57E6, "H", 2080) & 65535
        steps = []
        for _ in range(6):
            self.call(0x273EA, "I", position(32, 32))
            steps.append(
                [
                    self.call(0x57E6, "H", 2080) & 65535,
                    self.word(addr) >> 9,
                    self.seed(),
                ]
            )
        return {"surface": ground, "seed": seed, "steps": steps}

    def foundation(self, k, covered):
        self.reset()
        a = 0xFF51C8
        self.byte(a + 8, 0)
        self.byte(a + 2, k)
        self.byte(a + 3, 255)
        n = 43 + 64 * 45
        size = struct.unpack_from(">H", ROM, 0x6AFA6 + k * 102 + 60)[0]
        width, height = {0: (1, 1), 3: (2, 2), 5: (3, 2), 6: (3, 3)}[size]
        for j in range(width * height):
            tile = 0x7E if j < covered else 0x8F
            self.long(
                GRID + 4 * (n + j % width + 64 * (j // width)), tile << 16 | 0x800
            )
        if not self.call(0xE6CC, "IH", a, n) & 65535:
            raise ValueError((k, covered))
        return [k, covered, self.word(a + 18)]

    def unload(self, hp, cargo):
        self.reset()
        a = 0xFF51C8
        self.long(0xD5AC, a)
        self.long(0xD5A8, 0x6B46E)
        self.byte(a + 8, 0)
        self.byte(a + 2, 12)
        self.word(a + 18, hp)
        self.byte(a + 3, 59)
        self.byte(SOURCE + 2, 16)
        self.byte(SOURCE + 94, cargo)
        old = self.word(0xC09E)
        self.call(0xD068)
        return [hp, cargo, self.byte(SOURCE + 94), self.word(0xC09E) - old]

    def mine(self, tile, cargo, seed):
        self.reset()
        self.shooter(16, 32, 32)
        self.seed(seed)
        self.byte(SOURCE + 94, cargo)
        self.long(GRID + 4 * 2080, tile << 16 | 0x183C)
        ground = self.call(0x57E6, "H", 2080) & 65535
        self.call(0x45A9C)
        return [
            ground,
            cargo,
            seed,
            self.byte(SOURCE + 94),
            self.call(0x57E6, "H", 2080) & 65535,
            self.seed(),
        ]

    def deviation(self, house, k, seed):
        self.reset()
        self.byte(TARGET + 2, k)
        self.byte(TARGET + 8, house)
        self.byte(TARGET + 116, house)
        self.word(0xC274, house)
        self.seed(seed)
        self.call(0x47882, "IH", TARGET, (house + 1) % 3)
        return [
            house,
            k,
            seed,
            self.byte(TARGET + 8),
            self.byte(TARGET + 95),
            self.seed(),
        ]

    def travel(self, k, d, tile, hp):
        self.reset()
        self.shooter(k, 32, 32)
        for y in range(30, 35):
            for x in range(30, 35):
                self.long(GRID + (64 * y + x) * 4, tile << 16 | 0x800)
        self.long(GRID + 4 * 2080, tile << 16 | 0x183C)
        self.word(SOURCE + 0x5C, 0)
        self.word(SOURCE + 0x5A, 0)
        self.word(SOURCE + 18, hp)
        for off in [105, 106, 108, 109]:
            self.byte(SOURCE + off, d * 32)
        surface = self.call(0x57E6, "H", 2080) & 65535
        if not self.call(0x476AE, "I", SOURCE) & 65535:
            raise ValueError((k, d, tile, hp))
        trace = []
        for n in range(160):
            self.call(0x47FBA, "I", SOURCE)
            trace.append([self.word(SOURCE + 12) - 8320, self.word(SOURCE + 10) - 8320])
            if not self.long(SOURCE + 78):
                break
        else:
            raise ValueError("movement timeout")
        return {
            "kind": MOBILE[k],
            "direction": d,
            "surface": surface,
            "hp": hp,
            "trace": trace,
        }

    def moving(self, k, dx, d, seed):
        hp = struct.unpack_from(">H", ROM, 0x6BC00 + k * 92 + 16)[0] // 2
        shot = self.fire(k, dx, 0, hp, seed, False)
        if not shot["fired"]:
            raise ValueError("missing launch")
        self.byte(TARGET + 2, 9)
        self.word(TARGET + 18, 200)
        self.word(TARGET + 0x5C, 0)
        self.word(TARGET + 0x5A, 0)
        for off in [105, 106, 108, 109]:
            self.byte(TARGET + off, d * 32)
        if not self.call(0x476AE, "I", TARGET) & 65535:
            raise ValueError("target movement")
        frames = []
        for i in range(32):
            if self.long(TARGET + 78):
                self.call(0x47FBA, "I", TARGET)
            spent = self.advance(0xFF1000 + 12 * 140, i)
            frames.append(
                [
                    self.word(TARGET + 12) - 8320,
                    self.word(TARGET + 10) - 8320,
                    self.word(TARGET + 18),
                ]
            )
            if spent:
                break
        if not spent:
            raise ValueError("missing landing")
        return {
            "kind": MOBILE[k],
            "dx": dx,
            "direction": d,
            "seed": seed,
            "trace": frames,
        }

    def detonate(self, k, dx, dy, seed):
        self.reset()
        self.shooter(k, 32, 32)
        self.byte(TARGET + 8, 1)
        self.long(TARGET + 10, position(32 + dx, 32 + dy))
        self.seed(seed)
        self.word(TARGET + 18, 5000)
        self.word(SOURCE + 18, 5000)
        self.assign(6, 0)
        old = self.word(0xD2FC)
        self.call(0x446C8 if k == 11 else 0x445EE)
        points = []
        ptr = self.word(0xD2FC)
        while ptr and ptr != old and len(points) < 20:
            points.append([self.word(ptr + 2) - 8320, self.word(ptr) - 8320])
            ptr = self.word(ptr + 14)
        if len(points) != (8 if k == 11 else 1):
            raise ValueError("detonation")
        return {
            "kind": MOBILE[k],
            "dx": dx,
            "dy": dy,
            "seed": seed,
            "d6": 0,
            "damage": 5000 - self.word(TARGET + 18),
            "impacts": points[::-1],
        }


def sample(core):
    machine = Cartridge(core)
    report = {
        "rom": HASH,
        "core": hashlib.sha256(core.read_bytes()).hexdigest(),
        "geometry": [],
        "rng": [],
        "paths": [],
        "shots": [],
        "damage": [],
        "targets": [],
        "speed": [],
    }
    for initial in [0, 1, 0x7FFFFF, 0xFFFFFF, 0x0EC9CC, 0x11F2AB, 0x800001, 0x123456]:
        machine.seed(initial)
        sequence = [[machine.call(0xE42) & 255, machine.seed()] for _ in range(128)]
        report["rng"].append({"seed": initial, "values": sequence})
    for x in range(-12, 13):
        for y in range(-12, 13):
            a = position(32, 32)
            second = position(32 + x, 32 + y)
            distance = machine.call(0x115CE, "II", a, second) & 65535
            heading = machine.call(0x115F4, "II", a, second) & 255
            direction = machine.call(0x1152A, "HH", 2080, 2080 + 64 * y + x) & 255
            report["geometry"].append([x, y, distance, heading, direction])
    machine.reset()
    yard = 0xFF4EB8 + 32 * 98
    for k in [8, 12, 2, 15]:
        machine.byte(yard + 2, k)
        machine.long(yard + 10, position(32, 32))
        for dx, dy in [
            (3, 4),
            (5, 1),
            (-3, -4),
            (-2, 3),
            (5, -3),
            (-3, 7),
            (2, -4),
            (-3, 0),
            (1, 6),
            (7, 7),
        ]:
            machine.shooter(9, 32 + dx, 32 + dy)
            d = machine.call(0x2E0A8, "IH", SOURCE, 0x8020) & 65535
            report["targets"].append(
                {"kind": BUILDINGS[k], "dx": dx, "dy": dy, "distance": d}
            )
    for code in [0, 8, 17, 27]:
        machine.landscape(code)
        for k in [4, 9, 10, 15, 16]:
            for start, goal in [
                ((41, 41), (37, 39)),
                ((41, 41), (42, 45)),
                ((41, 41), (52, 27)),
                ((27, 39), (10, 32)),
                ((5, 6), (16, 24)),
                ((16, 9), (23, 27)),
                ((26, 36), (21, 31)),
                ((45, 21), (39, 41)),
                ((14, 45), (44, 32)),
                ((26, 26), (10, 16)),
                ((9, 28), (22, 18)),
                ((50, 45), (30, 30)),
            ]:
                row = machine.path(k, start, goal)
                report["paths"].append({"map": code, **row})
            if code:
                for j in range(20):
                    start = (5 + (13 * j + 7 * k) % 49, 5 + (29 * j + 19 * k) % 49)
                    goal = (5 + (41 * j + 23 * k) % 49, 5 + (11 * j + 9 * k) % 49)
                    if start != goal:
                        report["paths"].append(
                            {"map": code, **machine.path(k, start, goal)}
                        )
    for k in range(18):
        machine.reset()
        machine.shooter(k, 32, 32)
        for terrain in [0, 1, 2, 3, 5, 6, 7, 8, 9, 10]:
            base = ROM[
                0x6CCAE
                + 28 * terrain
                + struct.unpack_from(">H", ROM, 0x6BC00 + k * 92 + 62)[0]
            ]
            machine.call(0x47F44, "IH", SOURCE, base)
            report["speed"].append(
                [
                    k,
                    terrain,
                    base,
                    machine.byte(SOURCE + 110),
                    machine.byte(SOURCE + 112),
                ]
            )
    for kind in [0, 1, 2, 3, 11]:
        for power in [38, 45, 112, 200]:
            for x, y in [
                (0, 0),
                (63, 0),
                (64, 0),
                (65, 0),
                (96, 64),
                (127, 0),
                (128, 0),
                (191, 0),
                (192, 0),
                (255, 0),
                (256, 0),
                (257, 0),
                (160, 192),
                (240, 256),
                (400, 400),
                (511, 0),
                (512, 0),
            ]:
                report["damage"].append(machine.damage(kind, x, y, power))
    for k in range(1, 16):
        hp = struct.unpack_from(">H", ROM, 0x6BC00 + k * 92 + 16)[0]
        reach = struct.unpack_from(">H", ROM, 0x6BC00 + k * 92 + 82)[0]
        for n in [hp // 2 - 1, hp // 2, hp // 2 + 1, hp]:
            for j in [False, True]:
                report["shots"].append(machine.fire(k, 2, 0, n, 0x0EC9CC, j))
        for dx, dy in [
            (1, 1),
            (2, -1),
            (-1, 2),
            (-1, -1),
            (2, 2),
            (3, 0),
            (3, 2),
            (3, -4),
            (6, 6),
            (9, 1),
            (min(11, reach), 0),
            (min(11, reach + 1), 0),
        ]:
            report["shots"].append(machine.fire(k, dx, dy, hp, 0x11F2AB, False))
    report["duels"] = []
    for k, dx, dy in [
        (9, 4, 0),
        (9, 3, 2),
        (9, -2, -2),
        (10, 4, 0),
        (10, -3, 2),
        (10, 2, -2),
        (11, 4, 2),
        (13, 1, -2),
        (15, 0, -3),
        (4, 1, 0),
        (5, 2, 0),
        (7, 5, 2),
        (7, 3, -3),
        (7, -1, -6),
        (3, 3, 0),
        (12, 3, 0),
    ]:
        for seed in [0xEC9CC, 0x11F2AB]:
            report["duels"].append(machine.duel(k, dx, dy, seed))
    report["pairs"] = [
        machine.pair(k, x, y, 0xEC9CC) for k, x, y in [(10, 4, 0), (7, 8, 0)]
    ]
    report["towers"] = [
        machine.tower(k, x, y)
        for k in [15, 16]
        for x in range(-5, 6)
        for y in range(-5, 6)
        if 0 < max(abs(x), abs(y)) * 2 + min(abs(x), abs(y)) <= 10
    ]
    report["craters"] = [
        machine.craters(t, seed)
        for t in (0x7F, 0x8F, 0x9F, 0xAF, 0xBF, 0xCF)
        for seed in (0xEC9CC, 0x11F2AB)
    ]
    report["foundations"] = [
        machine.foundation(k, n)
        for k, size in [(9, 4), (12, 6), (2, 9), (15, 1)]
        for n in range(size + 1)
    ]
    report["unloading"] = [
        machine.unload(hp, cargo)
        for hp in range(1, 901)
        for cargo in ([1, 2, 100] if hp % 50 == 0 else [100])
    ]
    report["mining"] = [
        machine.mine(tile, cargo, seed)
        for tile in [0x7F, 0xBF, 0xCF]
        for cargo in (0, 1, 50, 98, 99, 100)
        for seed in [
            1,
            0x11F2AB,
            0xEC9CC,
            0x123456,
            0x7FFFFF,
            0xFFFFFF,
            0x800001,
            0x10000,
        ]
    ]
    report["deviation"] = [
        machine.deviation(h, k, seed)
        for h in range(3)
        for k in range(18)
        for seed in [
            1,
            0x11F2AB,
            0xEC9CC,
            0x123456,
            0x7FFFFF,
            0xFFFFFF,
            0x800001,
            0x10000,
        ]
    ]
    report["travel"] = []
    for k in range(2, 18):
        full = struct.unpack_from(">H", ROM, 0x6BC00 + k * 92 + 16)[0]
        for d in range(8):
            for tile in (0x8F, 0x7F, 0x9F, 0xBF):
                report["travel"].append(
                    machine.travel(
                        k, d, tile, [full, full // 2, full // 2 - 1][(d + tile) % 3]
                    )
                )
    report["moving"] = [
        machine.moving(k, x, d, seed)
        for k, x in [(9, 2), (9, 3), (10, 4), (11, 5), (7, 6)]
        for d in (2, 4, 5, 6)
        for seed in (0xEC9CC, 0x11F2AB)
    ]
    report["demolition"] = [
        machine.detonate(k, x, y, seed)
        for k in (11, 6)
        for seed in (0xEC9CC, 0x11F2AB, 0x123456, 0x10000)
        for x, y in ((0, 0), (0, 1), (1, 0), (1, 1), (1, -1), (-1, 0), (2, 0))
    ]
    machine.q.close()
    OUTPUT.mkdir(exist_ok=True, parents=True)
    (OUTPUT / "original.json").write_text(
        json.dumps(report, separators=(",", ":")) + "\n"
    )
    print({k: len(v) for k, v in report.items() if isinstance(v, list)})


if __name__ == "__main__":
    sample(Path(sys.argv[1]))
