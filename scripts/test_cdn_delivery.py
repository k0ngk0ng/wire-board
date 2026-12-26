"""Pre-implementation safety failures: incomplete/hash/mime/CORS mismatches,
symlinks and traversal in uploads; trim before verification; secret publication.

Contra failures declared before implementation: absent/mutated receipt, extra
or missing payloads, wrong identity/hash/size/MIME, path aliases and symlinks,
WAV incorrectly compressed or marked nonseekable, Range ignored (200), wrong
Content-Range/body/MIME/CORS/encoding, and trim using another receipt's digest.
All local HTTP probes are loopback-only; no upload or credentials are used.

PvZ native-container failures declared before implementation: canonical .pvzr
gzip bodies are rejected or double compressed; bad magic/CRC/truncation,
trailing members and oversized expansion are accepted; trim leaves runtime
payloads embedded; supporting .pvzr weakens path or ordinary .gz-sidecar rules.

Lossless-music failures declared before implementation: .flac is missing from
inventory, changes its stored-byte identity, uses gzip HTTP encoding, omits
seekable Range validation, or accepts a 200/wrong-range/corrupt audio response.
"""
import unittest,tempfile,json,hashlib,gzip,shutil,threading,os,sys
from unittest.mock import patch
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import cdn_delivery as cdn

class LocalReadbackPolicy(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name);self.dist=self.root/'dist';(self.dist/'assets').mkdir(parents=True)
  self.base=cdn.configuration()['CDN_ORIGIN'] + '/bga/web/'+'a'*40+'/'
  body=b'export const ready=true;';(self.dist/'assets/app.js').write_bytes(body);(self.dist/'index.html').write_text('entry')
  (self.dist/'game-load-manifest.json').write_text(json.dumps({'assetBase':self.base,'entry':self.base+'assets/app.js','games':{'fixture':[{'url':self.base+'assets/app.js','bytes':len(body)}]}}))
  self.report=self.root/'report.json'
 def invoke(self,action,ci):
  with patch.object(sys,'argv',['cdn_delivery.py',action,'--dist',str(self.dist),'--report',str(self.report)]),patch.dict(os.environ,{'GITHUB_ACTIONS':'true' if ci else ''}):cdn.main()
 def test_actions_upload_never_reads_cdn_or_claims_cdn_verified(self):
  with patch.object(cdn,'publish',return_value={}) as upload,patch.object(cdn,'verify',side_effect=AssertionError('CDN read from Actions')):
   self.invoke('upload',True)
  self.assertEqual(upload.call_count,1);r=json.loads(self.report.read_text());self.assertTrue(r['passed']);self.assertEqual(r['stage'],'uploaded');self.assertFalse(r['cdnVerified'])
  cdn.trim(self.dist,r);self.assertTrue((self.dist/'cdn-assets-manifest.json').is_file())
 def test_actions_rejects_readback_commands_before_network(self):
  for action in ['publish','verify']:
   with self.subTest(action=action),patch.object(cdn,'publish',side_effect=AssertionError('network')),patch.object(cdn,'verify',side_effect=AssertionError('network')):
    with self.assertRaisesRegex(ValueError,'local|本地'):self.invoke(action,True)
 def test_local_verify_still_checks_every_row_and_records_its_location(self):
  with patch.object(cdn,'verify',side_effect=lambda row:row) as verify,patch.object(cdn,'publish',side_effect=AssertionError('verify must not upload')):
   self.invoke('verify',False)
  self.assertEqual(verify.call_count,1);r=json.loads(self.report.read_text());self.assertTrue(r['passed']);self.assertTrue(r['cdnVerified']);self.assertEqual(r['stage'],'verified');self.assertEqual(r['verificationLocation'],'local')
 def test_failed_readback_cannot_produce_a_success_report(self):
  with patch.object(cdn,'verify',side_effect=ValueError('wrong CDN bytes')):
   with self.assertRaisesRegex(ValueError,'wrong CDN'):self.invoke('verify',False)
  self.assertFalse(json.loads(self.report.read_text())['passed'])
