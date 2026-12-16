#include "drawingareastore.h"
#include <SD.h>
#include "ArduinoJson.h"

namespace {
    constexpr const char* AREAS_FILE = "/drawing_areas.json";
    constexpr const char* AREAS_TEMP_FILE = "/drawing_areas.tmp";

    String readFile() {
        File f = SD.open(AREAS_FILE, FILE_READ);
        if (!f) {
            return "[]";
        }
        String contents = f.readString();
        f.close();
        return contents;
    }

    // Parses the stored areas. Falls back to an empty array if the file is missing or corrupt.
    JsonArray &parseAreas(DynamicJsonBuffer &buffer, const String &contents) {
        JsonArray &areas = buffer.parseArray(contents);
        if (!areas.success()) {
            Serial.println("Drawing areas file is missing or corrupt, starting empty");
            return buffer.createArray();
        }
        return areas;
    }

    // Writes to a temp file first so a power loss mid-write can't corrupt the stored areas.
    bool writeAreas(JsonArray &areas) {
        SD.remove(AREAS_TEMP_FILE);
        File f = SD.open(AREAS_TEMP_FILE, FILE_WRITE);
        if (!f) {
            Serial.println("Failed to open drawing areas file for writing");
            return false;
        }
        areas.printTo(f);
        f.close();
        SD.remove(AREAS_FILE);
        return SD.rename(AREAS_TEMP_FILE, AREAS_FILE);
    }

    void removeByName(JsonArray &areas, const String &name) {
        for (int i = areas.size() - 1; i >= 0; i--) {
            if (name == areas[i]["name"].as<const char*>()) {
                areas.remove(i);
            }
        }
    }
}

String DrawingAreaStore::listJson() {
    DynamicJsonBuffer buffer;
    String contents = readFile();
    JsonArray &areas = parseAreas(buffer, contents);
    String out;
    areas.printTo(out);
    return out;
}

bool DrawingAreaStore::save(const String &name, int topDistance, const DrawingArea &area, const String &previousName) {
    if (name.length() == 0 || name.length() > MAX_NAME_LENGTH) {
        return false;
    }
    DynamicJsonBuffer buffer;
    String contents = readFile();
    JsonArray &areas = parseAreas(buffer, contents);
    removeByName(areas, name);
    if (previousName.length() > 0) {
        removeByName(areas, previousName);
    }

    JsonObject &entry = areas.createNestedObject();
    entry["name"] = name;
    entry["topDistance"] = topDistance;
    entry["x"] = area.x;
    entry["y"] = area.y;
    entry["width"] = area.width;
    entry["maxHeight"] = area.hasMaxHeight() ? area.maxHeight : -1;
    return writeAreas(areas);
}

bool DrawingAreaStore::remove(const String &name) {
    DynamicJsonBuffer buffer;
    String contents = readFile();
    JsonArray &areas = parseAreas(buffer, contents);
    removeByName(areas, name);
    return writeAreas(areas);
}
