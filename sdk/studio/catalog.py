import argparse
import hashlib
import json
import re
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


def workspace_skill(source):
    base = ROOT / 'sdk/studio/starters'
    general = (base/'SKILL.md').read_text()
    if source != 'realtime':
        return general.encode()
    specific = (base/'realtime/SKILL.md').read_text().split('\n---\n', 1)[1].lstrip()
    return (general.rstrip() + '\n\n' + specific).encode()


def starter_files(source):
    base = ROOT / 'sdk/studio/starters'
    folder = base / source
    prefix = 'games/' + source + '/'
    files = {
        'SKILL.md': workspace_skill(source),
        'AGENTS.md': (base/'AGENTS.md').read_bytes(),
        'CLAUDE.md': (base/'CLAUDE.md').read_bytes(),
        'rules/'+source+'.md': (folder/'rules.md').read_bytes(),
        prefix+'server/module.go': (folder/'server/module.go.in').read_bytes(),
        prefix+'server/module_test.go': (base/'harness_test.go.in').read_bytes(),
        prefix+'web/catalog.tsx': (folder/'web/catalog.tsx').read_bytes(),
        prefix+'web/module.tsx': (folder/'web/module.tsx').read_bytes(),
    }
    if source == 'realtime':
        for file in sorted((folder/'server').glob('*.go.in')):
            files[prefix+'server/'+file.name.removesuffix('.in')] = file.read_bytes()
        for file in sorted((folder/'web').iterdir()):
            if file.is_file() and file.suffix in {'.ts', '.tsx', '.css'}:
                files[prefix+'web/'+file.name] = file.read_bytes()
    return files


LIMITATIONS = {
    'football': '即时同步接口尚未开放',
    'tabletennis': '即时同步接口尚未开放',
    'starfort': '原版依赖浏览器存储，需调整后再验证',
    'snooker': '原版电脑决策超出沙箱预算',
    'conquest': '原版整局测试超出构建预算',
}


POKER = {'doudizhu','guandan','shengji'}
FULL = set(GAMES) | POKER | {'tetris'}
LEGACY = {'splendor','carcassonne','catan','rail','sanguosha'}
LIMITATIONS.update({
    'tetris':'本作依赖即时同步接口。',
    'guandan':'原规则在同一操作重演时返回不同状态，需固定发牌随机源后再复验。',
    'shengji':'原规则在同一操作重演时返回不同状态，需固定发牌随机源后再复验。',
    'twinbow':'原版支持十人，当前创作宿主最多支持八人。',
    'pairs':'原工程含单独授权的音效与图标。',
    'monopoly':'原工程依赖外部棋盘与音乐素材。',
    'fortressblue':'原工程依赖专属回合适配和独立素材。',
    'pal':'原版素材与原生运行库不随源码分发。',
    'redalert':'原版资源及原生引擎需单独准备。',
    'starcraft':'原版数据和即时同步需专属运行环境。',
    'battlecity':'原版地图与图集需单独授权和即时同步。'
})

def registered_games():
    games=dict(GAMES)
    for file in sorted((ROOT/'games').glob('*/web/catalog.tsx')):
        game=file.parent.parent.name
        if game in games:continue
        entry=file.read_text()
        if game=='starcraft':entry=(file.parent/'room-catalog.mjs').read_text()
        def field(name):
            match=re.search(r'\b'+name+r'\s*:\s*(?:"([^"]*)"|\x27([^\x27]*)\x27|([0-9]+))',entry)
            if not match:raise ValueError('目录缺少 '+game+' '+name)
            return next(x for x in match.groups() if x is not None)
        counts=re.search(r'playerCounts:\s*(\[[0-9,\s]+\])',entry)
        players=json.loads(counts.group(1)) if counts else list(range(int(field("minPlayers")),int(field("maxPlayers"))+1))
        games[game]=(field('name'),players,field('description'))
    return games

def source_files(source,paths,index):
    prefix='games/'+source+'/'
    cover=prefix+'assets/public/game-covers/'+source+'.png'
    keep=[]
    omitted=[]
    for name in sorted(set(paths)):
        path=ROOT/name
        relative=name.removeprefix(prefix)
        if name in index:
            if name==cover and source!='starcraft':keep.append(name)
            else:omitted.append(dict(name=name,bytes=index[name]['bytes'],sha256=index[name]['sha256']))
            continue
        if relative.split('/')[0] in {'verification','research','build','cmd','node_modules'}:continue
        if not name.startswith(prefix) or relative in {'README.md','controls.json','CONTRACT.md'} or path.suffix in {'.css','.go','.tsx','.ts','.js','.mjs','.h','.c','.cpp'} or path.name.startswith(('LICENSE','NOTICE')) or (relative.startswith(('server/','engine/','maps/','data/')) and path.suffix in {'.json','.csv'}):
            if path.is_symlink() or not path.resolve().is_relative_to(ROOT):raise ValueError('无效的源码位置')
            if path.stat().st_size<=1<<20 and (path.suffix or name=='LICENSE') and (path.suffix not in {'.json','.csv'} or not name.startswith(prefix) or relative=='controls.json' or source in LEGACY) and re.fullmatch(r'[a-zA-Z0-9_./-]+',name):
                keep.append(name)
            else:omitted.append(dict(name=name,bytes=path.stat().st_size,sha256=hashlib.sha256(path.read_bytes()).hexdigest()))
    issue=LIMITATIONS.get(source)
    if not issue:
        issue='本作使用旧房间协议，需迁移到通用宿主。' if source in LEGACY else '原版资源或专用运行接口需单独准备。'
    manifest=dict(source=source,reason=issue,omitted=omitted)
    return keep,manifest

