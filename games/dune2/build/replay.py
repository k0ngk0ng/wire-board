import ctypes as c
import hashlib
import json
import sys
import tempfile
from pathlib import Path

from PIL import Image
from reference import CORE_HASH
from technology import GAME, LOCAL, ROOT, read

sys.path.insert(0, str(ROOT / "docs/research/md-yuyuhakusho"))
from probe import AV, Game


class Replay:
    def __init__(self, core):
        if hashlib.sha256(core.read_bytes()).hexdigest() != CORE_HASH:
            raise ValueError("内核不匹配")
        self.directory = LOCAL / "campaign/tmp"
        self.directory.mkdir(parents=True, exist_ok=True)
        self.path = bytes(self.directory)
        self.output = bytearray()
        self.key = 0
        self.image = b""
        self.frame = 0
        self.fmt = 2
        self.lib = c.CDLL(str(core))
        self.refs = []
        ptr = c.c_void_p
        uint = c.c_uint
        length = c.c_size_t

        def callback(name, fn, ret, *args):
            typ = c.CFUNCTYPE(ret, *args)
            func = typ(fn)
            self.refs.append(func)
            self.api("set_" + name, None, typ)(func)

        def env(cmd, data):
            if cmd in [9, 31, 30]:
                c.cast(data, c.POINTER(c.c_char_p))[0] = self.path
                return True
            if cmd == 10:
                self.fmt = c.c_int.from_address(data).value
                return True
            if cmd in (3, 17):
                c.c_bool.from_address(data).value = cmd == 3
                return True
            if cmd == 65583:
                c.c_int.from_address(data).value = 7
                return True
            return False

        def video(data, width, height, pitch):
            if data:
                self.image = c.string_at(data, pitch * height)
                self.size = (width, height)
                self.pitch = pitch

        def audio(data, count):
            self.output.extend(c.string_at(data, 4 * count))
            return count

        callback("environment", env, c.c_bool, uint, ptr)
        callback("video_refresh", video, None, ptr, uint, uint, length)
        callback("audio_sample_batch", audio, length, ptr, length)
        callback("audio_sample", lambda a, b: None, None, c.c_short, c.c_short)
        callback("input_poll", lambda: None, None)
        callback(
            "input_state",
            lambda port, dev, index, btn: int(
                port == 0 and dev == 1 and index == 0 and self.key & (1 << btn) != 0
            ),
            c.c_short,
            uint,
            uint,
            uint,
            uint,
        )
        self.api("init", None)()
        rom = read()
        self.blob = c.create_string_buffer(rom)
        with tempfile.TemporaryDirectory(dir=self.directory) as folder:
            cartridge = Path(folder) / "cartridge.bin"
            cartridge.write_bytes(rom)
            game = Game(bytes(cartridge), c.cast(self.blob, ptr), len(rom), None)
            if not self.api("load_game", c.c_bool, c.POINTER(Game))(c.byref(game)):
                raise RuntimeError("加载失败")
        for p in (0, 1):
            self.api("set_controller_port_device", None, uint, uint)(p, 513)
        av = AV()
        self.api("get_system_av_info", None, c.POINTER(AV))(c.byref(av))
        self.fps = av.timing.fps
        self.rate = round(av.timing.sample_rate)
        self.run = self.api("run", None)
        self.memory = self.api("get_memory_data", ptr, uint)(2)
        self.save_length = self.api("serialize_size", length)()
        self.save = self.api("serialize", c.c_bool, ptr, length)
        self.load = self.api("unserialize", c.c_bool, ptr, length)

    def api(self, name, result, *args):
        fn = getattr(self.lib, "retro_" + name)
        fn.argtypes = args
        fn.restype = result
        return fn

    def ram(self):
        data = c.string_at(self.memory, 65536)
        mem = bytearray(data)
        mem[0::2], mem[1::2] = data[1::2], data[0::2]
        return bytes(mem)

    def step(self, n=1, btn=None):
        self.key = 0 if btn is None else 1 << btn
        for _ in range(n):
            self.frame += 1
            self.run()

    def tap(self, btn, delay=12):
        self.step(4, btn)
        self.step(delay)

    def picture(self):
        if self.fmt != 2:
            raise ValueError("需要 RGB565")
        return Image.frombytes(
            "RGB", self.size, self.image, "raw", "BGR;16", self.pitch
        )

    def start(self):
        for a in json.loads((GAME / "tests/reference-inputs.json").read_text()):
            if a["start"] > 3750:
                break
            self.step(a["start"] - 1 - self.frame)
            self.step(a["end"] - a["start"] + 1, a["buttons"][0])
        self.step(3800 - self.frame)

    def checkpoint(self):
        buf = c.create_string_buffer(self.save_length)
        if not self.save(buf, self.save_length):
            raise RuntimeError("保存失败")
        return buf.raw

    def restore(self, snapshot):
        if not self.load(snapshot, len(snapshot)):
            raise RuntimeError("恢复失败")
        self.output.clear()

    def close(self):
        self.api("unload_game", None)()
        self.api("deinit", None)()
