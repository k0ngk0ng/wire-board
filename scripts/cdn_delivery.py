
"""Upload immutable compiled assets; run CDN readback locally before release.
Actions may upload and package candidates. Tags require the local readback gate.
"""
import argparse,base64,concurrent.futures,gzip,hashlib,hmac,json,os,re,shutil,sys,time,threading,zlib
import importlib.util
from email.utils import formatdate
from pathlib import Path
from urllib.request import Request,urlopen as standard_urlopen,getproxies,proxy_bypass
from urllib.parse import urlsplit
from contextlib import contextmanager
from io import BytesIO
from urllib.error import HTTPError,URLError
from http.client import IncompleteRead,HTTPSConnection,HTTPException
sys.path.insert(0, str(Path(__file__).resolve().parent))
from resource_store import configuration



_connections=threading.local()
_https_proxy=getproxies().get('https')
def close_connections():
 for connection in getattr(_connections,'values',{}).values():connection.close()
 _connections.values={}

@contextmanager
def urlopen(request,timeout=60):
 parts=urlsplit(request.full_url)
 if parts.scheme!='https' or (_https_proxy and not proxy_bypass(parts.hostname)):
  with standard_urlopen(request,timeout=timeout) as response:yield response
  return
 connections=getattr(_connections,'values',None)
 if connections is None:connections={};_connections.values=connections
 key=(parts.hostname,parts.port or 443,timeout)
 connection=connections.get(key)
 if connection is None:
  connection=HTTPSConnection(parts.hostname,parts.port or 443,timeout=timeout)
  connections[key]=connection
 response=None
 try:
  connection.request(request.get_method(),request.selector,body=request.data,headers=dict(request.header_items()))
  response=connection.getresponse()
  if 300<=response.status<400:
   response.read();response.close()
   with standard_urlopen(request,timeout=timeout) as redirected:yield redirected
   return
  if response.status>=400:
   body=response.read()
   raise HTTPError(request.full_url,response.status,response.reason,response.headers,BytesIO(body))
  try:yield response
  finally:
   try:response.read()
   finally:response.close()
 except HTTPError:
  if response is not None:response.close()
  raise
 except (OSError,HTTPException) as error:
  connection.close();connections.pop(key,None)
  raise URLError(error) from error