def build(destination,starters=False):

    if not destination.is_relative_to(ROOT / '.local/_common/studio'):
        raise ValueError('工作目录不合法')
    destination.mkdir(parents=True, exist_ok=True)
    index = json.loads((ROOT/'assets/resources.json').read_text())['files']
    catalog = []
    for source, (title, players, guide) in (STARTERS if starters else registered_games() | STARTERS).items():
        prefix = 'games/' + source + '/'
        paths = [] if source in STARTERS else subprocess.check_output(['git', 'ls-files', '-z', prefix, 'rules/'+source+'.md'], cwd=ROOT).decode().split('\0')[:-1]
        paths += ['LICENSE','docs/THIRD_PARTY.md','web/src/game-api/module.ts']
        paths += [file.relative_to(ROOT).as_posix() for file in (ROOT/'internal/gameapi').glob('*.go') if not file.name.endswith('_test.go')]
        paths += [name for name in index if name.startswith(prefix)]
        reference=source not in FULL and source not in STARTERS
        if reference:
            paths,inventory=source_files(source,paths,index)
        spec = {'id': source, 'source':source, 'title': title, 'version':'1.0.0', 'api':1, 'protocol':1, 'players':players, 'options':{}, 'description':guide,'guide':guide,'license':'MITNC-1.0'}
        if source == 'realtime':
            spec['prediction'] = True
            spec['fluency'] = json.loads((ROOT/'sdk/studio/starters/realtime/fluency.json').read_text())
        if reference:spec['sourceOnly']=True
        files = {'studio.json':(json.dumps(spec,ensure_ascii=False,indent=2)+'\n').encode()}
        files['SKILL.md'] = workspace_skill(source)
        if source in STARTERS:
            files.update(starter_files(source))
        if reference:
            files[prefix+'assets/studio-assets.json']=(json.dumps(inventory,ensure_ascii=False,indent=2)+'\n').encode()
        assets = 0
        if source in POKER:
            for name,record in sorted(index.items()):
                if not name.startswith("web/public/poker/"):continue
                data=(ROOT/name).read_bytes()
                if len(data)!=record['bytes'] or hashlib.sha256(data).hexdigest()!=record['sha256']:raise ValueError('共享牌面损坏')
                target='assets/licenses/poker/'+name.split('/')[-1] if '/licenses/' in name else 'assets/public/'+name.removeprefix('web/public/')
                files[prefix+target]=data
                assets+=1
            for shared in sorted((ROOT/'web/src/poker').glob('*')):
                if shared.is_file():files[prefix+'shared/poker/'+shared.name]=shared.read_bytes()
            files[prefix+'assets/poker-license.md']=(ROOT/'assets/poker/README.md').read_bytes()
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
        required_files=['web/module.tsx','web/catalog.tsx']
        if not reference: required_files.append('server/module.go')
        if not reference and source not in STARTERS:required_files.append('assets/public/game-covers/'+source+'.png')
        if not any(name.startswith(prefix+'server/') and name.endswith('.go') for name in files):raise ValueError('缺少规则源码 '+source)
        for required in required_files:
            if prefix+required not in files:
                raise ValueError('缺少文件 '+prefix+required)
        target = destination/(source+'.zip')
        temporary = target.with_suffix('.tmp')
        with zipfile.ZipFile(temporary,'w') as archive:
            for path, data in files.items():
                archive.writestr(zipfile.ZipInfo(path, (1980,1,1,0,0,0)), data, compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
        temporary.replace(target)
        catalog.append({**spec,'limitation':inventory['reason'] if reference else LIMITATIONS.get(source,''),'assets':assets,'files':len(files),'bytes':target.stat().st_size,'digest':hashlib.sha256(target.read_bytes()).hexdigest()})
    (destination/'catalog.json').write_text(json.dumps(catalog,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'templates':len(catalog),'files':sum(item['files'] for item in catalog),'assets':sum(item['assets'] for item in catalog)}))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,default=ROOT/'.local/_common/studio/catalog')
    parser.add_argument('--starters',action='store_true')
    args=parser.parse_args()
    build(args.output.resolve(),args.starters)
