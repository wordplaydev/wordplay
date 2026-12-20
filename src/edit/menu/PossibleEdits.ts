import type Caret from '#edit/caret/Caret.ts';
import Append from '#edit/revision/Append.ts';
import Assign from '#edit/revision/Assign.ts';
import Refer from '#edit/revision/Refer.ts';
import Replace from '#edit/revision/Replace.ts';
import type Revision from '#edit/revision/Revision.ts';
import BooleanLiteral from '#nodes/BooleanLiteral.ts';
import type Context from '#nodes/Context.ts';
import ConversionType from '#nodes/ConversionType.ts';
import DocumentedExpression from '#nodes/DocumentedExpression.ts';
import FormattedLiteral from '#nodes/FormattedLiteral.ts';
import FormattedTranslation from '#nodes/FormattedTranslation.ts';
import FormattedType from '#nodes/FormattedType.ts';
import Input from '#nodes/Input.ts';
import Match from '#nodes/Match.ts';
import Name from '#nodes/Name.ts';
import NameType from '#nodes/NameType.ts';
import Node, {
    Empty,
    ListOf,
    type Field,
    type FieldPosition,
    type NodeKind,
} from '#nodes/Node.ts';
import Otherwise from '#nodes/Otherwise.ts';
import SetOrMapAccess from '#nodes/SetOrMapAccess.ts';
import Spread from '#nodes/Spread.ts';
import TableType from '#nodes/TableType.ts';
import Translation from '#nodes/Translation.ts';
import type ConceptIndex from '#concepts/ConceptIndex.ts';
import type Project from '#db/projects/Project.ts';
import type Locales from '#locale/Locales.ts';
import BinaryEvaluate from '#nodes/BinaryEvaluate.ts';
import Bind from '#nodes/Bind.ts';
import Borrow from '#nodes/Borrow.ts';
import Block from '#nodes/Block.ts';
import BooleanType from '#nodes/BooleanType.ts';
import Changed from '#nodes/Changed.ts';
import ConceptLink from '#nodes/ConceptLink.ts';
import Conditional from '#nodes/Conditional.ts';
import ConversionDefinition from '#nodes/ConversionDefinition.ts';
import Convert from '#nodes/Convert.ts';
import Delete from '#nodes/Delete.ts';
import Dimension from '#nodes/Dimension.ts';
import Doc from '#nodes/Doc.ts';
import Docs from '#nodes/Docs.ts';
import Evaluate from '#nodes/Evaluate.ts';
import Example from '#nodes/Example.ts';
import Expression from '#nodes/Expression.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import FunctionType from '#nodes/FunctionType.ts';
import Initial from '#nodes/Initial.ts';
import Insert from '#nodes/Insert.ts';
import Is from '#nodes/Is.ts';
import IsLocale from '#nodes/IsLocale.ts';
import Localized from '#nodes/Localized.ts';
import KeyValue from '#nodes/KeyValue.ts';
import Language from '#nodes/Language.ts';
import ListAccess from '#nodes/ListAccess.ts';
import ListLiteral from '#nodes/ListLiteral.ts';
import ListType from '#nodes/ListType.ts';
import MapLiteral from '#nodes/MapLiteral.ts';
import MapType from '#nodes/MapType.ts';
import Markup from '#nodes/Markup.ts';
import NoneLiteral from '#nodes/NoneLiteral.ts';
import NoneType from '#nodes/NoneType.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import NumberType from '#nodes/NumberType.ts';
import Paragraph from '#nodes/Paragraph.ts';
import Previous from '#nodes/Previous.ts';
import Program from '#nodes/Program.ts';
import PropertyBind from '#nodes/PropertyBind.ts';
import PropertyReference from '#nodes/PropertyReference.ts';
import Reaction from '#nodes/Reaction.ts';
import Reference from '#nodes/Reference.ts';
import Select from '#nodes/Select.ts';
import SetLiteral from '#nodes/SetLiteral.ts';
import SetType from '#nodes/SetType.ts';
import StructureDefinition from '#nodes/StructureDefinition.ts';
import { WildcardSymbols, type SymType } from '#nodes/Sym.ts';
import PatternNode from '#nodes/PatternNode.ts';
import { PatternSymbolGlyphs } from '#parser/Tokenizer.ts';
import {
    getPatternSuggestions,
    isPatternKind,
} from '#edit/menu/patternSuggestions.ts';
import Row from '#nodes/Row.ts';
import Source from '#nodes/Source.ts';
import TableLiteral from '#nodes/TableLiteral.ts';
import TextLiteral from '#nodes/TextLiteral.ts';
import TextType from '#nodes/TextType.ts';
import This from '#nodes/This.ts';
import Translate from '#nodes/Translate.ts';
import Token from '#nodes/Token.ts';
import TypeInputs from '#nodes/TypeInputs.ts';
import TypePlaceholder from '#nodes/TypePlaceholder.ts';
import TypeVariable from '#nodes/TypeVariable.ts';
import TypeVariables from '#nodes/TypeVariables.ts';
import UnaryEvaluate from '#nodes/UnaryEvaluate.ts';
import StreamType from '#nodes/StreamType.ts';
import PatternType from '#nodes/PatternType.ts';
import PatternLiteral from '#nodes/PatternLiteral.ts';
import UnionType from '#nodes/UnionType.ts';
import Unit from '#nodes/Unit.ts';
import UnparsableExpression from '#nodes/UnparsableExpression.ts';
import Update from '#nodes/Update.ts';
import WebLink from '#nodes/WebLink.ts';
import Words from '#nodes/Words.ts';
import type {
    EditContext,
    InsertContext,
    ReplaceContext,
} from '#edit/revision/EditContext.ts';
import Remove from '#edit/revision/Remove.ts';
import { getExpectedUnitEdits } from '#edit/menu/expectedUnits.ts';

