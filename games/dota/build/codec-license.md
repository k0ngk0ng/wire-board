# MPQ 解码器来源

## PKWARE 解码

archive.py 中的 Huffman 码长表与解码顺序依据 Mark Adler 的 blast 1.3，已改写为带明确输出上限的 Python 实现。[zlib v1.3.1 中的原始来源](https://github.com/madler/zlib/tree/v1.3.1/contrib/blast)

Copyright (C) 2003, 2012, 2013 Mark Adler

This software is provided 'as-is', without any express or implied warranty. In no event will the author be held liable for any damages arising from the use of this software.

Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the following restrictions.

1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.

Mark Adler    madler@alumni.caltech.edu

## MPQ 音频辅助

Huffman 与单声道、立体声 ADPCM 解码直接编译 StormLib 9.30 的 `src/huffman/huff.cpp`、`src/adpcm/adpcm.cpp`，保留上游实现。[固定提交](https://github.com/ladislav-zezula/StormLib/tree/86f9b99ffe4d3417dad16d00541cf6f2e3d7bf79)

`0x40` 扇区直接调用单声道 ADPCM。`0x41` 与 `0x81` 扇区先执行 Huffman 解码，再分别按单声道和立体声处理 ADPCM。辅助收据登记支持的压缩掩码。读取时验证该记录和库摘要。远行鞋队友提示音 `Sound\Interface\Hint.wav` 的原始扇区与声道由 `python3 -B games/dota/tests/mobility_items_audio_e2e.py` 验证。

源压缩包 SHA-256 为 `aa5c353b752d9e940705787a71f141c8268f7c0a74b38982e09af1377965b5fc`。源码、原始许可、生成桥接源、编译输入摘要与辅助库全部位于 `.local/dota/tools/`；辅助不进入浏览器资源清单。已缓存源包时运行 `python3 -B games/dota/build/prepare_codec.py`，首次准备可显式使用 `--fetch`；`archive.py` 只验证并调用预置辅助，不联网、不自动构建。

The MIT License (MIT)

Copyright (c) 1999-2013 Ladislav Zezula

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
