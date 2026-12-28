import type Concept from '#concepts/Concept.ts';
import type ConceptIndex from '#concepts/ConceptIndex.ts';
import ConversionConcept from '#concepts/ConversionConcept.ts';
import FunctionConcept from '#concepts/FunctionConcept.ts';
import StreamConcept from '#concepts/StreamConcept.ts';
import NodeConcept from '#concepts/NodeConcept.ts';
import { Purpose, type PurposeType } from '#concepts/Purpose.ts';
import StructureConcept from '#concepts/StructureConcept.ts';
import { Projects } from '#db/projects/Projects.ts';
import {
    getSiblingRange,
    rangeIsRemovable,
    withoutRun,
} from '#edit/caret/siblingRange.ts';
import type Project from '#db/projects/Project.ts';
import type LanguageCode from '#locale/LanguageCode.ts';
import {
    getLanguageQuoteClose,
    getLanguageQuoteOpen,
} from '#locale/LanguageCode.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type { HeaderAndExplanationText } from '#locale/UITexts.ts';
import CompositeLiteral from '#nodes/CompositeLiteral.ts';
import Expression from '#nodes/Expression.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import Dimension from '#nodes/Dimension.ts';
import Input from '#nodes/Input.ts';
import Literal from '#nodes/Literal.ts';
import Name from '#nodes/Name.ts';
import type Node from '#nodes/Node.ts';
import Paragraph from '#nodes/Paragraph.ts';
import PatternType from '#nodes/PatternType.ts';
import Program from '#nodes/Program.ts';
import Source from '#nodes/Source.ts';
import type StructureDefinition from '#nodes/StructureDefinition.ts';
import Translation from '#nodes/Translation.ts';
import Words from '#nodes/Words.ts';
import {
    BIND_SYMBOL,
    BORROW_SYMBOL,
    FORMATTED_SYMBOL,
    LIST_CLOSE_SYMBOL,
    LIST_OPEN_SYMBOL,
    MATCH_SEARCH_SYMBOL,
    MEASUREMENT_SYMBOL,
    NONE_SYMBOL,
    SET_CLOSE_SYMBOL,
    SET_OPEN_SYMBOL,
    TABLE_CLOSE_SYMBOL,
    TABLE_OPEN_SYMBOL,
    TRUE_SYMBOL,
    TYPE_SYMBOL,
} from '#parser/Symbols.ts';

/**
 * A purpose page (e.g. Outputs) is rendered as an ordered list of labeled
 * groups (e.g. outputs, arrangements, forms, …). The guide renders each
 * group's `header` above a {@link ConceptGroupView}; the Wellspring sidebar
 * ignores the header and separates groups with a horizontal bar.
 */
export type ConceptGroup = {
    header: (l: LocaleText) => HeaderAndExplanationText;
    concepts: Concept[];
};

const contentPurposes = [
    Purpose.Text,
    Purpose.Numbers,
    Purpose.Truth,
    Purpose.Lists,
    Purpose.Maps,
    Purpose.Tables,
] as const;

type ContentPurpose = (typeof contentPurposes)[number];

export function isContentPurpose(p: PurposeType): p is ContentPurpose {
    return contentPurposes.some((purpose) => purpose === p);
}

/**
 * The grouped concepts shown for a purpose page, shared by the guide and the
 * Wellspring so both stay in lockstep. Groups may be empty; callers decide
 * whether to render or skip them.
 */
