import Setting from '#db/settings/Setting.ts';
import { includesString } from '#util/nullable.ts';

export type BlockDensity = 'compact' | 'normal' | 'spacious';

const Densities: BlockDensity[] = ['compact', 'normal', 'spacious'];

export const BlockDensitySetting = new Setting<BlockDensity>(
    'blockDensity',
    true,
    // Compact by default: a program in blocks is far taller than its text, and
    // a creator who wants more room can ask for it.
    'compact',
    (value) =>
        typeof value === 'string' && includesString(Densities, value)
            ? value
            : 'compact',
    (current, value) => current === value,
);
