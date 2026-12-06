#include "function.h"
#include "dllinterface.h"
#include "common/keyframe.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdarg>

extern "C" void CNC_Init(const char*, void (*)(const EventCallbackStruct&));
extern "C" bool CNC_Set_Multiplayer_Data(int, CNCMultiplayerOptionsStruct&, int, CNCPlayerInfoStruct*, int);
extern "C" bool CNC_Start_Custom_Instance(const char*, const char*, const char*, int, bool);
extern "C" bool CNC_Advance_Instance(unsigned long long);
extern "C" void raWorldSetClock(uint32_t);
extern "C" void raWorldAdjustView();
extern "C" void raWorldResetPlayerContext();
extern "C" void raWorldInitDifficulty();
extern "C" bool CNC_Get_Game_State(GameStateRequestEnum, unsigned long long, unsigned char*, unsigned int);
extern "C" bool CNC_Select_Object(unsigned long long, int, int);
extern "C" bool CNC_Clear_Object_Selection(unsigned long long);
extern "C" void CNC_Handle_Input(InputRequestEnum, unsigned char, unsigned long long, int, int, int, int);
extern "C" void CNC_Handle_Sidebar_Request(SidebarRequestEnum, unsigned long long, int, int, short, short);
extern "C" void CNC_Handle_Structure_Request(StructureRequestEnum, unsigned long long, int);
extern "C" void CNC_Handle_Unit_Request(UnitRequestEnum, unsigned long long);
extern "C" void CNC_Handle_SuperWeapon_Request(SuperWeaponRequestEnum, unsigned long long, int, int, int, int);

struct RaAudioEvent
{
    uint32_t sequence;
    int frame;
    int kind;
    int player;
    int x;
    int y;
    int priority;
    char name[24];
};

static RaAudioEvent raAudioEvents[256];
static uint32_t raAudioNext;
static int raConfiguredFactions[8] = {0, 1, 0, 1, 0, 1, 0, 1};
static int raTargetModes[8] = {-1, -1, -1, -1, -1, -1, -1, -1};
static int raConfiguredTeams[8] = {0, 1, 2, 3, 4, 5, 6, 7};
static const char* const raMapNames[8] = {"EIGHT", "PATHBYND", "CENTRAL", "OREGARDN", "NEARFAR", "OPENWAR", "DESOLATE", "NORTHNW"};
static int raConfiguredMap = 0;

static char raOverview[16384];
static char raMessage[4096];
static char raView[2097152];
static unsigned char raLayerBuffer[4194304];
static unsigned char raSidebarBuffer[131072];
static unsigned char raShroudBuffer[131072];
static unsigned char raPlacementBuffer[131072];
static int raViewUsed;
static CNCMapDataStruct raMapData;

static bool raAppend(const char* format, ...)
{
    if (raViewUsed < 0 || raViewUsed >= int(sizeof(raView))) {
        return false;
    }
    va_list args;
    va_start(args, format);
    int written = std::vsnprintf(raView + raViewUsed, sizeof(raView) - raViewUsed, format, args);
    va_end(args);
    if (written < 0 || written >= int(sizeof(raView)) - raViewUsed) {
        raViewUsed = -1;
        return false;
    }
    raViewUsed += written;
    return true;
}

static void raCharacter(char value)
{
    if (raViewUsed < 0 || raViewUsed + 1 >= int(sizeof(raView))) {
        raViewUsed = -1;
        return;
    }
    raView[raViewUsed++] = value;
    raView[raViewUsed] = 0;
}

