import hashlib
import math
import struct
import subprocess


def screen_chunks(data):
    if data[:4] != b'MDLX':
        raise ValueError('LoadingScreen is not an MDX model')
    chunks = {}
    cursor = 4
    while cursor < len(data):
        if cursor + 8 > len(data):
            raise ValueError('Truncated loading screen chunk')
        tag, size = struct.unpack_from('<4sI', data, cursor)
        cursor += 8
        if cursor + size > len(data) or tag in chunks:
            raise ValueError('Invalid loading screen chunk')
        chunks[tag] = data[cursor:cursor+size]
        cursor += size
    for name, size in [(b'TEXS',268), (b'MTLS',48), (b'GEOS',296)]:
        if len(chunks.get(name,b'')) != 4 * size:
            raise ValueError('Expected four classic loading screen panels')
    return chunks


def panels(model):
    chunks = screen_chunks(model)
    textures = [name.partition(b'\0')[0].decode('ascii') for _, name, _ in struct.iter_unpack('<I260sI',chunks[b'TEXS'])]
    materials = []
    for size, layers, count, length, texture in struct.iter_unpack('<I8x4sII8xI12x',chunks[b'MTLS']):
        if (size,layers,count,length) != (48,b'LAYS',1,28) or texture >= len(textures):
            raise ValueError('Unexpected loading screen material')
        materials.append(textures[texture])
    for index in range(4):
        block = chunks[b'GEOS'][index*296:(index+1)*296]
        if struct.unpack_from('<I4sI',block) != (296,b'VRTX',4) or struct.unpack_from('<4sI4sI',block,248) != (b'UVAS',1,b'UVBS',4):
            raise ValueError('Expected one four-vertex UV panel')
        material = struct.unpack_from('<I',block,204)[0]
        if material >= len(materials):
            raise ValueError('Invalid panel material')
        vertices = list(struct.iter_unpack('<3f',block[12:60]))
        uv = list(struct.iter_unpack('<2f',block[264:296]))
        corners = {(x,y):pair for (x,y,z),pair in zip(vertices,uv,strict=True) if z == 0 and math.isfinite(x) and math.isfinite(y)}
        xs, ys = [sorted({point[axis] for point in corners}) for axis in (0,1)]
        if len(xs) != 2 or len(ys) != 2 or len(corners) != 4:
            raise ValueError('Invalid loading screen rectangle')
        left, right = xs
        bottom, top = ys
        u,v = corners[left,top]
        if u not in (0,1) or v not in (0,1) or corners[right,top] != (1-u,v) or corners[left,bottom] != (u,1-v) or corners[right,bottom] != (1-u,1-v):
            raise ValueError('Expected full texture coordinates')
        yield materials[material], (left,top,right,bottom), bool(u), bool(v)


def paint_panel(canvas, data, rect, flip_x, flip_y):
    if len(data) < 18 or data[1:3] != b'\0\x02' or data[16] != 24 or data[17] & ~48:
        raise ValueError('Expected original 24-bit true color TGA')
    width,height = struct.unpack_from('<HH',data,12)
    left,top,right,bottom = rect
    start = 18 + data[0]
    stride = width * 3
    if (right-left,bottom-top) != (width,height) or len(data) < start + height * stride:
        raise ValueError('Texture does not cover loading screen rectangle')
    flip_x ^= bool(data[17] & 16)
    flip_y ^= not bool(data[17] & 32)
    for row in range(height):
        source = start + (height-1-row if flip_y else row) * stride
        pixels = data[source:source+stride]
        offset = ((top+row) * 1024 + left) * 3
        if flip_x:
            canvas[offset:offset+stride] = pixels[::-1]
        else:
            for channel in range(3):
                canvas[offset+channel:offset+stride:3] = pixels[2-channel::3]


def build_loading_screen(store, output):
    tiles = list(panels(store.read('LoadingScreen.mdx')))
    left = min(rect[0] for _,rect,_,_ in tiles)
    top = max(rect[1] for _,rect,_,_ in tiles)
    scale = 1024 / (max(rect[2] for _,rect,_,_ in tiles) - left)
    required = {(x,y,x+512,bottom) for x in (0,512) for y,bottom in [(0,512),(512,768)]}
    canvas = bytearray(1024 * 768 * 3)
    for name, (x1,y1,x2,y2), flip_x, flip_y in tiles:
        bounds = tuple(round(value*scale) for value in (x1-left,top-y1,x2-left,top-y2))
        if bounds not in required:
            raise ValueError('Unexpected loading screen bounds')
        required.remove(bounds)
        paint_panel(canvas,store.read(name),bounds,flip_x,flip_y)
    payload = b'P6\n1024 768\n255\n' + canvas
    jpeg = subprocess.check_output(['cjpeg','-quality','82','-sample','1x1','-optimize'],input=payload)
    if not jpeg.startswith(b'\xff\xd8') or not jpeg.endswith(b'\xff\xd9'):
        raise ValueError('Invalid encoded loading screen')
    output.mkdir(parents=True,exist_ok=True)
    (output / 'loading-screen.jpg').write_bytes(jpeg)
    return {'width':1024,'height':768,'bytes':len(jpeg),'sha256':hashlib.sha256(jpeg).hexdigest()}
