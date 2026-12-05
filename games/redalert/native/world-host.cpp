#include "common/paths.h"
#include "common/wwkeyboard.h"
#include <cerrno>
#include <cstring>
#include <sys/stat.h>

static uint32_t raMilliseconds;

extern "C" uint32_t raWorldClock()
{
    return raMilliseconds;
}

extern "C" void raWorldSetClock(uint32_t milliseconds)
{
    raMilliseconds = milliseconds;
}

const char* PathsClass::Program_Path()
{
    return "/game";
}

const char* PathsClass::Data_Path()
{
    return "/game";
}

const char* PathsClass::User_Path()
{
    return "/game";
}

std::string PathsClass::Argv_Path(const char* argument)
{
    return "/game";
}

bool PathsClass::Create_Directory(const char* path)
{
    return mkdir(path, 0777) == 0 || errno == EEXIST;
}

bool PathsClass::Is_Absolute(const char* path)
{
    return path != nullptr && path[0] == '/';
}

std::string PathsClass::Concatenate_Paths(const char* first, const char* second)
{
    if (first == nullptr || first[0] == 0) {
        return second == nullptr ? "" : second;
    }
    if (second == nullptr || second[0] == 0) {
        return first;
    }
    std::string result(first);
    if (result.back() != '/') {
        result += '/';
    }
    result += second;
    return result;
}

std::string PathsClass::Get_Filename(const char* path)
{
    if (path == nullptr) {
        return "";
    }
    const char* filename = std::strrchr(path, '/');
    return filename == nullptr ? path : filename + 1;
}

class WorldKeyboard : public WWKeyboardClass
{
public:
    KeyASCIIType To_ASCII(unsigned short key) override
    {
        unsigned short value = key & 255;
        if (value >= 'A' && value <= 'Z') {
            return KeyASCIIType(value);
        }
        if (value >= '0' && value <= '9') {
            return KeyASCIIType(value);
        }
        return KA_NONE;
    }

    void Fill_Buffer_From_System() override
    {
    }
};

WWKeyboardClass* CreateWWKeyboardClass()
{
    return new WorldKeyboard();
}