/** A logging flag, helpful for analyzing the control flow of autocomplete when debugging. */
const LOG = false;
function note(message: string, level: number) {
    if (LOG) console.log(`${'  '.repeat(level)}Autocomplete: ${message}`);
}

/**
 * Discard revisions whose edited source prints as text that reparses to a different program.
 * A suggestion's preview is its tree, but the file is its text: offering one that diverges would
 * show the creator one program and save another — e.g. a binary evaluate spliced into an
 * evaluate's inputs reads as several separate inputs, and a `-` glyph merged before a number
 * becomes a signed literal. Suggestion generators don't know enough context to always print
 * unambiguously, so soundness is enforced here, at the one gate every suggestion passes through.
 */
function soundRevisions(revisions: Revision[], locales: Locales): Revision[] {
    return revisions.filter((revision) => {
        const edit = revision.getEdit(locales);
        if (!Array.isArray(edit) || !(edit[0] instanceof Source)) return true;
        const printed = edit[0].getCode().toString();
        const sound = new Source(
            'test',
            printed,
        ).expression.isStructurallyEqualTo(edit[0].expression);
        if (!sound && LOG)
            console.log(
                `Autocomplete: dropped unsound ${revision.constructor.name} printing ${JSON.stringify(printed)}`,
            );
        return sound;
    });
}

/**
 * A Remove of a node plus any siblings its field's empty state depends on — e.g. removing a
 * Bind's type also removes the `•`, since a dot without a type doesn't parse. Mirrors the
 * dependency handling in Caret.deleteNode.
 */
function removeWithDependencies(
    context: Context,
    parent: Node,
    node: Node,
): Remove {
    const field = parent.getFieldOfChild(node);
    const dependencies: Node[] = [];
    if (field)
        for (const kind of field.kind.enumerateFieldKinds())
            if (kind instanceof Empty && kind.dependency) {
                const value = parent.getField(kind.dependency.name);
                if (value instanceof Node) dependencies.push(value);
                else if (Array.isArray(value))
                    dependencies.push(
                        ...value.filter((item) => item instanceof Node),
                    );
            }
    return new Remove(context, parent, node, ...dependencies);
}

