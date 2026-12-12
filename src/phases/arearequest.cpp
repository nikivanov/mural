#include "arearequest.h"
#include "drawingareastore.h"

namespace {
    double doubleParam(AsyncWebServerRequest *request, const char *name, double fallback) {
        if (!request->hasParam(name, true)) {
            return fallback;
        }
        const String value = request->getParam(name, true)->value();
        return value.length() > 0 ? value.toDouble() : fallback;
    }

    String stringParam(AsyncWebServerRequest *request, const char *name) {
        return request->hasParam(name, true) ? request->getParam(name, true)->value() : "";
    }
}

bool parseAreaRequest(AsyncWebServerRequest *request, AreaRequest &out) {
    if (!request->hasParam("topDistance", true) || !request->hasParam("width", true)) {
        request->send(400, "text/plain", "topDistance and width are required");
        return false;
    }
    out.distance = request->getParam("topDistance", true)->value().toInt();
    out.area = DrawingArea(
        doubleParam(request, "x", 0),
        doubleParam(request, "y", 0),
        doubleParam(request, "width", 0),
        doubleParam(request, "maxHeight", -1));
    out.name = stringParam(request, "name");
    out.previousName = stringParam(request, "previousName");
    if (out.name.length() > DrawingAreaStore::MAX_NAME_LENGTH) {
        request->send(400, "text/plain", "Name is too long");
        return false;
    }
    String error;
    if (!Movement::validateDrawingArea(out.distance, out.area, error)) {
        request->send(400, "text/plain", error);
        return false;
    }
    return true;
}

void handleSaveDrawingArea(AsyncWebServerRequest *request) {
    AreaRequest req;
    if (!parseAreaRequest(request, req)) {
        return;
    }
    if (req.name.length() == 0) {
        request->send(400, "text/plain", "A name is required to save a drawing area");
        return;
    }
    if (!DrawingAreaStore::save(req.name, req.distance, req.area, req.previousName)) {
        request->send(500, "text/plain", "Failed to save the drawing area to the SD card");
        return;
    }
    request->send(200, "application/json", DrawingAreaStore::listJson());
}

bool applyAreaRequest(AsyncWebServerRequest *request, Movement *movement, const AreaRequest &req) {
    String error;
    if (!movement->setDrawingArea(req.distance, req.area, error)) {
        request->send(400, "text/plain", error);
        return false;
    }

    if (req.name.length() > 0 && !DrawingAreaStore::save(req.name, req.distance, movement->getDrawingArea(), req.previousName)) {
        request->send(500, "text/plain", "Failed to save the drawing area to the SD card");
        return false;
    }
    return true;
}
