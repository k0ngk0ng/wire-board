#include "function.h"
#include "common/keyframe.h"
#include <cstring>
#include <vector>

static char raFilename[64];
static std::vector<unsigned char> raFileBytes;
static std::vector<unsigned char> raFrameBytes;
static uint32_t raFrameInfo[3];
static unsigned char raRemapBytes[2048];

extern "C" char* raWorldFileName()
{
    return raFilename;
}

extern "C" int raWorldReadFile()
{
    raFileBytes.clear();
    CCFileClass file(raFilename);
    if (!file.Is_Available()) {
        return 0;
    }
    int length = file.Size();
    if (length < 1 || length > 10485760 || !file.Open(READ)) {
        return 0;
    }
    raFileBytes.resize(length);
    if (file.Read(raFileBytes.data(), length) != length) {
        file.Close();
        raFileBytes.clear();
        return 0;
    }
    file.Close();
    return length;
}

extern "C" const unsigned char* raWorldFileData()
{
    return raFileBytes.data();
}

static uint16_t raReadShort(int offset)
{
    uint16_t value;
    std::memcpy(&value, raFileBytes.data() + offset, sizeof(value));
    return le16toh(value);
}

static uint32_t raReadLong(int offset)
{
    uint32_t value;
    std::memcpy(&value, raFileBytes.data() + offset, sizeof(value));
    return le32toh(value);
}

extern "C" const uint32_t* raWorldDecodeAsset(int frame)
{
    if (frame < 0 || raFileBytes.size() < 14) {
        return nullptr;
    }
    bool tile = raFileBytes.size() >= 40 && raReadShort(0) == 24 && raReadShort(2) == 24;
    int width = tile ? 24 : Get_Build_Frame_Width(raFileBytes.data());
    int height = tile ? 24 : Get_Build_Frame_Height(raFileBytes.data());
    int count = tile ? raReadShort(4) : Get_Build_Frame_Count(raFileBytes.data());
    if (width < 1 || width > 512 || height < 1 || height > 512 || frame >= count || count > 4096) {
        return nullptr;
    }
    raFrameBytes.assign(width * height + 4096, 0);
    if (tile) {
        uint32_t map = raReadLong(36);
        uint32_t icons = raReadLong(16);
        if (map + uint32_t(frame) >= raFileBytes.size()) {
            return nullptr;
        }
        unsigned int index = raFileBytes[map + frame];
        if (index < unsigned(count)) {
            uint32_t offset = icons + index * uint32_t(width * height);
            if (offset + uint32_t(width * height) > raFileBytes.size()) {
                return nullptr;
            }
            std::memcpy(raFrameBytes.data(), raFileBytes.data() + offset, width * height);
        }
    } else {
        unsigned int previous = UseBigShapeBuffer;
        UseBigShapeBuffer = false;
        uintptr_t pixels = Build_Frame(raFileBytes.data(), static_cast<unsigned short>(frame), raFrameBytes.data());
        UseBigShapeBuffer = previous;
        if (pixels == 0) {
            return nullptr;
        }
    }
    raFrameInfo[0] = uint32_t(width);
    raFrameInfo[1] = uint32_t(height);
    raFrameInfo[2] = uint32_t(count);
    return raFrameInfo;
}

extern "C" const unsigned char* raWorldAssetPixels()
{
    return raFrameBytes.data();
}

extern "C" const unsigned char* raWorldPalette()
{
    return static_cast<const unsigned char*>(GamePalette.Get_Data());
}

extern "C" const unsigned char* raWorldRemaps()
{
    for (int color = 0; color < 8; ++color) {
        std::memcpy(raRemapBytes + color * 256, ColorRemaps[color].RemapTable, 256);
    }
    return raRemapBytes;
}