class Delivery(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.dist=Path(self.temp.name);(self.dist/'assets').mkdir();(self.dist/'assets/index-abcdefgh.js').write_bytes(b'export const ready=true;');(self.dist/'index.html').write_text('entry')
  self.base=cdn.configuration()['CDN_ORIGIN'] + '/bga/web/'+'a'*40+'/'
  self.entry={'url':self.base+'assets/index-abcdefgh.js','bytes':24,'sha256':hashlib.sha256(b'export const ready=true;').hexdigest(),'mime':'text/javascript'}
 def test_checks_remote_bytes_mime_and_cors(self):
  body=b'export const ready=true;';headers={'Content-Type':'text/javascript','Access-Control-Allow-Origin':'*'}
  cdn.validate_response(self.entry,body,headers)
  for b,h in [(body+b'!',headers),(body,{'Content-Type':'text/html','Access-Control-Allow-Origin':'*'}),(body,{'Content-Type':'text/javascript'})]:
   with self.assertRaises(ValueError):cdn.validate_response(self.entry,b,h)
 def test_precompressed_scripts_are_verified_after_decoding(self):
  body=b'export const ready=true;';headers={'Content-Type':'text/javascript','Content-Encoding':'gzip','Access-Control-Allow-Origin':'*'}
  cdn.validate_response(self.entry,gzip.compress(body,mtime=0),headers)
  with self.assertRaises(ValueError):cdn.validate_response(self.entry,b'broken gzip',headers)
 def test_inventory_is_bound_to_files_and_rejects_symlinks(self):
  rows=cdn.inventory(self.dist,self.base);self.assertEqual(rows[0]['url'],self.entry['url']);self.assertEqual(rows[0]['sha256'],self.entry['sha256'])
  (self.dist/'assets/leak.js').symlink_to(self.dist/'index.html')
  with self.assertRaises(ValueError):cdn.inventory(self.dist,self.base)
 def test_trim_requires_exact_verified_inventory(self):
  rows=cdn.inventory(self.dist,self.base)
  with self.assertRaises(ValueError):cdn.trim(self.dist,{'passed':False,'files':rows})
  altered=[dict(rows[0],sha256='0'*64)]
  with self.assertRaises(ValueError):cdn.trim(self.dist,{'passed':True,'files':altered})
  cdn.trim(self.dist,{'passed':True,'files':rows});self.assertFalse((self.dist/'assets').exists());self.assertTrue((self.dist/'index.html').exists())

class GeneralMediaDelivery(unittest.TestCase):
 def test_remaster_atlases_require_exact_manifest_and_are_trimmed(self):
  manifest=self.dist.parent/(self.dist.name+'-atlas.json')
  self.addCleanup(manifest.unlink,missing_ok=True)
  directory=self.dist/'yuyuhakusho/remaster'
  directory.mkdir(parents=True)
  body=b'checked image atlas'
  manifest.write_text(json.dumps({key:{'sha256':cdn.sha(body),'bytes':len(body)} for key in ['arena-0','fighter-3']}))
  with patch.object(cdn,'REMASTER_MANIFEST',manifest,create=True):
   (directory/'arena-0.bin').write_bytes(body)
   with self.assertRaises(ValueError):cdn.inventory(self.dist,self.base)
   fighter=directory/'fighter-3.bin'
   for data in (body[:-1],body[::-1]):
    fighter.write_bytes(data)
    with self.assertRaises(ValueError):cdn.inventory(self.dist,self.base)
   fighter.write_bytes(body)
   for extra in [directory/'surprise.bin',self.dist/'assets/fighter-3.bin']:
    extra.write_bytes(body)
    with self.assertRaises(ValueError):cdn.inventory(self.dist,self.base)
    extra.unlink()
   rows=cdn.inventory(self.dist,self.base)
   packages=[r for r in rows if r['path'].endswith('.bin')]
   self.assertEqual(len(packages),2)
   for row in packages:
    self.assertEqual((row['mime'],row['encoding'],row['wireBytes'],row['sha256']),('application/octet-stream','',len(body),cdn.sha(body)))
   cdn.trim(self.dist,{'passed':True,'files':rows})
   self.assertFalse(fighter.exists())

 def test_canonical_json_gzip_is_uploaded_as_exact_binary_bytes(self):
  raw=gzip.compress(b'{"actual":"independent game rules"}',mtime=0)
  path=self.dist/'yuyuhakusho/data/rules.json.gz';path.parent.mkdir(parents=True);path.write_bytes(raw)
  (path.parent/'runtime-resource-descriptor.json').write_text(json.dumps({'schema':1,'resources':[{'logical_path':'/yuyuhakusho/data/rules.json.gz','gzip_bytes':len(raw),'gzip_sha256':cdn.sha(raw),'raw_json_bytes':len(gzip.decompress(raw)),'raw_json_sha256':cdn.sha(gzip.decompress(raw))}]}))
  entry=next(row for row in cdn.inventory(self.dist,self.base)if row['path'].endswith('rules.json.gz'))
  self.assertEqual(entry['mime'],'application/gzip');self.assertEqual(entry['encoding'],'')
  self.assertEqual(entry['bytes'],len(raw));self.assertEqual(entry['sha256'],cdn.sha(raw))
  cdn.trim(self.dist,{'passed':True,'files':cdn.inventory(self.dist,self.base)})
  self.assertFalse(path.exists())
  self.assertEqual(json.loads((self.dist/'cdn-assets-manifest.json').read_bytes())['files']['/yuyuhakusho/data/rules.json.gz']['sha256'],cdn.sha(raw))




 setUp=Delivery.setUp
 def media(self):
  payloads={'snooker/v1/ball.webp':b'RIFF-image','snooker/v1/music.mp3':b'ID3'+bytes(range(128)),
            'rail/v1/map.json':b'{"cities":[]}','other/v1/runtime.js':b'export const ready=true;',
            'other/v1/runtime.wasm':b'\x00asm\x01\x00\x00\x00','other/v1/font.woff2':b'wOF2-font',
            'other/v1/LICENSE.txt':b'public license','favicon.svg':b'<svg/>','redalert/rules.zip':b'PK\x03\x04opaque verified native rules'}
  for name,body in payloads.items():
   p=self.dist/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(body)
  (self.dist/'game-load-manifest.json').write_text('{}')
  return payloads
 def test_every_public_payload_is_verified_with_correct_type(self):
  payloads=self.media();rows=cdn.inventory(self.dist,self.base);by_path={r['path']:r for r in rows}
  self.assertEqual(set(by_path),set(payloads)|{'assets/index-abcdefgh.js'})
  for name,body in payloads.items():
   self.assertEqual(by_path[name]['sha256'],cdn.sha(body));self.assertEqual(by_path[name]['url'],self.base+name)
  self.assertEqual(by_path['snooker/v1/music.mp3']['mime'],'audio/mpeg')
  self.assertTrue(by_path['snooker/v1/music.mp3']['requiresRange']);self.assertEqual(by_path['snooker/v1/music.mp3']['encoding'],'')
  self.assertEqual(by_path['rail/v1/map.json']['mime'],'application/json')
  self.assertEqual(by_path['other/v1/runtime.js']['encoding'],'gzip')
  self.assertEqual(by_path['redalert/rules.zip']['mime'],'application/zip')
  self.assertEqual(by_path['redalert/rules.zip']['encoding'],'')
 def test_trim_leaves_metadata_and_exact_redirect_inventory_only(self):
  payloads=self.media();rows=cdn.inventory(self.dist,self.base)
  cdn.trim(self.dist,{'passed':True,'files':rows})
  self.assertEqual({p.relative_to(self.dist).as_posix() for p in self.dist.rglob('*') if p.is_file()},
                   {'index.html','game-load-manifest.json','cdn-assets-manifest.json'})
  manifest=json.loads((self.dist/'cdn-assets-manifest.json').read_text())
  self.assertEqual(manifest['version'],1);self.assertEqual(manifest['assetBase'],self.base)
  self.assertEqual(set(manifest['files']),{'/'+r['path'] for r in rows})
  for row in rows:self.assertEqual(manifest['files']['/'+row['path']]['url'],row['url'])
 def test_game_media_tamper_and_symlinks_fail_before_removal(self):
  self.media();rows=cdn.inventory(self.dist,self.base);p=self.dist/'snooker/v1/ball.webp';p.write_bytes(b'tampered')
  with self.assertRaises(ValueError):cdn.trim(self.dist,{'passed':True,'files':rows})
  self.assertTrue((self.dist/'assets/index-abcdefgh.js').exists())
  p.unlink();p.symlink_to(self.dist/'index.html')
  with self.assertRaises(ValueError):cdn.inventory(self.dist,self.base)

class PvZNativeDelivery(unittest.TestCase):
 setUp=Delivery.setUp
 def native(self,body=None,name='pvz/classic-v2/native/peashooter.pvzr'):
  body=gzip.compress(b'{"clips":{"idle":{"frames":[[]]}}}',mtime=0) if body is None else body
  p=self.dist/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(body)
  return p,body
 def test_canonical_container_uses_compressed_byte_identity_and_no_http_encoding(self):
  p,body=self.native();rows=cdn.inventory(self.dist,self.base);row=next(r for r in rows if r['path']==p.relative_to(self.dist).as_posix())
  self.assertEqual(row['mime'],'application/octet-stream');self.assertEqual(row['encoding'],'')
  self.assertEqual(row['bytes'],len(body));self.assertEqual(row['wireBytes'],len(body));self.assertEqual(row['sha256'],cdn.sha(body))
  cdn.validate_response(row,body,{'Content-Type':'application/octet-stream','Access-Control-Allow-Origin':'*'})
  with self.assertRaises(ValueError):cdn.validate_response(row,gzip.compress(body,mtime=0),{'Content-Type':'application/octet-stream','Access-Control-Allow-Origin':'*'})
  cdn.trim(self.dist,{'passed':True,'files':rows})
  self.assertFalse(p.exists());entry=json.loads((self.dist/'cdn-assets-manifest.json').read_text())['files']['/'+row['path']]
  self.assertEqual(entry['bytes'],len(body));self.assertEqual(entry['sha256'],cdn.sha(body));self.assertEqual(entry['mime'],'application/octet-stream')
 def test_invalid_gzip_and_unbounded_containers_fail_closed(self):
  from unittest.mock import patch
  valid=gzip.compress(b'valid compressed animation',mtime=0)
  corrupt=bytearray(valid);corrupt[-5]^=1
  for case,body in [('plain',b'{"clips":{}}'),('truncated',valid[:-1]),('crc',bytes(corrupt)),('trailing',valid+b'extra'),('members',valid+valid)]:
   with self.subTest(case=case):
    self.native(body)
    with self.assertRaisesRegex(ValueError,'Invalid PvZ native'):cdn.inventory(self.dist,self.base)
  self.native(gzip.compress(b'x'*1025,mtime=0))
  with patch.object(cdn,'PVZR_MAX_DECODED_BYTES',1024,create=True):
   with self.assertRaisesRegex(ValueError,'Invalid PvZ native'):cdn.inventory(self.dist,self.base)
  self.native(valid)
  with patch.object(cdn,'PVZR_MAX_COMPRESSED_BYTES',len(valid)-1,create=True):
   with self.assertRaisesRegex(ValueError,'Invalid PvZ native'):cdn.inventory(self.dist,self.base)
 def test_path_validation_and_gzip_sidecars_stay_strict(self):
  p,_=self.native(name='pvz/classic-v2/native/unsafe name.pvzr')
  with self.assertRaisesRegex(ValueError,'Noncanonical public asset path'):cdn.inventory(self.dist,self.base)
  p.unlink();self.native(name='pvz/classic-v2/native/peashooter.json.gz')
  with self.assertRaisesRegex(ValueError,'Invalid precompressed asset'):cdn.inventory(self.dist,self.base)

class FlacDelivery(unittest.TestCase):
 setUp=Delivery.setUp
 def test_flac_is_seekable_identity_audio_and_trims_with_other_client_payloads(self):
  p=self.dist/'pvz/classic-v2/music/day-main.flac';p.parent.mkdir(parents=True);body=b'fLaC'+bytes(range(128));p.write_bytes(body)
  rows=cdn.inventory(self.dist,self.base);row=next(r for r in rows if r['path'].endswith('.flac'))
  self.assertEqual(row['mime'],'audio/flac');self.assertEqual(row['encoding'],'');self.assertTrue(row['requiresRange'])
  self.assertEqual(row['bytes'],len(body));self.assertEqual(row['wireBytes'],len(body));self.assertEqual(row['sha256'],cdn.sha(body))
  headers={'Content-Type':'audio/flac','Access-Control-Allow-Origin':'*'};cdn.validate_response(row,body,headers)
  with self.assertRaises(ValueError):cdn.validate_response(row,gzip.compress(body,mtime=0),dict(headers,**{'Content-Encoding':'gzip'}))
  cdn.trim(self.dist,{'passed':True,'files':rows});self.assertFalse(p.exists())
  self.assertEqual(json.loads((self.dist/'cdn-assets-manifest.json').read_text())['files']['/'+row['path']]['mime'],'audio/flac')

class GlbDelivery(unittest.TestCase):


 setUp=Delivery.setUp
 def test_glb_uses_model_mime_lossless_transport_and_is_trimmed(self):
  import struct
  payload=b'{"asset":{"version":"2.0"}}'
  payload+=b' '*((-len(payload))%4)
  body=b'glTF'+struct.pack('<II',2,20+len(payload))+struct.pack('<I',len(payload))+b'JSON'+payload
  p=self.dist/'racing/v3/tracks/france.glb';p.parent.mkdir(parents=True);p.write_bytes(body)
  rows=cdn.inventory(self.dist,self.base);row=next(r for r in rows if r['path'].endswith('.glb'))
  self.assertEqual(row['mime'],'model/gltf-binary');self.assertEqual(row['encoding'],'gzip')
  self.assertEqual(row['bytes'],len(body));self.assertEqual(row['sha256'],cdn.sha(body));self.assertEqual(row['wireBytes'],len(gzip.compress(body,mtime=0)))
  encoded=gzip.compress(body,mtime=0)
  headers={'Content-Type':'model/gltf-binary','Content-Encoding':'gzip','Access-Control-Allow-Origin':'*'}
  cdn.validate_response(row,encoded,headers)
  for changed in [dict(headers,**{'Content-Type':'application/octet-stream'}),dict(headers,**{'Content-Encoding':'identity'})]:
   with self.assertRaises(ValueError):cdn.validate_response(row,encoded,changed)
  with self.assertRaises(ValueError):cdn.validate_response(row,gzip.compress(body+b'x',mtime=0),headers)
  cdn.trim(self.dist,{'passed':True,'files':rows});self.assertFalse(p.exists())
  entry=json.loads((self.dist/'cdn-assets-manifest.json').read_text())['files']['/racing/v3/tracks/france.glb']
  self.assertEqual(entry['mime'],'model/gltf-binary');self.assertEqual(entry['sha256'],cdn.sha(body))

class ServerPackageBoundary(unittest.TestCase):


 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
  self.dist=self.root/'web/dist';(self.dist/'assets').mkdir(parents=True)
  (self.dist/'index.html').write_text('home');(self.dist/'game-load-manifest.json').write_text('{}')
  (self.dist/'assets/app.js').write_bytes(b'client-code')
  self.rows=cdn.inventory(self.dist,cdn.configuration()['CDN_ORIGIN'] + '/bga/web/'+'a'*40+'/')
  self.report={'passed':True,'files':self.rows,'indexSHA256':cdn.sha((self.dist/'index.html').read_bytes()),'manifestSHA256':cdn.sha((self.dist/'game-load-manifest.json').read_bytes())}
  cdn.trim(self.dist,self.report)
  self.binary=self.root/'package/wire-board';self.binary.parent.mkdir();self.binary.write_bytes(b'native-program')
  self.receipt={'sha256':cdn.sha(self.binary.read_bytes()),'bytes':self.binary.stat().st_size,
                'inputs':[{'path':p.relative_to(self.root).as_posix(),'sha256':cdn.sha(p.read_bytes())} for p in self.dist.iterdir()]}
  self.save()
 def save(self):self.binary.with_suffix('.build.json').write_text(json.dumps(self.receipt))
 def test_real_package_bytes_and_compiler_embed_inputs_are_bound(self):
  result=cdn.verify_server_package(self.root,self.dist,self.binary,self.report)
  self.assertTrue(result['passed']);self.assertEqual(result['embeddedFiles'],sorted(r['path'] for r in self.receipt['inputs']))
 def test_untrimmed_payload_is_rejected(self):
  (self.dist/'photo.png').write_bytes(b'picture')
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,self.binary,self.report)
 def test_stale_embedded_payload_or_metadata_is_rejected(self):
  self.receipt['inputs'].append({'path':'web/dist/photo.png','sha256':'0'*64});self.save()
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,self.binary,self.report)
  self.receipt['inputs'].pop();self.save();(self.dist/'index.html').write_text('changed after compile')
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,self.binary,self.report)
  self.receipt['inputs']=[{'path':p.relative_to(self.root).as_posix(),'sha256':cdn.sha(p.read_bytes())} for p in self.dist.iterdir()];self.save()
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,self.binary,self.report)
 def test_receipt_or_redirect_tamper_is_rejected(self):
  self.binary.write_bytes(b'changed-binary')
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,self.binary,self.report)
  self.binary.write_bytes(b'native-program');p=self.dist/'cdn-assets-manifest.json';d=json.loads(p.read_text());d['files']['/assets/app.js']['url']='https://invalid.test/app.js';p.write_text(json.dumps(d))
  self.receipt['inputs']=[{'path':p.relative_to(self.root).as_posix(),'sha256':cdn.sha(p.read_bytes())} for p in self.dist.iterdir()];self.save()
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,self.binary,self.report)

