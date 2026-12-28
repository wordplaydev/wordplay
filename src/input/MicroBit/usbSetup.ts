import { DeviceError } from '@microbit/microbit-connection';
import { createUniversalHexFlashDataSource } from '@microbit/microbit-connection/universal-hex';
import { createUSBConnection } from '@microbit/microbit-connection/usb';
import { getMicroBitName } from '#input/MicroBit/MicroBitEvents.ts';
import firmwareURL from './firmware/wordplay-microbit.hex?url';

/** What setting up a board came to. */
export type MicroBitSetupResult =
    | { kind: 'installed'; name: string }
    | { kind: 'cancelled' }
    | { kind: 'unsupported' }
    | { kind: 'failed' };

/**
 * Install Wordplay's firmware on a board over USB and learn its Bluetooth name.
 * Must be called from a click, since it opens the browser's USB picker. Only
 * ever loaded by a dynamic import from the setup dialog.
 */
export async function setUpMicroBit(
    progress: (fraction: number | undefined) => void,
): Promise<MicroBitSetupResult> {
    const connection = createUSBConnection();
    if ((await connection.checkAvailability()) === 'unsupported')
        return { kind: 'unsupported' };
    try {
        await connection.connect();
    } catch (error) {
        return error instanceof DeviceError &&
            error.code === 'no-device-selected'
            ? { kind: 'cancelled' }
            : { kind: 'failed' };
    }
    try {
        const name = getMicroBitName(connection.getDeviceId());
        const response = await fetch(firmwareURL);
        if (!response.ok) return { kind: 'failed' };
        const firmware = createUniversalHexFlashDataSource(
            await response.text(),
        );
        await connection.flash(firmware, {
            // A partial flash only patches a MakeCode program over another, and
            // left other firmware in place on the probe's board (#1515).
            partial: false,
            minimumProgressIncrement: 0.02,
            progress: (_stage, fraction) => progress(fraction),
        });
        return { kind: 'installed', name };
    } catch {
        return { kind: 'failed' };
    } finally {
        await connection.disconnect().catch(() => undefined);
    }
}
