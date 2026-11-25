If the online firmware flasher doesn't work for you, you can flash the firmware manually.
You'll need Python 3 and whatever dependencies esptool.py requires.
You may need to specify the full path to esptool.py
You will also need to specify the port for your ESP32. 

Pick the file for your controller board:
  firmware-fluidnc.bin    - TMC2209 Pen/Laser FluidNC CNC Controller
  firmware-mks-dlc32.bin  - MKS DLC32 v2.1

python esptool.py --chip esp32 --port "REPLACE_ME" --baud 460800 --before default_reset --after hard_reset write_flash -z --flash_mode dio --flash_freq 40m --flash_size 4MB 0x0 firmware-fluidnc.bin
