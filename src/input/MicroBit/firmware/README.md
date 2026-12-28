# Wordplay's micro:bit firmware

`wordplay-microbit.hex` is what Wordplay's micro:bit setup dialog installs on a
board over USB. It is a MakeCode universal hex, so it runs on V1 and V2 boards.

## Why our own

The Micro:bit Educational Foundation's "all services" Bluetooth firmware needs
pairing and has no pairing mode, so it never advertises to a web page (#1515).
MakeCode's bluetooth extension with **No Pairing Required** does, and is what
CreateAI and Scratch rely on too.

## What it is

A MakeCode project with these blocks in `on start` and an empty `forever`:

```ts
bluetooth.startAccelerometerService();
bluetooth.startButtonService();
bluetooth.startLEDService();
bluetooth.startIOPinService();
bluetooth.startMagnetometerService();
bluetooth.startTemperatureService();
basic.forever(function () {});
```

`pxt.json` is the project's settings. Its `"open": 1` is the No Pairing
Required choice. The event service (logo touch and gestures) comes with the
extension; it needs no block.

## Rebuilding it

1. Open https://makecode.microbit.org and start a **New Project**.
2. Add the **bluetooth** extension (Extensions, search `bluetooth`), and accept
   that it removes the radio blocks.
3. In the gear menu's **Project Settings**, choose **No Pairing Required:
   Anyone can connect via Bluetooth**.
4. Put the six blocks above in `on start`, then **Download**.
5. Replace `wordplay-microbit.hex` with the download, keeping the name.
6. Flash a board from the setup dialog and check that it connects, and that
   buttons, logo, tilt, gestures and lights all work.
