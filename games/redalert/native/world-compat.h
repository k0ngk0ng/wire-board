#ifndef REDALERT_WORLD_COMPAT_H
#define REDALERT_WORLD_COMPAT_H

#include <cstdint>
#include <cstdio>

#define COMMON_SOCKETS_H
#define UNREFERENCED_PARAMETER(value) ((void)(value))

extern "C" uint32_t raWorldClock();

#define GetTickCount raWorldClock
#define timeGetTime raWorldClock

inline char* itoa(int value, char* buffer, int radix)
{
    if (radix < 2 || radix > 36) {
        buffer[0] = 0;
        return buffer;
    }
    char digits[35];
    int count = 0;
    uint32_t magnitude = value < 0 ? 0u - uint32_t(value) : uint32_t(value);
    do {
        uint32_t digit = magnitude % uint32_t(radix);
        digits[count++] = char(digit < 10 ? '0' + digit : 'a' + digit - 10);
        magnitude /= uint32_t(radix);
    } while (magnitude != 0);
    int position = 0;
    if (value < 0 && radix == 10) {
        buffer[position++] = '-';
    }
    while (count > 0) {
        buffer[position++] = digits[--count];
    }
    buffer[position] = 0;
    return buffer;
}

#endif
