import { expect, test } from 'vitest';
import {
    mismatchedExamples,
    ConceptPattern,
    hasOutOfExampleBreak,
    hasUnclosedText,
    leadingAnnotations,
    mismatchedConceptLinks,
    mismatchedPluralBranch,
    mismatchedWebLinks,
    protectLinks,
    protectMarkupUnit,
    restoreConceptLinks,
    restoreLinkTargets,
    restoreMarkupUnit,
    hasResidualLinkMask,
    mismatchedDelimiter,
    restoreReferences,
    splitDocParagraphs,
    splitMarkupAndCode,
    unclosedInCode,
} from './protect';

test('hasUnclosedText flags an identifier that picked up a string delimiter', () => {
    // An apostrophe written as ASCII `'` opens a text literal that never closes.
    expect(hasUnclosedText("o'brien: 5")).toBe(true);
    expect(hasUnclosedText('a: "unclosed')).toBe(true);
});

test('hasUnclosedText accepts balanced literals and interpolations', () => {
    expect(hasUnclosedText('oʼbrien: 5')).toBe(false); // U+02BC is a letter, not a delimiter
    expect(hasUnclosedText('say("hi")')).toBe(false);
    expect(hasUnclosedText('joe,tess,amy: 5')).toBe(false);
    // A `\…\` inside a text literal is an embedded expression, not a close.
    expect(hasUnclosedText('"sums \\1 + 2\\ and \\2 + 3\\"')).toBe(false);
    expect(hasUnclosedText('“”')).toBe(false); // empty literal, matched pair
});

test('splitDocParagraphs splits at blank lines between paragraphs', () => {
    expect(splitDocParagraphs('one\n\ntwo\n\n\nthree')).toEqual([
        'one',
        'two',
        'three',
    ]);
    // Leading/trailing breaks and whitespace produce no empty paragraphs.
    expect(splitDocParagraphs('  \n\none\n\n')).toEqual(['one']);
    // A single newline is a soft break within a paragraph, not a split point.
    expect(splitDocParagraphs('one\ntwo')).toEqual(['one\ntwo']);
});

test('splitDocParagraphs never splits inside example code', () => {
    // The real en-US node.Paragraph.doc[4]: a doc literal with blank lines inside `\…\`.
    const example =
        "\\¶Paragraph 1.\n\nParagraph 2.\n\nParagraph 3.¶'three paragraphs'\\";
    expect(splitDocParagraphs(example)).toEqual([example]);
    expect(splitDocParagraphs(`intro:\n\n${example}\n\noutro`)).toEqual([
        'intro:',
        example,
        'outro',
    ]);
    // Embedded expressions inside a text literal don't end the example.
    const nested = '\\"sums \\1 + 2\\, \\2 + 3\\"\\';
    expect(splitDocParagraphs(`a\n\n${nested} b`)).toEqual([
        'a',
        `${nested} b`,
    ]);
});

test('splitDocParagraphs treats an unclosed trailing example as code', () => {
    // Corrupted input with an unbalanced `\` degrades to a protected code tail.
    expect(splitDocParagraphs('a\n\n\\code\n\nmore')).toEqual([
        'a',
        '\\code\n\nmore',
    ]);
});

test('hasOutOfExampleBreak only flags breaks outside examples', () => {
    expect(hasOutOfExampleBreak('one\n\ntwo')).toBe(true);
    expect(hasOutOfExampleBreak('\\¶P1.\n\nP2.¶\\')).toBe(false);
    expect(hasOutOfExampleBreak('single paragraph\nwith a soft break')).toBe(
        false,
    );
});

