#ifndef FirmwareUpdate_h
#define FirmwareUpdate_h
#include <Arduino.h>
#include "ArduinoJson.h"
#include "display.h"

// Set by build.py from the MURAL_VERSION environment variable; "dev" for local builds
extern const char *const FIRMWARE_VERSION;

// Looks for new firmware on GitHub in the background, and installs it when the user asks. The image
// is downloaded straight into the app slot that isn't running; Mural only boots from that slot if
// the image has the hash that channels.ini gives for it.
namespace FirmwareUpdate {
    // Loads the saved channel. Call once at boot.
    void begin();

    // Keeps the running firmware. Until this is called, a restart after an update goes back to the
    // previous firmware, so call it once Mural can be reached and updated again.
    void confirmRunningFirmware();

    // The channel the user gets updates from: the name of a section in channels.ini
    bool setChannel(const String &channel);

    // Looks for new firmware in a task of its own; the status tells what it found. Does nothing if
    // it's already looking, or installing. Safe to call from a web request.
    void startCheck();

    // Starts installing the channel's firmware, which has to be the version the user was shown. Safe
    // to call from a web request: the work happens in loop(). On failure, error says why.
    bool requestInstall(const String &version, String &error);
    bool isInstalling();

    // Runs a requested install to the end, then restarts Mural. Also looks for new firmware every
    // few hours, but only while idle: Mural has better things to do when it draws. Call from the
    // main loop.
    void loop(Display *display, bool idle);

    void writeStatusJson(JsonObject &root);
}
#endif
