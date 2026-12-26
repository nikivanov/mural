#include "firmwarechannels.h"
#include <cctype>
#include <cstring>
#include <map>

using namespace FirmwareChannels;

namespace {
    // Bound what a broken file can make Mural keep in RAM
    constexpr size_t MAX_CHANNELS = 8;
    constexpr size_t MAX_VALUE_LENGTH = 100;
    constexpr size_t SHA256_HEX_LENGTH = 64;

    std::string trim(const std::string &text) {
        const char *spaces = " \t\r\n";
        const size_t start = text.find_first_not_of(spaces);
        if (start == std::string::npos) {
            return "";
        }
        return text.substr(start, text.find_last_not_of(spaces) - start + 1);
    }

    bool consistsOf(const std::string &text, const char *punctuation) {
        for (char c : text) {
            if (!isalnum((unsigned char)c) && (c == '\0' || strchr(punctuation, c) == nullptr)) {
                return false;
            }
        }
        return !text.empty();
    }

    // Goes into the download URL, so it mustn't lead to another place on the server
    bool isRef(const std::string &text) {
        return consistsOf(text, "-_./") && text.find("..") == std::string::npos;
    }

    bool isSha256(const std::string &text) {
        return text.length() == SHA256_HEX_LENGTH && text.find_first_not_of("0123456789abcdefABCDEF") == std::string::npos;
    }

    using Section = std::map<std::string, std::string>;

    void addRelease(std::vector<Release> &releases, const std::string &id, const Section &section, const std::string &board) {
        auto get = [&](const std::string &key) {
            const auto it = section.find(key);
            return it == section.end() ? std::string() : it->second;
        };
        Release release;
        release.id = id;
        release.name = get("name").empty() ? id : get("name");
        release.version = get("version");
        release.ref = get("commit").empty() ? get("branch") : get("commit");
        release.sha256 = get(board + ".sha256");
        if (!isSha256(release.sha256)) {
            release.sha256 = "";
        }
        if (consistsOf(id, "-_") && consistsOf(release.version, "-.+") && isRef(release.ref) && releases.size() < MAX_CHANNELS) {
            releases.push_back(release);
        }
    }

    std::vector<std::string> split(const std::string &text, char separator) {
        std::vector<std::string> parts;
        size_t start = 0;
        for (;;) {
            const size_t end = text.find(separator, start);
            parts.push_back(text.substr(start, end - start));
            if (end == std::string::npos) {
                return parts;
            }
            start = end + 1;
        }
    }

    bool isNumber(const std::string &text) {
        return !text.empty() && text.find_first_not_of("0123456789") == std::string::npos;
    }

    int sign(int value) {
        return (value > 0) - (value < 0);
    }

    // Of any length, so there's no overflow
    int compareNumbers(const std::string &a, const std::string &b) {
        const std::string left = a.substr(std::min(a.find_first_not_of('0'), a.length()));
        const std::string right = b.substr(std::min(b.find_first_not_of('0'), b.length()));
        if (left.length() != right.length()) {
            return left.length() < right.length() ? -1 : 1;
        }
        return sign(left.compare(right));
    }

    struct Version {
        std::vector<std::string> numbers;
        std::vector<std::string> prerelease;
    };

    bool parseVersion(const std::string &text, Version &version) {
        // What follows a "+" doesn't count for the order
        const std::string core = text.substr(0, text.find('+'));
        const size_t dash = core.find('-');
        version.numbers = split(core.substr(0, dash), '.');
        if (version.numbers.size() != 3) {
            return false;
        }
        for (const auto &number : version.numbers) {
            if (!isNumber(number)) {
                return false;
            }
        }
        if (dash != std::string::npos) {
            version.prerelease = split(core.substr(dash + 1), '.');
            for (const auto &part : version.prerelease) {
                if (part.empty()) {
                    return false;
                }
            }
        }
        return true;
    }

    int compareVersions(const Version &a, const Version &b) {
        for (size_t i = 0; i < 3; i++) {
            if (const int order = compareNumbers(a.numbers[i], b.numbers[i])) {
                return order;
            }
        }
        // A pre-release comes before the release
        if (a.prerelease.empty() || b.prerelease.empty()) {
            return (int)a.prerelease.empty() - (int)b.prerelease.empty();
        }
        for (size_t i = 0; i < std::min(a.prerelease.size(), b.prerelease.size()); i++) {
            const std::string &left = a.prerelease[i];
            const std::string &right = b.prerelease[i];
            const bool leftNumber = isNumber(left);
            const bool rightNumber = isNumber(right);
            const int order = leftNumber && rightNumber ? compareNumbers(left, right)
                            : leftNumber != rightNumber ? (leftNumber ? -1 : 1)
                            : sign(left.compare(right));
            if (order != 0) {
                return order;
            }
        }
        return sign((int)a.prerelease.size() - (int)b.prerelease.size());
    }
}

std::vector<Release> FirmwareChannels::parse(const std::string &ini, const std::string &board) {
    std::vector<Release> releases;
    std::string id;
    Section section;
    bool inSection = false;
    for (const auto &rawLine : split(ini, '\n')) {
        const std::string line = trim(rawLine);
        if (line.empty() || line[0] == ';' || line[0] == '#') {
            continue;
        }
        if (line[0] == '[' && line.back() == ']') {
            if (inSection) {
                addRelease(releases, id, section, board);
            }
            id = trim(line.substr(1, line.length() - 2));
            section.clear();
            inSection = true;
            continue;
        }
        const size_t equals = line.find('=');
        if (inSection && equals != std::string::npos) {
            const std::string value = trim(line.substr(equals + 1));
            if (value.length() <= MAX_VALUE_LENGTH) {
                section[trim(line.substr(0, equals))] = value;
            }
        }
    }
    if (inSection) {
        addRelease(releases, id, section, board);
    }
    return releases;
}

Order FirmwareChannels::compare(const std::string &available, const std::string &installed) {
    if (available == installed) {
        return Same;
    }
    Version left, right;
    if (!parseVersion(available, left) || !parseVersion(installed, right)) {
        return Unknown;
    }
    const int order = compareVersions(left, right);
    return order > 0 ? Newer : order < 0 ? Older : Same;
}