test('an apostrophe in a ¶doc¶ does not leave the example open', () => {
    // en-US `node.Doc.doc[8]`, which is where this was found: the `'` in
    // "people's" is inside the doc, so it is prose, not a delimiter. Counting it
    // makes the quotes odd, the example never closes, and every paragraph after
    // it is protected as code — which is how five English paragraphs shipped in
    // 29 locales while `npm run locales` stayed green.
    const doc =
        "\\¶I remember people's name and favorite fruit¶\n•Person(name•'' fruit•'')\\";
    expect(splitMarkupAndCode(`${doc}\n\nAnd prose after it.`)).toEqual([
        { kind: 'code', text: doc },
        { kind: 'markup', text: '\n\nAnd prose after it.' },
    ]);
    expect(hasOutOfExampleBreak(`${doc}\n\nAnd prose after it.`)).toBe(true);
    expect(splitDocParagraphs(`${doc}\n\nAnd prose after it.`)).toEqual([
        doc,
        'And prose after it.',
    ]);
});

test('an example still nests inside a ¶doc¶', () => {
    // A doc is prose, but `\…\` still opens an example inside it, so the whole
    // thing stays one code segment rather than closing at the inner delimiter.
    const doc = "\\¶Here's an example: \\1 + 2\\¶3 + 4\\";
    expect(splitMarkupAndCode(doc)).toEqual([{ kind: 'code', text: doc }]);
});

test('an external example is one segment, tags and all', () => {
    // `\py| a = 5\js| let a = 5;\` holds three `\` of its own, so toggling on
    // each one leaves it open and protects the prose after it as code. That is
    // why the one string in the corpus using an external example shipped its
    // trailing sentence in English in every locale.
    const external = '\\py| a = 5\\js| let a = 5;\\';
    expect(
        splitMarkupAndCode(`like ${external}. The reader sees one.`),
    ).toEqual([
        { kind: 'markup', text: 'like ' },
        { kind: 'code', text: external },
        { kind: 'markup', text: '. The reader sees one.' },
    ]);
});

test('a quote outside a ¶doc¶ still delimits', () => {
    // The doc rule must not disarm quotes in code generally: an identifier that
    // picked up an apostrophe still swallows what follows, which is what
    // `hasUnclosedText` reports.
    expect(splitMarkupAndCode("\\o'brien: 5\\ after")).toEqual([
        { kind: 'code', text: "\\o'brien: 5\\ after" },
    ]);
});

test('leadingAnnotations extracts the marker prefix', () => {
    expect(leadingAnnotations('$~foo')).toBe('$~');
    expect(leadingAnnotations('$?$~foo')).toBe('$?$~');
    expect(leadingAnnotations('plain')).toBe('');
    // A mid-string $name mention is not an annotation.
    expect(leadingAnnotations('the $value is')).toBe('');
});

test('restoring a link tidies the spacing the model padded it with', () => {
    // A masked link is a foreign object in the sentence and models pad it, which
    // restores to double spaces and a floating period.
    const links = ['@Sequence', '@Pose'];
    expect(restoreConceptLinks('वापरते  ⟦0⟧  प्रकारचे  ⟦1⟧  .', links)).toBe(
        'वापरते @Sequence प्रकारचे @Pose.',
    );
});

test('tidying a restored link leaves French punctuation spacing alone', () => {
    // French requires a space before ; : ! ?, so only . and , lose one.
    expect(
        restoreConceptLinks('Voir ⟦0⟧ ; et ⟦1⟧ !', ['@Sequence', '@Pose']),
    ).toBe('Voir @Sequence ; et @Pose !');
});

test('tidying a restored link never eats a line break', () => {
    expect(restoreConceptLinks('end ⟦0⟧\n  next', ['@Pose'])).toBe(
        'end @Pose\n  next',
    );
});