export function getConceptGroups(
    purpose: PurposeType,
    index: ConceptIndex,
    project: Project,
): ConceptGroup[] {
    if (purpose === Purpose.Project)
        return [
            {
                header: (l) => l.ui.docs.purposes.Project,
                concepts: index.getPrimaryConceptsWithPurpose(Purpose.Project),
            },
        ];

    // A kit's exports get their own group rather than joining the project's, so a creator
    // can tell what they wrote from what they borrowed.
    if (purpose === Purpose.Kit)
        return [
            {
                header: (l) => l.ui.docs.purposes.Kit,
                concepts: index.getPrimaryConceptsWithPurpose(Purpose.Kit),
            },
        ];

    if (purpose === Purpose.Outputs) {
        const concepts = index.getPrimaryConceptsWithPurpose(purpose);
        const types = project.shares.output;
        /** The concepts for these definitions, matched by definition so every group is
         *  named rather than collecting whatever the others left behind. */
        const definedBy = (...definitions: StructureDefinition[]) =>
            concepts.filter(
                (c) =>
                    c instanceof StructureConcept &&
                    definitions.includes(c.definition),
            );
        const sound = definedBy(
            types.Music,
            types.Track,
            types.Note,
            types.Instrument,
            types.Say,
        );
        const sourceConcept = index.getStructureConcept(types.Data);
        const outputs: Concept[] = [
            ...index
                .getInterfaceImplementers(types.Output)
                .filter((c) => !sound.includes(c)),
            ...(sourceConcept ? [sourceConcept] : []),
        ];
        const arrangements: Concept[] = index.getInterfaceImplementers(
            types.Arrangement,
        );
        const forms: Concept[] = index.getInterfaceImplementers(types.Form);
        const effects: Concept[] = index.getInterfaceImplementers(types.Effect);
        const styles: Concept[] = concepts.filter(
            (c) =>
                c instanceof FunctionConcept ||
                (c instanceof StructureConcept &&
                    c.definition === types.Sequence),
        );
        const appearance = definedBy(
            types.Color,
            types.Aura,
            types.Bubble,
            types.Pose,
        );
        const location = definedBy(types.Place, types.Velocity);
        const physics = definedBy(types.Matter);
        // In the order a scene is built: what to show, its shape and layout, where it
        // is, how it looks and moves, then the stage as a whole, then what's heard.
        return [
            { header: (l) => l.ui.docs.purposes.Outputs, concepts: outputs },
            { header: (l) => l.ui.docs.header.forms, concepts: forms },
            {
                header: (l) => l.ui.docs.header.arrangements,
                concepts: arrangements,
            },
            { header: (l) => l.ui.docs.header.location, concepts: location },
            {
                header: (l) => l.ui.docs.header.appearance,
                concepts: appearance,
            },
            { header: (l) => l.ui.docs.header.animation, concepts: styles },
            { header: (l) => l.ui.docs.header.physics, concepts: physics },
            { header: (l) => l.ui.docs.header.effects, concepts: effects },
            { header: (l) => l.ui.docs.header.sound, concepts: sound },
        ];
    }

    if (purpose === Purpose.Inputs) {
        const concepts = index.getPrimaryConceptsWithPurpose(purpose);
        const inputs = project.shares.input;
        const outputs = project.shares.output;
        /** The concepts for these definitions, in this order, so a stream is listed
         *  right before the values it reports. */
        const definedBy = (...definitions: unknown[]) =>
            definitions
                .map((definition) =>
                    concepts.find(
                        (c) =>
                            (c instanceof StreamConcept ||
                                c instanceof StructureConcept ||
                                c instanceof FunctionConcept) &&
                            c.definition === definition,
                    ),
                )
                .filter((c): c is Concept => c !== undefined);
        return [
            {
                header: (l) => l.ui.docs.header.time,
                concepts: definedBy(
                    inputs.Time,
                    inputs.Now,
                    inputs.Moment,
                    inputs.Random,
                ),
            },
            {
                header: (l) => l.ui.docs.header.audience,
                concepts: definedBy(
                    inputs.Key,
                    inputs.Button,
                    inputs.Pointer,
                    inputs.Placement,
                    inputs.Choice,
                    inputs.Chat,
                ),
            },
            {
                header: (l) => l.ui.docs.header.motion,
                concepts: definedBy(
                    inputs.Motion,
                    inputs.Collision,
                    outputs.Rebound,
                    outputs.Direction,
                ),
            },
            {
                header: (l) => l.ui.docs.header.listening,
                concepts: definedBy(
                    inputs.Volume,
                    inputs.Pitch,
                    inputs.Speech,
                    inputs.Beat,
                    outputs.Downbeat,
                    outputs.Part,
                ),
            },
            {
                header: (l) => l.ui.docs.header.camera,
                concepts: definedBy(
                    inputs.Camera,
                    inputs.Hand,
                    outputs.Gesture,
                    inputs.Face,
                    outputs.Expression,
                    inputs.Objects,
                    outputs.Thing,
                ),
            },
            {
                header: (l) => l.ui.docs.header.microbit,
                concepts: definedBy(
                    inputs.MicroBitButton,
                    inputs.MicroBitTilt,
                    outputs.Acceleration,
                    inputs.MicroBitGesture,
                    outputs.MicroBitLights,
                ),
            },
            {
                header: (l) => l.ui.docs.header.scenes,
                concepts: definedBy(
                    inputs.Scene,
                    inputs.Spotlight,
                    inputs.Slate,
                ),
            },
            {
                header: (l) => l.ui.docs.header.text,
                concepts: definedBy(inputs.Webpage, inputs.Contour),
            },
            {
                header: (l) => l.ui.docs.header.reactions,
                concepts: concepts.filter((c) => c instanceof NodeConcept),
            },
        ];
    }

    if (purpose === Purpose.Patterns) {
        // The pattern node concepts (the `⣿ ⣿` literal and its constructs, the
        // `•⣿⣿` type) carry Purpose.Patterns directly. The `≈`/`⌕` operators
        // live on the Text structure (they're called on a text value), but
        // conceptually belong here — gather the Text functions that take a
        // pattern. The search result structure goes with the constructs.
        const primary = index.getPrimaryConceptsWithPurpose(Purpose.Patterns);
        const textConcept = index.getStructureConcept(
            project.basis.getSimpleDefinition('text'),
        );
        const operations = textConcept
            ? Array.from(textConcept.getSubConcepts()).filter(
                  (c): c is FunctionConcept =>
                      c instanceof FunctionConcept &&
                      c.definition.inputs.some(
                          (input) => input.type instanceof PatternType,
                      ),
              )
            : [];
        const result = index.getStructureConcept(project.shares.output.Result);
        return [
            {
                header: (l) => l.ui.docs.purposes.Patterns,
                concepts: [...primary, ...(result ? [result] : [])],
            },
            { header: (l) => l.ui.docs.header.functions, concepts: operations },
        ];
    }

    if (isContentPurpose(purpose)) {
        const primary = index
            .getPrimaryConceptsWithPurpose(purpose)
            .filter(
                (s) =>
                    !(
                        s instanceof NodeConcept &&
                        (s.template instanceof Literal ||
                            s.template instanceof CompositeLiteral)
                    ),
            );
        const functions = primary
            .map((p) =>
                Array.from(p.getSubConcepts()).filter(
                    (c) => c instanceof FunctionConcept,
                ),
            )
            .flat();
        const conversions = primary
            .map((p) =>
                Array.from(p.getSubConcepts()).filter(
                    (c) => c instanceof ConversionConcept,
                ),
            )
            .flat();
        return [
            { header: (l) => l.ui.docs.purposes[purpose], concepts: primary },
            {
                header: (l) => l.ui.docs.header.functions,
                concepts: functions,
            },
            {
                header: (l) => l.ui.docs.header.conversions,
                concepts: conversions,
            },
        ];
    }

    return [
        {
            header: (l) => l.ui.docs.purposes[purpose],
            concepts: index.getPrimaryConceptsWithPurpose(purpose),
        },
    ];
}