class ContraDelivery(unittest.TestCase):
 setUp=Delivery.setUp

 def runtime(self, dist=None):
  dist=dist or self.dist
  rules='c'*64
  manifest=json.dumps({'version':1,'rulesBuildID':rules},sort_keys=True).encode()
  runtime=cdn.sha(manifest)
  prefix='contra/runtime-'+runtime+'/'
  payloads={'manifest.json':(manifest,'application/json',False),
            'audio/tone.wav':(b'RIFF'+bytes(range(128)),'audio/wav',True),
            'graphics/page.idx':(b'indexed pixels','application/octet-stream',False),
            'graphics/colors.rgb':(b'palette','application/octet-stream',False)}
  files={}
  for name,(body,mime,seek) in payloads.items():
   path=dist/prefix/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(body)
   files[name]={'bytes':len(body),'sha256':cdn.sha(body),'mime':mime,'requiresRange':seek}
  receipt={'prefix':prefix,'runtimeBuildID':runtime,'rulesBuildID':rules,'files':files,'uploaded':False}
  (dist/'contra-delivery.json').write_text(json.dumps(receipt))
  return receipt

 def test_inventory_includes_exact_runtime_payloads_without_publishing_receipt(self):
  receipt=self.runtime();rows=cdn.inventory(self.dist,self.base)
  runtime={r['path']:r for r in rows if r['path'].startswith('contra/')}
  self.assertEqual(set(runtime),{receipt['prefix']+name for name in receipt['files']})
  self.assertNotIn('contra-delivery.json',{r['path'] for r in rows})
  wave=runtime[receipt['prefix']+'audio/tone.wav']
  self.assertEqual(wave['mime'],'audio/wav');self.assertEqual(wave['encoding'],'')
  self.assertTrue(wave['requiresRange']);self.assertEqual(wave['wireBytes'],wave['bytes'])

 def test_inventory_rejects_invalid_runtime_receipts_and_payloads(self):
  cases=['missing-receipt','missing-root','extra','missing','hash','size','mime','range',
         'prefix','traversal','absolute','alias','symlink-file','symlink-directory',
         'symlink-root','symlink-receipt','wrong-runtime-id','wrong-rules-id']
  for case in cases:
   with self.subTest(case=case),tempfile.TemporaryDirectory(dir=self.dist) as name:
    dist=Path(name);(dist/'assets').mkdir();(dist/'assets/app.js').write_bytes(b'app')
    receipt=self.runtime(dist);receipt_path=dist/'contra-delivery.json'
    wave=dist/receipt['prefix']/'audio/tone.wav'
    if case=='missing-receipt':receipt_path.unlink()
    elif case=='missing-root':shutil.rmtree(dist/'contra')
    elif case=='extra':(dist/'contra/extra.json').write_text('{}')
    elif case=='missing':wave.unlink()
    elif case=='hash':wave.write_bytes(b'bad')
    elif case=='size':receipt['files']['audio/tone.wav']['bytes']+=1
    elif case=='mime':receipt['files']['audio/tone.wav']['mime']='text/html'
    elif case=='range':receipt['files']['audio/tone.wav']['requiresRange']=False
    elif case=='prefix':receipt['prefix']='contra/runtime-other/'
    elif case in ('traversal','absolute','alias'):
     target={'traversal':'../escape.wav','absolute':'/audio/tone.wav','alias':'audio//tone.wav'}[case]
     receipt['files'][target]=receipt['files'].pop('audio/tone.wav')
    elif case=='symlink-file':wave.unlink();wave.symlink_to(self.dist/'index.html')
    elif case=='symlink-directory':(dist/receipt['prefix']/'alias').symlink_to(dist/'assets',target_is_directory=True)
    elif case=='symlink-root':shutil.rmtree(dist/'contra');(dist/'contra').symlink_to(dist/'assets',target_is_directory=True)
    elif case=='symlink-receipt':receipt_path.unlink();receipt_path.symlink_to(self.dist/'index.html')
    elif case=='wrong-runtime-id':receipt['runtimeBuildID']='d'*64
    elif case=='wrong-rules-id':receipt['rulesBuildID']='d'*64
    if case not in ('missing-receipt','symlink-receipt'):receipt_path.write_text(json.dumps(receipt))
    with self.assertRaises(ValueError):cdn.inventory(dist,self.base)

 def test_trim_requires_same_receipt_and_preserves_server_metadata(self):
  receipt=self.runtime();path=self.dist/'contra-delivery.json';original=path.read_bytes()
  (self.dist/'game-load-manifest.json').write_text('{}')
  rows=cdn.inventory(self.dist,self.base)
  report={'passed':True,'files':rows}
  with self.assertRaises(ValueError):cdn.trim(self.dist,report)
  self.assertTrue((self.dist/'assets').exists());self.assertTrue((self.dist/receipt['prefix']).exists())
  report['contraDeliverySHA256']=cdn.sha(original)
  path.write_bytes(original+b'\n')
  with self.assertRaises(ValueError):cdn.trim(self.dist,report)
  self.assertTrue((self.dist/'assets').exists());self.assertTrue((self.dist/receipt['prefix']).exists())
  path.write_bytes(original);cdn.trim(self.dist,report)
  self.assertFalse((self.dist/'assets').exists());self.assertFalse((self.dist/receipt['prefix']).exists())
  for name in ['index.html','game-load-manifest.json','contra-delivery.json']:self.assertTrue((self.dist/name).exists())