static void raReceiveEvent(const EventCallbackStruct& event)
{
    if (event.EventType == CALLBACK_EVENT_SPECIAL_WEAPON_TARGETTING && event.GlyphXPlayerID >= 1 && event.GlyphXPlayerID <= 8) { raTargetModes[int(event.GlyphXPlayerID) - 1] = event.SpecialWeaponTargetting.ID; }
    if (event.EventType == CALLBACK_EVENT_SOUND_EFFECT || event.EventType == CALLBACK_EVENT_SPEECH) {
        uint32_t sequence = ++raAudioNext;
        auto& output = raAudioEvents[(sequence - 1) % 256];
        output = {};
        output.sequence = sequence;
        output.frame = Frame;
        output.kind = event.EventType == CALLBACK_EVENT_SPEECH ? 1 : 0;
        output.player = int(event.GlyphXPlayerID);
        output.x = output.kind == 1 ? -1 : event.SoundEffect.PixelX;
        output.y = output.kind == 1 ? -1 : event.SoundEffect.PixelY;
        output.priority = output.kind == 1 ? 20 : event.SoundEffect.SoundEffectPriority;
        const char* name = output.kind == 1 ? event.Speech.SpeechName : event.SoundEffect.SoundEffectName;
        std::snprintf(output.name, sizeof(output.name), "%.16s%s", name, std::memchr(name, '.', 16) == nullptr ? ".AUD" : "");
    }
    if (event.EventType == CALLBACK_EVENT_DEBUG_PRINT && event.DebugPrint.PrintString != nullptr) {
        std::snprintf(raMessage, sizeof(raMessage), "%s", event.DebugPrint.PrintString);
    }
}

extern "C" int raWorldInitialize()
{
    CNC_Init("", raReceiveEvent);
    raWorldInitDifficulty();
    return 1;
}

extern "C" int raWorldConfigurePlayer(int seat, int faction, int team)
{
 if (seat < 0 || seat > 7 || faction < 0 || faction > 1 || team < 0 || team > 7) { return 0; }
 raConfiguredFactions[seat] = faction;
 raConfiguredTeams[seat] = team;
 return 1;
}

extern "C" int raWorldConfigureMap(int index)
{
 if (index < 0 || index >= 8) { return 0; }
 raConfiguredMap = index;
 return 1;
}

extern "C" int raWorldStart(int players, uint32_t seed)
{
    if (players < 2 || players > MAX_PLAYERS) {
        return 0;
    }
    raAudioNext = 0;
    for (int seat = 0; seat < 8; ++seat) { raTargetModes[seat] = SPC_NONE; }
    std::memset(raAudioEvents, 0, sizeof(raAudioEvents));
    raWorldSetClock(seed);
    CNCMultiplayerOptionsStruct options = {};
    options.MPlayerCount = players;
    options.MPlayerBases = 1;
    options.MPlayerCredits = 10000;
    options.MPlayerTiberium = 1;
    options.MPlayerUnitCount = 0;
    options.EnableSuperweapons = true;
    CNCPlayerInfoStruct participants[MAX_PLAYERS] = {};
    for (int seat = 0; seat < players; ++seat) {
        auto& participant = participants[seat];
        std::snprintf(participant.Name, sizeof(participant.Name), "Player %d", seat + 1);
        participant.House = raConfiguredFactions[seat] == 0 ? HOUSE_ENGLAND : HOUSE_USSR;
        participant.ColorIndex = seat;
        participant.GlyphxPlayerID = seat + 1;
        participant.Team = raConfiguredTeams[seat];
        participant.StartLocationIndex = seat;
        participant.IsAI = false;
    }
    if (!CNC_Set_Multiplayer_Data(0, options, players, participants, MAX_PLAYERS)) {
        return 0;
    }
    if (!CNC_Start_Custom_Instance("/game/", "/game/", raMapNames[raConfiguredMap], 10, true)) {
        return 0;
    }
    ScenarioInit = 0;
    raWorldResetPlayerContext();
    return 1;
}

extern "C" int raWorldAdvance()
{
    raWorldSetClock(uint32_t(Frame) * 1000u / uint32_t(TICKS_PER_SECOND));
    if (!CNC_Advance_Instance(1)) { return 0; }
    for (int index = Factories.Count() - 1; index >= 0; --index) {
        auto* factory = Factories.Ptr(index);
        auto* object = factory->Get_Object();
        if (object != nullptr && object->IsInLimbo && object->House.Is_Valid() && object->Techno_Type_Class()->Who_Can_Build_Me(true, false, object->House->Class->House) == nullptr) {
            factory->Abandon();
        }
    }
    return 1;
}

