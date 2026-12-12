#include "runstore.h"
#include <SD.h>
#include <mutex>
#include <vector>

namespace {
    constexpr const char *RUN_DIR = "/run";
    constexpr const char *META_PATH = "/run/meta.json";
    constexpr const char *PROGRESS_PATH = "/run/progress.json";
    constexpr const char *PROGRESS_TEMP_PATH = "/run/progress.tmp";
    // Room left on the card after the source, so the commands for a layer still fit
    constexpr size_t SOURCE_SPARE_BYTES = 64 * 1024;

    // getState reads the cache on core 0 while a finished drawing updates it on core 1
    std::mutex cacheMutex;

    bool exists = false;
    // Set when the run was saved or resumed since boot; a run loaded at boot waits for the user
    bool resumed = false;
    String meta;
    std::vector<String> layers;
    std::vector<String> done;
    String current;

    bool contains(const std::vector<String> &list, const String &id) {
        for (auto &item : list) {
            if (item == id) {
                return true;
            }
        }
        return false;
    }

    bool started() {
        return !done.empty() || current.length() > 0;
    }

    void clearCache() {
        exists = false;
        resumed = false;
        meta = "";
        layers.clear();
        done.clear();
        current = "";
    }

    void deleteFiles() {
        SD.remove(RunStore::SOURCE_PATH);
        SD.remove(META_PATH);
        SD.remove(PROGRESS_PATH);
        SD.remove(PROGRESS_TEMP_PATH);
        SD.rmdir(RUN_DIR);
    }

    String readFile(const char *path) {
        File f = SD.open(path, FILE_READ);
        if (!f) {
            return "";
        }
        String contents = f.readString();
        f.close();
        return contents;
    }

    bool writeFile(const char *path, const String &contents) {
        File f = SD.open(path, FILE_WRITE);
        if (!f) {
            Serial.printf("Failed to open %s for writing\n", path);
            return false;
        }
        const size_t written = f.print(contents);
        f.close();
        return written == contents.length();
    }

    // Through a temp file, so a power loss mid-write can't lose the progress
    bool writeProgress() {
        DynamicJsonBuffer buffer;
        JsonObject &root = buffer.createObject();
        JsonArray &layersJson = root.createNestedArray("layers");
        for (auto &id : layers) {
            layersJson.add(id);
        }
        JsonArray &doneJson = root.createNestedArray("done");
        for (auto &id : done) {
            doneJson.add(id);
        }
        root["current"] = current;
        String out;
        root.printTo(out);

        SD.remove(PROGRESS_TEMP_PATH);
        if (!writeFile(PROGRESS_TEMP_PATH, out)) {
            return false;
        }
        SD.remove(PROGRESS_PATH);
        return SD.rename(PROGRESS_TEMP_PATH, PROGRESS_PATH);
    }

    bool validLayerId(const String &id) {
        if (id.length() == 0 || id.length() > RunStore::MAX_LAYER_ID_LENGTH) {
            return false;
        }
        for (size_t i = 0; i < id.length(); i++) {
            const char c = id.charAt(i);
            if (!isalnum(c) && c != '-' && c != '_') {
                return false;
            }
        }
        return true;
    }

    void readIds(JsonArray &json, std::vector<String> &out) {
        for (auto value : json) {
            const char *id = value.as<const char *>();
            if (id && validLayerId(id)) {
                out.push_back(id);
            }
        }
    }
}

void RunStore::load() {
    std::lock_guard<std::mutex> lock(cacheMutex);
    clearCache();
    if (!SD.exists(PROGRESS_PATH)) {
        // Nothing saved, or a run whose source upload never finished
        deleteFiles();
        return;
    }

    const String progressText = readFile(PROGRESS_PATH);
    const String metaText = readFile(META_PATH);
    DynamicJsonBuffer buffer;
    JsonObject &progress = buffer.parseObject(progressText);
    JsonObject &metaJson = buffer.parseObject(metaText);
    if (!progress.success() || !metaJson.success() || !SD.exists(SOURCE_PATH)) {
        Serial.println("Saved multicolor run is incomplete or corrupt, deleting it");
        deleteFiles();
        return;
    }

    readIds(progress["layers"].as<JsonArray>(), layers);
    readIds(progress["done"].as<JsonArray>(), done);
    const char *currentId = progress["current"].as<const char *>();
    current = currentId && contains(layers, currentId) ? currentId : "";
    meta = metaText;

    if (layers.empty() || !started()) {
        // Uploaded, but no layer was ever drawn: there's nothing on the wall to line up with
        Serial.println("Saved multicolor run never started, deleting it");
        clearCache();
        deleteFiles();
        return;
    }

    exists = true;
    Serial.printf("Loaded multicolor run: %d of %d layers drawn%s\n", done.size(), layers.size(),
                  current.length() ? ", one interrupted" : "");
}