class DotaDelivery(unittest.TestCase):
 def setUp(self):
  output=Path(__file__).resolve().parents[1]/'.local/dota/validation/cdn/tmp'
  output.mkdir(parents=True,exist_ok=True)
  self.temp=tempfile.TemporaryDirectory(dir=output,prefix='shared-');self.addCleanup(self.temp.cleanup)
  self.root=Path(self.temp.name);self.dist=self.root/'web/dist';self.configuration={**{key:cdn.configuration()[key] for key in ['PUBLIC_ORIGIN','CDN_ORIGIN']},'OSS_BUCKET':'fixture','OSS_ENDPOINT':'fixture.invalid'};self.base=self.configuration['CDN_ORIGIN']+'/bga/';self.source='a'*40
  self.create(self.dist)
 def create(self,dist):
  import base64
  (dist/'assets').mkdir(parents=True);(dist/'dota').mkdir()
  (dist/'assets/app.js').write_bytes(b'platform-entry');(dist/'index.html').write_text('platform-entry')
  (dist/'game-load-manifest.json').write_text(json.dumps({'assetBase':self.base,'sourceSHA':self.source,'entry':self.base+'assets/app.js','entryPath':'assets/app.js','games':{'dota':[]},'owners':{'assets/app.js':'_common'}}))
  payload=b'original-member';encoded=gzip.compress(payload,mtime=0);digest=cdn.sha(encoded);member=cdn.sha(payload)+'.bin'
  pack={'file':digest+'.pack.gz','bytes':len(encoded),'rawBytes':len(payload),'sha256':digest}
  (dist/'dota'/pack['file']).write_bytes(encoded)
  runtime={}
  for kind,body,mime,suffix in [('js',b'export const game=true;','text/javascript','.js'),('bootstrap',b'export const bootstrap=true;','text/javascript','.js'),('css',b'.dota-game{display:block}','text/css','.css')]:
   ident=cdn.sha(body);name=ident+suffix;(dist/'dota'/name).write_bytes(body)
   runtime[kind]={'file':name,'sha256':ident,'bytes':len(body),'mime':mime,'url':self.base+'dota/'+name,'integrity':'sha256-'+base64.b64encode(bytes.fromhex(ident)).decode()}
  manifest={'version':1,'runtime':runtime,'assets':{'textures\\original.bin':{'file':member,'sha256':cdn.sha(payload),'bytes':len(payload)}},'delivery':{'format':'dota-gzip-pack-v1','baseURL':self.base+'dota/','packs':{digest:pack},'members':{member:[digest,0]}}}
  self.save(dist,manifest)
  return manifest
 def save(self,dist,manifest):
  (dist/'dota-delivery.json').write_text(json.dumps(manifest,sort_keys=True)+'\n')
 def document(self):return json.loads((self.dist/'dota-delivery.json').read_bytes())
 def rows(self):
  with patch.object(cdn,'urlopen',side_effect=AssertionError('inventory must not access the network')):return cdn.inventory(self.dist,self.base)
 def report(self):
  return {'passed':True,'stage':'verified','cdnVerified':True,'verificationLocation':'local','files':self.rows(),'indexSHA256':cdn.sha((self.dist/'index.html').read_bytes()),'manifestSHA256':cdn.sha((self.dist/'game-load-manifest.json').read_bytes()),'dotaDeliverySHA256':cdn.sha((self.dist/'dota-delivery.json').read_bytes())}
 def test_exact_original_format_inventory_identity_and_address_binding(self):
  manifest=self.document();rows=self.rows();selected=[row for row in rows if row['path'].startswith('dota/')]
  expected={record['file'] for record in manifest['runtime'].values()}|{record['file'] for record in manifest['delivery']['packs'].values()}
  self.assertEqual({row['path'].removeprefix('dota/') for row in selected},expected)
  self.assertNotIn('dota-delivery.json',{row['path'] for row in rows})
  for row in selected:
   self.assertEqual(row['encoding'],'');self.assertEqual(row['wireBytes'],row['bytes']);self.assertEqual(row['url'],self.base+row['path'])
  pack=next(row for row in selected if row['path'].endswith('.pack.gz'));self.assertEqual(pack['mime'],'application/octet-stream')
  body=(self.dist/pack['path']).read_bytes();headers={'Content-Type':pack['mime'],'Access-Control-Allow-Origin':'*'}
  cdn.validate_response(pack,body,headers)
  with self.assertRaises(ValueError):cdn.validate_response(pack,gzip.compress(body,mtime=0),dict(headers,**{'Content-Encoding':'gzip'}))
 def test_runtime_pack_member_path_and_body_failures_are_rejected(self):
  cases=['missing-metadata','missing-root','missing-both','missing-runtime','missing-pack','extra-file','runtime-body','runtime-mime','runtime-integrity','runtime-url','runtime-file','format','pack-id','pack-size','pack-raw-size','member-missing','member-extra','member-pack','member-offset','member-bool','member-hash','member-overlap','member-duplicate-location','symlink-file','symlink-metadata','trailing-gzip','concatenated-gzip','truncated-gzip','pack-bool','root-version']
  for case in cases:
   with self.subTest(case=case):
    dist=self.root/case;manifest=self.create(dist);delivery=manifest['delivery'];ident,pack=next(iter(delivery['packs'].items()));member=next(iter(delivery['members']));runtime=manifest['runtime']['js'];path=dist/'dota'/pack['file']
    if case in ('missing-root','missing-both'):shutil.rmtree(dist/'dota')
    elif case=='missing-runtime':(dist/'dota'/runtime['file']).unlink()
    elif case=='missing-pack':path.unlink()
    elif case=='extra-file':(dist/'dota/undeclared.js').write_bytes(b'extra')
    elif case=='runtime-body':(dist/'dota'/runtime['file']).write_bytes(b'tampered')
    elif case=='runtime-mime':runtime['mime']='text/html'
    elif case=='runtime-integrity':runtime['integrity']='sha256-wrong'
    elif case=='runtime-url':runtime['url']='https://foreign.invalid/bga/dota/'+runtime['file']
    elif case=='runtime-file':runtime['file']='../escape.js'
    elif case=='format':delivery['format']='unknown'
    elif case=='pack-id':pack['sha256']='0'*64
    elif case=='pack-size':pack['bytes']+=1
    elif case=='pack-raw-size':pack['rawBytes']+=1
    elif case=='member-missing':delivery['members'].pop(member)
    elif case=='member-extra':delivery['members']['undeclared.bin']=[ident,0]
    elif case=='member-pack':delivery['members'][member][0]='0'*64
    elif case=='member-offset':delivery['members'][member][1]=1
    elif case=='member-bool':delivery['members'][member][1]=False
    elif case=='member-hash':next(iter(manifest['assets'].values()))['sha256']='0'*64
    elif case in ('member-overlap','member-duplicate-location'):
     entry=dict(next(iter(manifest['assets'].values())),file='second.bin',bytes=2)
     entry['sha256']=cdn.sha(b'ri') if case=='member-overlap' else next(iter(manifest['assets'].values()))['sha256']
     if case=='member-duplicate-location':entry['bytes']=next(iter(manifest['assets'].values()))['bytes'];pack['rawBytes']*=2
     manifest['assets']['second.bin']=entry;delivery['members']['second.bin']=[ident,1 if case=='member-overlap' else entry['bytes']]
    elif case=='symlink-file':(dist/'dota'/runtime['file']).unlink();(dist/'dota'/runtime['file']).symlink_to(dist/'index.html')
    elif case in ('trailing-gzip','concatenated-gzip','truncated-gzip'):
     body=path.read_bytes();body=body+b'extra' if case=='trailing-gzip' else body+body if case=='concatenated-gzip' else body[:-1]
     path.unlink();new=cdn.sha(body);pack.update(file=new+'.pack.gz',sha256=new,bytes=len(body));delivery['packs']={new:pack};delivery['members'][member][0]=new;(dist/'dota'/pack['file']).write_bytes(body)
    elif case=='pack-bool':pack['bytes']=True
    elif case=='root-version':manifest['version']=True
    self.save(dist,manifest)
    if case in ('missing-metadata','missing-both'):(dist/'dota-delivery.json').unlink()
    if case=='symlink-metadata':(dist/'dota-delivery.json').unlink();(dist/'dota-delivery.json').symlink_to(dist/'index.html')
    with self.assertRaises(ValueError):cdn.inventory(dist,self.base)
 def test_verified_metadata_pin_is_required_before_trim_and_kept_afterwards(self):
  report=self.report();path=self.dist/'dota-delivery.json';original=path.read_bytes();unbound=dict(report);unbound.pop('dotaDeliverySHA256')
  for value in [unbound,dict(report,dotaDeliverySHA256='0'*64)]:
   with self.assertRaises(ValueError):cdn.trim(self.dist,value)
   self.assertTrue((self.dist/'dota').is_dir())
  path.write_bytes(original+b'\n')
  with self.assertRaises(ValueError):cdn.trim(self.dist,report)
  path.write_bytes(original);cdn.trim(self.dist,report)
  self.assertEqual({p.name for p in self.dist.iterdir()},{'index.html','game-load-manifest.json','cdn-assets-manifest.json','dota-delivery.json'})
  self.assertEqual(path.read_bytes(),original)
 def test_local_ready_and_compiler_receipt_bind_root_delivery_metadata(self):
  import cdn_local_ready as ready
  report=self.report();self.assertEqual(ready.local_readback_proof(self.dist,report,self.source,123)['sourceRun'],123)
  unbound=dict(report);unbound.pop('dotaDeliverySHA256')
  with self.assertRaises(ValueError):ready.local_readback_proof(self.dist,unbound,self.source,123)
  path=self.dist/'dota-delivery.json';original=path.read_bytes();path.write_bytes(original+b'\n')
  with self.assertRaises(ValueError):ready.local_readback_proof(self.dist,report,self.source,123)
  path.write_bytes(original);cdn.trim(self.dist,report)
  binary=self.root/'wire-board';binary.write_bytes(b'compiled-server')
  def receipt():binary.with_suffix('.build.json').write_text(json.dumps({'sha256':cdn.sha(binary.read_bytes()),'bytes':binary.stat().st_size,'inputs':[{'path':p.relative_to(self.root).as_posix(),'sha256':cdn.sha(p.read_bytes())} for p in self.dist.iterdir()]}))
  receipt();self.assertTrue(cdn.verify_server_package(self.root,self.dist,binary,report)['metadataOnly'])
  path.write_bytes(original+b'\n');receipt()
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,binary,report)
  path.unlink();receipt()
  with self.assertRaises(ValueError):cdn.verify_server_package(self.root,self.dist,binary,report)
 def test_bound_addresses_survive_common_reuse_and_mapping_tamper_fails(self):
  import asset_reuse as reuse
  rows=self.rows();planned=reuse.plan(rows,{},owners={})
  dota={row['path']:row for row in rows if row['path'].startswith('dota/')}
  for row in planned:
   if row['path'] in dota:self.assertEqual(row['url'],dota[row['path']]['url']);self.assertEqual(row['encoding'],'')
  mapping={'version':1,'assetBase':self.base,'files':{'/'+row['path']:{key:row[key] for key in ['url','bytes','sha256','mime','encoding']} for row in rows},'objects':{}}
  entry=mapping['files']['/'+next(iter(dota))];entry['url']=self.base+'dota/'+'0'*64+'.js'
  (self.dist/'cdn-assets-manifest.json').write_text(json.dumps(mapping))
  with self.assertRaises(ValueError):self.rows()
 def test_main_records_and_rechecks_delivery_pin_without_real_publication(self):
  import io
  report=self.root/'uploaded.json'
  with patch.object(sys,'argv',['cdn_delivery.py','upload','--dist',str(self.dist),'--report',str(report)]),patch.object(cdn,'publish',return_value={}),patch.dict(os.environ,{'GITHUB_ACTIONS':'true',**self.configuration}),patch.object(sys,'stdout',io.StringIO()):cdn.main()
  value=json.loads(report.read_bytes());self.assertEqual(value['dotaDeliverySHA256'],cdn.sha((self.dist/'dota-delivery.json').read_bytes()))
  def mutate(*args):
   path=self.dist/'dota-delivery.json';path.write_bytes(path.read_bytes()+b'\n');return {}
  with patch.object(sys,'argv',['cdn_delivery.py','upload','--dist',str(self.dist),'--report',str(report)]),patch.object(cdn,'publish',side_effect=mutate),patch.dict(os.environ,{'GITHUB_ACTIONS':'true',**self.configuration}),patch.object(sys,'stdout',io.StringIO()):
   with self.assertRaises(ValueError):cdn.main()

