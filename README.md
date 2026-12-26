# [getmural.me](https://getmural.me)

Please find the main documentation on https://getmural.me. 

Discord: https://discord.gg/J3ZautHMTw

# Additional Information

## Positioning of the Drawing on the Wall

Here's how the image is prepared and drawn:

- The user defines the pin distance as part of the setup in the UI. For example 1 meter (or 1000mm). (This is d_pins in the image below.)
- The top margin is 25% of that distance, so the top of the safe drawing area will be 250mm below the line between the two pins.
- Each side also has a 20% margin, so you'll get total of 60% of the horizontal distance, or 600mm. This is the safe drawing area; it has no bottom limit.
- Within the safe area the user picks a drawing area: an X/Y offset from the safe area's top-left corner, a width, and optionally a max height. By default it covers the whole safe area. Named drawing areas are saved to the SD card (`/drawing_areas.json`) and offered for selection on the next start.
- The SVG is resized so its width matches the drawing area's width (600mm by default), and the height gets resized proportionally. If that would exceed the max height, the drawing is scaled down to fit and centred horizontally.
- Then a processing step is performed on the SVG to figure out what to actually draw, with each SVG unit being treated as millimeter.
- Finally it's converted into a simple format for Mural to draw, containing mostly its coordinate movement commands and pen up/down. This file is then uploaded to the microcontroller and executed line by line.

![image_positioning](/images/doc/muralbot_image_positioning.svg)

## Firmware Updates

When Mural starts, and every few hours while it isn't set up, it looks for new firmware on GitHub. The update icon on the first page shows a green dot when the channel it follows has a newer version. Installing downloads that version into Mural's second app slot, checks its hash and restarts. If the new version doesn't manage to start, Mural goes back to the previous one. All of this needs Mural to be on WiFi rather than running its own hotspot.

To release a version, run the [Release firmware](https://github.com/nikivanov/mural/actions/workflows/release-firmware.yml) workflow: pick the branch to build, the channel (`stable` or `experimental`) and a version such as `2.3.0` or `2.4.0-exp.1`. It builds every board and pushes to these branches, which nothing else should be committed to:

- `firmware-<channel>` holds `firmware/<board>/firmware.bin` and is replaced on every release.
- `firmware-channels` holds `channels.ini`, with a section for each channel:

```ini
[stable]
name = Stable
; Where the binaries are. The commit is what gets downloaded.
branch = firmware-stable
commit = ...
version = 2.3.0
; The commit the firmware was built from
source = ...
; For each board, named after its PlatformIO env
fluidnc.size = 1773616
fluidnc.sha256 = ...
```

To add a channel, add it to the workflow's `channel` options and release to it. Mural lists every channel in the file, up to 8.

Mural only trusts the certificate authorities in `src/githubroots.h` when it connects to GitHub.

## Mural's Kinematic Model

Please find the kinematic model [here](KinematicModel.md).
