import type { Character } from '#db/characters/Character.ts';

/** Whether two copies of a character say the same thing, whenever each was
 *  saved. An absent gallery and a null one both mean it is in none. */
export default function hasSameContent(a: Character, b: Character): boolean {
    const [first, second] = [a, b].map((character) =>
        JSON.stringify(
            Object.entries({
                ...character,
                gallery: character.gallery ?? null,
                updated: 0,
            })
                .filter(([, value]) => value !== undefined)
                .sort(([one], [two]) => (one < two ? -1 : 1)),
        ),
    );
    return first === second;
}