function removeDuplicates(edits: Revision[], locales: Locales): Revision[] {
    const structural = edits.filter(
        (edit1, index1) =>
            !edits.some(
                (edit2, index2) => index2 > index1 && edit1.equals(edit2),
            ),
    );
    // Collapse pattern suggestions that produce the same result via different
    // structural paths — e.g. swapping a class's base glyph (a bare `◌` token)
    // vs. replacing the whole class (a `◌` PatternClass), or the same atom
    // offered at the sequence and the literal level by the ancestor-replacement
    // walk. They read as duplicate menu items; keep the first. Scoped to pattern
    // nodes and pattern-glyph tokens so non-pattern edits are untouched.
    const patternSyms = [...PatternSymbolGlyphs.keys()];
    const isPatternSuggestion = (
        node: Node | undefined,
    ): node is PatternNode | Token =>
        node instanceof PatternNode ||
        (node instanceof Token && patternSyms.some((s) => node.isSymbol(s)));
    const seen = new Set<string>();
    return structural.filter((edit) => {
        const node = edit.getNewNode(locales);
        if (!isPatternSuggestion(node)) return true;
        const key = node.toWordplay();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/**
 * Given a project and a caret, generate a set of transforms that can be applied at the location.
 * Nothing that would leave the code as it is: with `ab` typed, the name `ab` "completes" it (a
 * name starts with itself), and choosing it replaced `ab` with `ab` — a suggestion that does
 * nothing reads as a menu that is broken.
 */
export function getEditsAt(
    project: Project,
    caret: Caret,
    field: FieldPosition | undefined,
    locales: Locales,
    /** When provided, enables completing concept links (`@Phrase`, `@Color.random`) in markup. */
    concepts?: ConceptIndex,
    /** When provided, enables recommending custom characters in markup and formatted text. */
    characters?: string[],
    /** When provided, enables completing a kit borrow (`↓ @amy/colors 1`). */
    kits?: { name: string; version: number }[],
): Revision[] {
    const edits = getSoundEditsAt(
        project,
        caret,
        field,
        locales,
        concepts,
        characters,
        kits,
    );
    // Only a name, and only at a text caret, where the suggestions complete
    // what is being typed. A selected node may have nothing to become but
    // itself, and other kinds have their own tests for what they offer.
    if (!caret.isPosition()) return edits;
    const code = caret.source.getCode().toString();
    return edits.filter((revision) => {
        if (!(revision.getNewNode(locales) instanceof Reference)) return true;
        const edit = revision.getEdit(locales);
        return (
            !Array.isArray(edit) ||
            !(edit[0] instanceof Source) ||
            edit[0].getCode().toString() !== code
        );
    });
}

/** Every sound edit at the caret, before those that change nothing are dropped. */
function getSoundEditsAt(
    project: Project,
    caret: Caret,
    field: FieldPosition | undefined,
    locales: Locales,
    /** When provided, enables completing concept links (`@Phrase`, `@Color.random`) in markup. */
    concepts?: ConceptIndex,
    /** When provided, enables recommending custom characters in markup and formatted text. */
    characters?: string[],
    /** When provided, enables completing a kit borrow (`↓ @amy/colors 1`). */
    kits?: { name: string; version: number }[],
): Revision[] {
    const source = caret.source;
    const context = project.getContext(source);

    // Bundle the values that are constant for this whole invocation, so the
    // helpers below can thread one object instead of many arguments.
    const edit: EditContext = { context, locales, concepts, characters, kits };

    const isEmptyLine = caret.isEmptyLine();

    // If we were given a field position, return edits that are reasonable for that field.
    if (field !== undefined) {
        note(
            `Getting possible field edits for field position ${field.parent.getDescriptor()}.${field.field}`,
            1,
        );

        return soundRevisions(
            removeDuplicates(getFieldAssignments(field, edit), locales),
            locales,
        );
    }
    // Several nodes selected? Offer nothing, as a selected text range already
    // does: an edit that replaces a whole run has no expression of its own here,
    // and the run's own operations (delete, cut, wrap) are commands, not menu items.
    else if (caret.isRangeOfNodes()) {
        note(`Caret is a run of nodes; no menu.`, 0);
        return [];
    }
    // If we have a node selected, find possible replacements or removals.
    else if (caret.position instanceof Node) {
        note(
            `Getting possible field edits for node selection ${caret.position.toWordplay()}`,
            1,
        );

        const revisions = soundRevisions(
            removeDuplicates(getNodeRevisions(caret.position, edit), locales),
            locales,
        );
        // Nothing can replace this selection? Offer what can go inside it. Checked after
        // filtering, since a selection's only outward offer is often one the gates then drop
        // (wrapping a root block in a block prints as a different program).
        return revisions.length > 0
            ? revisions
            : soundRevisions(
                  removeDuplicates(
                      getInwardFieldEdits(caret.position, edit),
                      locales,
                  ),
                  locales,
              );
    }
    // If the token is a position rather than a node, find edits for the nodes between.
    else if (caret.isPosition()) {
        note(`Caret is position, finding nodes before and after.`, 0);

        let edits: Revision[] = [];

        // If there are no nodes between (because the caret is in the middle of a token)
        if (caret.insideToken() && caret.tokenExcludingSpace) {
            note(
                `Inside token, getting possible replacements for it ${caret.tokenExcludingSpace.toWordplay()}`,
                1,
            );

            edits = getNodeRevisions(caret.tokenExcludingSpace, edit);

            // A caret inside a number's digits adds a glyph right there. Done here rather than
            // through getReplacementsForTokenAnchor, which has no caret to aim at and so
            // offered every position, including ones the creator's caret wasn't near.
            const literal = caret.tokenExcludingSpace.getParent(context);
            const literalParent = literal?.getParent(context);
            const start = context.source.getNodeFirstPosition(
                caret.tokenExcludingSpace,
            );
            if (
                literal instanceof NumberLiteral &&
                literalParent !== undefined &&
                start !== undefined
            )
                edits = [
                    ...edits,
                    ...literal
                        .getPossibleDigitInsertions(caret.position - start)
                        .map(
                            (replacement) =>
                                new Replace(
                                    context,
                                    literalParent,
                                    literal,
                                    replacement,
                                ),
                        ),
                ];
        }

        // What's before and after the caret?
        let { before, after } = caret.getNodesBetween();

        // True if the caret is immediately after the prior token on the same line.
        const adjacent = caret.position === caret.tokenSpaceIndex;
        const caretLine = caret.getLine();

        // For each node before, get edits for what can come after.
        for (const node of before) {
            note(`Getting field relative edits of ${node.toWordplay()}`, 1);
            edits = [
                ...edits,
                ...getRelativeFieldEdits(
                    true,
                    node,
                    caret.position,
                    adjacent && caretLine === caret.source.getLine(node),
                    isEmptyLine,
                    edit,
                ),
            ];
        }

        // For each node after, get edits for what can come before.
        for (const node of after) {
            note(`Getting field relative edits of ${node.toWordplay()}`, 1);
            edits = [
                ...edits,
                ...getRelativeFieldEdits(
                    false,
                    node,
                    caret.position,
                    adjacent && caretLine === caret.source.getLine(node),
                    isEmptyLine,
                    edit,
                ),
            ];
        }

        // We have to special case empty Program Blocks. This is because all other sequences are
        // delimited except for program blocks, so when we're in an empty program block, there is no
        // delimiter to anchor off of.
        if (context.source.hasOneLeaf()) {
            note(`Getting edits for empty block`, 1);

            const programField =
                source.expression.expression.getFieldNamed('statements');
            const index = caret.getIndex();
            if (programField && index !== undefined) {
                edits = [
                    ...edits,
                    ...programField.kind
                        .enumerate()
                        .map((kind) =>
                            getPossibleNodes(programField, kind, {
                                ...edit,
                                type: undefined,
                                parent: source.expression.expression,
                                field: 'statements',
                                index: 0,
                            })
                                .filter(
                                    (kind): kind is Node | Refer =>
                                        kind !== undefined,
                                )
                                .map(
                                    (insertion) =>
                                        new Append(
                                            context,
                                            index,
                                            source.expression.expression,
                                            source.expression.expression
                                                .statements,
                                            0,
                                            insertion,
                                        ),
                                ),
                        )
                        .flat(),
                ];
            }
        }

        return soundRevisions(removeDuplicates(edits, locales), locales);
    }
    return [];
}

/** Given a field position, get possible values for the field */
function getFieldAssignments(fieldPosition: FieldPosition, edit: EditContext) {
    const { context, locales } = edit;
    const { parent, field, index } = fieldPosition;
    // Get the field of the parent node's grammar.
    const fieldInfo = parent.getFieldNamed(field);
    if (fieldInfo === undefined) return [];

    // A locale tag's fields are all `Sym`-typed, so getPossibleNodes yields
    // nothing for them and this slot's menu would be empty. The useful offer at
    // an empty tag is the one a text caret after the slash gets: whole tags.
    if (parent instanceof Language) {
        const tagParent = parent.getParent(context);
        return tagParent === undefined
            ? []
            : parent
                  .getPossibleCompletions(parent.slash, edit)
                  .filter((replacement) => !replacement.isEqualTo(parent))
                  .map(
                      (replacement) =>
                          new Replace(context, tagParent, parent, replacement),
                  );
    }

    // Get the current value of the field.
    const fieldValue = parent.getField(field);

    // Match the type of the current node
    const expectedType = fieldInfo.getType
        ? fieldInfo.getType(context, undefined)
        : undefined;

    let edits: Revision[] =
        parent instanceof Unit ? getExpectedUnitEdits(parent, context) : [];

    // Is the field currently set? Add a removal.
    if (fieldValue instanceof Node) {
        edits.push(removeWithDependencies(context, parent, fieldValue));
    }

    // Get possible assignments for this field.
    if (
        fieldValue === undefined ||
        (Array.isArray(fieldValue) && index !== undefined)
    ) {
        // Figure out where the insertion is happening, so we know how to split space.
        const position = getInsertionPosition(
            context,
            parent,
            field,
            fieldValue,
            index,
        );

        for (const kind of fieldInfo.kind.enumerate()) {
            if (kind !== undefined)
                edits = [
                    ...edits,
                    ...getPossibleNodes(fieldInfo, kind, {
                        ...edit,
                        type: expectedType,
                        field,
                        parent,
                        index,
                    })
                        .filter((r) => r !== undefined)
                        .map((replacement) =>
                            // No value? Create an assign.
                            fieldValue === undefined
                                ? new Assign(context, position, parent, [
                                      { field: field, node: replacement },
                                      // Are there any other fields required to be set when this one is set?
                                      // Include it in the proposed assignment.
                                      ...generateDependentAssignments(
                                          fieldInfo,
                                          locales,
                                          replacement,
                                      ),
                                  ])
                                : new Append(
                                      context,
                                      position,
                                      parent,
                                      fieldValue,
                                      index ?? 0,
                                      replacement,
                                  ),
                        ),
                ];
        }
    }

    return edits;
}

/** Given a node, get possible replacements */
function getNodeRevisions(anchor: Node, edit: EditContext) {
    const { context } = edit;
    let edits: Revision[] = [];

    // Get the allowed kinds on this node and then translate them into replacement edits.
    edits = getFieldEdits(anchor, context, (field, parent, node) => {
        // The expected type is the type expected of the field the node is currently in, or if there isn't an expected
        // type, the type of the node itself, if it is an expression.
        const expectedType = field.getType
            ? field.getType(context, undefined)
            : anchor instanceof Expression
              ? anchor.getType(context).generalize(context)
              : undefined;
        // Get the value of the field.
        const fieldValue = parent.getField(field.name);

        note(
            `Finding possible replacement nodes for "${
                field.name
            }" with type ${expectedType?.toWordplay()}`,
            2,
        );

        return [
            // Generate all the possible types
            ...field.kind
                .enumerate()
                .map((kind) =>
                    getPossibleNodes(field, kind, {
                        ...edit,
                        type: expectedType,
                        node,
                    }).map((replacement) =>
                        replacement === undefined
                            ? removeWithDependencies(context, parent, node)
                            : new Replace(context, parent, node, replacement),
                    ),
                )
                .flat(),
            // Is this node in a list field? Offer to remove it if it can be empty or can't but has more than one element.
            ...(field.kind instanceof ListOf &&
            (field.kind.allowsEmpty ||
                (Array.isArray(fieldValue) && fieldValue.length > 1))
                ? [new Remove(context, parent, node)]
                : []),
        ];
    });

    // On a number's unit, lead with the units that fit where the number is.
    edits = [...getExpectedUnitEdits(anchor, context), ...edits];

    const selection = anchor;
    const parent = anchor.getParent(context);
    const field = parent?.getFieldOfChild(selection);
    if (parent && field) {
        // Is the field optional and set?
        if (
            field.kind.isOptional() &&
            parent.getField(field.name) !== undefined
        ) {
            note(`Field is optional and set, offering removal.`, 1);
            edits = [
                ...edits,
                new Remove(
                    context,
                    parent,
                    selection,
                    // When removing this field, we also have to remove any dependencies it has,
                    // as specified by any empty fields.
                    ...(field.kind
                        .enumerateFieldKinds()
                        .find((kind): kind is Empty => kind instanceof Empty)
                        ?.getDependencies(parent, context) ?? []),
                ),
            ];
        }
    }

    // For nodes that are essentially defined by their tokens (e.g. Language,
    // Dimension), selecting an inner token has no useful field-level
    // replacements. The node opts in by overriding
    // getReplacementsForTokenAnchor() to surface alternative versions of
    // itself at the grandparent level.
    if (anchor instanceof Token && parent) {
        const grandparent = parent.getParent(context);
        if (grandparent && grandparent.getFieldOfChild(parent)) {
            for (const replacement of parent.getReplacementsForTokenAnchor(
                context,
            )) {
                if (!replacement.isEqualTo(parent))
                    edits.push(
                        new Replace(context, grandparent, parent, replacement),
                    );
            }
        }
    }

    // The name of a property reference (`hat` in `c.hat`) can only be swapped for another name,
    // so a member that needs a call — `c.meow()` — has to replace the whole property reference.
    // Offered at the grandparent level, the same shape as the token anchor above.
    if (
        anchor instanceof Reference &&
        parent instanceof PropertyReference &&
        anchor === parent.name
    ) {
        const grandparent = parent.getParent(context);
        if (grandparent)
            edits = [
                ...edits,
                ...PropertyReference.getPossibleReferences(
                    undefined,
                    parent,
                    context,
                )
                    // Not the one it already is, unless that's all there is.
                    .filter(
                        (refer, _, all) =>
                            all.length === 1 ||
                            refer.definition !== anchor.resolve(context),
                    )
                    .map(
                        (replacement) =>
                            new Replace(
                                context,
                                grandparent,
                                parent,
                                replacement,
                            ),
                    ),
            ];
    }

    return edits;
}

/**
 * What can go *inside* a node: appends into its list fields and values for its empty ones. Used
 * when nothing can replace a selection — a Program, a root Block, an empty Docs — so that a
 * selection is never a dead end. Selecting everything then offers "add a statement" rather than
 * an empty menu.
 */
function getInwardFieldEdits(anchor: Node, edit: EditContext): Revision[] {
    // Filtered per attempt, not once at the end: the retry below has to know whether an append
    // actually survives the soundness gate, and the raw list is never empty.
    const assignmentsFor = (field: string, index: number | undefined) =>
        soundRevisions(
            removeDuplicates(
                getFieldAssignments({ parent: anchor, field, index }, edit),
                edit.locales,
            ),
            edit.locales,
        );
    let edits: Revision[] = [];
    for (const grammarField of anchor.getGrammar()) {
        const value = anchor.getField(grammarField.name);
        // A field already holding a node is left alone: its only offer would be a removal, and
        // "delete the program's block" is not what an empty menu was missing.
        if (value !== undefined && !Array.isArray(value)) continue;
        const index = Array.isArray(value) ? value.length : undefined;
        let assignments = assignmentsFor(grammarField.name, index);
        // Appending at the end can be unsound when the last statement would swallow what
        // follows (a program ending in an incomplete query). Offer the start instead, so
        // "add a statement" still works rather than the menu coming up empty.
        if (assignments.length === 0 && index !== undefined && index > 0)
            assignments = assignmentsFor(grammarField.name, 0);
        edits = [...edits, ...assignments];
    }
    return edits;
}

/** Given a node, it's context, and a handler, generate a set of transforms appropriate to modify that node and its surroundings. */
function getFieldEdits(
    node: Node,
    context: Context,
    handler: (field: Field, parent: Node, node: Node) => Revision[],
): Revision[] {
    let parent = node.getParent(context);
    let current = node;
    let kinds: Revision[] = [];
    while (parent !== undefined) {
        const field = parent.getFieldOfChild(current);
        if (field) {
            // Include all types that the current node isn't already.
            kinds = [...kinds, ...handler(field, parent, current)];
            // If the current node is an only child, check it's parent
            if (parent.getChildren().length === 1) {
                current = parent;
                parent = parent.getParent(context);
            }
            // Stop searching parents.
            else parent = undefined;
        }
    }
    return kinds;
}

/** Given an anchor node, find the field it corresponds to, and find what it might be able to be replaced with. */
function getRelativeFieldEdits(
    isAfterAnchor: boolean,
    anchorNode: Node,
    position: number,
    adjacent: boolean,
    /** True if the line the caret is on is empty */
    empty: boolean,
    edit: EditContext,
): Revision[] {
    const { context, locales } = edit;
    let edits: Revision[] = [];

    const parent = anchorNode.getParent(context);
    // Don't replace the program block.
    if (parent instanceof Program) return [];
    const field = parent?.getFieldOfChild(anchorNode);
    if (parent === undefined || field === undefined) return [];

    // A caret touching a number literal — before it, inside it, or after it — offers that
    // literal with a digit added at the caret. This is how a numeral gets assembled a glyph at
    // a time, and the caret is the only thing that says where the glyph goes. Not gated on
    // isAfterAnchor: a caret before a number can add a digit there just as well as after.
    // Reached with the literal itself as the anchor, or its number token — the token is the
    // anchor whenever the caret sits between the digits and a unit, as in `5|m`.
    const numberAnchor =
        anchorNode instanceof NumberLiteral
            ? anchorNode
            : anchorNode instanceof Token && parent instanceof NumberLiteral
              ? parent
              : undefined;
    if (adjacent && numberAnchor) {
        const literalParent = numberAnchor.getParent(context);
        const start = context.source.getNodeFirstPosition(numberAnchor.number);
        if (literalParent !== undefined && start !== undefined)
            edits = [
                ...edits,
                ...numberAnchor
                    .getPossibleDigitInsertions(position - start)
                    .map(
                        (replacement) =>
                            new Replace(
                                context,
                                literalParent,
                                numberAnchor,
                                replacement,
                            ),
                    ),
            ];
    }

    // Generate possible nodes that could replace the token prior
    // (e.g., autocomplete References, create binary operations)
    // We only do this if this is before, and we're immediately after
    // a node, and on not in a list on a different line and for replacements that "complete" the existing parent.
    if (isAfterAnchor && adjacent) {
        // If the anchor is in a list, get it's index.
        const list = parent.getField(field.name);
        const index = Array.isArray(list)
            ? list.indexOf(anchorNode)
            : undefined;

        // Determine the expected type, which the field can tell us.
        const expectedType = field.getType
            ? field.getType(context, index)
            : undefined;

        note(
            `Getting replacements that would "complete" ${anchorNode.toWordplay()} of type ${expectedType?.toWordplay()}`,
            2,
        );

        if (anchorNode instanceof Reference) {
            edits = [
                ...edits,
                ...Reference.getPossibleReferences(
                    expectedType,
                    anchorNode,
                    true,
                    context,
                ).map(
                    (replacement) =>
                        new Replace(context, parent, anchorNode, replacement),
                ),
            ];
        } else if (anchorNode instanceof PropertyReference) {
            edits = [
                ...edits,
                ...PropertyReference.getPossibleReferences(
                    expectedType,
                    anchorNode,
                    context,
                ).map(
                    (replacement) =>
                        new Replace(context, parent, anchorNode, replacement),
                ),
            ];
        } else if (anchorNode instanceof ConceptLink) {
            // Completing a concept link being typed in markup (e.g. `@Col`,
            // `@Color.ra`): offer concept/subconcept links filtered by the
            // partial text, replacing the in-progress link.
            edits = [
                ...edits,
                ...ConceptLink.getPossibleReplacements({
                    ...edit,
                    type: expectedType,
                    node: anchorNode,
                }).map(
                    (replacement) =>
                        new Replace(context, parent, anchorNode, replacement),
                ),
            ];
        } else if (anchorNode instanceof Token && parent instanceof Borrow) {
            // Completing a kit borrow being typed (`↓`, `↓ @am`). The same shape as the
            // locale-tag branch below and for the same reason: a kit reference is one
            // token, so no field-driven path can offer one.
            const borrowParent = parent.getParent(context);
            if (borrowParent !== undefined)
                edits = [
                    ...edits,
                    ...parent
                        .getPossibleCompletions(anchorNode, edit)
                        .filter((replacement) => !replacement.isEqualTo(parent))
                        .map(
                            (replacement) =>
                                new Replace(
                                    context,
                                    borrowParent,
                                    parent,
                                    replacement,
                                ),
                        ),
                ];
        } else if (anchorNode instanceof Token && parent instanceof Language) {
            // Completing a locale tag being typed (`/`, `/en`, `/en-U`). A tag's
            // parts are tokens rather than nodes, so the field-driven paths
            // below can't offer them at all — `Sym.Name` is a wildcard kind (see
            // getPossibleNodes). The token the caret sits after says which part
            // is being typed, and the whole tag is what gets replaced, one level
            // up — the same shape as the token anchor in getNodeRevisions.
            const tagParent = parent.getParent(context);
            if (tagParent !== undefined)
                edits = [
                    ...edits,
                    ...parent
                        .getPossibleCompletions(anchorNode, edit)
                        // Nothing downstream drops a suggestion equal to what's
                        // already there: getPossibleNodes' equal-node filter is
                        // on a path we don't take, and removeDuplicates only
                        // compares edits to each other.
                        .filter((replacement) => !replacement.isEqualTo(parent))
                        .map(
                            (replacement) =>
                                new Replace(
                                    context,
                                    tagParent,
                                    parent,
                                    replacement,
                                ),
                        ),
                ];
        }
    }

    // Scan the parent's grammar for fields before or after to the current node the caret is it.
    const grammar = parent.getGrammar();
    const fieldIndex = grammar.findIndex((f) => f.name === field.name);
    const relativeFields = isAfterAnchor
        ? grammar.slice(fieldIndex)
        : // We reverse this so we can from most proximal to anchor to the beginning of the node.
          grammar.slice(0, fieldIndex + 1).reverse();

    for (const relativeField of relativeFields) {
        note(
            `Checking field "${relativeField.name}" for possible insertions or field sets`,
            2,
        );

        const fieldValue = parent.getField(relativeField.name);
        const fieldIsEmpty =
            fieldValue === undefined ||
            fieldValue instanceof ExpressionPlaceholder ||
            (fieldValue instanceof UnparsableExpression &&
                fieldValue.isEmpty()) ||
            (fieldValue instanceof Unit && fieldValue.isUnitless()) ||
            // An empty markup (e.g. inside an empty formatted literal `` `` ``)
            // is a placeholder we can fill, so offer setting it.
            (fieldValue instanceof Markup &&
                fieldValue.paragraphs.length === 0) ||
            // The parser fills a missing pattern atom with a placeholder backref
            // (e.g. the atom of `>0` before one is typed); treat it as fillable
            // so the caret there offers the atom menu.
            (fieldValue instanceof PatternNode && fieldValue.isPlaceholder());

        // If the field is a list, and it's not a block, or we're on an empty line in a block, get possible insertions for all allowable node kinds.
        if (
            relativeField.kind instanceof ListOf &&
            (!(parent instanceof Block) || empty)
        ) {
            const list = parent.getField(relativeField.name);
            if (Array.isArray(list)) {
                // Account for empty lists, as the node might not be in the list, as its an opening delimiter.
                // If it's not in the list, it's either an empty list, in which we're inserting at the beginning,
                // or it's not empty, and we're before the end.
                // Compute the splice index: the position in the list where the new item will be inserted.
                // If the anchor is before the caret, insert after it; if after, insert before it.
                const anchorIndexInList = list.indexOf(anchorNode);
                const spliceIndex = isAfterAnchor
                    ? anchorIndexInList === -1
                        ? 0
                        : anchorIndexInList + 1
                    : anchorIndexInList === -1
                      ? list.length
                      : anchorIndexInList;
                if (spliceIndex >= 0) {
                    // Find the expected type of the position in the list.
                    // Some lists don't care, other lists do (e.g., Evaluate has very specific type expectations based on it's function definition).
                    // If this field is before, then we do the index after. If the field we're analyzing is after, we keep the current index as the insertion point.
                    const expectedType = relativeField.getType
                        ? relativeField.getType(context, spliceIndex)
                        : undefined;
                    edits = [
                        ...edits,
                        ...relativeField.kind
                            .enumerate()
                            .map((kind) =>
                                getPossibleNodes(relativeField, kind, {
                                    ...edit,
                                    type: expectedType,
                                    parent,
                                    field: relativeField.name,
                                    index: spliceIndex,
                                })
                                    // Some nodes will suggest removals. We filter those here.
                                    .filter(
                                        (kind): kind is Node | Refer =>
                                            kind !== undefined,
                                    )
                                    .map(
                                        (insertion) =>
                                            new Append(
                                                context,
                                                position,
                                                parent,
                                                list,
                                                spliceIndex,
                                                insertion,
                                            ),
                                    ),
                            )
                            .flat(),
                    ];
                }
            }
        }
        // If this is not a list, and it's not the field we started at, and the field is set, stop scanning for empty fields we could set.
        else if (relativeField.name !== field.name && !fieldIsEmpty) break;
        // Otherwise, offer to set or unset this field.
        else if (fieldIsEmpty) {
            const expectedType = relativeField.getType
                ? relativeField.getType(context, undefined)
                : undefined;

            // We don't do this for list fields and we only do it if the field isn't set.
            if (!(relativeField.kind instanceof ListOf))
                edits = [
                    ...edits,
                    ...relativeField.kind
                        .enumerate()
                        .map((kind) =>
                            getPossibleNodes(relativeField, kind, {
                                ...edit,
                                type: expectedType,
                                parent: anchorNode,
                                field: relativeField.name,
                                index: undefined,
                            })
                                // Filter out any undefined values, since the field is already undefined.
                                .filter((node) => node !== undefined)
                                .map((addition) => {
                                    return new Assign(
                                        context,
                                        position,
                                        parent,
                                        [
                                            {
                                                field: relativeField.name,
                                                node: addition,
                                            },
                                            // Are there any other fields required to be set when this one is set?
                                            // Include it in the proposed assignment.
                                            ...generateDependentAssignments(
                                                relativeField,
                                                locales,
                                                addition,
                                            ),
                                        ],
                                    );
                                }),
                        )
                        .flat(),
                ];
        }
    }

    // Return the edits, removing any duplicates
    return edits;
}

/**
 * Generate assignments for a field based on dependencies
 */
function generateDependentAssignments(
    field: Field,
    locales: Locales,
    addition: Node | Refer,
): { field: string; node: Node | Refer }[] {
    return field.kind
        .enumerateFieldKinds()
        .filter(
            (kind): kind is Empty =>
                kind instanceof Empty && kind.dependency !== undefined,
        )
        .map((kind) => {
            if (kind.dependency) {
                return {
                    field: kind.dependency.name,
                    node: kind.dependency.createDefault(
                        addition instanceof Node
                            ? addition
                            : addition.getNode(locales),
                    ),
                };
            } else return undefined;
        })
        .filter((addition) => addition !== undefined);
}

/** A list of node types from which we can generate replacements. Order affects where they appear in autocomplete menus. */
const PossibleNodes = [
    // Put references first.
    Reference,
    // Literals
    NumberLiteral,
    BooleanLiteral,
    TextLiteral,
    Translation,
    FormattedLiteral,
    FormattedTranslation,
    NoneLiteral,
    ListLiteral,
    ListAccess,
    Spread,
    KeyValue,
    SetLiteral,
    MapLiteral,
    SetOrMapAccess,
    ExpressionPlaceholder,
    // Define
    FunctionDefinition,
    StructureDefinition,
    ConversionDefinition,
    Borrow,
    // Binds and blocks
    Bind,
    Name,
    Block,
    PropertyReference,
    PropertyBind,
    Language,
    // Evaluation
    BinaryEvaluate,
    UnaryEvaluate,
    Evaluate,
    Input,
    Convert,
    // Conditions
    Conditional,
    Is,
    IsLocale,
    Localized,
    Otherwise,
    Match,
    Translate,
    This,
    // Streams
    Reaction,
    Initial,
    Previous,
    Changed,
    // Docs,
    Doc,
    Docs,
    DocumentedExpression,
    Example,
    Markup,
    Paragraph,
    WebLink,
    ConceptLink,
    // Tables
    TableLiteral,
    Row,
    Insert,
    Select,
    Delete,
    Update,
    // Types
    TextType,
    FormattedType,
    NumberType,
    Unit,
    Dimension,
    BooleanType,
    NoneType,
    ListType,
    SetType,
    MapType,
    TableType,
    UnionType,
    NameType,
    FunctionType,
    TypePlaceholder,
    TypeInputs,
    TypeVariables,
    TypeVariable,
    ConversionType,
    StreamType,
    PatternType,
    PatternLiteral,
    // Markup content
    Words,
];

// Exported for the creation-coverage test, which asserts every node type has a creation path.
export { PossibleNodes };

/** Given a field, a kind of node, an optional expected type, an optional selected node, and a context,
 * get the nodes that are possible to set, insert, or replace. */
function getPossibleNodes(
    field: Field,
    kind: NodeKind,
    action: InsertContext | ReplaceContext,
): (Node | Refer | undefined)[] {
    // Looking for a node kind that is undefined? That's just undefined.
    if (kind === undefined) return [undefined];

    // Symbol? That represents a token. Insert its canonical glyph as the text.
    // For most Syms that's the Sym value itself, but pattern glyphs are
    // reinterpreted inside `⣿ ⣿` and carry placeholder Sym values (e.g.
    // `Sym.PatternAlternation = 'pattern.or'`), so consult the glyph map first —
    // otherwise we'd insert the unparsable literal `pattern.or`. Don't recommend
    // it if it's already that.
    if (!(kind instanceof Function)) {
        const newToken = new Token(
            PatternSymbolGlyphs.get(kind) ?? kind.toString(),
            kind,
        );
        return field.uncompletable ||
            ('node' in action &&
                action.node !== undefined &&
                newToken.isEqualTo(action.node)) ||
            isWildcardSymbol(kind)
            ? []
            : [newToken];
    }

    const anchor = 'node' in action ? action.node : undefined;

    // Otherwise, it's a non-terminal. Let's find all the nodes that we can make that satisify the node kind,
    // creating nodes or node references that are compatible with the requested kind.

    // Pattern atoms aren't in the generic PossibleNodes list (and the abstract
    // PatternNode kind has no single default), so build their defaults directly —
    // otherwise a caret inside `⣿ ⣿` or after a quantifier suggests nothing.
    const possible = isPatternKind(kind)
        ? getPatternSuggestions(kind, action)
        : PossibleNodes.filter(
              (possibleKind) =>
                  possibleKind.prototype instanceof kind ||
                  kind === possibleKind,
          )
              // Convert each node type to possible nodes. Each node implements a static function that generates possibilities
              // from the context given.
              .map((possibleKind) =>
                  'node' in action
                      ? possibleKind.getPossibleReplacements(action)
                      : possibleKind.getPossibleInsertions(action),
              )
              // Flatten the list of possible nodes.
              .flat();

    const filtered = possible.filter(
        (node) =>
            // Filter out nodes that don't match the given type, if provided.
            (action.type === undefined ||
                !(node instanceof Expression) ||
                // A suggestion that wraps the anchor is a deliberate structural change, so its
                // type is allowed to differ from the anchor's — changing the type is the whole
                // point of `x → #km`, `list[1]`, or `x ??? …`. Without this, the expected type
                // for a selected node (which defaults to the node's own type) silently dropped
                // every wrap that wasn't type-preserving.
                ('node' in action &&
                    action.node !== undefined &&
                    node.contains(action.node)) ||
                action.type.accepts(
                    node.getType(action.context),
                    action.context,
                )) &&
            // Filter out nodes that are equivalent to the selection node, if there is one.
            (anchor === undefined ||
                (node instanceof Refer &&
                    (!(anchor instanceof Reference) ||
                        (anchor instanceof Reference &&
                            node.definition !==
                                anchor.resolve(action.context)))) ||
                (node instanceof Node &&
                    !(anchor !== undefined && anchor.isEqualTo(node)))),
    );

    return filtered;
}

type WildcardSym =
    | 'number'
    | 'boolean'
    | 'name'
    | 'text'
    | 'words'
    | '@concept'
    | 'decimal'
    | 'end';

function isWildcardSymbol(sym: SymType): sym is WildcardSym {
    return WildcardSymbols.has(sym);
}

/** A node's last position in its source, or undefined when there is no node. */
/**
 * Where in the source an insertion into a field lands, so the edit knows how to
 * split the space around it. Index 0 means "before everything", so there is no
 * preceding item to measure from — reading fieldValue[-1] threw. Use the field's
 * own start position instead.
 */
export function getInsertionPosition(
    context: Context,
    parent: Node,
    field: string,
    fieldValue: Node[] | undefined,
    index: number | undefined,
): number {
    return fieldValue === undefined ||
        fieldValue.length === 0 ||
        (index ?? 1) === 0
        ? (context.source.getFieldPosition(parent, field) ?? 0)
        : (lastPositionOf(context, fieldValue[(index ?? 1) - 1]) ?? 0);
}

function lastPositionOf(
    context: Context,
    node: Node | undefined,
): number | undefined {
    return node === undefined
        ? undefined
        : context.source.getNodeLastPosition(node);
}
