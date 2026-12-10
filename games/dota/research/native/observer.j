function WBFlag takes boolean flag returns string
if flag then
return "1"
endif
return "0"
endfunction

function WBRecord takes string name, string values returns nothing
if WBCount<180 then
set WBEvents[WBCount]="WBTRACE|"+I2S(WBTicks)+"|"+name+"|"+values
set WBCount=WBCount+1
endif
endfunction

function WBFlush takes nothing returns nothing
local integer i=0
call PreloadGenClear()
call PreloadGenStart()
loop
exitwhen i>=WBCount
call Preload(WBEvents[i])
set i=i+1
endloop
call PreloadGenEnd("DotALaneTrace.pld")
endfunction

function WBRole takes unit actor returns integer
if actor==null then
return 0
elseif actor==WBSven then
return 1
elseif actor==WBSniper then
return 2
elseif actor==WBEnemy then
return 3
elseif actor==WBAlly then
return 4
endif
return 5
endfunction

function WBClockMS takes nothing returns integer
return R2I(TimerGetElapsed(WBClock)*1000.0+0.5)
endfunction

function WBPositions takes nothing returns string
return I2S(R2I(GetUnitX(WBSniper)))+"|"+I2S(R2I(GetUnitY(WBSniper)))+"|"+I2S(R2I(GetUnitX(WBSven)))+"|"+I2S(R2I(GetUnitY(WBSven)))
endfunction

function WBDamage takes nothing returns nothing
if GetTriggerUnit()==WBEnemy or GetTriggerUnit()==WBAlly then
call WBRecord("creep_pre_hit",I2S(WBRole(GetEventDamageSource()))+"|"+I2S(WBRole(GetTriggerUnit()))+"|"+I2S(GetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD)))
endif
if WBRole(GetEventDamageSource())==2 and GetTriggerUnit()==WBSven then
call WBRecord("hit_timing","2|1|"+I2S(R2I(GetEventDamage()*100))+"|"+I2S(WBClockMS())+"|"+WBPositions())
endif
call WBRecord("damage",I2S(WBRole(GetEventDamageSource()))+"|"+I2S(WBRole(GetTriggerUnit()))+"|"+I2S(R2I(GetEventDamage()*100))+"|"+I2S(R2I(GetWidgetLife(GetTriggerUnit())*100)))
endfunction

function WBDeath takes nothing returns nothing
call WBRecord("death",I2S(WBRole(GetKillingUnit()))+"|"+I2S(WBRole(GetTriggerUnit()))+"|"+I2S(GetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD)))
endfunction

function WBSpell takes nothing returns nothing
local string label="spell_channel"
local integer stage=1
if GetTriggerEventId()==EVENT_UNIT_SPELL_EFFECT then
set label="spell_effect"
set stage=2
elseif GetTriggerEventId()==EVENT_UNIT_SPELL_ENDCAST then
set label="spell_endcast"
set stage=3
endif
call WBRecord("cast_timing",I2S(stage)+"|"+I2S(WBClockMS())+"|"+WBPositions()+"|"+I2S(R2I(GetUnitState(WBSniper,UNIT_STATE_MANA)*100)))
call WBRecord(label,I2S(WBRole(GetTriggerUnit()))+"|"+I2S(GetSpellAbilityId())+"|"+I2S(WBRole(GetSpellTargetUnit())))
endfunction

function WBFind takes nothing returns nothing
local unit found=GetEnumUnit()
local integer id=GetUnitTypeId(found)
if id=='nC35' or id=='hC95' then
if WBShop==null or GetUnitX(found)+GetUnitY(found)<GetUnitX(WBShop)+GetUnitY(WBShop) then
set WBShop=found
endif
endif
if id=='etol' or id=='unpl' or id=='e00R' or id=='u00M' then
call WBRecord("structure",I2S(id)+"|"+I2S(GetPlayerId(GetOwningPlayer(found)))+"|"+I2S(R2I(GetUnitX(found)))+"|"+I2S(R2I(GetUnitY(found)))+"|"+I2S(R2I(GetWidgetLife(found))))
endif
set found=null
endfunction

