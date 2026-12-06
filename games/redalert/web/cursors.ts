import type { Shape } from './assets';

function expand(bytes: Uint8Array, length: number) {
  const output = new Uint8Array(length);
  let input = 0, at = 0;
  const byte = () => { if (input >= bytes.length) throw new Error('原版光标压缩数据不完整'); return bytes[input++]; };
  const word = () => byte() | byte() << 8;
  const copy = (start: number, count: number) => {
    if (start < 0 || start >= at || count < 1 || at + count > length) throw new Error('原版光标复制范围无效');
    for (let index = 0; index < count; index++) output[at++] = output[start + index];
  };
  while (at < length) {
    const code = byte();
    if ((code & 128) === 0) copy(at - ((code & 15) * 256 + byte()), (code >> 4) + 3);
    else if ((code & 64) === 0) {
      const count = code & 63;
      if (count === 0) break;
      if (at + count > length || input + count > bytes.length) throw new Error('原版光标文字块越界');
      output.set(bytes.subarray(input, input + count), at); input += count; at += count;
    } else if (code === 254) {
      const count = word(), value = byte();
      if (count < 1 || at + count > length) throw new Error('原版光标填充范围无效');
      output.fill(value, at, at + count); at += count;
    } else {
      const count = code === 255 ? word() : (code & 63) + 3;
      copy(word(), count);
    }
  }
  if (at !== length) throw new Error('原版光标解压大小不符');
  return output;
}

export function decodeCursor(bytes: Uint8Array, frame: number): Shape {
  if (bytes.length < 6 || !Number.isInteger(frame)) throw new Error('原版光标数据无效');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frames = view.getUint16(0, true);
  if (frames < 1 || frames > 256 || frame < 0 || frame >= frames || 2 + frames * 4 > bytes.length) throw new Error('原版光标帧无效');
  const start = 2 + view.getUint32(2 + frame * 4, true);
  if (start + 10 > bytes.length) throw new Error('原版光标索引越界');
  const flags = view.getUint16(start, true), width = view.getUint16(start + 3, true), height = bytes[start + 5], size = view.getUint16(start + 6, true), length = view.getUint16(start + 8, true);
  if (flags > 7 || width < 1 || height < 1 || width > 64 || height > 64 || size < 10 || start + size > bytes.length || length < 1 || length > width * height * 2) throw new Error('原版光标尺寸无效');
  const begin = start + 10 + (flags & 1 ? 16 : 0);
  if (begin > start + size) throw new Error('原版光标调色板无效');
  const raw = bytes.subarray(begin, start + size);
  const encoded = flags & 2 ? raw : expand(raw, length);
  const pixels = new Uint8Array(width * height);
  let input = 0, at = 0;
  while (at < pixels.length) {
    if (input >= encoded.length) throw new Error('原版光标像素不完整');
    const value = encoded[input++];
    if (value === 0) {
      const count = encoded[input++];
      if (!count || at + count > pixels.length) throw new Error('原版光标透明区越界');
      at += count;
    } else {
      if (flags & 1 && value > 15) throw new Error('原版光标颜色越界');
      pixels[at++] = flags & 1 ? bytes[start + 10 + value] : value;
    }
  }
  return { width, height, frames: 1, pixels };
}