class WaveRangeHTTP(unittest.TestCase):
 def test_real_range_response_and_failure_boundaries(self):
  self.exercise('audio/wav','wav')
 def exercise(self,expected_mime,extension,observed_mime=None,payload=None):
  payload=(b'fLaC' if extension=='flac' else b'RIFF')+bytes(range(128)) if payload is None else payload;state={'mode':'good','requests':[]}
  class Handler(BaseHTTPRequestHandler):
   def log_message(self,*args):pass
   def do_GET(self):
    requested=self.headers.get('Range')
    state['requests'].append({'range':requested,'origin':self.headers.get('Origin'),'encoding':self.headers.get('Accept-Encoding')})
    body=payload;status=200;mime=observed_mime or expected_mime;cors='*';content_range=None;encoding=None
    if requested:
     body=payload[:64];status=206;content_range=f'bytes 0-63/{len(payload)}'
     if state['mode']=='status':status=200
     elif state['mode']=='range':content_range=f'bytes 1-64/{len(payload)}'
     elif state['mode']=='body':body=bytes([body[0]^1])+body[1:]
     elif state['mode']=='mime':mime='text/html'
     elif state['mode']=='cors':cors=None
     elif state['mode']=='encoding':encoding='gzip'
    elif state['mode']=='full-body':body+=b'wrong'
    self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)))
    if cors:self.send_header('Access-Control-Allow-Origin',cors)
    if content_range:self.send_header('Content-Range',content_range)
    if encoding:self.send_header('Content-Encoding',encoding)
    self.end_headers();self.wfile.write(body)
  server=HTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
  try:
   row={'url':f'http://127.0.0.1:{server.server_port}/tone.{extension}','bytes':len(payload),'sha256':cdn.sha(payload),'mime':expected_mime,'encoding':'','requiresRange':True}
   self.assertEqual(cdn.verify(row),row)
   self.assertEqual([r['range'] for r in state['requests']],[None,'bytes=0-63'])
   self.assertEqual(state['requests'][-1]['encoding'],'identity');self.assertEqual(state['requests'][-1]['origin'],cdn.configuration()['PUBLIC_ORIGIN'])
   for mode in ['status','range','body','mime','cors','encoding','full-body']:
    with self.subTest(mode=mode):
     state.update(mode=mode,requests=[])
     with self.assertRaises(ValueError):cdn.verify(row)
     if mode=='full-body':self.assertEqual(len(state['requests']),1,'full checksum must pass before range probe')
  finally:server.shutdown();server.server_close();thread.join(timeout=2)

