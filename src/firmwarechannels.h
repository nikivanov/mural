#ifndef FirmwareChannels_h
#define FirmwareChannels_h
#include <string>
#include <vector>

// Reads channels.ini, which the release workflow keeps on GitHub. Doesn't use Arduino, so it can be
// compiled and tested on a computer.
namespace FirmwareChannels {
    // What a channel offers
    struct Release {
        std::string id;        // The section name
        std::string name;
        std::string version;
        // The commit holding the binaries, or their branch if there's none. GitHub caches branches
        // for a few minutes, so right after a release a branch could return the previous firmware.
        std::string ref;
        std::string sha256;    // Empty if there's no firmware for this board
    };

    enum Order {Unknown, Older, Same, Newer};

    // Leaves out sections without a usable release, and ignores keys it doesn't know
    std::vector<Release> parse(const std::string &ini, const std::string &board);

    // How available compares to installed, in semver order: 2.4.0-exp.2 < 2.4.0-exp.10 < 2.4.0.
    // Unknown if they differ and either isn't a version, like the "dev" of local builds.
    Order compare(const std::string &available, const std::string &installed);
}
#endif
