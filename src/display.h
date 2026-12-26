#ifndef Display_h
#define Display_h
#include <Adafruit_SSD1306.h>

class Display {
    private:
    Adafruit_SSD1306 *display;
    String ip;
    bool hotspotMode = false;
    void drawLines(String lines[], int n);
    public:
    Display();
    void showStarting();
    void showConnecting();
    void showHotspot();
    void showHotspotReady(String ipAddress);
    void showConnected(String ipAddress);
    // Goes back to the address screen last shown by showHotspotReady() or showConnected()
    void showAddress();
    void showCalibration(double x, double y);
    void showDrawing(int progress);
    void showPenSwap();
    void showUpdating(int progress);
    void showNoCard();
    void showFormatCountdown(int secondsLeft);
    void showFormatting();
};
#endif