/**
 * Fragments the drag palette leaves out, though the guide documents them. Each
 * renders exactly like a concept beside it — a Name and a Reference are both
 * "name", an Input and a Bind both "name: value", a Dimension's placeholder
 * becomes "name" too, a Paragraph is "…" like Words, and a Program or Source is
 * "_" like a placeholder — so in a palette without labels they read as
 * duplicates (#1484). Filtered here rather than by purpose, because purpose also
 * orders the editor's menu, where an Input is a common suggestion.
 */
export function isPaletteConcept(concept: Concept): boolean {
    return !(
        concept instanceof NodeConcept &&
        (concept.template instanceof Name ||
            concept.template instanceof Input ||
            concept.template instanceof Dimension ||
            concept.template instanceof Paragraph ||
            concept.template instanceof Program ||
            concept.template instanceof Source)
    );
}

/** Concepts the palette shows under Advanced rather than at home, because at
 *  home they render like a neighbor (`…` beside Markup, `⣿⣿` beside the pattern
 *  literal, `''` beside Text). The guide keeps them at home. */
function isRegroupedToAdvanced(concept: Concept): boolean {
    return (
        concept instanceof NodeConcept &&
        (concept.template instanceof Words ||
            concept.template instanceof PatternType ||
            concept.template instanceof Translation)
    );
}

/** The guide's groups for a purpose as the drag palette shows them: without
 *  the fragments it leaves out, with look-alikes moved to Advanced, and
 *  without groups that leaves empty. */
export function getPaletteGroups(
    purpose: PurposeType,
    index: ConceptIndex,
    project: Project,
): ConceptGroup[] {
    const groups = getConceptGroups(purpose, index, project).map((group) => ({
        ...group,
        concepts: group.concepts.filter(
            (concept) =>
                isPaletteConcept(concept) && !isRegroupedToAdvanced(concept),
        ),
    }));
    if (purpose === Purpose.Advanced) {
        const regrouped = [
            Purpose.Documentation,
            Purpose.Patterns,
            Purpose.Text,
        ].flatMap((home) =>
            index
                .getPrimaryConceptsWithPurpose(home)
                .filter(isRegroupedToAdvanced),
        );
        const [first, ...rest] = groups;
        if (first !== undefined)
            return [
                { ...first, concepts: [...first.concepts, ...regrouped] },
                ...rest,
            ].filter((group) => group.concepts.length > 0);
    }
    return groups.filter((group) => group.concepts.length > 0);
}

