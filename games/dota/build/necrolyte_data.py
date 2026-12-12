import hashlib
import json
from pathlib import Path
import re

from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Necrolyte original source changed: ' + pattern)
    return match


def build_necrolyte(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['Q34','Q44','QO4','Q24','P64','IJ1','ID1','D41','PP4','PR4','PT4','PS4','PL4','PQ4','QI4','Q14','Q54','Q74','QA4','OPO','SCI','SBI','S0I','IC1','CI1','NNI','ED1','EF1','EH1','F9O','L51','L61','L71','L81','CHO','P6I','main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['U00E']['heroAbilList'].split(',')
    skills = sorted((ident for ident in raw_skills if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A05V','A01N','A060','A067'] or rawcode(require_match(combat.jass, r'integer ZXI=(\d+)')[1]) != skills[0]:
        raise ValueError('Necrolyte original four-skill identity changed')
    upgraded_id = rawcode(require_match(bodies['Q74'], r'local integer Q94=GetUnitAbilityLevel\(P7I,(\d+)\)')[1])
    abilities = {ident: combat.ability(ident) for ident in [*skills, upgraded_id]}
    for ident, definition in abilities.items():
        definition.update({'nativeFunctions': combat.ability_func[ident], 'targetTypes': [value for value in definition['nativeFields'].get('targs1','').split(',') if value and value != '_'], 'animation': combat.ability_func[ident].get('Animnames','spell').replace(',',' '), 'nativeRuntimeObserved': False})
    marker = rawcode(require_match(bodies['D41'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1])
    magic = {'p6iMode':1,'attackType':'ATTACK_TYPE_NORMAL','damageType':'DAMAGE_TYPE_FIRE','attack':True,'ranged':True}
    physical = {'p6iMode':2,'attackType':'ATTACK_TYPE_HERO','damageType':'DAMAGE_TYPE_NORMAL','attack':True,'ranged':True}
    engine_magic = {'p6iMode':3,'attackType':'ATTACK_TYPE_HERO','damageType':'DAMAGE_TYPE_MAGIC','attack':True,'ranged':True}
    pulse, aura, sadist, scythe = [abilities[ident] for ident in skills]
    damage_values = [integer(value,100) for value in re.findall(r'set PAI=(\d+)',bodies['Q34'])]
    heal_values = [integer(value,100) for value in re.findall(r'set MR3=(\d+)',bodies['Q34'])]
    radii = [integer(value) for value in re.findall(r'set r=(\d+)',bodies['Q34'])]
    if len(damage_values) != 4 or len(heal_values) != 4 or len(set(radii)) != 1:
        raise ValueError('Necrolyte original Q34 captured rank table changed')
    for rank, damage, heal in zip(pulse['levels'],damage_values,heal_values):
        rank.update({'damageHundredths':damage,'healHundredths':heal})
    projectile = unit_data(combat,rawcode(require_match(bodies['QO4'],r'IJ1\(GK,GetEnumUnit\(\),(\d+),')[1]))
    speed = integer(require_match(bodies['QO4'],r'"P64",(\d+),false')[1])
    period = integer(require_match(bodies['IJ1'],r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1],1000000)
    pulse.update({'kind':'active','target':'none','scriptRadius':radii[0],'excludedMarker':marker,'projectile':{'unitId':projectile['id'],'speed':speed,'periodUs':period,'stepFixed':speed*period*256//1000000,'moveBeforeArrivalCheck':bodies['ID1'].index('call SetUnitX')<bodies['ID1'].index('elseif UTI'),'disjointBoolean':False,'callback':'P64'},'nativeDamageProfile':magic,'casterEffect':original_effect(combat,pulse['nativeFunctions']['Effectart']),'nativeDefaults':{'extraDamageFieldsPresent':['DataA'+str(rank) in pulse['nativeFields'] for rank in range(1,5)],'extraDamageResolved':False},'simulationProfile':{'rankRead':'spell-effect-then-per-flight-captured-amounts','motion':'30ms-source-callbacks-fixed256-nearest-direction-on50ms-authority-frames','arrival':'move12-before-remaining-distance-inclusive12','allegiance':'live-at-impact','life':'legacy-integer-hundredths-explicit-native-soft-real-integration-pending'},'pendingNativeChecks':['AEfk targsnone omitted DataA/default and exact native caster Effectart/sound phase','IJ1 native retained-handle/float positions/SetUnitX-Y movement and callback queue ordering','P64 native JASS real add and full P6I1 FIRE defense/event/LIFE chain']})
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)',bodies['CI1'])]
    aura.update({'kind':'passive','target':'passive','buff':buff_data(combat,aura['nativeFields']['BuffID1']),'periodUs':integer(require_match(bodies['PR4'],r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1],1000000),'scanRadius':integer(require_match(bodies['PT4'],r'GetUnitY\(P7I\),(\d+),Condition')[1]),'nativeAuraRadius':integer(aura['nativeFields']['Area1']),'drainBaseBasisPoints':integer(require_match(bodies['PL4'],r'PN4=\(\(([\d.]+)\+')[1],10000),'drainPerRankBasisPoints':integer(require_match(bodies['PL4'],r'\+([\d.]+)\*ZWI')[1],10000),'drainPeriodDivisor':integer(require_match(bodies['PL4'],r'\*PM4\)/(\d+)')[1]),'minimumLifeHundredths':integer(require_match(bodies['PL4'],r'SetUnitState\(P8I,UNIT_STATE_LIFE,(\d+)\)')[1],100),'executeDamageHundredths':integer(require_match(bodies['PL4'],r'P6I\(P7I,P8I,3,(\d+)\)')[1],100),'executeProfiles':[engine_magic,magic,physical],'excludedMarker':marker,'ancientExceptions':ancient,'registration':'first-nonillusion-A01N-rank1-learn','nativeDefaults':{'dataAPresent':['DataA'+str(rank) in aura['nativeFields'] for rank in range(1,5)],'dataBPresent':['DataB'+str(rank) in aura['nativeFields'] for rank in range(1,5)],'resolved':False},'simulationProfile':{'provider':'AUau-level-Area-fixed256-enemy-nonancient-marker-checked-each-frame-no-extra-linger','comparison':'exact-scaled-integer-hp-times20000-before-hundredth-truncation','nativeRealPrecisionVerified':False},'pendingNativeChecks':['Native AUau B084 admission/linger/radius/body/source/illusion and omitted movement/regen fields','JASS PL4 soft-real coefficient and strict LIFE threshold versus fixed-hundredth preview','PL4 triple P6I3/1/2 full defense matrix and native death/interception order']})
    for rank in sadist['levels']:
        level=rank['rank']
        rank['manaRegenHundredths'] = integer(sadist['nativeFields']['DataA' + str(level)], 100)
        rank.update({'lifePerEvaluationHundredths':level*100,'manaPerEvaluationHundredths':(10 if level==4 else 2*level)*100})
    effect_path = require_match(bodies['QI4'],r'AddSpecialEffectTarget\("([^"]+)"')[1]
    sadist.update({'kind':'passive','target':'passive','buff':buff_data(combat,sadist['nativeFields']['BuffID1']),'periodUs':integer(require_match(bodies['QI4'],r'TriggerRegisterTimerEvent\(t,(\d+),true\)')[1],1000000),'timerEvaluations':integer(require_match(bodies['PQ4'],r'GetTriggerEvalCount\(t\)>(\d+)')[1])+1,'heroMultiplier':integer(require_match(bodies['QI4'],r'SaveInteger\(LY,\(S5I\),\(34\),\((\d+)\)\)')[1]),'liveRank':True,'deathEvaluationBeforeCleanup':bodies['PQ4'].index('call SetUnitState')<bodies['PQ4'].index('if GetTriggerEvalCount'),'effect':original_effect(combat,effect_path),'simulationProfile':{'registration':'global-Q14-killer-B02R-or-Scythe-global-caster-fallback','nativeAHabAura':'AHab-self-only-B02R-original-DataA-flat-mana-per-second','lifeAndMana':'capped-hundredths-mana-first-separate-life-while-dead-no-public-revival'},'pendingNativeChecks':['Native AHab B02R self buff/provider/base regen and omitted native fields','Dead-unit PQ4 final LIFE/mana write with LIFE words separate from native dead bit','Q14/OPO/death-event registration order and GetTriggerEvalCount same-time death/timer semantics']})
    book_id=rawcode(require_match(bodies['EF1'],r'EE1=='+str(int.from_bytes(b'U00E','big'))+r' then\nreturn (\d+)')[1])
    book=combat.tables['AbilityData'][book_id]
    replacement=combat.tables['AbilityData'][book['DataA1']]
    if replacement['DataC1']!='A067,'+upgraded_id:
        raise ValueError('Necrolyte original Scepter replacement changed')
    aliases=set(re.findall(r'E81==(\w+)',bodies['EH1']))
    native_alias=require_match(bodies['ED1'],r'EE1=='+str(int.from_bytes(b'U00E','big'))+r' then\nreturn (\w+)')[1]
    items=[]
    native_items=[]
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered=set(re.findall(r'(?m)^set (\w+)=GO0$',block))
        item=re.search(r'(?m)^set FR0\[GO0\]=(\d+)$',block)
        if registered&aliases and item and combat.tables['ItemData'][rawcode(item[1])]['class']=='Permanent':
            items.append(rawcode(item[1]))
        if native_alias in registered and item:
            native_items.append(rawcode(item[1]))
    if len(native_items)!=1 or 'set FDO=ED1(B71)' not in bodies['F9O']:
        raise ValueError('Necrolyte original Scepter item conversion changed')
    ratios=[integer(value,10000) for value in re.findall(r'set AB3=([\d.]+)',bodies['Q74'])]
    if ratios!=[4000,6000,9000,12000]:
        raise ValueError('Necrolyte original Q74 ratio priority changed')
    for definition,values in [(scythe,ratios[:3]),(abilities[upgraded_id],ratios[1:])]:
        for rank,value in zip(definition['levels'],values):
            rank['damageMultiplierBasisPoints']=value
        definition.update({'kind':'active','target':'unit','animation':'spell','nativeFunctions':combat.ability_func[definition['id']]})
    target_rules=string_sections(combat.read(r'Units\MiscGame.txt'))['Misc']
    target_rules.update(combat.misc)
    scythe.update({'buff':buff_data(combat,scythe['nativeFields']['BuffID1']),'damageDelayUs':integer(require_match(bodies['Q74'],r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1],1000000),'creditFlagKey':4333,'creditDurationUs':1500000,'buybackFlagKey':4418,'buybackDurationUs':1510000,'respawnPreScaleAddMs':integer(require_match(bodies['OPO'],r'set ABO=R2I\(ABO\+(\d+)\)')[1],1000),'globalCasterToken':'necrolyte:ZJI','nativeDamageProfile':magic,'damageEffect':original_effect(combat,require_match(bodies['Q54'],r'AddSpecialEffectTarget\("([^"]+)"')[1]),'scepter':{'ability':upgraded_id,'bookAbility':book_id,'replacementFields':replacement,'bookFields':book,'itemIds':sorted(set(items)),'nativeInventoryItemId':native_items[0],'levels':abilities[upgraded_id]['levels']},'nativeDefaults':{'dataAFieldsPresent':['DataA'+str(rank) in scythe['nativeFields'] for rank in range(1,4)],'extraDamageResolved':False},'magicImmuneTargetsAllowed':integer(target_rules['MagicImmunesResistUltimates'])==0,'simulationProfile':{'nativeStun':'original-AHtb-B02S1.5seconds-at-effect-preview-empty-base-missile-native-impact-timing-pending','ratio':'Q74-base-priority-captured-at-effect','damage':'Q54-live-missing-life-after1500ms-hundredth-preview','Scepter':'captured-ratio-cast4418-and-live-Q54-ability-presence-are-distinct','flags':'independent-SCI-expiration-writes2-even-after-recast','queueTies':'own-source-registration-order-profile-not-native-queue-proof'},'pendingNativeChecks':['AHtb omitted DataA/default and exact base-empty/upgraded-AnimateDeadTarget10000speed launch-impact/stun phase','Full Q54 P6I1 ultimate/immunity/spell-block/native real current-LIFE damage chain','OPO shared pre-reward globalZJI credit/pre-scale30seconds/buyback XS lifetime and all death/reincarnation branches','Native same-deadline Q54 and independent SCI4333/4418 global timing and multiple-caster coupling']})
    contracts={'auraBuffs':{'required':True,'runtimeIntegrated':True,'callback':'necrolyteKit.onTick and onLearn apply AUau and AHab from nativeAuraDefinitions','simulationProfile':'50ms membership, strongest rank then lowest unit id, no extra linger','nativeRuntimeObserved':False},'deathTerms':{'required':True,'runtimeIntegrated':True,'nativeRuntimeObserved':False,'callback':'necrolyteKit.deathTerms(match,killer,victim) before rewards and respawn multipliers','terms':['creditSourceId-global-ZJI-without-same-team-filter','respawnPreScaleAddMs','buybackBlockedForDeath']},'deadStateWrites':{'required':True,'runtimeIntegrated':True,'callback':'necrolyteKit writes separate dead LIFE unless match.applyNativeDeadUnitStateDelta is provided','nativeRuntimeObserved':False,'stateOrder':['mana','life'],'keepsNativeDeathState':True},'nativeRealClock':{'required':True,'runtimeIntegrated':False,'representation':'original native real property/clock distinct from declared fixed-hundredth preview'}}
    scythe['necrolyteNativeContracts']=contracts
    hero=combat.unit('U00E')
    build_hero(combat,{'key':'necrolyte','id':'U00E','abilities':skills,'tavern':'n01D','button':[2,1]})
    taverns=[ident for ident,row in combat.func.items() if 'U00E' in row.get('Sellunits','').split(',')]
    if taverns!=['n01D']:
        raise ValueError('Necrolyte original tavern changed')
    root=Path(__file__).resolve().parents[3]
    life_path=root/'.local/dota/validation/native-life-precision/result.json'
    life_sha=hashlib.sha256(life_path.read_bytes()).hexdigest()
    if life_sha!='90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a':
        raise ValueError('Necrolyte requires the sealed original LIFE evidence')
    sounds=model_audio(combat,{path for path in combat.resources-before if path.endswith('.mdx')})
    return {'heroSpec':{'key':'necrolyte','id':'U00E','abilities':skills,'tavern':'n01D','button':[2,1]},'abilities':abilities,'summonedUnits':{projectile['id']:projectile},'appearance':{'nativeProfile':combat.func['U00E'],'nativeGraphics':combat.tables['UnitUI']['U00E'],'nativeSequences':original_effect(combat,hero['model'])['nativeSequences'],'rawHeroAbilityOrder':raw_skills},'nativeContracts':contracts,'nativeLifeProof':{'path':str(life_path.relative_to(root)),'sha256':life_sha,'runtimeIntegrated':False},'sourceFunctions':{name:hashlib.sha256(body.encode('latin1')).hexdigest() for name,body in bodies.items()},'modelSoundEvents':sounds,'explicitSounds':{},'resources':sorted(combat.resources-before),'pendingNativeChecks':[value for definition in [pulse,aura,sadist,scythe] for value in definition['pendingNativeChecks']],'nativeRuntimeObserved':False,'releaseReady':False}