class FlacRangeHTTP(WaveRangeHTTP):
 def test_real_range_response_and_failure_boundaries(self):
  self.exercise('audio/flac','flac')

class WaveMimeAliases(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.output=Path(__file__).resolve().parents[1]/'.local/hotlinemiami/verification/cdn-wav-alias'
  cls.work=cls.output/'tmp';cls.work.mkdir(parents=True,exist_ok=True);cls.results=[];cls.sources={}
 @classmethod
 def tearDownClass(cls):
  (cls.output/'regression.json').write_text(json.dumps({'passed':len(cls.results)==3,'cases':cls.results,'sources':cls.sources},indent=2)+'\n')
 def payload(self,name):
  import io,wave
  source=Path(__file__).resolve().parents[1]/'games/hotlinemiami/assets/public/hotlinemiami/runtime'/name
  if source.is_file():body=source.read_bytes();origin='restored-local-source'
  else:
   buffer=io.BytesIO()
   with wave.open(buffer,'wb') as output:output.setnchannels(1);output.setsampwidth(2);output.setframerate(22050);output.writeframes(bytes(range(128))*2)
   body=buffer.getvalue();origin='generated-local-WAVE-fixture'
  self.assertEqual(body[:4],b'RIFF');self.assertEqual(body[8:12],b'WAVE')
  self.sources[name]={'source':origin,'bytes':len(body),'sha256':cdn.sha(body)}
  return body
 def row(self,name,body,mime):
  return {'url':'https://fixture.invalid/bga/hotlinemiami/'+cdn.sha(body)+'.wav','path':'hotlinemiami/runtime/'+name,'bytes':len(body),'sha256':cdn.sha(body),'mime':mime,'encoding':'','requiresRange':True}
 def publish_existing(self,name,body,mime,observed,changes=None):
  import io
  row=self.row(name,body,mime);unchanged=dict(row)
  headers={'Content-Type':observed,'Content-Length':str(len(body)),'ETag':'"'+hashlib.md5(body).hexdigest()+'"','x-oss-meta-sha256':cdn.sha(body),'x-oss-meta-decoded-bytes':str(len(body))}
  headers.update(changes or {});original_headers=dict(headers);requests=[]
  def response(request,timeout):
   requests.append({'method':request.get_method(),'url':request.full_url})
   self.assertEqual(request.get_method(),'HEAD','existing immutable objects must not be downloaded or overwritten')
   result=io.BytesIO(b'');result.headers=headers;result.status=200
   return result
  with tempfile.TemporaryDirectory(dir=self.work) as folder:
   dist=Path(folder);target=dist/row['path'];target.parent.mkdir(parents=True);target.write_bytes(body)
   with patch.object(cdn,'credentials',return_value=('fixture','fixture')),patch.object(cdn,'urlopen',side_effect=response),patch('sys.stdout',io.StringIO()):
    try:result=cdn.publish(dist,[row],'fixture','fixture.invalid')
    finally:
     self.assertEqual(target.read_bytes(),body);self.assertEqual(row,unchanged);self.assertEqual(headers,original_headers)
   self.assertEqual(requests,[{'method':'HEAD','url':row['url']}])
   self.assertEqual(result['reusedObjects'],1);self.assertEqual(result['putRequests'],0);self.assertEqual(result['uploadedObjects'],0);self.assertEqual(result['getRequests'],0);self.assertEqual(result['downloadedBytes'],0)
   return result
 def test_existing_pickup_and_throw_wave_aliases_reuse_without_writes(self):
  for name in ['pickup.wav','throw.wav']:
   body=self.payload(name)
   for expected in ['audio/wav','audio/x-wav']:
    for observed in ['audio/wav','audio/x-wav']:
     with self.subTest(file=name,expected=expected,observed=observed):self.publish_existing(name,body,expected,observed)
  self.results.append({'scenario':'existing-wave-alias-HEAD','passed':True,'objects':2,'mimePairs':4,'putRequests':0,'getRequests':0})
 def test_head_alias_does_not_relax_mime_digest_size_etag_or_encoding(self):
  body=self.payload('pickup.wav')
  cases=[('text/plain',None,'MIME'),('audio/mpeg',None,'MIME'),('audio/flac',None,'MIME'),('audio/vnd.wave',None,'MIME'),('audio/x-wav',{'x-oss-meta-sha256':'0'*64},'already differs'),('audio/x-wav',{'x-oss-meta-decoded-bytes':str(len(body)+1)},'already differs'),('audio/x-wav',{'Content-Length':str(len(body)+1)},'already differs'),('audio/x-wav',{'ETag':'"wrong"'},'already differs'),('audio/x-wav',{'Content-Encoding':'gzip'},'encoding')]
  for observed,changes,message in cases:
   with self.subTest(observed=observed,changes=changes),self.assertRaisesRegex(ValueError,message):self.publish_existing('pickup.wav',body,'audio/wav',observed,changes)
  cdn.validate_headers({'url':'https://fixture.invalid/script.js','mime':'text/javascript'},{'Content-Type':'application/javascript','Access-Control-Allow-Origin':'*'})
  self.results.append({'scenario':'immutable-HEAD-negative-boundaries','passed':True,'cases':len(cases),'javascriptCompatibility':True})
 def test_original_wave_aliases_pass_complete_and_range_loopback_readback(self):
  for name in ['pickup.wav','throw.wav']:
   body=self.payload(name)
   for expected,observed in [('audio/wav','audio/x-wav'),('audio/x-wav','audio/wav')]:
    with self.subTest(file=name,expected=expected,observed=observed):WaveRangeHTTP.exercise(self,expected,'wav',observed,body)
  self.results.append({'scenario':'full-and-Range-loopback-readback','passed':True,'objects':2,'mimeDirections':2,'strictFailureModes':['status','range','body','mime','cors','encoding','full-body']})





class NetworkRecovery(unittest.TestCase):
 def test_transient_failures_are_bounded_and_permanent_errors_fail_closed(self):
  from unittest.mock import Mock,patch
  from urllib.error import URLError,HTTPError
  for error in [URLError(TimeoutError()),TimeoutError(),HTTPError('url',503,'busy',{},None)]:
   action=Mock(side_effect=[error,'ok'])
   with patch.object(cdn.time,'sleep') as sleep:
    self.assertEqual(cdn.retry_request(action,'asset'),'ok');self.assertEqual(action.call_count,2);sleep.assert_called_once_with(1)
  for error in [ValueError('hash mismatch'),HTTPError('url',403,'forbidden',{},None),HTTPError('url',404,'missing',{},None)]:
   action=Mock(side_effect=error)
   with patch.object(cdn.time,'sleep') as sleep:
    with self.assertRaises(type(error)):cdn.retry_request(action,'asset')
    self.assertEqual(action.call_count,1);sleep.assert_not_called()
  action=Mock(side_effect=URLError(TimeoutError()))
  with patch.object(cdn.time,'sleep') as sleep:
   with self.assertRaises(URLError):cdn.retry_request(action,'asset')
   self.assertEqual(action.call_count,4);self.assertEqual([c.args[0] for c in sleep.call_args_list],[1,2,4])
 def test_ambiguous_upload_rechecks_object_without_overwriting(self):
  import io
  from unittest.mock import patch
  from urllib.error import HTTPError,URLError
  body=b'asset';response=io.BytesIO(b'');response.headers={'Content-Type':'application/octet-stream','Content-Length':str(len(body)),'ETag':'"'+hashlib.md5(body).hexdigest()+'"'}
  row={'url':cdn.configuration()['CDN_ORIGIN'] + '/bga/asset','path':'asset','bytes':len(body),'encoding':'','sha256':cdn.sha(body),'mime':'application/octet-stream'}
  with tempfile.TemporaryDirectory() as temp:
   dist=Path(temp);(dist/'asset').write_bytes(body)
   with patch.object(cdn,'credentials',return_value=('test','test')),patch.object(cdn.time,'sleep'),patch.object(cdn,'urlopen',side_effect=[HTTPError('url',404,'missing',{},None),URLError(TimeoutError()),response]) as request:
    stats=cdn.publish(dist,[row],'bucket','example.invalid')
    self.assertEqual(stats['uploadedObjects'],1);self.assertEqual(stats['uploadedBytes'],len(body));self.assertEqual(stats['putRequests'],1)
    self.assertEqual([c.args[0].get_method() for c in request.call_args_list],['HEAD','PUT','HEAD'])
    self.assertEqual(request.call_args_list[1].args[0].get_header('X-oss-forbid-overwrite'),'true')
 def test_range_network_retry_still_checks_full_body_and_range(self):
  import io
  from unittest.mock import patch
  from urllib.error import URLError
  body=b'x'*100
  def response(data,partial=False):
   r=io.BytesIO(data);r.headers={'Content-Type':'audio/wav','Access-Control-Allow-Origin':'*'};r.status=206 if partial else 200
   if partial:r.headers['Content-Range']='bytes 0-63/100'
   return r
  row={'url':'https://example.invalid/tone.wav','bytes':100,'sha256':cdn.sha(body),'mime':'audio/wav','encoding':'','requiresRange':True}
  with patch.object(cdn.time,'sleep'),patch.object(cdn,'urlopen',side_effect=[response(body),URLError(TimeoutError()),response(body),response(body[:64],True)]) as request:
   self.assertEqual(cdn.verify(row),row);self.assertEqual(request.call_count,4)



class TLSReuse(unittest.TestCase):
 def test_full_and_range_reads_reuse_a_verified_tls_connection(self):
  self.exercise(False)
 def test_transient_error_body_is_drained_before_reuse(self):
  self.exercise(True)
 def exercise(self,fail_once):
  import ssl,subprocess,os
  from unittest.mock import patch
  from http.server import ThreadingHTTPServer
  payload=b'x'*100;state={'connections':0,'failed':False,'requests':0}
  class Handler(BaseHTTPRequestHandler):
   protocol_version='HTTP/1.1'
   def log_message(self,*args):pass
   def do_GET(self):
    state['requests']+=1;status=200;body=payload
    if fail_once and not state['failed']:state['failed']=True;status=503;body=b'retry'
    elif self.headers.get('Range'):status=206;body=payload[:64]
    self.send_response(status);self.send_header('Content-Type','audio/wav');self.send_header('Access-Control-Allow-Origin','*');self.send_header('Content-Length',str(len(body)))
    if status==206:self.send_header('Content-Range','bytes 0-63/100')
    self.end_headers();self.wfile.write(body)
  class Server(ThreadingHTTPServer):
   daemon_threads=True
   def get_request(self):
    state['connections']+=1
    return super().get_request()
  with tempfile.TemporaryDirectory() as temp:
   cert=Path(temp)/'cert.pem';key=Path(temp)/'key.pem'
   subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   server=Server(('127.0.0.1',0),Handler)
   context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key);server.socket=context.wrap_socket(server.socket,server_side=True)
   trusted=ssl.create_default_context(cafile=str(cert))
   thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
   row={'url':f'https://127.0.0.1:{server.server_port}/tone.wav','bytes':100,'sha256':cdn.sha(payload),'mime':'audio/wav','encoding':'','requiresRange':True}
   try:
    with patch('ssl._create_default_https_context',return_value=trusted),patch('urllib.request._opener',None),patch.dict(os.environ,{'NO_PROXY':'127.0.0.1,localhost'}),patch.object(cdn.time,'sleep'):
     for _ in range(3):self.assertEqual(cdn.verify(row),row)
    self.assertEqual(state['connections'],1,'full and range requests must not repeatedly negotiate TLS')
    self.assertEqual(state['requests'],7 if fail_once else 6)
   finally:
    if hasattr(cdn,'close_connections'):cdn.close_connections()
    server.shutdown();server.server_close();thread.join(timeout=2)

if __name__=='__main__':unittest.main()
