#include "chunkedupload.h"
#include <SD.h>

namespace {
    size_t sizeParam(AsyncWebServerRequest *request, const char *name, size_t fallback) {
        return request->hasParam(name)
            ? strtoul(request->getParam(name)->value().c_str(), nullptr, 10)
            : fallback;
    }

    // As stored on the card. Writes are buffered, so a failed write only shows once the file is
    // closed: the file comes out short.
    size_t storedSize(const char *path) {
        File f = SD.open(path, FILE_READ);
        if (!f) {
            return 0;
        }
        const size_t size = f.size();
        f.close();
        return size;
    }

    void fail(AsyncWebServerRequest *request, int code, const char *message) {
        if (request->_tempFile) {
            request->_tempFile.close();
        }
        request->send(code, "text/plain", message);
    }
}

void ChunkedUpload::handle(AsyncWebServerRequest *request, const char *path, size_t index, uint8_t *data, size_t len, bool final,
                           StartHook onStart, CompleteHook onComplete) {
    const size_t offset = sizeParam(request, "offset", 0);
    if (!index) {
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
            // Seeking past the end succeeds and leaves a gap of whatever the card held before, so a
            // chunk may only overwrite or extend what's there
            if (!request->_tempFile || request->_tempFile.size() < offset || !request->_tempFile.seek(offset)) {
                Serial.printf("Chunk at %d doesn't follow the %d bytes stored, ask client to restart upload\n", offset,
                              request->_tempFile ? request->_tempFile.size() : 0);
                // Don't let the chunk land at the wrong place
                fail(request, 409, "Upload out of order, restart upload");
                return;
            }
        }
    }

    if (len && request->_tempFile && request->_tempFile.write(data, len) != len) {
        Serial.printf("Failed to write %d bytes at %d to %s\n", len, offset + index, path);
        fail(request, 500, "Failed to write to the SD card");
        return;
    }

    if (final && request->_tempFile) {
        request->_tempFile.close();
        // The client retries a chunk that failed, so check it all reached the card
        const size_t end = offset + index + len;
        const size_t stored = storedSize(path);
        if (stored < end) {
            Serial.printf("%s holds %d bytes after writing up to %d\n", path, stored, end);
            request->send(500, "text/plain", "Failed to write to the SD card");
            return;
        }
        const bool lastChunk = request->hasParam("final") && request->getParam("final")->value() == "true";
        if (lastChunk) {
            const size_t totalBytes = sizeParam(request, "totalBytes", stored);
            if (stored != totalBytes) {
                Serial.printf("%s holds %d bytes, expected %d\n", path, stored, totalBytes);
                request->send(500, "text/plain", "The upload is incomplete, restart upload");
                return;
            }
            if (onComplete) {
                onComplete();
            }
        }
    }
}

bool ChunkedUpload::rejected(AsyncWebServerRequest *request) {
    return request->getResponse() != nullptr;
}
