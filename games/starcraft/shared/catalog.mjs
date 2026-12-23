import unitData from "./unit-data.json" with {type:"json"};

export const fixedScale=256;
export const tileSize=8192;
export const tickMillis=42;
export const ruleVersion="broodwar-1.16.1-turrets-stage-27";
const definitions={
 scv:{label:"SCV",race:"terran",worker:true,speed:1280,range:3840,damage:5,cooldown:15,producer:"command-center",trainKey:"S"},
 marine:{label:"机枪兵",race:"terran",speed:1024,range:32768,damage:6,cooldown:15,producer:"barracks",trainKey:"M"},
 ghost:{label:"幽灵特工",race:"terran",speed:1024,producer:"barracks",requires:["academy","covert-ops"],trainKey:"G",cloakTech:"personnel-cloaking",cloakDrain:10,energyUpgrade:"moebius-reactor"},
 firebat:{label:"火焰兵",race:"terran",speed:1024,producer:"barracks",requires:["academy"],trainKey:"F"},
 medic:{label:"医疗兵",race:"terran",speed:1024,producer:"barracks",requires:["academy"],trainKey:"C",energyUpgrade:"caduceus-reactor"},
 "spider-mine":{label:"蜘蛛雷",race:"terran",special:true},
 "nuclear-missile":{label:"核弹",race:"terran",special:true,flying:true,producer:"nuclear-silo",trainKey:"N"},
 "nuclear-silo":{label:"核弹井",race:"terran",building:true,w:2,h:2,addonFor:"command-center",requires:["covert-ops"],addonKey:"N"},
 "infested-command-center":{label:"感染指挥中心",race:"zerg",building:true,w:4,h:3,unbuildable:true},
 "infested-terran":{label:"感染人",race:"zerg",producer:"infested-command-center",trainKey:"I",suicide:true},
 "nydus-canal":{label:"坑道虫",race:"zerg",building:true,w:2,h:2,requiresCreep:true,requires:["hive"],advanced:true,buildKey:"N"},
 vulture:{label:"秃鹫战车",race:"terran",speed:1707,producer:"factory",trainKey:"V"},
 goliath:{label:"歌利亚",race:"terran",speed:1178,producer:"factory",requires:["armory"],trainKey:"G"},
 "siege-tank":{label:"攻城坦克",race:"terran",speed:768,producer:"factory",requiresAddon:"machine-shop",trainKey:"T"},
 "siege-tank-deployed":{label:"攻城坦克",race:"terran",speed:0},
 wraith:{label:"幽灵战机",race:"terran",flying:true,producer:"starport",trainKey:"W",cloakTech:"cloaking-field",cloakDrain:13,energyUpgrade:"apollo-reactor"},
 battlecruiser:{label:"战列巡航舰",race:"terran",flying:true,producer:"starport",requires:["physics-lab"],requiresAddon:"control-tower",trainKey:"B",energyUpgrade:"colossus-reactor"},
 valkyrie:{label:"瓦格雷",race:"terran",flying:true,producer:"starport",requires:["armory"],requiresAddon:"control-tower",trainKey:"Y"},
 dropship:{label:"运输船",race:"terran",flying:true,transport:true,producer:"starport",requiresAddon:"control-tower",trainKey:"D"},
 "science-vessel":{label:"科学球",race:"terran",flying:true,producer:"starport",requires:["science-facility"],requiresAddon:"control-tower",trainKey:"V",energyUpgrade:"titan-reactor"},
 "command-center":{label:"指挥中心",race:"terran",building:true,depot:true,w:4,h:3,buildKey:"C"},
 "comsat-station":{label:"雷达站",race:"terran",building:true,w:2,h:2,addonFor:"command-center",requires:["academy"],addonKey:"C"},
 barracks:{label:"兵营",race:"terran",building:true,w:4,h:3,buildKey:"B"},
 "supply-depot":{label:"补给站",race:"terran",building:true,w:3,h:2,buildKey:"S"},
 refinery:{label:"精炼厂",race:"terran",building:true,gasBuilding:true,w:4,h:2,buildKey:"R"},
 academy:{label:"研究院",race:"terran",building:true,w:3,h:2,requires:["barracks"],buildKey:"A"},
 factory:{label:"重工厂",race:"terran",building:true,w:4,h:3,requires:["barracks"],advanced:true,buildKey:"F"},
 "machine-shop":{label:"机械车间",race:"terran",building:true,w:2,h:2,addonFor:"factory",addonKey:"C"},
 armory:{label:"军械库",race:"terran",building:true,w:3,h:2,requires:["factory"],advanced:true,buildKey:"A"},
 starport:{label:"星港",race:"terran",building:true,w:4,h:3,requires:["factory"],advanced:true,buildKey:"S"},
 "control-tower":{label:"控制塔",race:"terran",building:true,w:2,h:2,addonFor:"starport",addonKey:"C"},
 "physics-lab":{label:"物理实验室",race:"terran",building:true,w:2,h:2,addonFor:"science-facility",addonKey:"P"},
 "covert-ops":{label:"隐秘行动室",race:"terran",building:true,w:2,h:2,addonFor:"science-facility",addonKey:"C"},
 "engineering-bay":{label:"工程站",race:"terran",building:true,w:4,h:3,buildKey:"E"},
 "science-facility":{label:"科学设施",race:"terran",building:true,w:3,h:2,requires:["starport"],advanced:true,buildKey:"I"},
 bunker:{label:"地堡",race:"terran",building:true,garrison:true,w:3,h:2,requires:["barracks"],buildKey:"U"},
 "missile-turret":{label:"导弹塔",race:"terran",building:true,w:2,h:2,requires:["engineering-bay"],buildKey:"T"},
 probe:{label:"探机",race:"protoss",worker:true,speed:1280,range:3840,damage:5,cooldown:22,producer:"nexus",trainKey:"P"},
 zealot:{label:"狂热者",race:"protoss",speed:1024,range:3840,damage:8,hits:2,cooldown:22,producer:"gateway",trainKey:"Z"},
 dragoon:{label:"龙骑士",race:"protoss",speed:1280,producer:"gateway",requires:["cybernetics-core"],trainKey:"D"},
 "dark-templar":{label:"黑暗圣堂武士",race:"protoss",producer:"gateway",requires:["templar-archives"],trainKey:"K"},
 "high-templar":{label:"高阶圣堂武士",race:"protoss",producer:"gateway",requires:["templar-archives"],trainKey:"T",energyUpgrade:"khaydarin-amulet"},
 archon:{label:"执政官",race:"protoss",mergeFrom:"high-templar"},
 "dark-archon":{label:"黑暗执政官",race:"protoss",mergeFrom:"dark-templar",energyUpgrade:"argus-talisman"},
 scout:{label:"侦察机",race:"protoss",flying:true,producer:"stargate",trainKey:"S"},
 corsair:{label:"海盗船",race:"protoss",flying:true,producer:"stargate",trainKey:"O",energyUpgrade:"argus-jewel"},
 arbiter:{label:"仲裁者",race:"protoss",flying:true,producer:"stargate",requires:["arbiter-tribunal"],trainKey:"A",energyUpgrade:"khaydarin-core"},
 carrier:{label:"航母",race:"protoss",flying:true,producer:"stargate",requires:["fleet-beacon"],trainKey:"C",fighterKind:"interceptor"},
 interceptor:{label:"拦截机",race:"protoss",flying:true,producer:"carrier",trainKey:"I",fighter:true},
 reaver:{label:"金甲虫",race:"protoss",producer:"robotics-facility",requires:["robotics-support-bay"],trainKey:"V",fighterKind:"scarab"},
 scarab:{label:"圣甲虫",race:"protoss",producer:"reaver",trainKey:"R",fighter:true},
 shuttle:{label:"运输机",race:"protoss",flying:true,transport:true,producer:"robotics-facility",trainKey:"S"},
 observer:{label:"观察者",race:"protoss",flying:true,producer:"robotics-facility",requires:["observatory"],trainKey:"O"},
 nexus:{label:"星灵枢纽",race:"protoss",building:true,depot:true,w:4,h:3,buildKey:"N"},
 pylon:{label:"水晶塔",race:"protoss",building:true,w:2,h:2,buildKey:"P"},
 gateway:{label:"传送门",race:"protoss",building:true,requiresPower:true,w:4,h:3,buildKey:"G"},
 "cybernetics-core":{label:"控制核心",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["gateway"],buildKey:"C"},
 stargate:{label:"星门",race:"protoss",building:true,requiresPower:true,w:4,h:3,requires:["cybernetics-core"],advanced:true,buildKey:"S"},
 forge:{label:"熔炉",race:"protoss",building:true,requiresPower:true,w:3,h:2,buildKey:"F"},
 "citadel-of-adun":{label:"亚顿圣堂",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["cybernetics-core"],advanced:true,buildKey:"C"},
 "templar-archives":{label:"圣堂档案馆",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["citadel-of-adun"],advanced:true,buildKey:"T"},
 "fleet-beacon":{label:"舰队航标",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["stargate"],advanced:true,buildKey:"F"},
 "arbiter-tribunal":{label:"仲裁法庭",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["templar-archives","stargate"],advanced:true,buildKey:"A"},
 "robotics-facility":{label:"机械制造厂",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["cybernetics-core"],advanced:true,buildKey:"R"},
 observatory:{label:"天文台",race:"protoss",building:true,requiresPower:true,w:2,h:2,requires:["robotics-facility"],advanced:true,buildKey:"O"},
 "robotics-support-bay":{label:"机械研究所",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["robotics-facility"],advanced:true,buildKey:"B"},
 "shield-battery":{label:"护盾电池",race:"protoss",building:true,requiresPower:true,w:3,h:2,requires:["gateway"],buildKey:"B",initialEnergy:100},
 "photon-cannon":{label:"光子炮",race:"protoss",building:true,requiresPower:true,w:2,h:2,requires:["forge"],buildKey:"C"},
 assimilator:{label:"气矿",race:"protoss",building:true,gasBuilding:true,w:4,h:2,buildKey:"A"},
 drone:{label:"工蜂",race:"zerg",worker:true,speed:1280,range:3840,damage:5,cooldown:22,producer:"larva",trainKey:"D"},
 zergling:{label:"跳虫",race:"zerg",speed:1280,range:2048,damage:5,cooldown:8,producer:"larva",requires:["spawning-pool"],count:2,trainKey:"Z"},
 overlord:{label:"王虫",race:"zerg",speed:213,flying:true,transport:true,damage:0,producer:"larva",trainKey:"O"},
 hydralisk:{label:"刺蛇",race:"zerg",speed:768,producer:"larva",requires:["hydralisk-den"],trainKey:"H"},
 lurker:{label:"潜伏者",race:"zerg",speed:1280,unitMorphFrom:"hydralisk",morphContainer:"lurker-egg",requires:["lair"],requiresResearch:["lurker-aspect"],morphKey:"L",requiresBurrow:true},
 "lurker-egg":{label:"潜伏者卵",race:"zerg",speed:0},
 cocoon:{label:"空中虫茧",race:"zerg",speed:0,flying:true},
 ultralisk:{label:"雷兽",race:"zerg",speed:1280,producer:"larva",requires:["ultralisk-cavern"],trainKey:"U"},
 queen:{label:"虫后",race:"zerg",flying:true,producer:"larva",requires:["queens-nest"],trainKey:"Q",energyUpgrade:"gamete-meiosis"},
 defiler:{label:"蝎子",race:"zerg",producer:"larva",requires:["defiler-mound"],trainKey:"F",energyUpgrade:"metasynaptic-node"},
 broodling:{label:"巢虫",race:"zerg"},
 mutalisk:{label:"飞龙",race:"zerg",flying:true,producer:"larva",requires:["spire"],trainKey:"M"},
 guardian:{label:"守护者",race:"zerg",flying:true,unitMorphFrom:"mutalisk",morphContainer:"cocoon",requires:["greater-spire"],morphKey:"G"},
 devourer:{label:"吞噬者",race:"zerg",flying:true,unitMorphFrom:"mutalisk",morphContainer:"cocoon",requires:["greater-spire"],morphKey:"D"},
 scourge:{label:"自爆飞虫",race:"zerg",flying:true,producer:"larva",requires:["spire"],count:2,suicide:true,trainKey:"S"},
 larva:{label:"幼虫",race:"zerg",radius:1536},
 egg:{label:"虫卵",race:"zerg",radius:4096},
 hatchery:{label:"孵化场",race:"zerg",building:true,depot:true,w:4,h:3,buildKey:"H"},
 lair:{label:"巢穴",race:"zerg",building:true,depot:true,w:4,h:3,morphFrom:"hatchery",requires:["spawning-pool"]},
 hive:{label:"主巢",race:"zerg",building:true,depot:true,w:4,h:3,morphFrom:"lair",requires:["queens-nest"]},
 "queens-nest":{label:"皇后巢",race:"zerg",building:true,requiresCreep:true,w:3,h:2,requires:["lair"],advanced:true,buildKey:"Q"},
 "evolution-chamber":{label:"进化腔",race:"zerg",building:true,requiresCreep:true,w:3,h:2,buildKey:"V"},
 "hydralisk-den":{label:"刺蛇巢",race:"zerg",building:true,requiresCreep:true,w:3,h:2,requires:["spawning-pool"],buildKey:"D"},
 spire:{label:"飞龙塔",race:"zerg",building:true,requiresCreep:true,w:2,h:2,requires:["lair"],advanced:true,buildKey:"S"},
 "greater-spire":{label:"大飞龙塔",race:"zerg",building:true,requiresCreep:true,w:2,h:2,morphFrom:"spire",requires:["hive"],morphKey:"G"},
 "ultralisk-cavern":{label:"雷兽窟",race:"zerg",building:true,requiresCreep:true,w:3,h:2,requires:["hive"],advanced:true,buildKey:"U"},
 "defiler-mound":{label:"蝎子穴",race:"zerg",building:true,requiresCreep:true,w:4,h:2,requires:["hive"],advanced:true,buildKey:"D"},
 "creep-colony":{label:"菌落",race:"zerg",building:true,requiresCreep:true,w:2,h:2,buildKey:"C"},
 "sunken-colony":{label:"地刺",race:"zerg",building:true,requiresCreep:true,w:2,h:2,morphFrom:"creep-colony",requires:["spawning-pool"],morphKey:"U"},
 "spore-colony":{label:"孢子塔",race:"zerg",building:true,requiresCreep:true,w:2,h:2,morphFrom:"creep-colony",requires:["evolution-chamber"],morphKey:"S"},
 "spawning-pool":{label:"孵化池",race:"zerg",building:true,requiresCreep:true,w:3,h:2,buildKey:"S"},
 extractor:{label:"萃取场",race:"zerg",building:true,gasBuilding:true,w:4,h:2,buildKey:"E"},
 mineral:{label:"水晶矿",w:2,h:1},
 geyser:{label:"瓦斯泉",w:4,h:2}
};
export const catalog=Object.fromEntries(Object.entries(definitions).map(([key,definition])=>{
 const data=unitData[key];
 if(!data)throw Error("Missing 1.16.1 unit data "+key);
 const weapon=data.groundWeapon??data.airWeapon;
 const value={...data,...definition,liftable:Boolean(definition.building&&data.flags&32),rallyBuilding:["command-center","barracks","factory","starport","infested-command-center","hatchery","lair","hive","nexus","gateway","stargate","robotics-facility"].includes(key),detector:Boolean(data.flags&32768),robotic:Boolean(data.flags&16384),invincible:Boolean(data.flags&536870912),permanentCloak:Boolean(data.flags&4194304),organic:Boolean(data.flags&65536),mechanical:Boolean(data.flags&1073741824),hasEnergy:Boolean(data.flags&2097152),solid:!definition.building&&Boolean(definition.race)&&!["larva","egg","cocoon"].includes(key),speed:definition.building||["larva","egg","mineral","geyser"].includes(key)?0:definition.speed??data.scriptMotion?.speed??data.flingySpeed,damage:definition.fighterKind?unitData[definition.fighterKind].groundWeapon.damage:weapon?.damage??0,range:definition.fighterKind?data.seek*tileSize:weapon?.range??0,cooldown:weapon?.cooldown??0,radius:definition.radius??Math.floor(Math.max(data.placementWidth,data.placementHeight)*fixedScale/2)};
 return [key,value];
}));
export const races={
 terran:{label:"人族",worker:"scv",base:"command-center",supply:"supply-depot",production:"barracks",soldier:"marine",gas:"refinery"},
 protoss:{label:"神族",worker:"probe",base:"nexus",supply:"pylon",production:"gateway",soldier:"zealot",gas:"assimilator"},
 zerg:{label:"虫族",worker:"drone",base:"hatchery",supply:"overlord",production:"spawning-pool",soldier:"zergling",gas:"extractor"}
};
export const buildingKinds=Object.keys(catalog).filter(key=>catalog[key].building);
export function isBuilding(kind){return Boolean(catalog[kind]?.building);}
export function isWorker(kind){return Boolean(catalog[kind]?.worker);}
export function matchesKind(kind,required){while(kind){if(kind===required)return true;kind=catalog[kind]?.morphFrom;}return false;}
export function squareDistance(a,b){return (a.x-b.x)**2+(a.y-b.y)**2;}
export function clampInteger(value,lower,upper){return Math.max(lower,Math.min(upper,value));}
export function isHidden(unit){return Boolean(unit.transporter||unit.docked||unit.gasHidden||unit.infesterHost||unit.nukePhase==="warp");}
export function isFlying(unit){return typeof unit==="string"?Boolean(catalog[unit].flying):Boolean(unit?.lifted||catalog[unit?.kind]?.flying);}
export function canMove(unit){return Boolean(unit&&(catalog[unit.kind].speed||unit.lifted));}
export function attackWeapon(unit,target){const kind=typeof unit==="string"?unit:unit.kind,spec=catalog[catalog[kind].fighterKind??kind];return isFlying(target)?spec.airWeapon:spec.groundWeapon;}