/**
 * Icons (emoji/symbol prefixes) for each purpose, aligned **by position** with
 * the order of {@link Purpose}'s keys. Shared by the guide's purpose chooser and
 * the Wellspring's vertical category chooser. Depends on the active language for
 * the text-quote glyphs.
 *
 * A purpose added in the middle has to be added here and in
 * `ui.docs.mode.purpose` at the same index; `purposeFilters.test.ts` fails when
 * the three lengths disagree.
 */
export function getPurposeIcons(language: LanguageCode): string[] {
    return [
        '👤',
        BORROW_SYMBOL,
        '🖥️',
        '🖱️',
        '?',
        BIND_SYMBOL,
        getLanguageQuoteOpen(language) + getLanguageQuoteClose(language),
        MATCH_SEARCH_SYMBOL,
        MEASUREMENT_SYMBOL,
        TRUE_SYMBOL + NONE_SYMBOL,
        LIST_OPEN_SYMBOL + LIST_CLOSE_SYMBOL,
        SET_OPEN_SYMBOL + SET_CLOSE_SYMBOL,
        TABLE_OPEN_SYMBOL + TABLE_CLOSE_SYMBOL,
        FORMATTED_SYMBOL + FORMATTED_SYMBOL,
        TYPE_SYMBOL,
        '',
    ];
}

/**
 * Compute the source that recycling `node` would produce, without committing it.
 * Replaces a standalone expression with an {@link ExpressionPlaceholder} and
 * removes list items outright. Returns `[oldSource, newSource]`, or `undefined`
 * when the node isn't rooted in a {@link Source} (e.g. a palette concept), which
 * means there's nothing to remove.
 */
function getRecycledSource(
    project: Project,
    nodes: Node[],
): [Source, Source] | undefined {
    const node = nodes[0];
    if (node === undefined) return undefined;

    // See if we can remove the node from its root.
    const source = project.getRoot(node)?.root;
    if (source === undefined || !(source instanceof Source)) return undefined;

    // Several nodes? They're a contiguous run of siblings in one list, so they
    // come out together — with the run's own space handling, since removing them
    // one at a time would leave a blank line behind each.
    const last = nodes[nodes.length - 1];
    if (nodes.length > 1 && last !== undefined) {
        const range = getSiblingRange(source.root, node, last);
        if (range === undefined || !rangeIsRemovable(range)) return undefined;
        const removal = withoutRun(source, range);
        return removal === undefined ? undefined : [source, removal.source];
    }

    // Figure out what to replace the dragged node with. By default, we remove it.
    const type =
        node instanceof Expression
            ? node.getType(project.getContext(source))
            : undefined;
    const replacement =
        node instanceof Expression && !source.root.inList(node)
            ? ExpressionPlaceholder.make(type)
            : undefined;

    const newSource = source.withProgram(
        source.expression.replace(node, replacement),
        source.spaces.withReplacement(node, replacement),
    );

    return [source, newSource];
}

/**
 * True if dragging `node` to a recycle target (the Wellspring bin or the Guide
 * documentation) would actually remove it. Rejected — and so `false` — when the
 * node isn't in a source (nothing to remove), or when the removal would
 * introduce a new blocking (Error) conflict / unparsable code. A required node
 * that blanks to an {@link ExpressionPlaceholder} (a Minor conflict) is fine.
 */
export function canRecycleDraggedNode(
    project: Project,
    nodes: Node[],
): boolean {
    const result = getRecycledSource(project, nodes);
    if (result === undefined) return false;
    const [source, newSource] = result;
    // A recycle that doesn't change the source removes nothing — e.g. the root block, which
    // descendant-replacement can't target. Treat it as not removable.
    if (source.isEqualTo(newSource)) return false;
    return project.getNewConflicts(source, newSource).length === 0;
}

/**
 * Remove a node that was dragged out of the editor from its source, revising
 * the project. Shared by the guide (drop-on-documentation) and the Wellspring's
 * recycle bin. Replaces a standalone expression with an
 * {@link ExpressionPlaceholder}; removes list items outright.
 */
export function recycleDraggedNode(project: Project, nodes: Node[]): void {
    const result = getRecycledSource(project, nodes);
    const first = nodes[0];
    if (result === undefined || first === undefined) return;
    const [source, newSource] = result;

    // Update the project with the new source files.
    Projects.reviseProject(
        project
            .withSource(source, newSource)
            .withCaret(newSource, source.getNodeFirstPosition(first) ?? 0),
    );
}