test('restoreReferences only restores links the translation lost', () => {
    // A doc whose example localizes `@Phrase` to the locale's own name. That name
    // isn't in the source, and the old code paired it with `beforeConcepts.shift()`
    // — the FIRST source link — then bulk-replaced, turning it into a third `@Doc`.
    // `mismatchedConceptLinks` refused the string, so it re-queued on every run.
    const source =
        'Markup lives in @Doc, like @Words.\n\nFind me in an @Doc:\n\n\\¶Refer to @Phrase.¶\n5\\';
    const renamed = source.replace('@Phrase', '@Satz');
    const repaired = restoreReferences(source, renamed, ConceptPattern);
    const count = (text: string, link: string) =>
        Array.from(text.matchAll(ConceptPattern)).filter(([m]) => m === link)
            .length;
    expect(count(repaired, '@Doc')).toBe(2);
    expect(count(repaired, '@Phrase')).toBe(1);
    expect(mismatchedConceptLinks(source, repaired)).toBeUndefined();
});

test('restoreReferences still reports a link the translation dropped', () => {
    const source = 'Markup lives in @Doc, like @Words.';
    const dropped = 'Markup lives in @Doc, like nothing.';
    const repaired = restoreReferences(source, dropped, ConceptPattern);
    expect(mismatchedConceptLinks(source, repaired)).toBe('@Words');
});

test('unclosedInCode treats a ¶doc¶ inside an example as prose', () => {
    // A doc is prose wherever it sits, so its apostrophes are apostrophes — the
    // same reason this check looks only inside code. Before this, every English
    // doc example with a possessive read as an unclosed literal, which made the
    // doc permanently untranslatable: the translation was rejected every run and
    // the string was re-queued instead of landing.
    expect(unclosedInCode("\\¶I'm documentation.¶\n5\\")).toBe(false);
    // A real unclosed literal after the doc is still caught.
    expect(unclosedInCode("\\¶I'm a doc.¶\nPhrase('hello)\\")).toBe(true);
    // ...and a balanced one after a doc is still fine.
    expect(unclosedInCode("\\¶I'm a doc.¶\nPhrase('hello')\\")).toBe(false);
});

test('unclosedInCode looks only inside examples, and skips foreign ones', () => {
    // A translated identifier that swallowed an apostrophe leaves the literal
    // open, which swallows the rest of the doc when the example is re-embedded.
    expect(unclosedInCode("See how \\'cat\\ isn't in the list?")).toBe(true);
    // The same apostrophe in prose is just an apostrophe — `'` isn't markup.
    expect(unclosedInCode("Voici l'exemple.")).toBe(false);
    // An external example is another language, where `'` is that language's
    // delimiter and closes nothing of ours.
    expect(unclosedInCode("Compare: \\py|print('less')\\")).toBe(false);
    expect(unclosedInCode("Use \\'cat'\\ here.")).toBe(false);
});

/** The English source of the string this guard was written for. */
const Imported = 'added $#count[one pixel|$count pixels] from $x $y';

test("mismatchedPluralBranch accepts a translation with the locale's own arm count", () => {
    // Polish has four forms; the source has two. The target's count is what
    // matters, not English's.
    expect(
        mismatchedPluralBranch(
            Imported,
            'dodano $#count[jeden piksel|$count piksele|$count pikseli|$count piksela] z $x $y',
            4,
        ),
    ).toBeUndefined();
    // Japanese has one.
    expect(
        mismatchedPluralBranch(
            Imported,
            '$x $y から $#count[$count ピクセル] を追加',
            1,
        ),
    ).toBeUndefined();
});

test('mismatchedPluralBranch catches arms left behind without their $#name', () => {
    // What ar-SA actually shipped, twice: six correct arms, no `$#count` in
    // front of them, so the bracket group is literal text a screen reader
    // reads out bars and all. The other guards can't see it — each arm repeats
    // $x and $y, so the mention counts are nowhere near the source's and
    // positional repair declines to guess.
    const dropped =
        '[لم تُضَف أي بكسل من $x $y|أُضيف بكسل واحد من $x $y|أُضيف بكسلان من $x $y|أُضيفت $count بكسلات من $x $y|أُضيف $count بكسلًا من $x $y|أُضيف $count بكسل من $x $y]';
    expect(mismatchedPluralBranch(Imported, dropped, 6)).toBe('count');
});

