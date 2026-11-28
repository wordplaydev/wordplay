import { expect, test, vi } from 'vitest';
import Project from '#db/projects/Project.ts';
import translateProjectContent from '#db/projects/translateProjectContent.ts';
import type { RawTranslator } from '#db/translateMarkup.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import { stringToLocale } from '#locale/Locale.ts';
import Source from '#nodes/Source.ts';
import { must } from '#util/nullable.ts';
import {
    recoverExampleTranslations,
    reusingTranslator,
} from '#util/verify-locales/reuseExampleTranslations.ts';
import { parseSerializedProject } from '../../examples/examples';
import { serializeExample } from '../../examples/serializeExample';

// The first Project built in a worker pays for the basis.
vi.setConfig({ testTimeout: 60000 });

const en = must(stringToLocale('en-US'), 'en-US');
const es = must(stringToLocale('es-MX'), 'es-MX');

function example(code: string): string {
    return serializeExample(undefined, 'Demo', [{ names: 'main', code }]);
}

const before = example(`¶Counts the taps.¶
taps: 0
minX: 1
•Block(size•#)
ƒ greet(who•'') 'hello'
Phrase('tap to count')`);

/** The same program with one text changed. */
const after = before.replace("'tap to count'", "'tap anywhere'");

/** A stand-in model whose answers are recognizably its own. */
const fake: RawTranslator = async (texts) =>
    texts.map((text) => `${text.length > 0 ? 'es' : ''}${text}`);

/** Rewrite a serialized example the way the locale tooling does. */
async function rewrite(
    serialized: string,
    translate: RawTranslator,
    settledNames?: Map<string, string>,
): Promise<string> {
    const parsed = parseSerializedProject(serialized, 'Demo');
    const [main, ...rest] = parsed.sources.map(
        (source) => new Source(source.names, source.code),
    );
    const project = Project.make(
        null,
        'Demo',
        must(main, 'a main source'),
        rest,
        DefaultLocale,
    );
    const revised = await translateProjectContent(
        project,
        en,
        es,
        translate,
        undefined,
        true,
        { preserveTagged: true, settledNames },
    );
    return example(must(revised?.getSerializedSources()[0], 'a source').code);
}

test('Only the text an edit changed is translated again', async () => {
    const shipped = await rewrite(before, fake);
    const recovered = await recoverExampleTranslations(
        'Demo',
        before,
        shipped,
        en,
        es,
        undefined,
    );
    expect(recovered).toBeDefined();
    if (recovered === undefined) return;

    const asked: string[] = [];
    const recording: RawTranslator = async (texts, from, to, context) => {
        asked.push(...texts);
        return fake(texts, from, to, context);
    };
    const revised = await rewrite(
        after,
        reusingTranslator(recovered.units, recording),
        recovered.names,
    );

    expect(asked).toEqual(['tap anywhere']);
    // Everything but the edited text is exactly what shipped, names included:
    // `esminX` and `EsBlock` are finished names, and the naming rules would
    // lower the first to `esminx` if they were applied again.
    expect(revised).toBe(
        shipped.replace("'estap to count'", "'estap anywhere'"),
    );
});

test('A copy that is no longer the same program recovers nothing', async () => {
    const shipped = await rewrite(before, fake);
    const edited = shipped.replace('taps: 0', 'taps: 0\nextra: 1');
    expect(
        await recoverExampleTranslations(
            'Demo',
            before,
            edited,
            en,
            es,
            undefined,
        ),
    ).toBeUndefined();
});