extern "C" const char* raWorldOverview()
{
    int used = std::snprintf(raOverview, sizeof(raOverview), "{\"frame\":%d,\"entities\":%d,\"players\":[", Frame, Units.Count() + Buildings.Count() + Infantry.Count() + Aircraft.Count() + Vessels.Count());
    for (int seat = 0; seat < Session.Players.Count(); ++seat) {
        HousesType id = Session.Players[seat]->Player.ID;
        HouseClass* house = HouseClass::As_Pointer(id);
        if (house == nullptr) {
            return "{}";
        }
        used += std::snprintf(raOverview + used, sizeof(raOverview) - used, "%s{\"house\":%d,\"credits\":%d,\"defeated\":%s,\"units\":%u,\"buildings\":%u}", seat ? "," : "", int(id), house->Available_Money(), house->IsDefeated ? "true" : "false", house->CurUnits, house->CurBuildings);
    }
    std::snprintf(raOverview + used, sizeof(raOverview) - used, "],\"logic\":%d,\"scenarioInit\":%d,\"queue\":%d,\"gameSpeed\":%d,\"normalGround\":%d}", Logic.Count(), int(ScenarioInit), OutList.Count, int(Rule.GameSpeedBias * 1000), int(Rule.Diff[DIFF_NORMAL].GroundspeedBias * 1000));
    return raOverview;
}

extern "C" const char* raWorldLastMessage()
{
    return raMessage;
}

template<class Heap> static void raCaptureControls(Heap& heap, DllObjectTypeEnum type)
{
    auto* objects = reinterpret_cast<CNCObjectListStruct*>(raLayerBuffer);
    for (int index = 0; index < heap.Count(); ++index) {
        auto* object = heap.Ptr(index);
        if (!object->IsActive || object->IsInLimbo || object->Strength <= 0) {
            continue;
        }
        auto& output = objects->Objects[objects->Count++];
        output = {};
        output.CNCInternalObjectPointer = object;
        output.ID = heap.ID(object);
        output.Type = type;
        output.Owner = char(object->Owner());
        output.Strength = object->Strength;
        output.MaxStrength = object->Class_Of().MaxStrength;
        output.IsSelectedMask = object->IsSelectedMask;
        output.IsSelectable = object->Class_Of().IsSelectable;
        output.VisibleFlags = CNCObjectStruct::VISIBLE_FLAGS_ALL;
        COORDINATE center = object->Center_Coord();
        output.CenterCoordX = Coord_X(center);
        output.CenterCoordY = Coord_Y(center);
        output.CellX = Cell_X(Coord_Cell(center));
        output.CellY = Cell_Y(Coord_Cell(center));
        output.PositionX = Lepton_To_Pixel(Coord_X(center)) - Lepton_To_Pixel(Coord_X(Map.TacticalCoord));
        output.PositionY = Lepton_To_Pixel(Coord_Y(center)) - Lepton_To_Pixel(Coord_Y(Map.TacticalCoord));
        std::strncpy(output.TypeName, object->Class_Of().IniName, sizeof(output.TypeName));
        std::strncpy(output.AssetName, object->Class_Of().Graphic_Name(), sizeof(output.AssetName));
    }
}

static void raCellObject(int& emitted, const char* name, const void* image, int id, int type, int owner, int x, int y, int frame, bool centered)
{
    if (image == nullptr) {
        return;
    }
    int frames = Get_Build_Frame_Count(image);
    if (frame < 0 || frame >= frames) {
        return;
    }
    int width = Get_Build_Frame_Width(image);
    int height = Get_Build_Frame_Height(image);
    int positionX = x * 24 + (centered ? 12 : 0);
    int positionY = y * 24 + (centered ? 12 : 0);
    raAppend("%s{\"id\":%d,\"type\":%d,\"name\":\"%.16s\",\"asset\":\"%.16s\",\"owner\":%d,\"color\":%d,\"x\":%d,\"y\":%d,\"centerX\":%d,\"centerY\":%d,\"cellX\":%d,\"cellY\":%d,\"width\":%d,\"height\":%d,\"frame\":%d,\"flags\":%d,\"strength\":0,\"maxStrength\":0,\"sort\":%d,\"selected\":false,\"selectable\":false,\"deployable\":false,\"sub\":0}", emitted++ ? "," : "", id, type, name, name, owner, owner >= 12 && owner <= 19 ? owner - 12 : 0, positionX, positionY, x * 24 + 12, y * 24 + 12, x, y, width, height, frame, centered ? SHAPE_CENTER : 0, -100000 + y * 128 + x);
}