test('mismatchedPluralBranch catches a branch with the wrong number of arms', () => {
    // Six forms asked for, English's two delivered.
    expect(
        mismatchedPluralBranch(
            Imported,
            'added $#count[one|many] from $x $y',
            6,
        ),
    ).toBe('count');
});

test('mismatchedPluralBranch ignores strings with no branch to lose', () => {
    expect(mismatchedPluralBranch('at $x $y', 'en $x $y', 6)).toBeUndefined();
});

/** Mask, hand the masked text to `translate`, and restore — the shape every
 *  caller uses. */
function through(text: string, translate: (masked: string) => string): string {
    const { masked, links } = protectLinks(text);
    return restoreConceptLinks(translate(masked), links);
}

test('protectLinks hides a web link target but leaves its label to translate', () => {
    const source = 'Read the <About@https://wordplay.dev/about> page.';
    const { masked } = protectLinks(source);
    expect(masked).toBe('Read the <About@\u27E60\u27E7> page.');
    // The label is still prose the model can rewrite.
    expect(
        through(source, (m) =>
            m.replace('Read the', 'Lee la').replace('About', 'Acerca de'),
        ),
    ).toBe('Lee la <Acerca de@https://wordplay.dev/about> page.');
});

test('protectLinks masks an issue link whole, number and all', () => {
    // The label is the issue number, so there is nothing in it to translate —
    // and a model that transliterates a masked digit will transliterate a bare
    // one too.
    const source =
        'We fixed it. (<398@https://github.com/wordplaydev/wordplay/issues/398>)';
    const { masked, links } = protectLinks(source);
    expect(masked).toBe('We fixed it. (\u27E60\u27E7)');
    expect(links[0]).toContain('issues/398');
});

test('protectLinks keeps a mailto target whole', () => {
    // `ConceptPattern` has no email-boundary rule, so masking the target first
    // is what keeps it from eating the `@x.dev` out of the middle of the URL.
    const source = '<Email us@mailto:hi@x.dev>';
    const { masked, links } = protectLinks(source);
    expect(links).toEqual(['mailto:hi@x.dev']);
    expect(through(source, () => masked)).toBe(source);
});

test('protectLinks does not mask a placeholder as a concept link', () => {
    // A Wordplay name may be almost any character, so `@\u27E60\u27E7` lexes as one.
    const source = 'See <About@https://wordplay.dev/about> and @Phrase.';
    const { masked, links } = protectLinks(source);
    expect(links).toEqual(['https://wordplay.dev/about', '@Phrase']);
    expect(through(source, () => masked)).toBe(source);
});

test('mismatchedWebLinks catches a dropped or rewritten target', () => {
    const source = 'Read the <About@https://wordplay.dev/about> page.';
    expect(
        mismatchedWebLinks(
            source,
            'Lee la <Acerca de@https://wordplay.dev/about> página.',
        ),
    ).toBeUndefined();
    expect(mismatchedWebLinks(source, 'Lee la página.')).toBe(
        'https://wordplay.dev/about',
    );
    // A translated URL is a broken link, not a stylistic choice.
    expect(
        mismatchedWebLinks(
            source,
            'Lee la <Acerca de@https://wordplay.dev/acerca> página.',
        ),
    ).toBe('https://wordplay.dev/about');
});

test('mismatchedWebLinks compares multisets, so a repeat must stay repeated', () => {
    const source = '<a@https://x.dev/1> and <b@https://x.dev/1>';
    expect(mismatchedWebLinks(source, '<a@https://x.dev/1>')).toBe(
        'https://x.dev/1',
    );
    expect(
        mismatchedWebLinks(source, '<c@https://x.dev/1> y <d@https://x.dev/1>'),
    ).toBeUndefined();
});

test('protectMarkupUnit keeps the prose around examples as one unit', () => {
    // The regression: split at every example, this went to the model as
    // " is not " and "; " with nothing around them, and ja-JP lost a negation.
    const unit = protectMarkupUnit('\\⊤\\ is not \\⊥\\; \\⊥\\ is not \\⊤\\.');
    expect(unit.masked).toBe('⟦0⟧ is not ⟦1⟧; ⟦2⟧ is not ⟦3⟧.');
    expect(unit.prose).toBe(true);
    expect([...unit.code]).toEqual([0, 1, 2, 3]);
});

