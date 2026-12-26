#ifndef AreaRequest_h
#define AreaRequest_h
#include <ESPAsyncWebServer.h>
#include "movement.h"

struct AreaRequest {
    int distance;
    DrawingArea area;
    String name;
    String previousName;   // the area's name before it was edited, for renames
};

// Reads the area from the form params. Responds with 400 and returns false if they're invalid.
bool parseAreaRequest(AsyncWebServerRequest *request, AreaRequest &out);

// Saves the area to the SD card without using it. Responds with the updated list of areas.
void handleSaveDrawingArea(AsyncWebServerRequest *request);

// Applies the area to movement and saves it to the SD card if it's named. Responds with an
// error and returns false if that fails; on success the caller sends the response.
bool applyAreaRequest(AsyncWebServerRequest *request, Movement *movement, const AreaRequest &req);
#endif
