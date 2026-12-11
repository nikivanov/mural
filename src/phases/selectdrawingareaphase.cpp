#include "selectdrawingareaphase.h"
#include "commandhandlingphase.h"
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

    struct AreaRequest {
        int distance;
        DrawingArea area;
        String name;
        String previousName;   // the area's name before it was edited, for renames
    };

    // Reads the area from the form params. Responds with 400 and returns false if they're invalid.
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
}

SelectDrawingAreaPhase::SelectDrawingAreaPhase(PhaseManager* manager, Movement* movement, Pen* pen) : CommandHandlingPhase(movement) {
    this->manager = manager;
    this->movement = movement;
    this->pen = pen;
}

void SelectDrawingAreaPhase::setDrawingArea(AsyncWebServerRequest *request) {
    AreaRequest req;
    if (!parseAreaRequest(request, req)) {
        return;
    }

    String error;
    if (!movement->setDrawingArea(req.distance, req.area, error)) {
        request->send(400, "text/plain", error);
        return;
    }

    if (req.name.length() > 0 && !DrawingAreaStore::save(req.name, req.distance, movement->getDrawingArea(), req.previousName)) {
        request->send(500, "text/plain", "Failed to save the drawing area to the SD card");
        return;
    }

    manager->setPhase(PhaseManager::SvgSelect);
    manager->respondWithState(request);
}

// Saves the area to the SD card without using it. Responds with the updated list of areas.
void SelectDrawingAreaPhase::saveDrawingArea(AsyncWebServerRequest *request) {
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

void SelectDrawingAreaPhase::setPulleyDiameter(AsyncWebServerRequest *request) {
    const AsyncWebParameter* p = request->getParam(0);
    double diameter = p->value().toDouble();
    Serial.println("Setting pulley diameter to " + String(diameter));
    movement->setPulleyDiameter(diameter);
    request->send(200, "text/plain", "OK");
}

void SelectDrawingAreaPhase::setServo(AsyncWebServerRequest *request) {
    const AsyncWebParameter* p = request->getParam(0);
    int angle = p->value().toInt();
    pen->setRawValue(angle);
    request->send(200, "text/plain", "OK"); 
}

void SelectDrawingAreaPhase::estepsCalibration(AsyncWebServerRequest* request) {
    const AsyncWebParameter* p = request->getParam(0);
    int distanceMm = p->value().toInt();
    Serial.println("Extending " + String(distanceMm) + "mm");
    movement->extendBelts(distanceMm);
    request->send(200, "text/plain", "OK");
}

const char* SelectDrawingAreaPhase::getName() {
    return "SelectDrawingArea";
}