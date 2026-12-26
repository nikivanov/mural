#ifndef RunStore_h
#define RunStore_h
#include <Arduino.h>
#include "ArduinoJson.h"

// The multicolor run in progress, if any: a drawing made of several layers, each drawn as its own
// job with its own marker. Saved on the SD card so the remaining layers can still be lined up with
// the drawn ones after a restart. There is at most one run.
//
// SD layout, under /run:
//   source        the image the user chose, as uploaded
//   meta.json     the UI's description of the run (area, placement, renderer settings); opaque here
//   progress.json {layers: [ids in drawing order], done: [ids], current: id being drawn or ""}
//
// Everything the state reports is cached in RAM, so polling the state never touches the SD card
// while Mural draws. A run only counts once one of its layers has started drawing: until then it
// isn't reported, and it's discarded on the next boot.
namespace RunStore {
    constexpr const char *SOURCE_PATH = "/run/source";
    constexpr size_t MAX_META_LENGTH = 4096;
    constexpr size_t MAX_LAYERS = 16;
    constexpr size_t MAX_LAYER_ID_LENGTH = 16;

    // Loads the saved run into RAM. Call once at boot, after the SD card is mounted.
    void load();

    // Deletes any saved run and makes room for a new source image of totalBytes.
    // False if the SD card doesn't have the space.
    bool prepareSource(size_t totalBytes);

    // Saves a run for the uploaded source. layersCsv lists the layer ids in drawing order.
    // On failure, error says why.
    bool start(const String &metaJson, const String &layersCsv, String &error);

    // The run has a layer with this id
    bool hasLayer(const String &id);
    // Records that the layer is being drawn. Call before the drawing starts.
    bool layerStarted(const String &id);
    // Undoes layerStarted when the drawing couldn't start after all
    void layerNotStarted(const String &id);
    // Records that the layer was drawn to the end. Deletes the run once every layer is drawn.
    void layerDone(const String &id);

    // The user chose to carry on with a run saved before the last restart. False if there's none.
    bool resume();
    // Deletes the run, if any
    void abandon();

    // Adds "run" to the state if a run has started. Reads RAM only.
    void writeStateJson(JsonObject &root);
}
#endif
