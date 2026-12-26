import versioned from '#db/locales/versioned.ts';

/** The part of MediaPipe's resolver this needs, so it can be dynamically
 *  imported by its callers and handed over. */
type Resolver = {
    forVisionTasks(
        basePath?: string,
    ): Promise<{ wasmLoaderPath: string; wasmBinaryPath: string }>;
};

/**
 * MediaPipe's wasm files, at addresses that name their version.
 *
 * `/wasm/**` is served `immutable`, so a file fetched by its bare path would
 * be kept for a year past the upgrade that replaces it. The resolver still
 * chooses which build this browser can run; only the addresses change.
 */
export async function visionFileset(resolver: Resolver) {
    const files = await resolver.forVisionTasks('/wasm');
    return {
        ...files,
        wasmLoaderPath: versioned(files.wasmLoaderPath),
        wasmBinaryPath: versioned(files.wasmBinaryPath),
    };
}