static const char* raPrepareView(int seat, bool render)
{
    if (seat < 0 || seat >= Session.Players.Count()) {
        return nullptr;
    }
    unsigned long long player = uint64_t(seat + 1);
    if (!CNC_Get_Game_State(GAME_STATE_SHROUD, player, raShroudBuffer, sizeof(raShroudBuffer)) || !CNC_Get_Game_State(GAME_STATE_SIDEBAR, player, raSidebarBuffer, sizeof(raSidebarBuffer))) {
        return nullptr;
    }
    if (render) {
        CNC_Get_Game_State(GAME_STATE_LAYERS, player, raLayerBuffer, sizeof(raLayerBuffer));
    } else {
        reinterpret_cast<CNCObjectListStruct*>(raLayerBuffer)->Count = 0;
        raCaptureControls(Units, UNIT);
        raCaptureControls(Infantry, INFANTRY);
        raCaptureControls(Buildings, BUILDING);
        raCaptureControls(Aircraft, AIRCRAFT);
        raCaptureControls(Vessels, VESSEL);
    }
    auto* shroud = reinterpret_cast<CNCShroudStruct*>(raShroudBuffer);
    auto* sidebar = reinterpret_cast<CNCSidebarStruct*>(raSidebarBuffer);
    auto* objects = reinterpret_cast<CNCObjectListStruct*>(raLayerBuffer);
    int mapX = Map.MapCellX > 0 ? Map.MapCellX - 1 : 0;
    int mapY = Map.MapCellY > 0 ? Map.MapCellY - 1 : 0;
    int width = Map.MapCellWidth + (Map.MapCellX > 0 ? 1 : 0);
    int height = Map.MapCellHeight + (Map.MapCellY > 0 ? 1 : 0);
    if (width < 128) {
        ++width;
    }
    if (height < 128) {
        ++height;
    }
    HousesType house = Session.Players[seat]->Player.ID;
    HouseClass* viewer = HouseClass::As_Pointer(house);
    raViewUsed = 0;
    raAppend("{\"frame\":%d,\"faction\":%d,\"chronoTarget\":%s,\"credits\":%d,\"power\":%d,\"demand\":%d,\"allies\":%u,\"map\":{\"x\":%d,\"y\":%d,\"width\":%d,\"height\":%d},\"starts\":[", Frame, viewer->ActLike == HOUSE_USSR ? 1 : 0, raTargetModes[seat] == SPC_CHRONO2 && Target_Legal(viewer->UnitToTeleport) ? "true" : "false", sidebar->Credits + sidebar->Tiberium, sidebar->PowerProduced, sidebar->PowerDrained, unsigned(viewer->Get_Allies()), mapX, mapY, width, height);
    int emittedStarts = 0;
    for (int index = 0; index < MAX_PLAYERS; ++index) {
        CELL start = Scen.Waypoint[index];
        if (start < 0) { continue; }
        raAppend("%s[%d,%d]", emittedStarts++ ? "," : "", Cell_X(start) * 24 + 12, Cell_Y(start) * 24 + 12);
    }
    raAppend("],\"fog\":\"");
    for (int index = 0; index < shroud->Count; ++index) {
        auto& entry = shroud->Entries[index];
        raCharacter(entry.IsVisible ? '2' : entry.IsMapped ? '1' : '0');
    }
    raAppend("\",\"objects\":[");
    int emitted = 0;
    for (int index = 0; index < objects->Count; ++index) {
        auto& object = objects->Objects[index];
        int cell = (int(object.CellY) - mapY) * width + int(object.CellX) - mapX;
        bool owned = object.Owner == int(house);
        if (!owned && (cell < 0 || cell >= shroud->Count || !shroud->Entries[cell].IsVisible || !(object.VisibleFlags & (1u << unsigned(house))))) {
            continue;
        }
        auto* original = static_cast<ObjectClass*>(object.CNCInternalObjectPointer);
        if (!owned && original != nullptr && original->Is_Techno() && static_cast<TechnoClass*>(original)->Is_Cloaked(viewer, true)) {
            continue;
        }
        int positionX = object.PositionX + Lepton_To_Pixel(Coord_X(Map.TacticalCoord));
        int positionY = object.PositionY + Lepton_To_Pixel(Coord_Y(Map.TacticalCoord));
        raAppend("%s{\"id\":%d,\"type\":%d,\"name\":\"%.16s\",\"asset\":\"%.16s\",\"owner\":%d,\"color\":%d,\"x\":%d,\"y\":%d,\"centerX\":%d,\"centerY\":%d,\"cellX\":%d,\"cellY\":%d,\"width\":%d,\"height\":%d,\"frame\":%u,\"flags\":%d,\"strength\":%d,\"maxStrength\":%d,\"sort\":%d,\"selected\":%s,\"selectable\":%s,\"deployable\":%s,\"sub\":%d}", emitted++ ? "," : "", object.ID, int(object.Type), object.TypeName, object.AssetName, int(object.Owner), int(object.RemapColor), positionX, positionY, int(object.CenterCoordX) * 24 / 256, int(object.CenterCoordY) * 24 / 256, int(object.CellX), int(object.CellY), object.Width, object.Height, unsigned(object.ShapeIndex), object.DrawFlags, object.Strength, object.MaxStrength, object.SortOrder, (object.IsSelectedMask & (1u << unsigned(house))) ? "true" : "false", object.IsSelectable ? "true" : "false", object.IsDeployable ? "true" : "false", int(object.SubObject));
    }
    if (render) {
        for (int index = 0; index < shroud->Count; ++index) {
            if (!shroud->Entries[index].IsVisible) {
                continue;
            }
            int x = mapX + index % width;
            int y = mapY + index / width;
            CELL id = XY_Cell(x, y);
            const CellClass& cell = Map[id];
            if (cell.Smudge != SMUDGE_NONE) {
                const auto& shape = SmudgeTypeClass::As_Reference(cell.Smudge);
                raCellObject(emitted, shape.IniName, shape.Get_Image_Data(), int(id), 9, int(cell.Owner), x, y, int(cell.SmudgeData), false);
            }
            if (cell.Overlay != OVERLAY_NONE) {
                const auto& shape = OverlayTypeClass::As_Reference(cell.Overlay);
                raCellObject(emitted, shape.IniName, shape.Get_Image_Data(), int(id), 8, int(cell.Owner), x, y, int(cell.OverlayData), true);
            }
        }
    }
    raAppend("],\"buildables\":[");
    int count = sidebar->EntryCount[0] + sidebar->EntryCount[1];
    for (int index = 0; index < count; ++index) {
        auto& item = sidebar->Entries[index];
        raAppend("%s{\"name\":\"%.16s\",\"buildableType\":%d,\"id\":%d,\"type\":%d,\"cost\":%d,\"power\":%d,\"progress\":%d,\"completed\":%s,\"constructing\":%s,\"hold\":%s,\"busy\":%s,\"cells\":[", index ? "," : "", item.AssetName, item.BuildableType, item.BuildableID, int(item.Type), item.Cost, item.PowerProvided, int(item.Progress * 1000), item.Completed ? "true" : "false", item.Constructing ? "true" : "false", item.ConstructionOnHold ? "true" : "false", item.Busy ? "true" : "false");
        for (int cell = 0; cell < item.PlacementListLength && cell < MAX_OCCUPY_CELLS; ++cell) {
            raAppend("%s%d", cell ? "," : "", int(item.PlacementList[cell]));
        }
        raAppend("]}");
    }
    raAppend("],\"placement\":\"");
    if (CNC_Get_Game_State(GAME_STATE_PLACEMENT, player, raPlacementBuffer, sizeof(raPlacementBuffer))) {
        auto* placement = reinterpret_cast<CNCPlacementInfoStruct*>(raPlacementBuffer);
        for (int index = 0; index < placement->Count; ++index) {
            auto& cell = placement->CellInfo[index];
            int x = mapX + index % width;
            int y = mapY + index / width;
            bool clear = cell.GenerallyClear && Map.In_Radar(XY_Cell(x, y));
            raCharacter(cell.PassesProximityCheck ? (clear ? '2' : '3') : (clear ? '1' : '0'));
        }
    }
    raAppend("\"}");
    return raViewUsed < 0 ? nullptr : raView;
}

