#include "common/fixed.h"
#include "redalert/defines.h"
#include "common/random.h"
#include <cstdio>
#include <cstdint>

int main()
{
    std::printf("{\"maxPlayers\":%d,\"ticksPerSecond\":%d,\"houses\":[", MAX_PLAYERS, TICKS_PER_SECOND);
    for (int seat = 0; seat < MAX_PLAYERS; ++seat) {
        std::printf("%s%d", seat ? "," : "", int(HOUSE_MULTI1) + seat);
    }
    std::printf("],\"cases\":[");
    const uint32_t seeds[] = {0u, 1u, 95u, 1996u, 0xffffffffu};
    for (int index = 0; index < 5; ++index) {
        RandomClass randomState(seeds[index]);
        std::printf("%s{\"seed\":%u,\"values\":[", index ? "," : "", seeds[index]);
        for (int step = 0; step < 256; ++step) {
            std::printf("%s%d", step ? "," : "", randomState());
        }
        std::printf("],\"ranges\":[");
        const int ranges[][2] = {{0, 32767}, {0, 2}, {7, 7}, {9, 2}, {0, 7}};
        for (int range = 0; range < 5; ++range) {
            std::printf("%s{\"min\":%d,\"max\":%d,\"values\":[", range ? "," : "", ranges[range][0], ranges[range][1]);
            for (int step = 0; step < 64; ++step) {
                std::printf("%s%d", step ? "," : "", randomState(ranges[range][0], ranges[range][1]));
            }
            std::printf("]}");
        }
        std::printf("],\"finalSeed\":%u}", randomState.Seed);
    }
    std::printf("]}\n");
    return 0;
}
