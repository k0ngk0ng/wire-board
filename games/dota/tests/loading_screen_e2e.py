import hashlib
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/loading-screen'
for key in ('HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME'):
    folder = out / 'tmp' / key
    folder.mkdir(exist_ok=True, parents=True)
    os.environ[key] = str(folder)

from archive import Archive, AssetStore

model = 'LoadingScreen.mdx'
names = ['LoadingScreen' + suffix + '.tga' for suffix in ('TL', 'TR', 'BL', 'BR')]
hashes = dict(zip([model, *names], [
    '1295530a9d3884feb390cd7bc0d65a991310c7d96f455bfb7150edac8d7eb9c5',
    '53f2224f7ed341807d3ec6b410de62d962a26040a6b1ad9f37de3902e4c6b2ff',
    'e232cd35bfa3a7234f37b6c3f492bf08274a3f95206155ea1daa9120e4cc1988',
    '1aa6967247cca558b89d319bc14bee31acf7afae9147b2adc05d6514d363c472',
    '74502b82ef9685073a22e1b025c75d167f5323c1aee52576c9e772691bc68ba0',
], strict=True))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def reference(tiles):
    body = bytearray()
    for row, height in [(0, 512), (2, 256)]:
        for y in reversed(range(height)):
            for filename in names[row:row+2]:
                start = 18 + y * 512 * 3
                line = tiles[filename][start:start+512*3]
                for b, g, r in struct.iter_unpack('3B', line):
                    body.extend((r,g,b))
    return bytes(body)


def decode(jpeg):
    body = subprocess.check_output(['djpeg','-pnm'],input=jpeg)
    header = b'P6\n1024 768\n255\n'
    assert body.startswith(header) and len(body) == len(header) + 1024 * 768 * 3
    return body[len(header):]


def region(pixels, x, y, width, height):
    return b''.join(pixels[(row*1024+x)*3:(row*1024+x+width)*3] for row in range(y,y+height))


def psnr(first, second):
    square_error = sum((a-b)**2 for a,b in zip(first,second,strict=True))
    return round(10 * math.log10(255**2 * len(first) / max(1,square_error)),2)


class Variant:
    def __init__(self, tiles, overrides):
        self.data = {**tiles, **overrides}

    def read(self, name):
        body = self.data[name]
        if body is None:
            raise KeyError(name)
        return body


def verify(result):
    from loading_screen import build_loading_screen
    store = AssetStore.__new__(AssetStore)
    store.root = root
    archive = Archive(root / '.local/dota/provided/DotA v6.83d.w3x', out / 'archive-workspace')
    assert archive.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    store.archives = [archive]
    store.sources = {}
    target = out / 'preview'
    info = build_loading_screen(store,target)
    assert set(store.sources) == {k.lower() for k in hashes}
    tiles = {k: store.read(k) for k in hashes}
    assert all(digest(tiles[k]) == value for k,value in hashes.items())
    result.update(info=info, source=hashes, map=archive.sha256, evidence=archive.evidence)
    assert [p.name for p in target.iterdir()] == ['loading-screen.jpg']
    path = target / 'loading-screen.jpg'
    encoded = path.read_bytes()
    assert info['width'] == 1024 and info['height'] == 768
    assert info['sha256'] == digest(encoded) and info['bytes'] == len(encoded) < 262144
    assert build_loading_screen(store,target) == info and path.read_bytes() == encoded
    rgb, original = decode(encoded), reference(tiles)
    regions = [(0,0,512,512),(512,0,512,512),(0,512,512,256),(512,512,512,256),(508,0,8,768),(0,508,1024,8),(0,0,1024,768)]
    result['psnrDb'] = {name:psnr(region(rgb,*bounds),region(original,*bounds)) for name,bounds in zip([*names,'vertical','horizontal','image'],regions,strict=True)}
    assert min(result['psnrDb'].values()) > 28 and result['psnrDb']['image'] > 32
    mdx = tiles[model]
    geo, materials, textures = [mdx.index(tag)+8 for tag in (b'GEOS',b'MTLS',b'TEXS')]
    swapped = bytearray(mdx)
    for position,size in [(geo,296),(textures,268)]:
        swapped[position:position+size*2] = mdx[position+size:position+size*2] + mdx[position:position+size]
    for material in [0,1]:
        struct.pack_into('<I',swapped,materials+material*48+32,1-material)
    assert build_loading_screen(Variant(tiles,{model:bytes(swapped)}),target) == info
    def modify(offset,fmt,value,body=mdx):
        data = bytearray(body)
        struct.pack_into(fmt,data,offset,value)
        return bytes(data)
    variants = {
        'missing':{names[1]:None},'truncated':{names[0]:tiles[names[0]][:-64]},
        'index':{model:modify(materials+32,'<I',4)},'partial':{model:modify(geo+264,'<f',0.25)},
        'geometry':{model:modify(geo+8,'<I',3)},'overlap':{model:mdx[:geo]+mdx[geo+296:geo+592]+mdx[geo+296:]},
        'pixelFormat':{names[3]:modify(16,'B',32,tiles[names[3]])},
    }
    for variant, changes in variants.items():
        try:
            build_loading_screen(Variant(tiles,changes),target)
        except (KeyError,ValueError):
            assert path.read_bytes() == encoded
            result['rejected'].append(variant)
        else:
            raise AssertionError(variant)
    mirror = bytearray(mdx)
    for row,u in enumerate([0,0,1,1]):
        struct.pack_into('<f',mirror,geo+264+row*8,u)
    sample = out / 'variant'
    build_loading_screen(Variant(tiles,{model:bytes(mirror)}),sample)
    reflected = decode((sample/'loading-screen.jpg').read_bytes())
    assert region(reflected,0,0,1024,512) == region(rgb,0,0,1024,512)
    assert region(reflected,512,512,512,256) == region(rgb,512,512,512,256)
    expected = tiles[names[2]][18:18+512*256*3][::-1]
    result['reversedUDb'] = psnr(expected,region(reflected,0,512,512,256))
    assert result['reversedUDb'] > 28
    result['passed'] = True


if __name__ == '__main__':
    report = {'passed':False,'rejected':[]}
    try:
        verify(report)
    finally:
        (out/'result.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({key:report[key] for key in ('passed','info','psnrDb','rejected','reversedUDb')}))
