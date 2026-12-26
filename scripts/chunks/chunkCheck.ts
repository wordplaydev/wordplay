import type { ReportedChunk } from './chunkReport';

/**
 * What no page may download before it has shown anything, by a piece of the
 * module's path. Each is loaded by an `import()` somewhere, and each has been
 * found in what every page loads because of an import that looked harmless.
 */
export const NeverEager: Record<string, string> = {
    'the sign-in SDK': '@firebase/auth/',
    'App Check': '@firebase/app-check/',
    'the Functions SDK': '@firebase/functions/',
    Analytics: '@firebase/analytics/',
    'the color library': 'node_modules/colorjs.io/',
    'collaborative editing': 'node_modules/yjs/',
    physics: '@dimforge/rapier2d',
    'hand and face tracking': '@mediapipe/',
    'the evaluator': 'src/runtime/Evaluator.ts',
    'the code editor': 'src/components/editor/Editor.svelte',
};

/** The built files loaded at once with `starts`, following static imports. */
export function loadedWith(
    chunks: readonly ReportedChunk[],
    starts: readonly string[],
): ReportedChunk[] {
    const byFile = new Map(chunks.map((chunk) => [chunk.file, chunk]));
    const seen = new Map<string, ReportedChunk>();
    const pending = [...starts];
    while (pending.length > 0) {
        const file = pending.pop();
        if (file === undefined || seen.has(file)) continue;
        const chunk = byFile.get(file);
        if (chunk === undefined) continue;
        seen.set(file, chunk);
        pending.push(...chunk.imports);
    }
    return [...seen.values()];
}

/** The files every page starts with: the client's entries and the root layout. */
export function everyPageStarts(chunks: readonly ReportedChunk[]): string[] {
    return chunks
        .map((chunk) => chunk.file)
        .filter((file) => /\/entry\/|\/nodes\/0\./.test(file));
}

/**
 * What every page loads that it must not, as sentences, or none.
 *
 * Read from the build because a budget on source cannot see this: the bundler
 * decides which file a module goes in, and one import that names only types
 * but is not written `import type` is kept as a real one.
 */
export function eagerOffenders(chunks: readonly ReportedChunk[]): string[] {
    const starts = everyPageStarts(chunks);
    if (starts.length === 0)
        return ['The build report names no entry, so nothing was checked.'];
    const offenders: string[] = [];
    for (const chunk of loadedWith(chunks, starts))
        for (const [name, piece] of Object.entries(NeverEager)) {
            const module = chunk.modules.find((id) => id.includes(piece));
            if (module !== undefined)
                offenders.push(
                    `Every page loads ${name}: ${module} is in ${chunk.file}.`,
                );
        }
    return offenders;
}
