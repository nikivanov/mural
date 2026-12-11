#ifndef DrawingAreaStore_h
#define DrawingAreaStore_h
#include <Arduino.h>
#include "movement.h"

// Named drawing areas persisted on the SD card as a JSON array of
// {name, topDistance, x, y, width, maxHeight} objects (maxHeight -1 = unlimited).
namespace DrawingAreaStore {
    constexpr size_t MAX_NAME_LENGTH = 32;

    // The stored areas as a JSON array; "[]" if there are none or the file is unreadable.
    String listJson();
    // Adds the area, replacing any stored area with the same name. A non-empty previousName
    // that differs from name is removed too, so an edited area can be renamed.
    bool save(const String &name, int topDistance, const DrawingArea &area, const String &previousName = "");
    bool remove(const String &name);
}
#endif