BASE=re.compile(re.escape(configuration()['CDN_ORIGIN'])+r'/bga/(?:web/[a-f0-9]{40}/)?\Z')
MIME={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm'}
CONTRA_MIME={'.js':'text/javascript','.wasm':'application/wasm','.json':'application/json','.idx':'application/octet-stream','.rgb':'application/octet-stream','.wav':'audio/wav'}
MIME['.gz']='application/gzip'
MIME['.glb']='model/gltf-binary'
MIME['.ico']='image/x-icon'
MIME['.otf']='font/otf'
MIME['.zip']='application/zip'
MIME.update({'.jpeg':'image/jpeg','.gif':'image/gif','.json':'application/json','.txt':'text/plain','.md':'text/plain','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.flac':'audio/flac','.idx':'application/octet-stream','.rgb':'application/octet-stream','.pvzr':'application/octet-stream'})
SERVER_METADATA={'index.html','game-load-manifest.json','contra-delivery.json','dota-delivery.json','starcraft-delivery.json','cdn-assets-manifest.json'}
DELIVERY_METADATA={'contra-delivery.json':'contraDeliverySHA256','dota-delivery.json':'dotaDeliverySHA256','starcraft-delivery.json':'starcraftDeliverySHA256'}
REMASTER_MANIFEST=Path(__file__).resolve().parents[1]/'games/yuyuhakusho/assets/remaster.json'
SHA256=re.compile(r'[a-f0-9]{64}\Z')
PVZR_MAX_COMPRESSED_BYTES=16*1024*1024
PVZR_MAX_DECODED_BYTES=64*1024*1024
MANUAL_GZIP_MAX_COMPRESSED_BYTES=32*1024*1024
MANUAL_GZIP_MAX_DECODED_BYTES=128*1024*1024
def sha(data):return hashlib.sha256(data).hexdigest()
def delivery_pins(dist):
 return {key:sha((dist/name).read_bytes()) for name,key in DELIVERY_METADATA.items() if (dist/name).is_file()}
def validate_delivery_pins(dist,report):
 for name,key in DELIVERY_METADATA.items():
  path=dist/name;prefix=name.removesuffix('-delivery.json')+'/'
  if path.exists() or key in report or any(row.get('path','').startswith(prefix) for row in report.get('files',[])):
   if path.is_symlink() or not path.is_file() or report.get(key)!=sha(path.read_bytes()):raise ValueError('Runtime delivery metadata changed or was not verified: '+name)
def starcraft_inventory(dist,base,*,verified_ancestor=None):
 source=Path(__file__).resolve().parents[1]/'games/starcraft/build/publication.py'
 spec=importlib.util.spec_from_file_location('starcraft_publication',source)
 module=importlib.util.module_from_spec(spec)
 spec.loader.exec_module(module)
 return module.starcraft_inventory(dist,base.split('/bga/',1)[0],verified_ancestor=verified_ancestor)
def validate_dota_bound_row(row):
 name=Path(row.get('path','')).name;suffix='.pack.gz' if name.endswith('.pack.gz') else Path(name).suffix
 if not isinstance(row.get('sha256'),str) or not SHA256.fullmatch(row['sha256']) or type(row.get('bytes')) is not int or not 0<row['bytes']<=65*1024*1024 or row.get('wireBytes')!=row['bytes']:raise ValueError('Invalid bound DotA content identity')
 if suffix not in ('.pack.gz','.js','.css') or row.get('path')!='dota/'+name or name!=row.get('sha256','')+suffix or row.get('url')!=configuration()['CDN_ORIGIN']+'/bga/dota/'+name or row.get('encoding')!='' or row.get('requiresIdentity') is not True:raise ValueError('Invalid bound DotA publication identity')
 if row.get('mime')!={'.pack.gz':'application/octet-stream','.js':'text/javascript','.css':'text/css'}[suffix]:raise ValueError('Invalid bound DotA MIME')
def validate_starcraft_bound_row(row):
 name=Path(row.get('path','')).name;suffix=Path(name).suffix;types={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp','.flac':'audio/flac','.wav':'audio/wav'}
 if not isinstance(row.get('sha256'),str) or not SHA256.fullmatch(row['sha256']) or type(row.get('bytes')) is not int or not 0<row['bytes']<=67108864 or type(row.get('wireBytes')) is not int or row['wireBytes']!=row['bytes']:raise ValueError('Invalid bound StarCraft content identity')
 if suffix not in types or row.get('path')!='starcraft/'+name or name!=row['sha256']+suffix or row.get('url')!=configuration()['CDN_ORIGIN']+'/bga/starcraft/'+name or row.get('encoding')!='' or row.get('requiresIdentity') is not True:raise ValueError('Invalid bound StarCraft publication identity')
 if row.get('mime')!=types[suffix] or suffix in ('.flac','.wav') and row.get('requiresRange') is not True:raise ValueError('Invalid bound StarCraft response contract')
def validate_bound_row(row):
 path=row.get('path','')
 if path.startswith('dota/'):validate_dota_bound_row(row)
 elif path.startswith('starcraft/'):validate_starcraft_bound_row(row)
 else:raise ValueError('Unknown bound publication namespace')
def dota_inventory(dist,base):
 folder=dist/'dota';metadata=dist/'dota-delivery.json'
 if folder.is_symlink() or metadata.is_symlink():raise ValueError('Symlink DotA delivery input')
 if not folder.exists() and not metadata.exists():
  load=dist/'game-load-manifest.json'
  if load.is_file() and 'dota' in json.loads(load.read_bytes()).get('games',{}):raise ValueError('Declared DotA game is missing delivery metadata and objects')
  return []
 if not folder.is_dir() or not metadata.is_file():raise ValueError('DotA requires its exact delivery directory and metadata')
 def bounded(path,limit):
  if path.is_symlink() or not path.is_file() or path.stat().st_size>limit:raise ValueError('Invalid bounded DotA file: '+str(path))
  with path.open('rb') as stream:body=stream.read(limit+1)
  if len(body)>limit or len(body)!=path.stat().st_size:raise ValueError('DotA file changed or exceeds its size limit')
  return body
 def pairs(items):
  result={}
  for key,value in items:
   if key in result:raise ValueError('Duplicate DotA metadata key')
   result[key]=value
  return result
 def invalid(value):raise ValueError('Invalid DotA JSON number: '+value)
 def integer(value,limit):
  if type(value) is not int or value<0 or value>limit:raise ValueError('Invalid bounded DotA integer')
  return value
 def identity(record,limit):
  if not isinstance(record,dict) or not isinstance(record.get('sha256'),str) or not SHA256.fullmatch(record['sha256']):raise ValueError('Invalid DotA content identity')
  integer(record.get('bytes'),limit)
 def filename(value):
  if not isinstance(value,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*',value):raise ValueError('Invalid DotA member basename')
  return value
 try:manifest=json.loads(bounded(metadata,16*1024*1024),object_pairs_hook=pairs,parse_constant=invalid)
 except (ValueError,OSError) as error:raise ValueError('Invalid DotA delivery metadata') from error
 if not isinstance(manifest,dict) or type(manifest.get('version')) is not int or manifest['version']!=1:raise ValueError('Unsupported DotA delivery version')
 delivery=manifest.get('delivery');runtime=manifest.get('runtime');assets=manifest.get('assets');origin=configuration()['CDN_ORIGIN']+'/bga/dota/'
 if not isinstance(delivery,dict) or delivery.get('format')!='dota-gzip-pack-v1' or delivery.get('baseURL')!=origin or not isinstance(delivery.get('packs'),dict) or not isinstance(delivery.get('members'),dict) or not isinstance(assets,dict) or not isinstance(runtime,dict) or set(runtime)!={'js','css','bootstrap'}:raise ValueError('Invalid DotA runtime or pack manifest')
 if not assets or len(assets)>10000 or not delivery['packs'] or len(delivery['packs'])>10000:raise ValueError('Invalid DotA inventory bounds')
 maximum=64*1024*1024;expected={};packs={};rows=[]
 def add(record,mime,suffix):
  identity(record,maximum+1024*1024)
  name=filename(record.get('file'));url=record.get('url',origin+name)
  if name!=record['sha256']+suffix or url!=origin+name:raise ValueError('DotA filename or URL differs from its content identity')
  row={'url':url,'path':'dota/'+name,'bytes':record['bytes'],'sha256':record['sha256'],'mime':mime,'encoding':'','wireBytes':record['bytes'],'requiresIdentity':True,'boundURL':True}
  validate_dota_bound_row(row)
  if name in expected and expected[name]!=row:raise ValueError('Conflicting DotA object identities')
  expected[name]=row
 for kind,record in runtime.items():
  if not isinstance(record,dict) or set(record)!={'file','bytes','sha256','mime','url','integrity'}:raise ValueError('Invalid DotA runtime fields')
  mime='text/css' if kind=='css' else 'text/javascript';suffix='.css' if kind=='css' else '.js'
  identity(record,maximum)
  if record['bytes']==0 or record['mime']!=mime or record['integrity']!='sha256-'+base64.b64encode(bytes.fromhex(record['sha256'])).decode():raise ValueError('Invalid DotA runtime MIME or SRI')
  add(record,mime,suffix)
 for ident,record in delivery['packs'].items():
  if not isinstance(record,dict) or set(record)-{'file','bytes','sha256','rawBytes','url'} or record.get('sha256')!=ident:raise ValueError('Invalid DotA pack identity')
  identity(record,maximum+1024*1024);integer(record.get('rawBytes'),maximum)
  add(record,'application/octet-stream','.pack.gz');packs[ident]={'record':record,'files':[]}
 files={};locations={};digests={};ranges={}
 for name,record in assets.items():
  if not isinstance(name,str) or not name.isascii() or ':' in name or any(ord(char)<32 or ord(char)==127 for char in name) or any(part in ('','.','..') for part in re.split(r'[/\\]',name)):raise ValueError('Unsafe DotA logical member path')
  identity(record,maximum);file=filename(record.get('file'))
  old=files.get(file)
  if old and any(old[key]!=record[key] for key in ('bytes','sha256')):raise ValueError('Conflicting DotA member identity')
  if record['sha256'] in digests and digests[record['sha256']]!=record['bytes']:raise ValueError('Conflicting DotA member size')
  digests[record['sha256']]=record['bytes'];files[file]=record
 if set(files)!=set(delivery['members']):raise ValueError('Incomplete DotA member coverage')
 for file,record in files.items():
  location=delivery['members'][file]
  if not isinstance(location,list) or len(location)!=2 or not isinstance(location[0],str) or location[0] not in packs:raise ValueError('Invalid DotA member pack')
  ident,offset=location;integer(offset,maximum);end=offset+record['bytes']
  if end>packs[ident]['record']['rawBytes']:raise ValueError('DotA member range exceeds its pack')
  key=record['sha256'],record['bytes']
  if key in locations and locations[key]!=location:raise ValueError('Identical DotA bodies have different locations')
  locations[key]=location;packs[ident]['files'].append(file);ranges.setdefault(ident,[]).append((offset,end,record['sha256']))
 if sum(pack['record']['rawBytes'] for pack in packs.values())>1024*1024*1024 or sum(size for digest,size in locations)>1024*1024*1024:raise ValueError('DotA pack set exceeds its size limit')
 for ident,pack in packs.items():
  if not pack['files']:raise ValueError('Unreferenced DotA resource pack')
  previous=None
  for row in sorted(ranges[ident]):
   if previous and row[0]<previous[1] and row!=previous:raise ValueError('Overlapping DotA member ranges')
   if previous is None or row[1]>previous[1]:previous=row
 actual=set()
 for path in folder.rglob('*'):
  if path.is_symlink():raise ValueError('Symlink DotA object')
  if path.is_dir():continue
  if not path.is_file():raise ValueError('DotA object must be a regular file')
  actual.add(path.relative_to(folder).as_posix())
 if actual!=set(expected):raise ValueError('DotA files do not exactly match the current manifest')
 for name,row in sorted(expected.items()):
  body=bounded(folder/name,maximum+1024*1024)
  if len(body)!=row['bytes'] or sha(body)!=row['sha256']:raise ValueError('DotA object body differs: '+name)
  if name.endswith('.pack.gz'):
   record=packs[row['sha256']]['record']
   if len(body)<18 or body[:4]!=b'\x1f\x8b\x08\x00' or body[4:8]!=bytes(4):raise ValueError('Invalid deterministic DotA gzip header')
   try:
    decoder=zlib.decompressobj(16+zlib.MAX_WBITS);raw=decoder.decompress(body,record['rawBytes']+1)
    if len(raw)!=record['rawBytes'] or not decoder.eof or decoder.unused_data or decoder.unconsumed_tail:raise ValueError('Invalid DotA gzip stream or expanded size')
   except zlib.error as error:raise ValueError('Invalid DotA gzip pack') from error
   for file in packs[row['sha256']]['files']:
    member=files[file];offset=delivery['members'][file][1]
    if sha(raw[offset:offset+member['bytes']])!=member['sha256']:raise ValueError('DotA member body differs: '+file)
  rows.append(row)
 return rows
def validate_pvzr(data):



 if len(data)>PVZR_MAX_COMPRESSED_BYTES or not data.startswith(b'\x1f\x8b\x08'):
  raise ValueError('Invalid PvZ native animation container')
 try:
  decoder=zlib.decompressobj(16+zlib.MAX_WBITS)
  body=decoder.decompress(data,PVZR_MAX_DECODED_BYTES+1)
  if len(body)>PVZR_MAX_DECODED_BYTES or not decoder.eof or decoder.unused_data or not body:
   raise ValueError('Invalid PvZ native animation container')
 except zlib.error as error:
  raise ValueError('Invalid PvZ native animation container') from error
def contra_inventory(dist,base):
 folder,receipt_path=dist/'contra',dist/'contra-delivery.json'
 if folder.is_symlink() or receipt_path.is_symlink():raise ValueError('Symlink Contra delivery root or receipt')
 if not folder.exists() and not receipt_path.exists():return []
 if not folder.is_dir() or not receipt_path.is_file():raise ValueError('Contra runtime requires its delivery directory and receipt')
 try:receipt=json.loads(receipt_path.read_bytes())
 except (ValueError,OSError) as e:raise ValueError('Invalid Contra delivery receipt') from e
 if not isinstance(receipt,dict):raise ValueError('Invalid Contra delivery receipt')
 runtime,rules=receipt.get('runtimeBuildID'),receipt.get('rulesBuildID')
 if not isinstance(runtime,str) or not SHA256.fullmatch(runtime) or not isinstance(rules,str) or not SHA256.fullmatch(rules):raise ValueError('Missing canonical Contra build identities')
 prefix='contra/runtime-'+runtime+'/'
 if receipt.get('prefix')!=prefix:raise ValueError('Contra prefix differs from runtime identity')
 files=receipt.get('files')
 if not isinstance(files,dict) or not files or 'manifest.json' not in files:raise ValueError('Incomplete Contra delivery receipt')
 expected={}
 for name,item in files.items():
  path=Path(name)
  if not re.fullmatch(r'[A-Za-z0-9._/-]+',name) or path.is_absolute() or path.as_posix()!=name or '..' in path.parts or path.suffix not in CONTRA_MIME:raise ValueError('Noncanonical Contra payload path: '+name)
  if not isinstance(item,dict) or type(item.get('bytes')) is not int or item['bytes']<=0 or not isinstance(item.get('sha256'),str) or not SHA256.fullmatch(item['sha256']):raise ValueError('Invalid Contra payload identity: '+name)
  if item.get('mime')!=CONTRA_MIME[path.suffix] or type(item.get('requiresRange')) is not bool or item['requiresRange']!=(path.suffix=='.wav'):raise ValueError('Invalid Contra MIME or Range contract: '+name)
  expected[prefix+name]=item
 actual=set()
 for path in folder.rglob('*'):
  if path.is_symlink():raise ValueError('Symlink in Contra delivery directory')
  if path.is_dir():continue
  if not path.is_file():raise ValueError('Contra payload must be a regular file')
  actual.add(path.relative_to(dist).as_posix())
 if actual!=set(expected):raise ValueError('Contra files do not exactly match the delivery receipt')
 rows=[]
 for rel,item in sorted(expected.items()):
  body=(dist/rel).read_bytes()
  if len(body)!=item['bytes'] or sha(body)!=item['sha256']:raise ValueError('Contra payload checksum differs: '+rel)
  encoding='gzip' if Path(rel).suffix=='.js' else ''
  rows.append({'url':base+rel,'path':rel,'bytes':len(body),'sha256':item['sha256'],'mime':item['mime'],'encoding':encoding,'wireBytes':len(gzip.compress(body,mtime=0)) if encoding else len(body),'requiresRange':item['requiresRange']})
 if files['manifest.json']['sha256']!=runtime:raise ValueError('Contra manifest checksum differs from runtime identity')
 try:manifest=json.loads((dist/prefix/'manifest.json').read_bytes())
 except ValueError as e:raise ValueError('Invalid Contra runtime manifest') from e
 if not isinstance(manifest,dict) or manifest.get('version')!=1 or manifest.get('rulesBuildID')!=rules:raise ValueError('Contra runtime rules identity differs from receipt')
 return rows

def validate_manual_gzip_payload(body,mime):
 if mime=='application/json':
  json.loads(body)
  return
 if mime!='model/gltf-binary' or len(body)<20 or body[:4]!=b'glTF' or int.from_bytes(body[4:8],'little')!=2 or int.from_bytes(body[8:12],'little')!=len(body):
  raise ValueError('Invalid declared gzip payload MIME')
 offset=12
 kinds=[]
 while offset<len(body):
  if offset+8>len(body):raise ValueError('Invalid declared gzip GLB chunk')
  size=int.from_bytes(body[offset:offset+4],'little')
  kind=body[offset+4:offset+8]
  offset+=8
  if size%4 or offset+size>len(body) or kind not in (b'JSON',b'BIN\0') or kind in kinds or not kinds and kind!=b'JSON':raise ValueError('Invalid declared gzip GLB chunk')
  if kind==b'JSON':
   document=json.loads(body[offset:offset+size])
   if not isinstance(document,dict) or not isinstance(document.get('asset'),dict) or document['asset'].get('version')!='2.0':raise ValueError('Invalid declared gzip GLB JSON')
  kinds.append(kind)
  offset+=size
 if not kinds or offset!=len(body):raise ValueError('Invalid declared gzip GLB length')

def manual_gzip_inventory(dist,base):
 expected={}
 for manifest in sorted(dist.glob('*/manifest.json')):
  folder=manifest.parent
  if manifest.is_symlink() or folder.is_symlink():raise ValueError('Symlink declared gzip manifest')
  try:document=json.loads(manifest.read_bytes())
  except (ValueError,OSError) as error:raise ValueError('Invalid declared gzip manifest: '+manifest.relative_to(dist).as_posix()) from error
  def visit(value):
   if isinstance(value,dict):
    if 'file' in value and value.get('encoding')=='gzip':
     name=value['file']
     if not isinstance(document,dict) or type(document.get('schema')) is not int or document['schema']!=1:raise ValueError('Unsupported declared gzip manifest schema')
     if not isinstance(name,str) or not re.fullmatch(r'[A-Za-z0-9._/-]+',name) or Path(name).is_absolute() or Path(name).as_posix()!=name or any(part.startswith('.') for part in Path(name).parts):raise ValueError('Noncanonical declared gzip resource path')
     suffix=Path(name).with_suffix('').suffix
     if not name.endswith('.gz') or suffix not in ('.json','.glb') or value.get('mime')!=MIME[suffix]:raise ValueError('Invalid declared gzip resource MIME')
     if any(type(value.get(key)) is not int or value[key]<=0 for key in ('bytes','decodedBytes')) or value['bytes']>MANUAL_GZIP_MAX_COMPRESSED_BYTES or value['decodedBytes']>MANUAL_GZIP_MAX_DECODED_BYTES:raise ValueError('Invalid declared gzip resource size')
     if any(not isinstance(value.get(key),str) or not SHA256.fullmatch(value[key]) for key in ('sha256','decodedSHA256')):raise ValueError('Invalid declared gzip resource digest')
     target=folder/name
     ancestor=target
     while ancestor!=dist:
      if ancestor.is_symlink():raise ValueError('Symlink declared gzip resource')
      ancestor=ancestor.parent
     if not target.is_file():raise ValueError('Missing declared gzip resource: '+name)
     if target.stat().st_size!=value['bytes']:raise ValueError('Declared gzip compressed size differs: '+name)
     rel=target.relative_to(dist).as_posix()
     record={key:value[key] for key in ('bytes','sha256','mime','encoding','decodedBytes','decodedSHA256')}
     if rel in expected and expected[rel]!=record:raise ValueError('Conflicting declared gzip identities: '+rel)
     expected[rel]=record
    for child in value.values():visit(child)
   elif isinstance(value,list):
    for child in value:visit(child)
  visit(document)
 rows={}
 for rel,record in sorted(expected.items()):
  encoded=(dist/rel).read_bytes()
  try:
   if len(encoded)!=record['bytes'] or sha(encoded)!=record['sha256'] or not encoded.startswith(b'\x1f\x8b\x08'):raise ValueError('Compressed identity differs')
   decoder=zlib.decompressobj(16+zlib.MAX_WBITS)
   raw=decoder.decompress(encoded,record['decodedBytes']+1)
   if len(raw)!=record['decodedBytes'] or sha(raw)!=record['decodedSHA256'] or not decoder.eof or decoder.unused_data or decoder.unconsumed_tail:raise ValueError('Decoded identity or gzip stream differs')
   validate_manual_gzip_payload(raw,record['mime'])
  except (ValueError,OSError,zlib.error,UnicodeError) as error:raise ValueError('Invalid declared gzip resource: '+rel) from error
  rows[rel]={'url':base+rel,'path':rel,'bytes':len(encoded),'sha256':record['sha256'],'mime':'application/gzip','encoding':'','wireBytes':len(encoded)}
 return rows

def inventory(dist,base,*,verified_ancestor=None):
 if not BASE.fullmatch(base):raise ValueError('Expected immutable commit-bound CDN base')
 if dist.is_symlink():raise ValueError('Symlink public directory')
 runtime_rows=contra_inventory(dist,base)
 dota_rows=dota_inventory(dist,base)
 starcraft_rows=starcraft_inventory(dist,base,verified_ancestor=verified_ancestor)
 manual_gzip=manual_gzip_inventory(dist,base)
 delivery=dist/'cdn-assets-manifest.json'
 if delivery.is_symlink():raise ValueError('Symlink delivery manifest')
 delivery_document=json.loads(delivery.read_bytes()) if delivery.exists() else None
 atlas_root='yuyuhakusho/remaster'
 atlases={}
 if (dist/atlas_root).is_dir():
  if verified_ancestor is None:
   atlases={atlas_root+'/'+name+'.bin':record for name,record in json.loads(REMASTER_MANIFEST.read_bytes()).items()}
  else:
   if not delivery_document or delivery_document.get('sourceSHA')!=verified_ancestor or delivery_document.get('assetBase')!=base:
    raise ValueError('Remaster atlas manifest differs from verified ancestor')
   for name,record in delivery_document['files'].items():
    if re.fullmatch('/'+atlas_root+r'/[a-z0-9-]+\.bin',name):
     atlases[name[1:]]={'bytes':record['bytes'],'sha256':record['sha256']}
  if not atlases:raise ValueError('Empty remaster atlas manifest')
 rows=[]
 for p in sorted(dist.rglob('*')):
  if p.is_symlink():raise ValueError('Symlink in public directory')
  if not p.is_file():continue
  rel=p.relative_to(dist).as_posix()
  if not re.fullmatch(r'[A-Za-z0-9._/-]+',rel) or any(part.startswith('.') for part in Path(rel).parts):raise ValueError('Noncanonical public asset path: '+rel)
  if rel in SERVER_METADATA or rel.startswith(('contra/','dota/','starcraft/')):continue
  if p.suffix=='.gz':
   if rel in manual_gzip:
    rows.append(manual_gzip[rel])
    continue
   canonical=p.with_suffix('')
   if canonical.is_file():
    if canonical.suffix not in MIME or gzip.decompress(p.read_bytes())!=canonical.read_bytes():raise ValueError('Invalid precompressed asset: '+rel)
    continue


   if not p.name.endswith('.json.gz'):raise ValueError('Invalid precompressed asset: '+rel)
   descriptor=p.parent/'runtime-resource-descriptor.json'
   if not descriptor.is_file():raise ValueError('Invalid precompressed asset: '+rel)
   try:
    entries=[entry for entry in json.loads(descriptor.read_bytes()).get('resources',[])if entry.get('logical_path')=='/'+rel]
    if len(entries)!=1:raise ValueError('Undeclared canonical gzip')
    entry=entries[0];encoded=p.read_bytes();raw=gzip.decompress(encoded);json.loads(raw)
    if len(encoded)!=entry['gzip_bytes']or sha(encoded)!=entry['gzip_sha256']or len(raw)!=entry['raw_json_bytes']or sha(raw)!=entry['raw_json_sha256']:raise ValueError('Canonical gzip descriptor differs')
   except (ValueError,KeyError,OSError,EOFError)as error:raise ValueError('Invalid canonical gzip JSON: '+rel)from error
  atlas=atlases.pop(rel,None)
  if atlas is None and p.suffix not in MIME:raise ValueError('Unexpected public asset type: '+rel)
  data=p.read_bytes()
  if not data:raise ValueError('Empty public asset: '+rel)
  digest=sha(data)
  if atlas is not None and atlas!={'bytes':len(data),'sha256':digest}:raise ValueError('Remaster atlas identity differs: '+rel)
  if p.suffix=='.pvzr':validate_pvzr(data)
  encoding='gzip' if p.suffix in ('.js','.css','.svg','.json','.txt','.md','.glb') else ''
  mime='application/octet-stream' if atlas is not None else MIME[p.suffix]
  row={'url':base+rel,'path':rel,'bytes':len(data),'sha256':digest,'mime':mime,'encoding':encoding,'wireBytes':len(gzip.compress(data,mtime=0)) if encoding else len(data)}
  if p.suffix in ('.mp3','.wav','.ogg','.flac'):row['requiresRange']=True
  rows.append(row)
 if atlases:raise ValueError('Missing remaster atlas: '+min(atlases))
 rows.extend(runtime_rows)
 rows.extend(dota_rows)
 rows.extend(starcraft_rows)
 if not rows:raise ValueError('No published assets')
 load_manifest=dist/'game-load-manifest.json'
 mapping={path.lstrip('/'):record for path,record in delivery_document['files'].items()} if delivery_document is not None else json.loads(load_manifest.read_bytes()).get('assetMap') if load_manifest.exists() else None
 if mapping is not None:
  if set(mapping)!={row['path'] for row in rows}:raise ValueError('Asset mapping does not exactly match inventory')
  for row in rows:
   record=mapping[row['path']]
   if set(record)!={'url','bytes','sha256','mime','encoding'} or any(record.get(key)!=row[key] for key in ('bytes','sha256','mime','encoding')):raise ValueError('Mapped asset identity differs')
   validate_asset_url(record['url'])
   if row.get('boundURL') and record['url']!=row['url']:raise ValueError('Mapped '+('StarCraft' if row['path'].startswith('starcraft/') else 'DotA')+' URL differs from its bound delivery metadata')
   row['url']=record['url']
   if delivery_document is not None:row['previouslyPublished']=delivery_document.get('objects',{}).get(row['url'],{}).get('verified') is True
 return rows

def validate_asset_url(url):
 if not isinstance(url,str) or not re.fullmatch(re.escape(configuration()['CDN_ORIGIN'])+r'/bga/(?:web/[a-f0-9]{40}/|[a-z_][a-z0-9_-]*/)[A-Za-z0-9._/-]+',url):raise ValueError('Invalid published asset URL')
 if Path(urlsplit(url).path).as_posix()!=urlsplit(url).path or any(part.startswith('.') for part in urlsplit(url).path.split('/') if part):raise ValueError('Private published asset URL')
 return url

def decoded(body,headers):
 if headers.get('Content-Encoding')=='gzip':
  try:return gzip.decompress(body)
  except (OSError,EOFError) as e:raise ValueError('Invalid gzip response') from e
 return body

def mime_compatible(expected,actual):
 return expected==actual or expected=='text/javascript' and actual=='application/javascript' or expected in ('audio/wav','audio/x-wav') and actual in ('audio/wav','audio/x-wav')

def validate_headers(row,headers):
 mime=headers.get('Content-Type','').split(';')[0].lower()
 if not mime_compatible(row['mime'],mime):raise ValueError('CDN MIME mismatch: '+row['url'])
 if headers.get('Access-Control-Allow-Origin') not in ('*',configuration()['PUBLIC_ORIGIN']):raise ValueError('CDN CORS missing: '+row['url'])

def validate_response(row,body,headers):
 if row.get('encoding') and headers.get('Content-Encoding')!=row['encoding']:raise ValueError('CDN compression missing: '+row['url'])
 if row.get('mime')=='application/gzip' and headers.get('Content-Encoding') not in (None,'','identity'):raise ValueError('Application gzip must use identity HTTP encoding: '+row['url'])
 if row.get('requiresIdentity') and headers.get('Content-Encoding') not in (None,'','identity'):raise ValueError('Bound runtime must use identity HTTP encoding: '+row['url'])
 if row.get('requiresRange') and headers.get('Content-Encoding') not in (None,'','identity'):raise ValueError('Seekable audio must use identity encoding: '+row['url'])
 body=decoded(body,headers)
 if len(body)!=row['bytes'] or sha(body)!=row['sha256']:raise ValueError('CDN content mismatch: '+row['url'])
 validate_headers(row,headers)

def validate_range_response(row,expected,body,headers,status):
 end=len(expected)-1
 if status!=206 or headers.get('Content-Range')!=f'bytes 0-{end}/{row["bytes"]}':raise ValueError('CDN did not honor the audio byte range: '+row['url'])
 if headers.get('Content-Encoding') not in (None,'','identity') or body!=expected:raise ValueError('CDN audio range bytes differ: '+row['url'])
 validate_headers(row,headers)

def inventory_base(manifest,rows):
 if 'assetBase' in manifest:return manifest['assetBase']
 if 'assetMap' in manifest or not rows:raise ValueError('Missing publication base')
 first=rows[0]
 if not first.get('path') or not first['url'].endswith(first['path']):raise ValueError('Invalid legacy publication base')
 base=first['url'][:-len(first['path'])]
 if not BASE.fullmatch(base) or any(row['url']!=base+row['path'] for row in rows):raise ValueError('Invalid legacy publication identity')
 return base

def trim(dist,report):
 rows=report.get('files',[])
 if not report.get('passed') or not rows:raise ValueError('No verified CDN inventory')
 load_manifest=json.loads((dist/'game-load-manifest.json').read_bytes()) if (dist/'game-load-manifest.json').exists() else {}
 base=inventory_base(load_manifest,rows)
 if inventory(dist,base)!=rows:raise ValueError('Verified assets differ from packaging input')
 if 'manifestSHA256' in report and sha((dist/'game-load-manifest.json').read_bytes())!=report['manifestSHA256']:raise ValueError('Manifest changed after verification')
 if 'indexSHA256' in report and sha((dist/'index.html').read_bytes())!=report['indexSHA256']:raise ValueError('Entry changed after verification')
 validate_delivery_pins(dist,report)
 manifest={'version':1,'assetBase':base,'files':{'/'+row['path']:{key:row[key] for key in ('url','bytes','sha256','mime')} for row in rows}}
 if load_manifest.get('sourceSHA'):manifest['sourceSHA']=load_manifest['sourceSHA']
 delivery_path=dist/'cdn-assets-manifest.json'
 previous=json.loads(delivery_path.read_bytes()) if delivery_path.exists() else {}
 if previous.get('external'):manifest['external']=previous['external']
 if report.get('cdnManifestSHA256') and sha(delivery_path.read_bytes())!=report['cdnManifestSHA256']:raise ValueError('Delivery mapping changed after verification')
 if 'objects' in previous or 'assetObjects' in load_manifest:
  manifest['objects']=previous.get('objects',load_manifest.get('assetObjects',{}))
  for row in rows:manifest['files']['/'+row['path']]['encoding']=row['encoding']
 delivery_path.write_text(json.dumps(manifest,separators=(',',':'),sort_keys=True)+'\n')
 published_paths={row['path'] for row in rows}
 for row in rows:
  target=dist/row['path'];target.unlink()
  compressed=target.with_suffix(target.suffix+'.gz')
  if compressed.exists() and compressed.relative_to(dist).as_posix() not in published_paths:compressed.unlink()
 for p in sorted(dist.rglob('*'),key=lambda p:len(p.parts),reverse=True):
  if p.is_dir() and not any(p.iterdir()):p.rmdir()
 remaining={p.relative_to(dist).as_posix() for p in dist.rglob('*') if p.is_file()}
 if not remaining<=SERVER_METADATA:raise ValueError('Client payload remains in server assets: '+str(sorted(remaining-SERVER_METADATA)))

def verify_server_package(root,dist,binary,report):
 if dist.is_symlink() or binary.is_symlink():raise ValueError('Symlink package input')
 root=root.resolve();dist=dist.resolve();binary=binary.resolve()
 binary.relative_to(root)
 if not report.get('passed') or not report.get('files'):raise ValueError('Missing verified CDN report')
 prefix=dist.relative_to(root).as_posix()+'/'
 actual={p.relative_to(dist).as_posix():p for p in dist.rglob('*') if p.is_file()}
 if not {'index.html','game-load-manifest.json','cdn-assets-manifest.json'}<=set(actual) or not set(actual)<=SERVER_METADATA:raise ValueError('Server assets are not metadata-only')
 if any(p.is_symlink() for p in dist.rglob('*')):raise ValueError('Symlink in server assets')
 for name,key in [('index.html','indexSHA256'),('game-load-manifest.json','manifestSHA256')]:
  if report.get(key)!=sha(actual[name].read_bytes()):raise ValueError('Server entry metadata differs from CDN verification')
 validate_delivery_pins(dist,report)
 manifest=json.loads(actual['cdn-assets-manifest.json'].read_bytes())
 rows=report['files'];load_manifest=json.loads((dist/'game-load-manifest.json').read_bytes());base=inventory_base(load_manifest,rows)
 expected={'version':1,'assetBase':base,'files':{'/'+r['path']:{k:r[k] for k in ('url','bytes','sha256','mime')} for r in rows}}
 if manifest.get('external'):expected['external']=manifest['external']
 if load_manifest.get('sourceSHA'):expected['sourceSHA']=load_manifest['sourceSHA']
 if report.get('cdnManifestSHA256'):
  if sha(actual['cdn-assets-manifest.json'].read_bytes())!=report['cdnManifestSHA256']:raise ValueError('Embedded delivery mapping changed')
  expected['objects']=manifest.get('objects',{})
  for row in rows:expected['files']['/'+row['path']]['encoding']=row['encoding']
 elif 'assetObjects' in load_manifest:
  expected['objects']=load_manifest['assetObjects']
  for row in rows:expected['files']['/'+row['path']]['encoding']=row['encoding']
 if not BASE.fullmatch(base) or manifest!=expected:raise ValueError('Server redirects differ from verified CDN assets')
 receipt=json.loads(binary.with_suffix(binary.suffix+'.build.json').read_bytes())
 data=binary.read_bytes()
 if receipt.get('sha256')!=sha(data) or receipt.get('bytes')!=len(data):raise ValueError('Binary differs from compiler receipt')
 embedded={row['path']:row['sha256'] for row in receipt.get('inputs',[]) if row['path'].startswith(prefix)}
 expected_inputs={prefix+name:sha(path.read_bytes()) for name,path in actual.items()}
 if embedded!=expected_inputs:raise ValueError('Compiler embedded client payloads or stale server metadata')
 for row in receipt['inputs']:
  if re.search(r'(?:^|/)games/[^/]+/assets/public/',row['path']) or row['path'].startswith('.local/web-public/'):
   raise ValueError('Client media source embedded outside the server asset directory')
 return {'passed':True,'binarySHA256':sha(data),'binaryBytes':len(data),'embeddedFiles':sorted(embedded),'cdnFileCount':len(rows),'metadataOnly':True}

def credentials():
 def read(env,file):
  if os.environ.get(env):return os.environ[env]
  return (Path('config/secrets')/file).read_text().strip()
 return read('OSS_ACCESS_KEY_ID','oss-access-key-id'),read('OSS_ACCESS_KEY_SECRET','oss-access-key-secret')

def retry_request(action,label):


 for attempt in range(1,5):
  try:return action()
  except (URLError,TimeoutError,ConnectionError,IncompleteRead) as error:
   transient=not isinstance(error,HTTPError) or error.code in (408,429,500,502,503,504)
   if not transient or attempt==4:
    error.add_note('Asset request failed: '+label)
    if isinstance(error,HTTPError):error.close()
    raise
   if isinstance(error,HTTPError):error.close()
   print(f'Retrying {label} after {type(error).__name__} ({attempt}/4)',file=sys.stderr,flush=True)
   time.sleep(2**(attempt-1))

def publish(dist,rows,bucket,endpoint):
 key_id,secret=credentials()
 attempts={};counts={'headRequests':0,'getRequests':0,'downloadedBytes':0,'receiptReusedObjects':0};lock=threading.Lock()
 def head(row,key,url,body):
  date=formatdate(usegmt=True)
  canonical=f'HEAD\n\n\n{date}\n/{bucket}/{key}'
  signature=base64.b64encode(hmac.new(secret.encode(),canonical.encode(),hashlib.sha1).digest()).decode()
  request=Request(url,method='HEAD',headers={'Date':date,'Authorization':f'OSS {key_id}:{signature}'})
  with lock:counts['headRequests']+=1
  with urlopen(request,timeout=45) as response:
   headers=response.headers
   encoding=headers.get('Content-Encoding','')
   mime=headers.get('Content-Type','').split(';')[0].lower()
   if encoding not in ({row['encoding']} if row.get('encoding') else {'','identity'}):raise ValueError('Immutable encoding differs: '+key)
   if not mime_compatible(row['mime'],mime):raise ValueError('Immutable MIME differs: '+key)
   digest=headers.get('x-oss-meta-sha256')
   size=headers.get('x-oss-meta-decoded-bytes')
   if digest is not None and digest!=row['sha256'] or size is not None and size!=str(row['bytes']):raise ValueError('Immutable object already differs: '+key)
   if body is not None:
    etags={hashlib.md5(body).hexdigest()}
    if row.get('encoding')=='gzip':
     for operating_system in [3,255]:
      compatible=bytearray(body);compatible[9]=operating_system;etags.add(hashlib.md5(compatible).hexdigest())
    if headers.get('Content-Length')!=str(len(body)) or headers.get('ETag','').strip('"').lower() not in etags:raise ValueError('Immutable object already differs: '+key)
   elif digest!=row['sha256'] or size!=str(row['bytes']):raise ValueError('External object requires a verified receipt or SHA-256 metadata: '+key)
   elif not row.get('encoding') and headers.get('Content-Length')!=str(row['bytes']):raise ValueError('Immutable object already differs: '+key)
 def upload(row):
  key=urlsplit(row['url']).path.lstrip('/')
  url='https://'+endpoint+'/'+key
  if row.get('receiptVerified'):
   if not row.get('previouslyPublished'):raise ValueError('Unbound immutable publication receipt')
   with lock:counts['receiptReusedObjects']+=1
   return False,0,0,row['bytes']
  target=dist/row['path']
  if target.is_symlink() or not target.resolve().is_relative_to(dist.resolve()):raise ValueError('Unsafe publication input')
  body=target.read_bytes() if target.is_file() else None
  if body is not None:
   if len(body)!=row['bytes'] or sha(body)!=row['sha256']:raise ValueError('Local publication input differs: '+key)
   if row.get('encoding'):body=gzip.compress(body,mtime=0)
  try:
   head(row,key,url,body)
   submitted=attempts.get(row['url'])
   return (True,submitted[1],0,row['bytes']) if submitted else (False,0,0,row['bytes'])
  except HTTPError as e:
   if e.code!=404:raise
   e.close()
   if row.get('previouslyPublished'):raise ValueError('Previously published object is missing: '+key)
  if body is None:raise ValueError('Missing local publication input: '+key)
  md5=base64.b64encode(hashlib.md5(body).digest()).decode();date=formatdate(usegmt=True)
  metadata={'x-oss-forbid-overwrite':'true','x-oss-meta-decoded-bytes':str(row['bytes']),'x-oss-meta-sha256':row['sha256']}
  extra=''.join(name+':'+value+'\n' for name,value in sorted(metadata.items()))
  canonical=f'PUT\n{md5}\n{row["mime"]}\n{date}\n{extra}/{bucket}/{key}'
  signature=base64.b64encode(hmac.new(secret.encode(),canonical.encode(),hashlib.sha1).digest()).decode()
  request=Request(url,data=body,method='PUT',headers={'Content-MD5':md5,'Content-Type':row['mime'],'Date':date,**metadata,'Cache-Control':'public, max-age=31536000, immutable','Authorization':f'OSS {key_id}:{signature}'})
  if row['encoding']:request.add_header('Content-Encoding',row['encoding'])
  previous=attempts.get(row['url'],(0,0));attempts[row['url']]=(previous[0]+1,previous[1]+len(body))
  try:
   with urlopen(request,timeout=45) as r:
    if r.status!=200:raise ValueError('Upload failed: '+key)
  except HTTPError as error:
   if error.code!=409:raise
   error.close();head(row,key,url,body)
   return False,0,0,row['bytes']
  return True,len(body),0,row['bytes']
 unique={}
 for row in rows:
  previous=unique.get(row['url'])
  if previous is not None and any(previous[key]!=row[key] for key in ('sha256','bytes','mime','encoding')):raise ValueError('One URL has conflicting identities')
  unique[row['url']]=row
 results=[];started=time.monotonic_ns()
 def statistics():
  return {'logicalFiles':len(rows),'reusedObjects':sum(not created for created,size,reused,raw in results),'reusedBytes':sum(raw for created,size,reused,raw in results if not created),'reusedWireBytes':0,'uploadedObjects':sum(created for created,size,reused,raw in results),'uploadedBytes':sum(size for created,size,reused,raw in results),'putRequests':sum(count for count,size in attempts.values()),'submittedBytes':sum(size for count,size in attempts.values()),**counts}
 def process(row):
  result=retry_request(lambda:upload(row),row['url'])
  with lock:results.append(result)
  return result
 try:
  with concurrent.futures.ThreadPoolExecutor(max_workers=48) as pool:
   for count,result in enumerate(pool.map(process,unique.values()),1):
    if count%1000==0 or count==len(unique):print(json.dumps({'stage':'oss-verification','verifiedObjects':count,'totalObjects':len(unique),'elapsedSeconds':(time.monotonic_ns()-started)//1000000000}),flush=True)
 except Exception as error:
  error.publication=statistics()
  raise
 stats=statistics()
 print(json.dumps(stats),flush=True)
 return stats

def verify(row):
 return retry_request(lambda:verify_once(row),row["url"])

def external_inventory(dist):
 delivery=dist/'cdn-assets-manifest.json'
 if not delivery.is_file():return []
 document=json.loads(delivery.read_bytes())
 rows=[]
 for path,record in document.get('external',{}).items():
  validate_asset_url(record['url'])
  known=document.get('objects',{}).get(record['url'],{})
  verified=known.get('verified') is True
  if verified and any(known.get(key,'')!=record.get(key,'') for key in ('sha256','bytes','mime','encoding')):raise ValueError('External publication receipt differs')
  row={**record,'path':path.lstrip('/'),'previouslyPublished':verified,'receiptVerified':verified}
  if row['mime'].startswith('audio/'):row['requiresRange']=True
  rows.append(row)
 return rows

def verify_once(row):
 with urlopen(Request(row['url'],headers={'Origin':configuration()['PUBLIC_ORIGIN'],'Accept-Encoding':'identity' if row.get('requiresIdentity') or row.get('requiresRange') or row.get('mime')=='application/gzip' else 'gzip'}),timeout=60) as r:
  body=r.read();validate_response(row,body,r.headers)
  if row.get('requiresRange'):expected=body[:64]
 if row.get('requiresRange'):
  with urlopen(Request(row['url'],headers={'Origin':configuration()['PUBLIC_ORIGIN'],'Accept-Encoding':'identity','Range':f'bytes=0-{len(expected)-1}'}),timeout=60) as r:
   validate_range_response(row,expected,r.read(),r.headers,r.status)
 return row

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('action',choices=['upload','publish','verify','trim','check-package']);p.add_argument('--dist',type=Path,default=Path('web/dist'));p.add_argument('--report',type=Path,default=Path('.local/cdn-delivery/verified.json'));p.add_argument('--binary',type=Path,default=Path('dist/package/wire-board'));args=p.parse_args()
 if args.action in ('publish','verify') and os.environ.get('GITHUB_ACTIONS')=='true':raise ValueError('CDN readback must run on a local machine, outside GitHub Actions')
 if args.action=='check-package':
  output=args.report.parent/'server-package.json'
  try:result=verify_server_package(Path.cwd(),args.dist,args.binary,json.loads(args.report.read_text()))
  except Exception as error:
   output.write_text(json.dumps({'passed':False,'error':str(error)},indent=2)+'\n');raise
  output.write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result));return
 if args.action=='trim':trim(args.dist,json.loads(args.report.read_text()));print('Removed all inventory-matched client payloads from server packaging');return
 manifest=json.loads((args.dist/'game-load-manifest.json').read_text());base=manifest.get('assetBase','');rows=inventory(args.dist,base)
 known={r['url']:r for r in rows}
 for files in manifest['games'].values():
  for f in files:
   if f['url'] not in known or f['bytes']!=known[f['url']]['bytes']:raise ValueError('Manifest does not match compiled assets')
 if manifest['entry'] not in known:raise ValueError('Entry is not bound to CDN inventory')
 external=external_inventory(args.dist)
 args.report.parent.mkdir(parents=True,exist_ok=True);report={'passed':False,'stage':'uploading' if args.action=='upload' else 'verifying','cdnVerified':False,'files':rows,'externalFiles':external,'indexSHA256':sha((args.dist/'index.html').read_bytes()),'manifestSHA256':sha((args.dist/'game-load-manifest.json').read_bytes())}
 delivery=args.dist/'cdn-assets-manifest.json'
 if delivery.exists():report['cdnManifestSHA256']=sha(delivery.read_bytes())
 report.update(delivery_pins(args.dist))
 args.report.write_text(json.dumps(report,indent=2)+'\n')
 if args.action in ('upload','publish'):
  try:report['publication']=publish(args.dist,rows+external,configuration()['OSS_BUCKET'],configuration()['OSS_ENDPOINT'])
  except Exception as error:
   report.update(stage='upload-failed',error=str(error),publication=getattr(error,'publication',{'getRequests':0,'downloadedBytes':0}))
   args.report.write_text(json.dumps(report,indent=2)+'\n')
   raise
 if args.action=='upload':
  if inventory(args.dist,base)!=rows:raise ValueError('Local assets changed during upload')
  validate_delivery_pins(args.dist,report)
  report.update(passed=True,stage='uploaded');args.report.write_text(json.dumps(report,indent=2)+'\n');print(f'Uploaded {len(rows)} immutable OSS assets; CDN readback awaits local verification');return
 unique={row['url']:row for row in rows+external}
 with concurrent.futures.ThreadPoolExecutor(max_workers=24) as pool:list(pool.map(verify,unique.values()))
 if inventory(args.dist,base)!=rows:raise ValueError('Local assets changed during CDN verification')
 validate_delivery_pins(args.dist,report)
 report.update(passed=True,stage='verified',cdnVerified=True,verificationLocation='local');args.report.write_text(json.dumps(report,indent=2)+'\n');print(f'Locally verified {len(rows)} CDN assets; MIME, CORS and SHA-256 passed')
if __name__=='__main__':main()
