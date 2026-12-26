#ifndef WebUi_h
#define WebUi_h

#include <ESPAsyncWebServer.h>

// The web UI is part of the firmware image, so the two can never be of different versions.
// build.py builds it and generates the asset table (webuiassets.cpp).
struct WebUiAsset {
    const char *url;
    const char *contentType;
    const char *etag;      // Includes the quotes
    const uint8_t *data;   // Gzipped, in flash
    size_t size;
};

extern const WebUiAsset WEB_UI_ASSETS[];
extern const size_t WEB_UI_ASSET_COUNT;

class WebUiHandler : public AsyncWebHandler {
public:
    bool canHandle(AsyncWebServerRequest *request) const override;
    void handleRequest(AsyncWebServerRequest *request) override;
};

#endif
