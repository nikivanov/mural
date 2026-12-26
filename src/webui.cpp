#include "webui.h"

namespace {
    const WebUiAsset *findAsset(const String &url) {
        const char *path = url == "/" ? "/index.html" : url.c_str();
        for (size_t i = 0; i < WEB_UI_ASSET_COUNT; i++) {
            if (strcmp(WEB_UI_ASSETS[i].url, path) == 0) {
                return &WEB_UI_ASSETS[i];
            }
        }
        return nullptr;
    }
}

bool WebUiHandler::canHandle(AsyncWebServerRequest *request) const {
    return request->isHTTP() && request->method() == HTTP_GET && findAsset(request->url()) != nullptr;
}

void WebUiHandler::handleRequest(AsyncWebServerRequest *request) {
    const WebUiAsset *asset = findAsset(request->url());
    if (asset == nullptr) {
        request->send(404);
        return;
    }

    // The browser checks back on every load, but only downloads what a firmware update changed
    AsyncWebServerResponse *response;
    if (request->header("If-None-Match") == asset->etag) {
        response = request->beginResponse(304);
    } else {
        response = request->beginResponse(200, asset->contentType, asset->data, asset->size);
        response->addHeader("Content-Encoding", "gzip");
    }
    response->addHeader("ETag", asset->etag);
    response->addHeader("Cache-Control", "no-cache");
    request->send(response);
}