bool RunStore::prepareSource(size_t totalBytes) {
    abandon();
    SD.mkdir(RUN_DIR);
    const size_t freeBytes = SD.totalBytes() - SD.usedBytes();
    if (freeBytes < totalBytes + SOURCE_SPARE_BYTES) {
        Serial.printf("Not enough space for the run's image: %d bytes, %d free\n", totalBytes, freeBytes);
        return false;
    }
    return true;
}

bool RunStore::start(const String &metaJson, const String &layersCsv, String &error) {
    if (metaJson.length() == 0 || metaJson.length() > MAX_META_LENGTH) {
        error = "The run description is missing or too long";
        return false;
    }
    {
        // It goes into the state verbatim, so it has to be valid JSON
        DynamicJsonBuffer buffer;
        if (!buffer.parseObject(metaJson).success()) {
            error = "The run description is not a JSON object";
            return false;
        }
    }

    std::vector<String> ids;
    int from = 0;
    while (from <= (int)layersCsv.length()) {
        int comma = layersCsv.indexOf(',', from);
        if (comma < 0) {
            comma = layersCsv.length();
        }
        const String id = layersCsv.substring(from, comma);
        if (!validLayerId(id) || contains(ids, id)) {
            error = "Invalid layer id: " + id;
            return false;
        }
        ids.push_back(id);
        from = comma + 1;
    }
    if (ids.empty() || ids.size() > MAX_LAYERS) {
        error = "A run needs between 1 and " + String(MAX_LAYERS) + " layers";
        return false;
    }

    std::lock_guard<std::mutex> lock(cacheMutex);
    if (!SD.exists(SOURCE_PATH)) {
        error = "Upload the image first";
        return false;
    }
    clearCache();
    meta = metaJson;
    layers = ids;
    SD.remove(PROGRESS_PATH);
    if (!writeFile(META_PATH, meta) || !writeProgress()) {
        clearCache();
        error = "Failed to save the run to the SD card";
        return false;
    }
    exists = true;
    resumed = true;
    Serial.printf("Started multicolor run with %d layers\n", layers.size());
    return true;
}

bool RunStore::hasLayer(const String &id) {
    std::lock_guard<std::mutex> lock(cacheMutex);
    return exists && contains(layers, id);
}

bool RunStore::layerStarted(const String &id) {
    std::lock_guard<std::mutex> lock(cacheMutex);
    if (!exists || !contains(layers, id)) {
        return false;
    }
    current = id;
    resumed = true;
    return writeProgress();
}

void RunStore::layerNotStarted(const String &id) {
    std::lock_guard<std::mutex> lock(cacheMutex);
    if (!exists || current != id) {
        return;
    }
    current = "";
    writeProgress();
}

void RunStore::layerDone(const String &id) {
    std::lock_guard<std::mutex> lock(cacheMutex);
    if (!exists || !contains(layers, id)) {
        return;
    }
    if (!contains(done, id)) {
        done.push_back(id);
    }
    if (current == id) {
        current = "";
    }
    for (auto &layer : layers) {
        if (!contains(done, layer)) {
            writeProgress();
            Serial.printf("Layer %s drawn, %d of %d done\n", id.c_str(), done.size(), layers.size());
            return;
        }
    }
    Serial.println("Every layer is drawn, deleting the multicolor run");
    clearCache();
    deleteFiles();
}

bool RunStore::resume() {
    std::lock_guard<std::mutex> lock(cacheMutex);
    if (!exists || !started()) {
        return false;
    }
    resumed = true;
    return true;
}

void RunStore::abandon() {
    std::lock_guard<std::mutex> lock(cacheMutex);
    if (exists) {
        Serial.println("Abandoning the multicolor run");
    }
    clearCache();
    deleteFiles();
}

void RunStore::writeStateJson(JsonObject &root) {
    std::lock_guard<std::mutex> lock(cacheMutex);
    if (!exists || !started()) {
        return;
    }
    JsonObject &run = root.createNestedObject("run");
    // Copied into the JSON buffer, so it outlives the lock
    run["meta"] = RawJson(meta);
    JsonArray &layersJson = run.createNestedArray("layers");
    for (auto &id : layers) {
        layersJson.add(id);
    }
    JsonArray &doneJson = run.createNestedArray("done");
    for (auto &id : done) {
        doneJson.add(id);
    }
    if (current.length()) {
        run["current"] = current;
    } else {
        run["current"] = (const char *)nullptr;
    }
    run["resumed"] = resumed;
}
