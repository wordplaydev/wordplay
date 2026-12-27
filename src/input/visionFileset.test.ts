import { StaticVersions } from '#db/locales/localeAssets.generated.ts';
import { expect, test } from 'vitest';
import { visionFileset } from './visionFileset';

test('the files the resolver chose are asked for by version, and nothing else changes', async () => {
    const files = await visionFileset({
        forVisionTasks: async (base) => ({
            wasmLoaderPath: `${base}/vision_wasm_nosimd_internal.js`,
            wasmBinaryPath: `${base}/vision_wasm_nosimd_internal.wasm`,
        }),
    });
    expect(files).toEqual({
        wasmLoaderPath: `/wasm/vision_wasm_nosimd_internal.js?v=${StaticVersions.wasm}`,
        wasmBinaryPath: `/wasm/vision_wasm_nosimd_internal.wasm?v=${StaticVersions.wasm}`,
    });
});
