#include "selectdrawingareaphase.h"
#include "commandhandlingphase.h"
#include "arearequest.h"

SelectDrawingAreaPhase::SelectDrawingAreaPhase(PhaseManager* manager, Movement* movement, Pen* pen) : CommandHandlingPhase(movement) {
    this->manager = manager;
    this->movement = movement;
    this->pen = pen;
}

void SelectDrawingAreaPhase::setDrawingArea(AsyncWebServerRequest *request) {
    AreaRequest req;
    if (!parseAreaRequest(request, req) || !applyAreaRequest(request, movement, req)) {
        return;
    }

    manager->setPhase(PhaseManager::Workspace);
    manager->respondWithState(request);
}

void SelectDrawingAreaPhase::saveDrawingArea(AsyncWebServerRequest *request) {
    handleSaveDrawingArea(request);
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