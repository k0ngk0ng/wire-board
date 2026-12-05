#include "common/fixed.h"
#include "redalert/defines.h"
#include "common/random.h"

static RandomClass raRandom;

extern "C" int raAbiVersion()
{
    return 1;
}

extern "C" int raMaxPlayers()
{
    return MAX_PLAYERS;
}

extern "C" int raTicksPerSecond()
{
    return TICKS_PER_SECOND;
}

extern "C" int raHouseForSeat(int seat)
{
    if (seat < 0 || seat >= MAX_PLAYERS) {
        return int(HOUSE_NONE);
    }
    return int(HOUSE_MULTI1) + seat;
}

extern "C" void raReset(unsigned int seed)
{
    raRandom.Seed = seed;
}

extern "C" unsigned int raSeed()
{
    return raRandom.Seed;
}

extern "C" int raNextRandom()
{
    return raRandom();
}

extern "C" int raRandomRange(int minValue, int maxValue)
{
    if (minValue < 0 || maxValue < 0 || minValue > 32767 || maxValue > 32767) {
        return -1;
    }
    return raRandom(minValue, maxValue);
}