extern "C" const char* raWorldView(int seat)
{
    return raPrepareView(seat, true);
}

extern "C" const char* raWorldControlView(int seat)
{
    return raPrepareView(seat, false);
}

extern "C" int raWorldAction(int seat, int action, int type, int id, int x, int y, int x2, int y2)
{
    if (seat < 0 || seat >= Session.Players.Count()) {
        return 0;
    }
    uint64_t player = uint64_t(seat + 1);
    if (action == 0 || action == 13) {
        if (action == 0) { CNC_Clear_Object_Selection(player); }
        return CNC_Select_Object(player, type, id) ? 1 : 0;
    }
    if (action == 1 || action == 15 || action == 16 || action == 17) {
        CNC_Get_Game_State(GAME_STATE_SIDEBAR, player, raSidebarBuffer, sizeof(raSidebarBuffer));
        raWorldAdjustView();
        int pixelX = 0;
        int pixelY = 0;
        Map.Coord_To_Pixel(XYP_Coord(x, y), pixelX, pixelY);
        if (action == 17) {
            raTargetModes[seat] = SPC_NONE;
            Keyboard->MouseQX = pixelX + Map.TacPixelX;
            Keyboard->MouseQY = pixelY + Map.TacPixelY;
            CNC_Handle_SuperWeapon_Request(SUPERWEAPON_REQUEST_PLACE_SUPER_WEAPON, player, type, id, pixelX + Map.TacPixelX, pixelY + Map.TacPixelY);
        } else {
            unsigned char flags = action == 15 ? INPUT_SPECIAL_KEY_CTRL : action == 16 ? INPUT_SPECIAL_KEY_ALT : 0;
            CNC_Handle_Input(INPUT_REQUEST_SPECIAL_KEYS, flags, player, 0, 0, 0, 0);
            CNC_Handle_Input(INPUT_REQUEST_COMMAND_AT_POSITION, flags, player, pixelX + Map.TacPixelX, pixelY + Map.TacPixelY, 0, 0);
            CNC_Handle_Input(INPUT_REQUEST_SPECIAL_KEYS, 0, player, 0, 0, 0, 0);
        }
        return 1;
    }
    if (action >= 2 && action <= 6) {
        const SidebarRequestEnum requests[] = {SIDEBAR_REQUEST_START_CONSTRUCTION, SIDEBAR_REQUEST_HOLD_CONSTRUCTION, SIDEBAR_REQUEST_CANCEL_CONSTRUCTION, SIDEBAR_REQUEST_START_PLACEMENT, SIDEBAR_REQUEST_PLACE};
        if (action == 6) {
            x -= Map.MapCellX > 0 ? Map.MapCellX - 1 : 0;
            y -= Map.MapCellY > 0 ? Map.MapCellY - 1 : 0;
        }
        CNC_Handle_Sidebar_Request(requests[action - 2], player, type, id, short(x), short(y));
        return 1;
    }
    if (action == 7) {
        CNC_Handle_Unit_Request(INPUT_UNIT_STOP, player);
        return 1;
    }
    if (action == 8) {
        CNC_Handle_Input(INPUT_REQUEST_MOUSE_AREA, 0, player, x, y, x2, y2);
        return 1;
    }
    if (action == 14) {
        raTargetModes[seat] = SPC_NONE;
        CNC_Handle_Sidebar_Request(SIDEBAR_CANCEL_PLACE, player, 0, 0, 0, 0);
        return 1;
    }
    if (action == 9 || action == 10) {
        CNC_Handle_Structure_Request(action == 9 ? INPUT_STRUCTURE_SELL : INPUT_STRUCTURE_REPAIR, player, id);
        return 1;
    }
    if (action == 11 || action == 12) {
        CNC_Handle_Unit_Request(action == 11 ? INPUT_UNIT_GUARD_MODE : INPUT_UNIT_SCATTER, player);
        return 1;
    }
    return 0;
}