function WBHasBoots takes nothing returns boolean
local integer i=0
loop
exitwhen i>=6
if GetItemTypeId(UnitItemInSlot(WBSven,i))=='I02O' then
return true
endif
set i=i+1
endloop
return false
endfunction

function WBSetup takes nothing returns nothing
local trigger damage=CreateTrigger()
local trigger death=CreateTrigger()
local trigger spell=CreateTrigger()
local group inventory=CreateGroup()
call GroupEnumUnitsInRect(inventory,GetWorldBounds(),null)
call ForGroup(inventory,function WBFind)
call DestroyGroup(inventory)
call SetPlayerAlliance(Player(1),Player(7),ALLIANCE_PASSIVE,false)
call SetPlayerAlliance(Player(7),Player(1),ALLIANCE_PASSIVE,false)
call SetPlayerAlliance(Player(1),Player(6),ALLIANCE_PASSIVE,false)
call SetPlayerAlliance(Player(1),Player(0),ALLIANCE_PASSIVE,true)
set WBSven=CreateUnit(Player(1),'H001',-930.0,-765.0,0.0)
set WBSniper=CreateUnit(Player(7),'Usyl',-120.0,-635.0,180.0)
set WBEnemy=CreateUnit(Player(6),'ugho',-845.0,-765.0,180.0)
set WBAlly=CreateUnit(Player(0),'esen',-960.0,-820.0,0.0)
call SetUnitAcquireRange(WBSven,0.0)
call SetUnitAcquireRange(WBSniper,0.0)
call SetUnitAcquireRange(WBEnemy,0.0)
call SetUnitAcquireRange(WBAlly,0.0)
call PauseUnit(WBSniper,true)
call SetHeroLevel(WBSniper,6,false)
call SelectHeroSkill(WBSniper,'A04P')
call SetUnitState(WBSniper,UNIT_STATE_MANA,GetUnitState(WBSniper,UNIT_STATE_MAX_MANA))
call TriggerRegisterUnitEvent(damage,WBSven,EVENT_UNIT_DAMAGED)
call TriggerRegisterUnitEvent(damage,WBEnemy,EVENT_UNIT_DAMAGED)
call TriggerRegisterUnitEvent(damage,WBAlly,EVENT_UNIT_DAMAGED)
call TriggerAddAction(damage,function WBDamage)
call TriggerRegisterUnitEvent(death,WBEnemy,EVENT_UNIT_DEATH)
call TriggerRegisterUnitEvent(death,WBAlly,EVENT_UNIT_DEATH)
call TriggerRegisterUnitEvent(death,WBSven,EVENT_UNIT_DEATH)
call TriggerAddAction(death,function WBDeath)
call TriggerRegisterUnitEvent(spell,WBSniper,EVENT_UNIT_SPELL_CHANNEL)
call TriggerRegisterUnitEvent(spell,WBSniper,EVENT_UNIT_SPELL_EFFECT)
call TriggerRegisterUnitEvent(spell,WBSniper,EVENT_UNIT_SPELL_ENDCAST)
call TriggerAddAction(spell,function WBSpell)
call IssueImmediateOrder(WBSven,"stop")
call IssueImmediateOrder(WBSniper,"stop")
call SetWidgetLife(WBEnemy,6.0)
call WBRecord("setup",I2S(GetUnitTypeId(WBSven))+"|"+I2S(GetUnitTypeId(WBSniper))+"|"+I2S(GetUnitAbilityLevel(WBSniper,'A04P'))+"|"+I2S(GetHeroLevel(WBSniper))+"|"+I2S(GetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD)))
call WBRecord("attack_order",WBFlag(IssueTargetOrder(WBSven,"attack",WBEnemy)))
call WBFlush()
set damage=null
set death=null
set spell=null
set inventory=null
endfunction