test('protectMarkupUnit numbers links and examples together', () => {
    const unit = protectMarkupUnit('Use \\1 + 1\\ with @Phrase.');
    expect(unit.masked).toBe('Use ⟦0⟧ with ⟦1⟧.');
    expect(unit.slots).toEqual(['\\1 + 1\\', '@Phrase']);
    expect([...unit.code]).toEqual([0]);
});

test('protectMarkupUnit reports a string that is all code', () => {
    expect(protectMarkupUnit('\\1 + 1\\').prose).toBe(false);
});

test('restoreMarkupUnit follows placeholders the translation reordered', () => {
    const unit = protectMarkupUnit('\\⊥\\ is not \\⊤\\.');
    expect(
        restoreMarkupUnit('⟦0⟧ は ⟦1⟧ ではありません。', unit, (code) => code),
    ).toBe('\\⊥\\ は \\⊤\\ ではありません。');
    expect(restoreMarkupUnit('⟦1⟧ ではない ⟦0⟧。', unit, (code) => code)).toBe(
        '\\⊤\\ ではない \\⊥\\。',
    );
});

test('restoreMarkupUnit substitutes each example through codeFor', () => {
    const unit = protectMarkupUnit('Try \\Phrase("hi")\\ now.');
    expect(
        restoreMarkupUnit('Prueba ⟦0⟧ ahora.', unit, () => '\\Frase("hola")\\'),
    ).toBe('Prueba \\Frase("hola")\\ ahora.');
});

test('restoreMarkupUnit accepts a roughened placeholder and tidies around it', () => {
    const unit = protectMarkupUnit('Try \\1\\ now.');
    expect(restoreMarkupUnit('Try 〚 ೦ 〛   .', unit, (code) => code)).toBe(
        'Try \\1\\.',
    );
});

test('restoreMarkupUnit never touches whitespace inside an example', () => {
    const unit = protectMarkupUnit('See \\a   +   b\\ here.');
    expect(restoreMarkupUnit('Ver ⟦0⟧ aquí.', unit, (code) => code)).toBe(
        'Ver \\a   +   b\\ aquí.',
    );
});

test('a dropped example placeholder unbalances the delimiters', () => {
    const source = 'Use \\1\\ and \\2\\.';
    const unit = protectMarkupUnit(source);
    const restored = restoreMarkupUnit('Usa ⟦0⟧.', unit, (code) => code);
    expect(mismatchedDelimiter(source, restored)).toBeDefined();
});

test('a placeholder naming nothing survives restoration to be caught', () => {
    const unit = protectMarkupUnit('Use \\1\\.');
    expect(
        hasResidualLinkMask(restoreMarkupUnit('Usa ⟦7⟧.', unit, (c) => c)),
    ).toBe(true);
});

test('restoreLinkTargets puts back a link that lost its @: (es-MX, ar-SA)', () => {
    expect(
        restoreLinkTargets(
            'Projects only on this device. <Sign in@/login> to save them.',
            [
                '$~Proyectos solo en este dispositivo. <Inicia sesiónlogin> para guardarlos.',
            ],
        ),
    ).toEqual({
        text: [
            '$~Proyectos solo en este dispositivo. <Inicia sesión@/login> para guardarlos.',
        ],
        repaired: 1,
        unresolved: false,
    });
    // A markup array: the link's target is pooled across elements.
    expect(
        restoreLinkTargets(
            '• It comes from the <University of Washington@https://ischool.uw.edu/>.\n\n• <Donations@://donate> pay for it.',
            [
                '• يأتي من <جامعة واشنطن@https://ischool.uw.edu/>.',
                '• <التبرعات//donate> تغطي تكاليف تشغيله.',
            ],
        ).text,
    ).toEqual([
        '• يأتي من <جامعة واشنطن@https://ischool.uw.edu/>.',
        '• <التبرعات@://donate> تغطي تكاليف تشغيله.',
    ]);
});