extern "C" const char* raWorldMap()
{
    if (!CNC_Get_Game_State(GAME_STATE_STATIC_MAP, 1, reinterpret_cast<unsigned char*>(&raMapData), sizeof(raMapData))) {
        return nullptr;
    }
    raViewUsed = 0;
    raAppend("{\"x\":%d,\"y\":%d,\"width\":%d,\"height\":%d,\"theater\":%d,\"cells\":[", raMapData.MapCellX, raMapData.MapCellY, raMapData.MapCellWidth, raMapData.MapCellHeight, int(raMapData.Theater));
    int count = raMapData.MapCellWidth * raMapData.MapCellHeight;
    if (count < 1 || count > MAX_EXPORT_CELLS) {
        return nullptr;
    }
    for (int index = 0; index < count; ++index) {
        auto& cell = raMapData.StaticCells[index];
        raAppend("%s[\"%.32s\",%d]", index ? "," : "", cell.TemplateTypeName, cell.IconNumber);
    }
    raAppend("]}");
    return raViewUsed < 0 ? nullptr : raView;
}

extern "C" const char* raWorldDebugUnits()
{
    raViewUsed = 0;
    raAppend("[");
    for (int index = 0; index < Units.Count(); ++index) {
        auto* unit = Units.Ptr(index);
        raAppend("%s{\"id\":%d,\"owner\":%d,\"name\":\"%.16s\",\"active\":%s,\"limbo\":%s,\"strength\":%d,\"mission\":%d,\"queued\":%d,\"x\":%d,\"y\":%d,\"nav\":%u,\"target\":%u,\"tethered\":%s,\"ammo\":%d}", index ? "," : "", Units.ID(unit), int(unit->Owner()), unit->Class_Of().IniName, unit->IsActive ? "true" : "false", unit->IsInLimbo ? "true" : "false", unit->Strength, int(unit->Mission), int(unit->MissionQueue), Lepton_To_Pixel(Coord_X(unit->Coord)), Lepton_To_Pixel(Coord_Y(unit->Coord)), unsigned(unit->NavCom), unsigned(unit->TarCom), unit->IsTethered ? "true" : "false", unit->Ammo);
    }
    raAppend("]");
    return raViewUsed < 0 ? nullptr : raView;
}