function WBStep takes nothing returns nothing
local integer gold
set WBTicks=WBTicks+1
if WBTicks==10 then
call WBSetup()
elseif WBTicks==30 then
call WBRecord("enemy_gold_after",I2S(GetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD)))
elseif WBTicks==40 then
call SetWidgetLife(WBAlly,6.0)
call WBRecord("deny_order",WBFlag(IssueTargetOrder(WBSven,"attack",WBAlly)))
elseif WBTicks==55 then
call WBRecord("ally_gold_after",I2S(GetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD)))
elseif WBTicks==65 then
call IssueImmediateOrder(WBSven,"stop")
call IssueImmediateOrder(WBSniper,"stop")
call SetUnitPosition(WBSven,-930.0,-765.0)
call SetUnitPosition(WBSniper,-120.0,-635.0)
call IssueImmediateOrder(WBSven,"holdposition")
call UnitShareVision(WBSven,Player(7),true)
elseif WBTicks==70 then
call PauseUnit(WBSniper,false)
call WBRecord("cast_before",I2S(R2I(GetWidgetLife(WBSven)*100))+"|"+I2S(R2I(GetUnitState(WBSniper,UNIT_STATE_MANA)*100)))
call WBRecord("interrupt_cast",WBFlag(IssueTargetOrder(WBSniper,"thunderbolt",WBSven)))
elseif WBTicks==73 then
call WBRecord("stop_order",WBFlag(IssueImmediateOrder(WBSniper,"stop")))
call PauseUnit(WBSniper,true)
elseif WBTicks==105 then
call SetUnitPosition(WBSniper,-120.0,-635.0)
call UnitShareVision(WBSven,Player(7),true)
call PauseUnit(WBSniper,false)
call WBRecord("cancel_after",I2S(R2I(GetWidgetLife(WBSven)*100))+"|"+I2S(R2I(GetUnitState(WBSniper,UNIT_STATE_MANA)*100)))
call WBRecord("complete_cast",WBFlag(IssueTargetOrder(WBSniper,"thunderbolt",WBSven)))
elseif WBTicks==139 then
call PauseUnit(WBSniper,true)
call UnitShareVision(WBSven,Player(7),false)
elseif WBTicks==165 then
call PauseUnit(WBSniper,false)
call WBRecord("complete_after",I2S(R2I(GetWidgetLife(WBSven)*100))+"|"+I2S(R2I(GetUnitState(WBSniper,UNIT_STATE_MANA)*100)))
call WBRecord("visibility_near",WBFlag(IsUnitVisible(WBSven,Player(7)))+"|"+WBFlag(IsUnitVisible(WBSniper,Player(1))))
call WBRecord("move_before",I2S(R2I(GetUnitX(WBSniper)))+"|"+I2S(R2I(GetUnitY(WBSniper))))
call WBRecord("move_order",WBFlag(IssuePointOrder(WBSniper,"move",GetUnitX(WBSniper)+300.0,GetUnitY(WBSniper))))
call WBFlush()
elseif WBTicks==195 then
call PauseUnit(WBSniper,true)
call WBRecord("move_after",I2S(R2I(GetUnitX(WBSniper)))+"|"+I2S(R2I(GetUnitY(WBSniper))))
elseif WBTicks==200 then
call WBRecord("shop_found",I2S(GetUnitTypeId(WBShop)))
if WBShop!=null then
call SetUnitPosition(WBSven,GetUnitX(WBShop)+100,GetUnitY(WBShop))
call SetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD,1000)
call WBRecord("shop_select",WBFlag(IssueNeutralTargetOrder(Player(1),WBShop,"smart",WBSven)))
endif
elseif WBTicks==210 and WBShop!=null then
set gold=GetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD)
call WBRecord("shop_conditions",I2S(R2I(GetWidgetLife(WBSven)*100))+"|"+I2S(GetPlayerId(GetOwningPlayer(WBSven)))+"|"+I2S(UnitInventorySize(WBSven))+"|"+I2S(R2I(SquareRoot((GetUnitX(WBSven)-GetUnitX(WBShop))*(GetUnitX(WBSven)-GetUnitX(WBShop))+(GetUnitY(WBSven)-GetUnitY(WBShop))*(GetUnitY(WBSven)-GetUnitY(WBShop))))))
call WBRecord("shop_before",I2S(gold)+"|"+WBFlag(WBHasBoots()))
call WBRecord("purchase_order",WBFlag(IssueNeutralImmediateOrderById(Player(1),WBShop,'h011')))
elseif WBTicks==212 then
set gold=GetPlayerState(Player(1),PLAYER_STATE_RESOURCE_GOLD)
call WBRecord("shop_after",I2S(gold)+"|"+WBFlag(WBHasBoots()))
elseif WBTicks==220 then
call WBRecord("visibility_after_shop",WBFlag(IsUnitVisible(WBSven,Player(7)))+"|"+WBFlag(IsUnitVisible(WBSniper,Player(1))))
call SetUnitPosition(WBSven,-256.0,-896.0)
call SetUnitPosition(WBSniper,256.0,-384.0)
call IssueImmediateOrder(WBSven,"holdposition")
call IssueImmediateOrder(WBSniper,"holdposition")
elseif WBTicks==235 then
call WBRecord("cliff_a_positions",I2S(R2I(GetUnitX(WBSven)))+"|"+I2S(R2I(GetUnitY(WBSven)))+"|"+I2S(R2I(GetUnitX(WBSniper)))+"|"+I2S(R2I(GetUnitY(WBSniper))))
call WBRecord("cliff_a_alive",I2S(R2I(GetWidgetLife(WBSven)*100))+"|"+I2S(R2I(GetWidgetLife(WBSniper)*100)))
call WBRecord("cliff_a_visible",WBFlag(IsUnitVisible(WBSven,Player(7)))+"|"+WBFlag(IsUnitVisible(WBSniper,Player(1))))
call SetUnitPosition(WBSven,256.0,-384.0)
call SetUnitPosition(WBSniper,-256.0,-896.0)
elseif WBTicks==250 then
call WBRecord("cliff_b_positions",I2S(R2I(GetUnitX(WBSven)))+"|"+I2S(R2I(GetUnitY(WBSven)))+"|"+I2S(R2I(GetUnitX(WBSniper)))+"|"+I2S(R2I(GetUnitY(WBSniper))))
call WBRecord("cliff_b_alive",I2S(R2I(GetWidgetLife(WBSven)*100))+"|"+I2S(R2I(GetWidgetLife(WBSniper)*100)))
call WBRecord("cliff_b_visible",WBFlag(IsUnitVisible(WBSven,Player(7)))+"|"+WBFlag(IsUnitVisible(WBSniper,Player(1))))
call WBFlush()
elseif WBTicks==330 then
call SetUnitPosition(WBSven,-930.0,-765.0)
call IssueImmediateOrder(WBSven,"holdposition")
call SetUnitPosition(WBSniper,405.0,-765.0)
call SetWidgetLife(WBSven,GetUnitState(WBSven,UNIT_STATE_MAX_LIFE))
call UnitShareVision(WBSven,Player(7),true)
elseif WBTicks==350 then
call PauseUnit(WBSniper,false)
call WBRecord("far_cast",WBFlag(IssueTargetOrder(WBSniper,"thunderbolt",WBSven)))
elseif WBTicks==399 then
call PauseUnit(WBSniper,true)
call UnitShareVision(WBSven,Player(7),false)
elseif WBTicks==420 then
call WBRecord("finish",I2S(R2I(GetWidgetLife(WBSven)))+"|"+I2S(R2I(GetUnitState(WBSniper,UNIT_STATE_MANA))))
call WBFlush()
call PauseTimer(GetExpiredTimer())
endif
endfunction

function WBInstall takes nothing returns nothing
set WBClock=CreateTimer()
call TimerStart(WBClock,1200.0,false,null)
call WBRecord("boot","683")
call WBFlush()
call TimerStart(CreateTimer(),0.10,true,function WBStep)
endfunction
