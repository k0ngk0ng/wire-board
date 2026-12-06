#include "lcw.h"
#include <cstdint>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <vector>

static unsigned word(const unsigned char* data)
{
    return unsigned(data[0]) | unsigned(data[1]) << 8;
}

static unsigned number(const unsigned char* data)
{
    return word(data) | word(data + 2) << 16;
}

int main(int argc, char** argv)
{
    if (argc != 2) return 1;
    std::ifstream file(argv[1], std::ios::binary);
    std::vector<unsigned char> bytes((std::istreambuf_iterator<char>(file)), {});
    unsigned count = word(bytes.data());
    for (unsigned frame = 0; frame < count; ++frame) {
        const unsigned char* shape = bytes.data() + 2 + number(bytes.data() + 2 + frame * 4);
        unsigned flags = word(shape), width = word(shape + 3), height = shape[5], size = word(shape + 8);
        std::vector<unsigned char> decoded(size);
        const unsigned char* palette = shape + 10;
        const unsigned char* input = shape + 10 + ((flags & 1) ? 16 : 0);
        if (!(flags & 2)) {
            LCW_Uncompress(input, decoded.data(), size);
            input = decoded.data();
        }
        std::vector<unsigned char> pixels(width * height);
        unsigned at = 0;
        while (at < pixels.size()) {
            unsigned value = *input++;
            if (value == 0) at += *input++;
            else pixels[at++] = (flags & 1) ? palette[value] : value;
        }
        unsigned char dimensions[] = {static_cast<unsigned char>(width), static_cast<unsigned char>(width >> 8), static_cast<unsigned char>(height), static_cast<unsigned char>(height >> 8)};
        std::cout.write(reinterpret_cast<char*>(dimensions), 4);
        std::cout.write(reinterpret_cast<char*>(pixels.data()), pixels.size());
    }
}