extern "C" const char* raWorldAudio(int seat, uint32_t after)
{
    if (seat < 0 || seat >= Session.Players.Count() || !CNC_Get_Game_State(GAME_STATE_SHROUD, uint64_t(seat + 1), raShroudBuffer, sizeof(raShroudBuffer))) {
        return nullptr;
    }
    auto* shroud = reinterpret_cast<CNCShroudStruct*>(raShroudBuffer);
    int mapX = Map.MapCellX > 0 ? Map.MapCellX - 1 : 0;
    int mapY = Map.MapCellY > 0 ? Map.MapCellY - 1 : 0;
    int width = Map.MapCellWidth + (Map.MapCellX > 0 ? 1 : 0);
    if (width < 128) { ++width; }
    raViewUsed = 0;
    raAppend("{\"cursor\":%u,\"events\":[", unsigned(raAudioNext));
    uint32_t first = raAudioNext > 256 ? raAudioNext - 255 : 1;
    if (after >= first && after < raAudioNext) { first = after + 1; }
    int emitted = 0;
    if (after < raAudioNext) {
        for (uint32_t index = first; index <= raAudioNext; ++index) {
            const auto& event = raAudioEvents[(index - 1) % 256];
            if (event.x < 0 || event.y < 0) {
                if (event.player != 0 && event.player != seat + 1) { continue; }
            } else {
                int cell = (event.y / 24 - mapY) * width + event.x / 24 - mapX;
                if (cell < 0 || cell >= shroud->Count || !shroud->Entries[cell].IsVisible) { continue; }
            }
            raAppend("%s{\"sequence\":%u,\"frame\":%d,\"kind\":%d,\"player\":%d,\"name\":\"%.23s\",\"x\":%d,\"y\":%d,\"priority\":%d}", emitted++ ? "," : "", unsigned(event.sequence), event.frame, event.kind, event.player, event.name, event.x, event.y, event.priority);
        }
    }
    raAppend("]}");
    return raViewUsed < 0 ? nullptr : raView;
}
