import { ButtonAction, DeviceError } from '@microbit/microbit-connection';
import { createBluetoothConnection } from '@microbit/microbit-connection/bluetooth';
import {
    getGestureName,
    toGravities,
    type MicroBitButtonName,
    type MicroBitEvent,
} from '#input/MicroBit/MicroBitEvents.ts';
import type {
    MicroBitBoard,
    MicroBitConnectResult,
} from '#input/MicroBit/MicroBitSource.ts';

/**
 * A micro:bit over Web Bluetooth, through the Micro:bit Educational
 * Foundation's connection library. Only ever loaded by a dynamic import from
 * MicroBitSource, so the library reaches no page until a program uses a board.
 */
export function createBluetoothBoard(
    emit: (event: MicroBitEvent) => void,
    connected: (connected: boolean) => void,
    chosen?: () => void,
): MicroBitBoard {
    const connection = createBluetoothConnection();

    // The library says Connecting only once the picker has closed on a board.
    connection.addEventListener('status', ({ status }) => {
        if (status === 'Connecting') chosen?.();
        else connected(status === 'Connected');
    });

    const press = (button: MicroBitButtonName, down: boolean) =>
        emit({ kind: 'button', event: { button, down } });
    // A held button reports a short press and then a long one; both mean down.
    connection.addEventListener('buttonachanged', ({ state }) =>
        press('A', state !== 0),
    );
    connection.addEventListener('buttonbchanged', ({ state }) =>
        press('B', state !== 0),
    );
    // The logo reports actions rather than states; only its down and up say whether it is held.
    connection.addEventListener('logoaction', ({ action }) => {
        if (action === ButtonAction.Down) press('logo', true);
        else if (action === ButtonAction.Up) press('logo', false);
    });

    connection.addEventListener('accelerometerdatachanged', (data) =>
        emit({ kind: 'acceleration', acceleration: toGravities(data) }),
    );

    connection.addEventListener('gesturechanged', ({ gesture }) => {
        const name = getGestureName(gesture);
        if (name !== undefined) emit({ kind: 'gesture', gesture: name });
    });

    const codeOf = (error: unknown) =>
        error instanceof DeviceError ? error.code : undefined;

    return {
        async connect(name): Promise<MicroBitConnectResult> {
            // Empty asks for any micro:bit.
            connection.setNameFilter(name ?? '');
            try {
                await connection.connect();
                return 'connected';
            } catch (error) {
                const code = codeOf(error);
                if (code === 'no-device-selected') return 'cancelled';
                if (code === 'unsupported') return 'unsupported';
                // Chrome sometimes refuses a remembered board as out of range
                // until it is forgotten (#1515), so forget it and ask again
                // while the click that started this still counts.
                if (code !== 'connection-error') return 'failed';
                try {
                    await connection.clearDevice();
                    await connection.connect();
                    return 'connected';
                } catch (retry) {
                    return codeOf(retry) === 'no-device-selected'
                        ? 'cancelled'
                        : 'failed';
                }
            }
        },
        async disconnect() {
            await connection.disconnect();
        },
        async showLights(matrix) {
            await connection.setLedMatrix(matrix);
        },
    };
}
