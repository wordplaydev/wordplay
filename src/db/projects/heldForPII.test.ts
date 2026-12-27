import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import { expect, test } from 'vitest';
import Project from '#db/projects/Project.ts';
import { heldForPII } from '#db/projects/heldForPII.ts';

function project(code: string): Project {
    return Project.make(
        'held',
        'name',
        new Source('main', code),
        [],
        DefaultLocale,
    );
}

const WithEmail = "Phrase('write to someone@example.com')";

test('a private project that may hold personal information is saved', () => {
    expect(heldForPII(project(WithEmail))).toBe(false);
});

test('a public one is held until what looks personal is dealt with', () => {
    const shared = project(WithEmail).asPublic();
    expect(heldForPII(shared)).toBe(true);
    expect(heldForPII(shared.withNonPII('someone@example.com'))).toBe(false);
    expect(heldForPII(shared.asPublic(false))).toBe(false);
});

test('a public project with nothing personal in it is saved', () => {
    expect(heldForPII(project("Phrase('hello')").asPublic())).toBe(false);
});
