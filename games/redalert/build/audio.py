import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys
import zipfile

from source import local_path


def sha(data):
    return hashlib.sha256(data).hexdigest()


def run(command):
    result = subprocess.run(command, capture_output=True, timeout=30)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors='replace')[-2000:])
    return result.stdout


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    source = local_path(args.source)
    output = local_path(args.out)
    output.mkdir(parents=True, exist_ok=True)
    clips_dir = output / 'clips'
    clips_dir.mkdir(parents=True, exist_ok=True)
    originals = json.loads((source / 'manifest.json').read_text())['files']

    def convert(record):
        name = record['name']
        path = source / name
        data = path.read_bytes()
        if len(data) != record['bytes'] or sha(data) != record['sha256']:
            raise ValueError('original audio identity changed: ' + name)
        rate, compressed_bytes, decoded_bytes, flags, codec = struct.unpack_from('<HIIBB', data)
        channels = 2 if flags & 1 else 1
        bits = 16 if flags & 2 else 8
        if rate < 4000 or rate > 96000 or codec not in {0, 1, 99} or compressed_bytes + 12 != len(data):
            raise ValueError('unsupported original audio header: ' + name)
        target = clips_dir / (name + '.flac')
        run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'wsaud', '-i', str(path), '-map', '0:a:0', '-c:a', 'flac', '-compression_level', '8', '-sample_fmt', 's16', '-bits_per_raw_sample', str(bits), '-metadata_header_padding', '0', '-y', str(target)])
        sample_format = 's16le' if bits == 16 else 'u8'
        pcm_codec = 'pcm_s16le' if bits == 16 else 'pcm_u8'
        before = run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'wsaud', '-i', str(path), '-map', '0:a:0', '-c:a', pcm_codec, '-f', sample_format, 'pipe:1'])
        after = run(['ffmpeg', '-nostdin', '-v', 'error', '-i', str(target), '-map', '0:a:0', '-c:a', pcm_codec, '-f', sample_format, 'pipe:1'])
        probe = json.loads(run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate,channels,bits_per_raw_sample', '-of', 'json', str(target)]))['streams'][0]
        padding = decoded_bytes - len(before)
        allowed_padding = channels * bits // 8 if codec == 99 else 0
        if before != after or padding < 0 or padding > allowed_padding or int(probe['sample_rate']) != rate or int(probe['channels']) != channels or int(probe['bits_per_raw_sample']) != bits:
            raise ValueError('audio did not losslessly round trip: ' + name)
        encoded = target.read_bytes()
        return {'name': name, 'file': 'audio/' + target.name, 'sampleRate': rate, 'channels': channels, 'bits': bits, 'frames': len(before) // (channels * bits // 8), 'declaredPCMBytes': decoded_bytes, 'decodedPCMBytes': len(before), 'sourcePaddingBytes': padding, 'pcmSHA256': sha(before), 'sourceSHA256': sha(data), 'sourceBytes': len(data), 'bytes': len(encoded), 'sha256': sha(encoded), 'durationMS': len(before) * 1000 // (channels * bits // 8 * rate), 'lossless': True}

    records = list(concurrent.futures.ThreadPoolExecutor(max_workers=4).map(convert, originals))
    records.sort(key=lambda record: record['name'])
    metadata = {'schema': 1, 'clips': records}
    with zipfile.ZipFile(output / 'audio.zip', 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for record in records:
            info = zipfile.ZipInfo(record['file'])
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, (clips_dir / Path(record['file']).name).read_bytes())
        info = zipfile.ZipInfo('metadata.json')
        info.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(info, json.dumps(metadata, separators=(',', ':')).encode())
    packed = (output / 'audio.zip').read_bytes()
    metadata['bytes'] = len(packed)
    metadata['sha256'] = sha(packed)
    (output / 'audio.json').write_text(json.dumps(metadata, indent=2) + '\n')
    print(json.dumps({'passed': True, 'clips': len(records), 'bytes': len(packed), 'pcmVerified': len(records)}))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
