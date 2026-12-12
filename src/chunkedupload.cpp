#include "chunkedupload.h"
#include <SD.h>

namespace {
    size_t sizeParam(AsyncWebServerRequest *request, const char *name, size_t fallback) {
        return request->hasParam(name)
            ? strtoul(request->getParam(name)->value().c_str(), nullptr, 10)
            : fallback;
    }
}

void ChunkedUpload::handle(AsyncWebServerRequest *request, const char *path, size_t index, uint8_t *data, size_t len, bool final,
                           StartHook onStart, CompleteHook onComplete) {
    if (!index) {
        const size_t offset = sizeParam(request, "offset", 0);
        if (offset == 0) {
            const size_t totalBytes = sizeParam(request, "totalBytes", request->contentLength());
            if (onStart && !onStart(request, totalBytes)) {
                return;
            }
            request->_tempFile = SD.open(path, "w");
            if (!request->_tempFile) {
                Serial.printf("Failed to create %s\n", path);
                request->send(500, "text/plain", "Failed to write to the SD card");
                return;
            }
        } else {
            request->_tempFile = SD.open(path, "r+");
            if (!request->_tempFile || !request->_tempFile.seek(offset)) {
                Serial.println("Failed to seek to chunk offset, ask client to restart upload");
                // Don't let the chunk land at the wrong place
                if (request->_tempFile) {
                    request->_tempFile.close();
                }
                request->send(409, "text/plain", "Upload out of order, restart upload");
                return;
            }
        }
    }

    if (len && request->_tempFile) {
        request->_tempFile.write(data, len);
    }

    if (final && request->_tempFile) {
        request->_tempFile.close();
        const bool lastChunk = request->hasParam("final") && request->getParam("final")->value() == "true";
        if (lastChunk && onComplete) {
            onComplete();
        }
    }
}

bool ChunkedUpload::rejected(AsyncWebServerRequest *request) {
    return request->getResponse() != nullptr;
}
