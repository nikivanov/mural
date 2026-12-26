#include "display.h"
#include "board.h"
#include <Adafruit_SSD1306.h>
#include <stdexcept>

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 32
#define TEXT_HEIGHT 8

Display::Display() {
    auto i2c_valid = Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
    Serial.printf("I2C on SDA %d / SCL %d: %d\n", I2C_SDA_PIN, I2C_SCL_PIN, i2c_valid);
    display = new Adafruit_SSD1306(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
    if (!display->begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
        Serial.println(F("SSD1306 allocation failed"));
        throw std::invalid_argument("not ready");
    }
    display->setRotation(0);
    display->clearDisplay();
    display->setTextColor(WHITE);
    display->setTextSize(1);
    display->display();
}

void Display::drawLines(String lines[], int n) {
    display->clearDisplay();
    int16_t x1, y1;
    uint16_t w, h;
    int zoneH = SCREEN_HEIGHT / n;
    for (int i = 0; i < n; i++) {
        int y = i * zoneH + (zoneH - TEXT_HEIGHT) / 2;
        display->getTextBounds(lines[i], 0, 0, &x1, &y1, &w, &h);
        display->setCursor((SCREEN_WIDTH - w) / 2, y);
        display->print(lines[i]);
    }
    display->display();
}

void Display::showStarting() {
    String lines[] = {"Starting up..."};
    drawLines(lines, 1);
}

void Display::showConnecting() {
    String lines[] = {"Connecting", "to WiFi..."};
    drawLines(lines, 2);
}

void Display::showHotspot() {
    String lines[] = {"Connect to hotspot", "SSID: Mural"};
    drawLines(lines, 2);
}

void Display::showHotspotReady(String ipAddress) {
    ip = ipAddress;
    hotspotMode = true;
    showAddress();
}

void Display::showConnected(String ipAddress) {
    ip = ipAddress;
    hotspotMode = false;
    showAddress();
}

void Display::showAddress() {
    if (hotspotMode) {
        String lines[] = {"SSID: Mural", "http://" + ip};
        drawLines(lines, 2);
    } else {
        String lines[] = {ip, "http://mural.local"};
        drawLines(lines, 2);
    }
}

void Display::showCalibration(double x, double y) {
    String lines[] = {"X:" + String(x, 1) + " Y:" + String(y, 1)};
    drawLines(lines, 1);
}

void Display::showPenSwap() {
    String lines[] = {"Swap the pen", hotspotMode ? "http://" + ip : String("http://mural.local")};
    drawLines(lines, 2);
}

void Display::showUpdating(int progress) {
    String lines[] = {"Updating firmware", "Keep power on  " + String(progress) + "%"};
    drawLines(lines, 2);
}

void Display::showNoCard() {
    String lines[] = {"NO CARD"};
    drawLines(lines, 1);
}

void Display::showFormatCountdown(int secondsLeft) {
    String lines[] = {"Formatting SD in", String(secondsLeft) + "s..."};
    drawLines(lines, 2);
}

void Display::showFormatting() {
    String lines[] = {"Formatting", "SD Card..."};
    drawLines(lines, 2);
}

void Display::showDrawing(int progress) {
   display->clearDisplay();

    const int x = 8;
    const int y = 8;
    const int width = SCREEN_WIDTH - 16;
    const int height = SCREEN_HEIGHT - 16;

    display->drawRect(x, y, width, height, WHITE);

    int fillWidth = (width - 2) * progress / 100;
    if (fillWidth > 0) {
        display->fillRect(x + 1, y + 1, fillWidth, height - 2, WHITE);
    }

    String label = String(progress) + "%";
    int16_t x1, y1;
    uint16_t w, h;
    display->getTextBounds(label, 0, 0, &x1, &y1, &w, &h);
    display->setCursor(x + (width - w) / 2, y + (height - h) / 2 - y1);
    display->setTextColor(INVERSE);
    display->print(label);
    display->setTextColor(WHITE);

    display->display();
}
