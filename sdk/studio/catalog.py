import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[2]
GAMES = {
    'gomoku': ('五子棋', [2], '轮流落子，先连成五子获胜。'),
    'nineball': ('九球对决', [2], '先碰最小号码球，合法击入九号球获胜。'),
    'xiangqi': ('中国象棋', [2], '红方先行，将死对方获胜。'),
    'weiqi': ('围棋', [2], '交替落子，按面积计分。'),
    'chess': ('国际象棋', [2], '白方先行，将死对方获胜。'),
    'junqi': ('军棋', [2, 4], '布阵后轮流行动，夺取军旗。'),
    'conquest': ('征服时代', list(range(2, 9)), '调配军队，在地图上争夺领地。'),
    'starfort': ('星垒', [1, 2, 3, 4], '布置防御塔，守住阵地。'),
    'snooker': ('斯诺克', [2, 4], '按顺序击球，争取更高分数。'),
    'tabletennis': ('乒乓球', [2, 4], '移动球拍，在回合中抢分。'),
    'football': ('绿茵足球', [2], '控制球队，在比赛结束前取得更多进球。'),
}


STARTERS = {
    'blank': ('空白工程', [2], '双方依次确认以检查席位和结算接口，演示以和局结束。'),
    'turnbased': ('回合制工程', [2], '从 7 颗石子开始，轮流取 1 或 2 颗，取完最后一颗者获胜。'),
    'realtime': ('即时游戏工程', [2], '用方向键或触屏移动，先到达终点者获胜。'),
}


def starter_files(source):
    base = ROOT / 'sdk/studio/starters'
    folder = base / source
    prefix = 'games/' + source + '/'
    return {
        'AGENTS.md': (base/'AGENTS.md').read_bytes(),
        'CLAUDE.md': (base/'CLAUDE.md').read_bytes(),
        'rules/'+source+'.md': (folder/'rules.md').read_bytes(),
        prefix+'server/module.go': (folder/'server/module.go.in').read_bytes(),
        prefix+'server/module_test.go': (base/'harness_test.go.in').read_bytes(),
        prefix+'web/catalog.tsx': (folder/'web/catalog.tsx').read_bytes(),
        prefix+'web/module.tsx': (folder/'web/module.tsx').read_bytes(),
    }


LIMITATIONS = {
    'realtime': '即时同步接口尚未开放',
    'football': '即时同步接口尚未开放',
    'tabletennis': '即时同步接口尚未开放',
    'starfort': '原版依赖浏览器存储，需调整后再验证',
    'snooker': '原版电脑决策超出沙箱预算',
    'conquest': '原版整局测试超出构建预算',
}


def build(destination,starters=False):
    if not destination.is_relative_to(ROOT / '.local/_common/studio'):
        raise ValueError('工作目录不合法')
    destination.mkdir(parents=True, exist_ok=True)
    index = json.loads((ROOT/'assets/resources.json').read_text())['files']
    catalog = []
    for source, (title, players, guide) in (STARTERS if starters else GAMES | STARTERS).items():
        prefix = 'games/' + source + '/'
        paths = [] if source in STARTERS else subprocess.check_output(['git', 'ls-files', '-z', prefix, 'rules/'+source+'.md'], cwd=ROOT).decode().split('\0')[:-1]
        paths += ['LICENSE','docs/THIRD_PARTY.md','web/src/game-api/module.ts']
        paths += [file.relative_to(ROOT).as_posix() for file in (ROOT/'internal/gameapi').glob('*.go') if not file.name.endswith('_test.go')]
        paths += [name for name in index if name.startswith(prefix)]
        spec = {'id': source, 'source':source, 'title': title, 'version':'1.0.0', 'api':1, 'protocol':1, 'players':players, 'options':{}, 'description':guide,'guide':guide,'license':'MITNC-1.0'}
        files = {'studio.json':(json.dumps(spec,ensure_ascii=False,indent=2)+'\n').encode()}
        if source in STARTERS:
            files.update(starter_files(source))
        assets = 0
        for name in sorted(set(paths)):
            path = ROOT/name
            if path.is_symlink() or not path.resolve().is_relative_to(ROOT) or any(part.startswith('.') or part=='secrets' for part in Path(name).parts):
                raise ValueError('工程路径不合法 '+name)
            data = path.read_bytes()
            if name in index:
                record = index[name]
                if len(data)!=record['bytes'] or hashlib.sha256(data).hexdigest()!=record['sha256']:
                    raise ValueError('素材摘要不一致 '+name)
                assets += 1
            files[name]=data
        for required in ['web/module.tsx','web/catalog.tsx','server/module.go'] + ([] if source in STARTERS else ['assets/public/game-covers/'+source+'.png']):
            if prefix+required not in files:
                raise ValueError('缺少文件 '+prefix+required)
        target = destination/(source+'.zip')
        temporary = target.with_suffix('.tmp')
        with zipfile.ZipFile(temporary,'w') as archive:
            for path, data in files.items():
                archive.writestr(zipfile.ZipInfo(path, (1980,1,1,0,0,0)), data, compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
        temporary.replace(target)
        catalog.append({**spec,'limitation':LIMITATIONS.get(source,''),'assets':assets,'files':len(files),'bytes':target.stat().st_size,'digest':hashlib.sha256(target.read_bytes()).hexdigest()})
    (destination/'catalog.json').write_text(json.dumps(catalog,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'templates':len(catalog),'files':sum(item['files'] for item in catalog),'assets':sum(item['assets'] for item in catalog)}))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,default=ROOT/'.local/_common/studio/catalog')
    parser.add_argument('--starters',action='store_true')
    args=parser.parse_args()
    build(args.output.resolve(),args.starters)