test('restoreLinkTargets puts back a route name a translation translated (fr-FR)', () => {
    const repair = restoreLinkTargets(
        'If this does not meet our <community standards@://rights>, report it.',
        [
            '$~Si ce message ne respecte pas nos <normes communautaires@://droits>.',
        ],
    );
    expect(repair.text).toEqual([
        '$~Si ce message ne respecte pas nos <normes communautaires@://rights>.',
    ]);
    expect(repair.repaired).toBe(1);
});

test('restoreLinkTargets leaves links a translation reordered alone (es-MX about)', () => {
    const translation = [
        'en la <Escuela de Información@https://ischool.uw.edu/> de la <Universidad de Washington@https://washington.edu>.',
    ];
    expect(
        restoreLinkTargets(
            'at the <University of Washington@https://washington.edu> <Information School@https://ischool.uw.edu/>.',
            translation,
        ),
    ).toEqual({ text: translation, repaired: 0, unresolved: false });
});

test('restoreLinkTargets reports what it cannot place, and touches no example', () => {
    // Dropped outright: nothing says where the link belongs.
    expect(
        restoreLinkTargets('Read the <guide@://guide>.', ['Lee la guía.'])
            .unresolved,
    ).toBe(true);
    // A `<…>` inside an example is code, even when it ends like a target.
    const code = ['Escribe \\a < b > guide\\ aquí.'];
    expect(
        restoreLinkTargets(
            'Write \\a < b > guide\\ here. <guide@://guide>',
            code,
        ).text,
    ).toEqual(code);
});

test('restoreLinkTargets is idempotent', () => {
    const source = '<Sign in@/login> or read the <guide@://guide>.';
    const once = restoreLinkTargets(source, [
        '<Entrarlogin> o lee la <guía//guide>.',
    ]);
    expect(once.text).toEqual(['<Entrar@/login> o lee la <guía@://guide>.']);
    expect(restoreLinkTargets(source, once.text)).toEqual({
        text: once.text,
        repaired: 0,
        unresolved: false,
    });
});

test('restoring references keeps an in-app link target', () => {
    // A concept link in the same string is what made this run at all.
    expect(
        restoreReferences(
            '@wordplay is free. <Donations@://donate> pay.',
            '@wordplay muft hai. <Atiyaat@://donate> se.',
            ConceptPattern,
        ),
    ).toBe('@wordplay muft hai. <Atiyaat@://donate> se.');
});

test('an example repeated in place of another is caught, though the delimiters balance', () => {
    const unit = protectMarkupUnit(
        '\\min\\ and \\max\\ stop, like \\(1m).min(2s)\\.',
    );
    const same = (code: string) => code;
    // What zh-CN shipped: the model wrote ⟦0⟧ twice and dropped ⟦1⟧.
    const scrambled = restoreMarkupUnit(
        '比如 ⟦0⟧，⟦0⟧ 和 ⟦2⟧ 会停止。',
        unit,
        same,
    );
    expect(mismatchedExamples(unit, scrambled, same)).toBe('\\max\\');
    // Reordered by grammar but complete is fine.
    const reordered = restoreMarkupUnit(
        '比如 ⟦2⟧，⟦0⟧ 和 ⟦1⟧ 会停止。',
        unit,
        same,
    );
    expect(mismatchedExamples(unit, reordered, same)).toBeUndefined();
    // Localized examples are compared as localized.
    const localize = (code: string) => code.replace('min', '最小');
    const localized = restoreMarkupUnit(
        '⟦0⟧ 和 ⟦1⟧，比如 ⟦2⟧。',
        unit,
        localize,
    );
    expect(mismatchedExamples(unit, localized, localize)).toBeUndefined();
});
