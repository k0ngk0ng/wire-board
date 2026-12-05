#include "common/keyframe.h"
#include "common/memflag.h"
#include <stdint.h>
#include <stddef.h>

extern unsigned char __heap_base;

static uint32_t raCursor;
static unsigned char raPixels[266240];
static uint32_t raWidth;
static uint32_t raHeight;
static uint32_t raFrames;

extern "C" void* memcpy(void* destination, const void* source, size_t length)
{
    auto* output = static_cast<unsigned char*>(destination);
    const auto* input = static_cast<const unsigned char*>(source);
    for (size_t index = 0; index < length; ++index) {
        output[index] = input[index];
    }
    return destination;
}

extern "C" void* memset(void* destination, int value, size_t length)
{
    auto* output = static_cast<unsigned char*>(destination);
    for (size_t index = 0; index < length; ++index) {
        output[index] = static_cast<unsigned char>(value);
    }
    return destination;
}

extern "C" void* memmove(void* destination, const void* source, size_t length)
{
    auto* output = static_cast<unsigned char*>(destination);
    const auto* input = static_cast<const unsigned char*>(source);
    if (output > input) {
        for (size_t index = length; index > 0; --index) {
            output[index - 1] = input[index - 1];
        }
    } else {
        memcpy(destination, source, length);
    }
    return destination;
}

extern "C" void raImageReset()
{
    raCursor = uint32_t(uintptr_t(&__heap_base));
    raWidth = 0;
    raHeight = 0;
    raFrames = 0;
}

extern "C" uint32_t raImageAlloc(uint32_t length)
{
    if (length == 0 || length > 16777216) {
        return 0;
    }
    if (raCursor == 0) {
        raImageReset();
    }
    uint32_t start = (raCursor + 7u) & ~7u;
    uint32_t end = start + length;
    uint32_t available = uint32_t(__builtin_wasm_memory_size(0)) * 65536u;
    if (end > 67108864u) {
        return 0;
    }
    if (end > available && __builtin_wasm_memory_grow(0, (end - available + 65535u) / 65536u) == size_t(-1)) {
        return 0;
    }
    raCursor = end;
    return start;
}

void* Alloc(size_t length, MemoryFlagType flags)
{
    void* result = reinterpret_cast<void*>(uintptr_t(raImageAlloc(uint32_t(length))));
    if (result != nullptr && (flags & MEM_CLEAR)) {
        memset(result, 0, length);
    }
    return result;
}

void* operator new[](size_t length)
{
    void* result = reinterpret_cast<void*>(uintptr_t(raImageAlloc(length == 0 ? 1 : uint32_t(length))));
    if (result == nullptr) {
        __builtin_trap();
    }
    return result;
}

void Mem_Copy(void const* source, void* destination, unsigned int length)
{
    memmove(destination, source, length);
}

static uint16_t raShort(const unsigned char* data)
{
    return uint16_t(data[0]) | uint16_t(uint16_t(data[1]) << 8);
}

static uint32_t raLong(const unsigned char* data)
{
    return uint32_t(data[0]) | (uint32_t(data[1]) << 8) | (uint32_t(data[2]) << 16) | (uint32_t(data[3]) << 24);
}

extern "C" uint32_t raImageDecode(uint32_t pointer, uint32_t length, int frame)
{
    raWidth = 0;
    raHeight = 0;
    raFrames = 0;
    if (pointer == 0 || length < 14 || length > 16777216 || frame < 0 || frame > 4095 || uint64_t(pointer) + length > uint64_t(__builtin_wasm_memory_size(0)) * 65536u) {
        return 0;
    }
    const auto* data = reinterpret_cast<const unsigned char*>(uintptr_t(pointer));
    bool tile = length >= 40 && raShort(data) == 24 && raShort(data + 2) == 24;
    uint32_t width = tile ? 24 : Get_Build_Frame_Width(data);
    uint32_t height = tile ? 24 : Get_Build_Frame_Height(data);
    uint32_t count = tile ? raShort(data + 4) : Get_Build_Frame_Count(data);
    if (width < 1 || width > 512 || height < 1 || height > 512 || uint32_t(frame) >= count || count > 4096) {
        return 0;
    }
    memset(raPixels, 0, sizeof(raPixels));
    if (tile) {
        uint32_t map = raLong(data + 36);
        uint32_t icons = raLong(data + 16);
        if (map + uint32_t(frame) >= length) {
            return 0;
        }
        uint32_t index = data[map + frame];
        if (index < count) {
            uint32_t offset = icons + index * width * height;
            if (uint64_t(offset) + width * height > length) {
                return 0;
            }
            memcpy(raPixels, data + offset, width * height);
        }
    } else {
        UseBigShapeBuffer = false;
        if (Build_Frame(data, static_cast<unsigned short>(frame), raPixels) == 0) {
            return 0;
        }
    }
    raWidth = width;
    raHeight = height;
    raFrames = count;
    return uint32_t(uintptr_t(raPixels));
}

extern "C" uint32_t raImageWidth() { return raWidth; }
extern "C" uint32_t raImageHeight() { return raHeight; }
extern "C" uint32_t raImageFrames() { return raFrames; }
