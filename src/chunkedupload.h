#ifndef ChunkedUpload_h
#define ChunkedUpload_h
#include <Arduino.h>
#include <ESPAsyncWebServer.h>
#include <functional>

// Writes a file uploaded as a series of requests, each carrying one chunk. Each request names
// its chunk's byte offset in the whole file (?offset=), the file's size (?totalBytes=) and whether
// it's the last chunk (?final=true), so a retried chunk is applied idempotently.
namespace ChunkedUpload {
    // Called once, for the chunk at offset 0, before the file is created. Return false to reject
    // the upload; it must then send the error response itself.
    using StartHook = std::function<bool(AsyncWebServerRequest *request, size_t totalBytes)>;
    // Called once the last chunk has been written and the file closed.
    using CompleteHook = std::function<void()>;

    // Feed it every body callback of an upload request.
    void handle(AsyncWebServerRequest *request, const char *path, size_t index, uint8_t *data, size_t len, bool final,
                StartHook onStart, CompleteHook onComplete);

    // True if the upload callbacks already sent an error, so the request handler mustn't
    // replace it with a success response.
    bool rejected(AsyncWebServerRequest *request);
}
#endif
