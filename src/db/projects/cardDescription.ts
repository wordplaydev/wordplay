import type Source from '#nodes/Source.ts';

/**
 * The description a project's card carries: the opening prose of its main
 * source's documentation, or null when it has none. Apart from projectCard.ts
 * because it needs parsed code, which that file must not reach.
 */
export function describeSource(main: Source): string | null {
    return main.expression.docs.docs[0]?.markup.getFirstProse() ?? null;
}
