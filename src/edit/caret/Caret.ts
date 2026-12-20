import { describesOwnType } from '#nodes/conciseRef.ts';
import {
    getSiblingRange,
    nodesInRange,
    listKindOf,
    rangeIsRemovable,
    siblingOf,
    withoutRun,
    type SiblingRange,
} from '#edit/caret/siblingRange.ts';
import type {
    LocaleTextAccessor,
    default as Locales,
} from '#locale/Locales.ts';
import BinaryEvaluate from '#nodes/BinaryEvaluate.ts';
import Block from '#nodes/Block.ts';
import Expression from '#nodes/Expression.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import ListLiteral from '#nodes/ListLiteral.ts';
import Node, { Empty, FieldKind, ListOf, type Field } from '#nodes/Node.ts';
import NumberType from '#nodes/NumberType.ts';
import Program from '#nodes/Program.ts';
import Source from '#nodes/Source.ts';
import { Sym } from '#nodes/Sym.ts';
import Token from '#nodes/Token.ts';
import Unit from '#nodes/Unit.ts';
import Spaces from '#parser/Spaces.ts';
import {
    CODE_SYMBOL,
    ELISION_SYMBOL,
    PROPERTY_SYMBOL,
} from '#parser/Symbols.ts';
import {
    DelimiterCloseByOpen,
    DelimiterOpenByClose,
    isName,
    TextOpenByTextClose,
    tokens,
} from '#parser/Tokenizer.ts';
import getPreferredSpaces from '#parser/getPreferredSpaces.ts';
import type {
    Edit,
    ProjectRevision,
    Revision,
} from '#components/editor/commands/Commands.ts';
import type Conflict from '#conflicts/Conflict.ts';
import Project from '#db/projects/Project.ts';
import NodeRef from '#locale/NodeRef.ts';
import { markLanguage } from '#locale/spokenLanguage.ts';
import Bind from '#nodes/Bind.ts';
import BooleanLiteral from '#nodes/BooleanLiteral.ts';
import Context from '#nodes/Context.ts';
import type Definition from '#nodes/Definition.ts';
import DefinitionExpression from '#nodes/DefinitionExpression.ts';
import { LanguageTagged } from '#nodes/LanguageTagged.ts';
import Literal from '#nodes/Literal.ts';
import Markup from '#nodes/Markup.ts';
import Name from '#nodes/Name.ts';
import NameType from '#nodes/NameType.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import Input from '#nodes/Input.ts';
import Language from '#nodes/Language.ts';
import Reference from '#nodes/Reference.ts';
import SetLiteral from '#nodes/SetLiteral.ts';
import Translation from '#nodes/Translation.ts';
import Type from '#nodes/Type.ts';
import TypeVariable from '#nodes/TypeVariable.ts';
import UnicodeString from '#unicode/UnicodeString.ts';
import { completeInsertion } from '#edit/caret/Complete.ts';
import type { Verbosity } from '#edit/describe/Verbosity.ts';
import type { Path } from '#nodes/Root.ts';
import type { SerializedCaret } from '#db/projects/ProjectSchemas.ts';

export type InsertionContext = { before: Node[]; after: Node[] };

/**
 * Selections can be a single text buffer position, a range, or a node.
 */
export type CaretPosition = number | Node | [number, number];
export type Entry = 'previous' | 'next' | undefined;

export function isCaretPosition(position: unknown): position is CaretPosition {
    return (
        typeof position === 'number' ||
        position instanceof Node ||
        (Array.isArray(position) &&
            position.length === 2 &&
            typeof position[0] === 'number' &&
            typeof position[1] === 'number')
    );
}

export function isPosition(position: CaretPosition): position is number {
    return typeof position === 'number';
}
export function isRange(position: CaretPosition): position is [number, number] {
    return Array.isArray(position);
}
export function isNode(position: CaretPosition): position is Node {
    return position instanceof Node;
}

/** A serialized selection range is a 2-element array of numbers; any other
 *  array form of a {@link SerializedCaret} is a node {@link Path}. */
function isSerializedRange(
    position: Path | number[],
): position is [number, number] {
    return (
        position.length === 2 && position.every((n) => typeof n === 'number')
    );
}

/** Convert a {@link CaretPosition} to a {@link SerializedCaret} for persistence,
 *  encoding a node selection as its {@link Path} in the source. */
export function serializeCaretPosition(
    source: Source,
    position: CaretPosition,
): SerializedCaret {
    return position instanceof Node ? source.root.getPath(position) : position;
}

/** Resolve a persisted {@link SerializedCaret} against a source, decoding a
 *  {@link Path} back into the node it points to (undefined if it no longer
 *  resolves). The inverse of {@link serializeCaretPosition}. */
export function resolveCaretPosition(
    source: Source,
    position: SerializedCaret,
): CaretPosition | undefined {
    if (typeof position === 'number') return position;
    if (isSerializedRange(position)) return [position[0], position[1]];
    // Neither a number nor a pair of them, so it is a node path; a list of
    // numbers that isn't a pair resolves to nothing.
    return position.every((step) => typeof step === 'object')
        ? source.root.resolvePath(position)
        : undefined;
}

/** How much of a selection to speak before eliding. Long enough to identify
 *  what was selected, short enough not to read a whole program back. */
const SelectionPreviewLength = 60;

export default class Caret {
    readonly source: Source;
    /** A text position here counts *graphemes*, matching `Source.tokenPositions`,
     *  never UTF-16 code units — anything handing one to a DOM API has to convert
     *  (see `UnicodeString.getCodeUnitPosition`). */
    readonly position: CaretPosition;
    /** The remembered horizontal pixel position ("goal column") for visual
     *  vertical movement, so moving through a short line and back to a longer one
     *  returns to the original column. Undefined except during a run of
     *  consecutive visual vertical moves; any other caret operation clears it. */
    readonly visualColumn: number | undefined;
    readonly entry: Entry;
    // The node recently added.
    readonly addition: Node | undefined;
    /** The other end of a contiguous sibling selection, when there is one.
     *  Defined only when `position` is a Node that shares a parent and list field
     *  with it, so a selection is always a run the grammar can express. Cleared by
     *  any reposition, the way `visualColumn` is, so a selection can only survive
     *  where a caller deliberately carries it forward. */
    readonly anchor: Node | undefined;

    // The token we're at, including preceding space.
    readonly tokenIncludingSpace: Token | undefined;

    // The token before the caret.
    readonly tokenPrior: Token | undefined;

    // The index of the beginning of the token's preceding space.
    readonly tokenSpaceIndex: number | undefined;

    // The token the caret is at, excluding preceding space.
    readonly tokenExcludingSpace: Token | undefined;

    constructor(
        source: Source,
        position: CaretPosition,
        entry: Entry,
        addition: Node | undefined,
        /** Remembered goal pixel-x for visual vertical movement. Defaults to
         *  cleared, so any caret operation that doesn't explicitly carry it forward
         *  resets the goal column. */
        visualColumn: number | undefined = undefined,
        /** The other end of a sibling selection. Trailing and optional so no
         *  existing construction has to say anything about selections. */
        anchor: Node | undefined = undefined,
    ) {
        this.source = source;
        this.position = position;
        this.visualColumn = visualColumn;

        this.entry = entry;
        this.addition = addition;
        // Only a node position can carry a selection; anything else is a text
        // caret, whose range is already expressed by the position itself.
        this.anchor =
            position instanceof Node && anchor !== position
                ? anchor
                : undefined;

        this.tokenIncludingSpace =
            typeof this.position === 'number'
                ? this.source.getTokenAt(this.position)
                : undefined;
        this.tokenPrior =
            typeof this.position === 'number'
                ? this.source.getTokenAt(this.position - 1)
                : undefined;
        this.tokenSpaceIndex =
            this.tokenIncludingSpace === undefined
                ? undefined
                : this.source.getTokenSpacePosition(this.tokenIncludingSpace);
        this.tokenExcludingSpace =
            typeof this.position === 'number'
                ? this.source.getTokenAt(this.position, false)
                : undefined;
    }

    getExpressionAt() {
        const start =
            this.position instanceof Node
                ? this.position
                : this.tokenExcludingSpace;
        if (start === undefined) return undefined;
        if (start instanceof Expression) return start;
        return this.source.root
            .getAncestors(start)
            .find((n): n is Expression => n instanceof Expression);
    }

    getNodeInside() {
        return isPosition(this.position)
            ? this.insideToken()
                ? this.tokenExcludingSpace
                : undefined
            : isNode(this.position)
              ? this.position
              : undefined;
    }

    getTokenPrior() {
        return this.tokenPrior;
    }

    getTokensPrior() {
        return this.tokenIncludingSpace
            ? this.source.getTokensBefore(this.tokenIncludingSpace)
            : undefined;
    }

    atBeginningOfTokenSpace() {
        return this.tokenSpaceIndex === this.position;
    }

    atTokenStart() {
        return (
            this.tokenIncludingSpace &&
            this.source.getTokenTextPosition(this.tokenIncludingSpace) ===
                this.position
        );
    }

    insideToken() {
        if (this.tokenExcludingSpace === undefined || !this.isPosition())
            return false;
        const start = this.source.getTokenTextPosition(
            this.tokenExcludingSpace,
        );
        const end = this.source.getTokenLastPosition(this.tokenExcludingSpace);
        return (
            start !== undefined &&
            end !== undefined &&
            this.position > start &&
            this.position < end
        );
    }

    atTokenEnd() {
        return (
            this.tokenPrior &&
            this.source.getTokenLastPosition(this.tokenPrior) === this.position
        );
    }

    /** The number that is selected, by itself or by its numeral: the one the
     *  blocks editor puts ▲▼ beside. Anything else adjustable has no ▲▼ of its
     *  own there, and keeps the pair in the side notes. */
    getSteppableNumber(): NumberLiteral | undefined {
        const at = this.position;
        if (!(at instanceof Node)) return undefined;
        const number =
            at instanceof Token ? this.source.root.getParent(at) : at;
        return number instanceof NumberLiteral &&
            (at === number || at === number.number)
            ? number
            : undefined;
    }

    getAdjustableLiteral(): Literal | undefined {
        const node =
            this.position instanceof Node
                ? this.position
                : this.tokenExcludingSpace;
        if (node) {
            return this.source.root
                .getSelfAndAncestors(node)
                .find(
                    (literal): literal is NumberLiteral | BooleanLiteral =>
                        (literal instanceof Translation &&
                            literal.getText().length === 1) ||
                        literal instanceof NumberLiteral ||
                        literal instanceof BooleanLiteral,
                );
        }
        return undefined;
    }

    betweenDelimiters() {
        const start =
            this.tokenExcludingSpace === undefined
                ? undefined
                : this.source.getTokenTextPosition(this.tokenExcludingSpace);
        const end =
            this.tokenExcludingSpace === undefined
                ? undefined
                : this.source.getTokenLastPosition(this.tokenExcludingSpace);
        return (
            start !== undefined &&
            end !== undefined &&
            typeof this.position === 'number' &&
            this.position > start &&
            this.position < end
        );
    }

    getCode() {
        return this.source.getCode();
    }

    getProgram() {
        return this.source.expression;
    }

    getToken(): Token | undefined {
        return this.tokenIncludingSpace;
    }

    getTokenExcludingSpace(): Token | undefined {
        return this.tokenExcludingSpace;
    }

    tokenAtHasPrecedingSpace(): boolean {
        return (
            this.tokenIncludingSpace !== undefined &&
            this.source.spaces.getSpace(this.tokenIncludingSpace).length > 0
        );
    }

    hasSpaceAfter(): boolean {
        if (this.tokenIncludingSpace === undefined) return false;
        const next = this.atTokenEnd()
            ? this.tokenIncludingSpace
            : this.source.getTokenAfterNode(
                  this.position instanceof Node
                      ? this.position
                      : this.tokenIncludingSpace,
              );
        if (next === undefined) return false;
        return this.source.spaces.getSpace(next).length > 0;
    }

    isEmptyLine() {
        return (
            typeof this.position === 'number' &&
            this.source.isEmptyLine(this.position)
        );
    }

    getLine() {
        return this.source.getLine(
            Array.isArray(this.position) ? this.position[1] : this.position,
        );
    }

    getNodesBetween() {
        const empty = { before: [], after: [] };

        // If the caret is a node, there is no notion of between.
        if (!this.isPosition() || this.tokenIncludingSpace === undefined)
            return empty;

        // Get the line number of the position.
        const lineNumber = this.source.getLine(this.position);
        if (lineNumber === undefined) return empty;

        const emptyLine = this.isEmptyLine();

        // If it's an index, then we want to find all of the nodes that could insert something at this position,
        // so we can make suggestions about what to put there. For example, consider this code and caret position.
        //
        // name|: 5
        //
        // This has the syntax tree
        // BIND
        //      docs []
        //      etc -
        //      aliases: [
        //          ALIAS
        //              semicolon -
        //              name TOKEN [ "name" ]
        //              lang -
        //      ]
        //      dot -
        //      type -
        //      colon: TOKEN
        //      expression: MEASUREMENT_LITERAL
        //
        // The caret is between the alias and the colon. Based on the grammar, we could insert
        //  • More characters on the right of the name
        //  • A LANGUAGE for the alias
        //  • Another ALIAS after this one
        //  • A type symbol and type after the ALIAS list
        //
        // What's an algorithm that can determine all of these possibilities?
        // Basically, we take the position, find the token that contains it,
        // and find all of the ancestors of that token whose first and last token index contain the position.
        // All of those nodes could possibly insert something.
        //
        // In the example above, the token that contains the index is the TOKEN,
        // and its ancestors ALIAS and BIND contain it. But other code before and after the BIND do not contain it.
        //
        // Then, each of ALIAS and BIND would take the child the position is after as input, and offer recommendations
        // of insertions. For example, ALIAS would get TOKEN as the node after, and then deduce from that that LANG
        // is the only possible insertion, then offer possible languages. Then BIND would get the ALIAS as the node after,
        // and deduce that it could insert another ALIAS, or a type and type symbol.
        // All of this logic would have to be in nodes, since only the nodes (and the grammar) know what insertions are valid.

        // Find the token whose space contains the current position. This is the token text to the right of the caret.
        const tokens = this.getProgram()
            .nodes()
            .filter((token) => token instanceof Token);
        const tokenAfter = this.source.getTokenWithSpaceAt(this.position);

        if (tokenAfter === undefined) return empty;

        // Find the token before the caret
        const tokenBefore =
            tokens[0] === tokenAfter
                ? undefined
                : tokens[tokens.indexOf(tokenAfter) - 1];

        // Make a list of parent/child nodes that are adjacent to the caret.
        const pairs: InsertionContext = { before: [], after: [] };

        // Start with the token after and find all nodes that contain this token's space.
        let node: Node | undefined | null = tokenAfter;
        while (node instanceof Node) {
            const firstToken = this.source.getFirstToken(node);
            if (
                firstToken === undefined ||
                !this.source.tokenSpaceContains(firstToken, this.position)
            )
                break;
            const parent: Node | undefined = this.source.root.getParent(node);
            if (
                parent &&
                (this.source.getLine(node) === lineNumber ||
                    (parent instanceof Block && emptyLine))
            )
                pairs.after.push(node);
            node = parent;
        }

        // Start with the token before and find all of the ancestors for which the token before is the last token in the node.
        if (tokenBefore !== undefined) {
            let node: Node | undefined | null = tokenBefore;
            while (node instanceof Node) {
                const parent: Node | undefined =
                    this.source.root.getParent(node);
                const nodeLineNumber = this.source.getLine(node);
                if (
                    nodeLineNumber === lineNumber ||
                    (parent instanceof Block && emptyLine)
                ) {
                    const nodesTokens = node.nodes(
                        (t): t is Token => t instanceof Token,
                    );
                    if (
                        parent &&
                        nodesTokens.length > 0 &&
                        nodesTokens[nodesTokens.length - 1] === tokenBefore
                    )
                        pairs.before.push(node);
                }
                node = parent;
            }
        }

        return pairs;
    }

    isEnd() {
        return (
            this.isIndex() &&
            this.position === this.source.getCode().getLength()
        );
    }

    isIndex() {
        return typeof this.position === 'number';
    }

    /** If the position is an index, return it, undefined otherwise. */
    getIndex(): number | undefined {
        return typeof this.position === 'number' ? this.position : undefined;
    }

    isSpace(c: string) {
        return /[\t\n ]/.test(c);
    }

    isTab(c: string) {
        return /[\t]/.test(c);
    }

    isNode(): this is { position: Node } {
        return this.position instanceof Node;
    }

    isPosition(): this is { position: number } {
        return typeof this.position === 'number';
    }

    isRange(): this is { position: [number, number] } {
        return Array.isArray(this.position);
    }

    isAtPropertyReference() {
        if (!this.isPosition()) return false;
        return this.source.getCode().at(this.position - 1) === PROPERTY_SYMBOL;
    }

    /** True if this caret's position is or is inside of the given node. */
    isIn(node: Node, includeEnd: boolean) {
        if (this.isNode())
            return (
                this.position === node ||
                this.source.root.hasAncestor(this.position, node)
            );
        const start = this.source.getNodeFirstPosition(node);
        const end = this.source.getNodeLastPosition(node);
        if (start === undefined || end === undefined) return false;
        const within = (at: number) =>
            start <= at && (includeEnd ? at <= end : at < end);
        if (this.isPosition()) return within(this.position);
        // A range is in a node when the node contains both of its ends. Returning
        // false for every range meant that selecting text collapsed every
        // reveal-at-caret at once — the `*…*` just inserted around a selection
        // re-hid itself, and a web link snapped back to a non-editable anchor.
        if (Array.isArray(this.position))
            return within(this.position[0]) && within(this.position[1]);
        return false;
    }

    /** Get the code position corresponding to the beginning of the given row.  */
    rowPosition(row: number): number | undefined {
        const lines = this.source.getCode().getLines();
        if (row < 0 || row >= lines.length) return undefined;
        let rowPosition = 0;
        for (const line of lines.slice(0, row))
            rowPosition += line.getLength() + 1;
        return rowPosition;
    }

    /** The index a vertical move starts from: a text position, a selection's
     *  moving end, or a node's first position. */
    private verticalOrigin(): number | undefined {
        const position = this.position;
        if (typeof position === 'number') return position;
        if (Array.isArray(position)) return position[1];
        return this.source.getNodeFirstPosition(position);
    }

    /**
     * Where a one-source-line step lands, with the line it lands on, or a reason
     * it can't. Past the last line or above the first, that's the end or start of
     * the source — unless the caret is already there, which is the only case in
     * which vertical movement genuinely has nowhere to go.
     */
    private lineVerticalTarget(
        direction: -1 | 1,
    ): { index: number; from: number; to: number } | LocaleTextAccessor {
        const noMove: LocaleTextAccessor = (l) =>
            l.ui.source.cursor.ignored.noMove;

        const origin = this.verticalOrigin();
        if (origin === undefined) return noMove;
        const line = this.source.getLine(origin);
        if (line === undefined) return noMove;

        const lines = this.source.getCode().getLines();
        const target = line + direction;
        if (target < 0 || target >= lines.length) {
            const boundary =
                direction < 0 ? 0 : this.source.getCode().getLength();
            return origin === boundary
                ? noMove
                : { index: boundary, from: boundary, to: boundary };
        }

        const from = this.rowPosition(target);
        const lineStart = this.rowPosition(line);
        const targetLine = lines[target];
        if (
            from === undefined ||
            lineStart === undefined ||
            targetLine === undefined
        )
            return noMove;
        const to = from + targetLine.getLength();
        // Keep the column, clamped to what the target line actually has.
        return { index: Math.min(from + (origin - lineStart), to), from, to };
    }

    /** The navigable blocks-mode point nearest `index` within [from, to]. */
    private nearestBlockPoint(
        index: number,
        from: number,
        to: number,
    ): Node | number | undefined {
        let best: Node | number | undefined = undefined;
        let bestDistance = Number.POSITIVE_INFINITY;
        for (const point of this.getBlockPositions()) {
            const at =
                typeof point === 'number'
                    ? point
                    : this.source.getNodeFirstPosition(point);
            if (at === undefined || at < from || at > to) continue;
            const distance = Math.abs(at - index);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = point;
            }
        }
        return best;
    }

    /**
     * Move one SOURCE line up or down, measuring nothing.
     *
     * The fallback whenever the rendered row model can't answer — the end of a
     * program, a row scrolled out of a virtualized window, a caret whose bar
     * isn't laid out yet — and the only vertical move that can be unit tested,
     * since the unit suite has no DOM and every rectangle there is zero.
     *
     * In blocks mode the landing snaps to a position `getBlockPositions()`
     * offers, so vertical movement can only reach where horizontal movement can.
     */
    moveLineVertical(
        direction: -1 | 1,
        blocks: boolean,
    ): Caret | LocaleTextAccessor {
        const target = this.lineVerticalTarget(direction);
        if (typeof target === 'function') return target;
        if (!blocks) return this.withPosition(target.index);
        const point = this.nearestBlockPoint(
            target.index,
            target.from,
            target.to,
        );
        return this.withPosition(point ?? target.index);
    }

    /** A one-line step applied to a selection's moving end, keeping its anchor. */
    expandLineVertical(direction: -1 | 1): Caret | LocaleTextAccessor {
        const position = this.position;
        const anchor =
            typeof position === 'number'
                ? position
                : Array.isArray(position)
                  ? position[0]
                  : undefined;
        if (anchor === undefined)
            return (l) => l.ui.source.cursor.ignored.noMove;

        const target = this.lineVerticalTarget(direction);
        if (typeof target === 'function') return target;
        // Collapse when the moving end lands back on the anchor; a zero-width
        // range renders neither a bar nor a highlight.
        return target.index === anchor
            ? this.withPosition(target.index)
            : this.withPosition([anchor, target.index]);
    }

    /**
     * Select the node the caret sits in — the token, or its parent when the token
     * is that parent's only leaf. What Shift+Arrow means inside a token in blocks
     * mode, where a text range can't survive: it produces the node selection that
     * {@link expandNode} then extends across siblings.
     */
    selectTokenNode(): Caret | LocaleTextAccessor {
        const noMove: LocaleTextAccessor = (l) =>
            l.ui.source.cursor.ignored.noMove;
        let token = this.tokenExcludingSpace ?? this.tokenPrior;
        // Never the program's end token: it has no text, so selecting it selects
        // nothing the creator can see. Take the last real token instead.
        const tokens = this.source.tokens;
        if (token !== undefined && token === tokens[tokens.length - 1])
            token = tokens.length > 1 ? tokens[tokens.length - 2] : undefined;
        if (token === undefined) return noMove;
        return this.withPosition(this.getParentOfOnlyChild(token));
    }

    left(sibling: boolean): Caret {
        return this.moveInlineText(sibling, -1);
    }
    right(sibling: boolean): Caret {
        return this.moveInlineText(sibling, 1);
    }

    nextNewline(direction: -1 | 1): Caret | undefined {
        if (typeof this.position !== 'number') return undefined;
        let pos = this.position;
        while (pos >= 0 && pos < this.source.getCode().getLength()) {
            pos += direction;
            if (this.source.getCode().at(pos) === '\n') break;
        }
        return this.withPosition(
            Math.min(Math.max(0, pos), this.source.getCode().getLength()),
        );
    }

    moveInlineText(sibling: boolean, direction: -1 | 1): Caret {
        // Map the direction onto an entry direction.
        const entry = direction > 0 ? 'next' : 'previous';
        if (this.isNode()) {
            // If sibling, then find the parent of the current node and choose it's sibling.
            // If there's no sibling in this direction, then do nothing.
            if (sibling) {
                const children = this.source.root
                    .getParent(this.position)
                    ?.getChildren();
                if (children === undefined) return this;
                const sibling =
                    children[children.indexOf(this.position) + direction];
                return sibling ? this.withPosition(sibling, entry) : this;
            }
            // If requesting the non-sibling, get the token after/before the current selection
            // in the depth first traversal of the search.
            else {
                // If there's an entry point, choose the corresponding next position to preserve a sense of directionality.
                // Otherwise, choose the first or last token of the currently selected node, moving before or past it.
                let start: boolean;
                let offset = 0;
                if (this.entry === undefined) start = direction < 0;
                else {
                    if (this.entry === 'next') {
                        if (entry === 'next') {
                            start = true;
                            offset = 1;
                        } else {
                            start = true;
                            offset = 0;
                        }
                    } else {
                        if (entry === 'next') {
                            start = false;
                            offset = 0;
                        } else {
                            start = false;
                            offset = -1;
                        }
                    }
                }

                const index = this.getTextPosition(start, offset);
                return index !== undefined
                    ? this.withPosition(index, entry)
                    : this;
            }
        } else if (this.isPosition() || this.isRange()) {
            const currentPosition =
                typeof this.position === 'number'
                    ? this.position
                    : this.position[1];

            // At the beginning or end? Do nothing.
            if (
                this.position ===
                (direction < 0 ? 0 : this.source.getCode().getLength())
            )
                return this;

            // At a token start and going next? Select the token.
            const token = this.source.getTokenAt(currentPosition, false);
            const tokenBefore = this.source.getTokenAt(
                currentPosition - 1,
                false,
            );

            // If we found a token and we're moving next and we're at the token's start, choose the token or its parent if it's an only child or a child of a placeholder
            if (
                token &&
                direction > 0 &&
                this.source.getTokenTextPosition(token) === this.position
            )
                return this.withPosition(
                    this.getParentOfOnlyChild(token),
                    entry,
                );
            // If we found a token before and we're moving before and we're at the token's end, choose the token or its parent if it's an only child or a child of a placeholder
            else if (
                tokenBefore &&
                direction < 0 &&
                this.source.getTokenLastPosition(tokenBefore) === this.position
            )
                return this.withPosition(
                    this.getParentOfOnlyChild(tokenBefore),
                    entry,
                );

            return this.withPosition(currentPosition + direction, entry);
        }
        // Some other mystery selection type? Do nothing.
        else return this;
    }

    /** A block editable token is a non-reference name, words, or a number.
     *  Input names and Language tag tokens are excluded — they're chosen via
     *  their respective menus, not free-typed. */
    static isTokenTextBlockEditable(
        token: Token,
        parent: Node | undefined,
    ): boolean {
        return (
            token.isSymbol(Sym.Words) ||
            token.isSymbol(Sym.Number) ||
            token.isSymbol(Sym.URL) ||
            (token.isSymbol(Sym.Name) &&
                parent !== undefined &&
                !(parent instanceof Reference) &&
                !(parent instanceof Input) &&
                !(parent instanceof Language))
        );
    }

    static isTokenBlockEditable(token: Token): boolean {
        return (
            token.isSymbol(Sym.Name) ||
            token.isSymbol(Sym.Operator) ||
            token.isSymbol(Sym.Words) ||
            token.isSymbol(Sym.Number) ||
            token.isSymbol(Sym.Text) ||
            token.isSymbol(Sym.Boolean) ||
            token.isSymbol(Sym.Placeholder)
        );
    }

    getBlockPositions(): (Node | number)[] {
        // This is a pure function of the (immutable) source, but horizontal
        // blocks-mode moves call it on every arrow press — so reuse the result
        // cached on the Source rather than recomputing the whole-program scan.
        const cached = this.source.getCachedBlockPositions();
        if (cached !== undefined) return cached;

        // Find all the tokens in a series of fields, for identifying positions before and after lists.
        function getFieldTokens(node: Node, fields: Field[]) {
            return fields
                .map((field) => node.getField(field.name))
                .filter((v) => v !== undefined)
                .map((v) =>
                    Array.isArray(v)
                        ? v.map((el) => el.leaves()).flat()
                        : v.leaves(),
                )
                .flat();
        }

        const points: (Node | number)[] = [];
        const nodes = this.source.expression.nodes();
        for (const node of nodes) {
            if (node instanceof Token) {
                const tokenParent = this.source.root.getParent(node);
                // In blocks mode, inline whitespace is not rendered — only blank
                // lines render (as .break divs). So the only navigable space
                // position is the BEGINNING of each empty line (the position just
                // after a newline whose line is blank or spaces/tabs only).
                // Trailing space, indentation, and tabs before a token have no
                // visual anchor and are excluded, so the caret never lands where
                // CaretView would draw it far from the code.
                const space = this.source.spaces.getSpace(node);
                const position = this.source.getTokenTextPosition(node);
                if (position !== undefined) {
                    const spaceStart = position - space.length;
                    for (let index = 0; index < space.length; index++) {
                        if (space.charAt(index) === '\n') {
                            const lineStart = spaceStart + index + 1;
                            if (this.source.isEmptyLine(lineStart))
                                points.push(lineStart);
                        }
                    }
                }

                // If the token's individual symbols are editable, include the many positions.
                if (Caret.isTokenTextBlockEditable(node, tokenParent)) {
                    const start = this.source.getTokenTextPosition(node);
                    const end = this.source.getTokenLastPosition(node);
                    if (start !== undefined && end !== undefined) {
                        for (let pos = start; pos <= end; pos++)
                            points.push(pos);
                    }
                }
                // If the token itself is editable and not an only child, add it to the list.
                else if (Caret.isTokenBlockEditable(node)) {
                    // If an only child or a placeholder, include it's parent, not the token itself.
                    if (
                        (tokenParent !== undefined &&
                            tokenParent.hasOneLeaf()) ||
                        tokenParent instanceof ExpressionPlaceholder
                    )
                        points.push(tokenParent);
                    else points.push(node);
                }
            }
            // If it's not a token, check it's grammar for insertion points.
            else {
                // Expression or type with a single child ? Include it.
                if (
                    (node instanceof Literal || node instanceof Name) &&
                    node.hasOneLeaf()
                )
                    points.push(node);

                // Inspect the grammar of the node for a list of insertion points.
                const grammar = node.getGrammar();
                for (const [index, field] of grammar.entries()) {
                    // If it's optionally empty field and it's empty, add a point to insert to it.
                    if (
                        field.kind.isOptional() &&
                        node.getField(field.name) === undefined
                    ) {
                        // Find the position of the empty field. This is either the position of the first token after it, or the last token before it if there is no token after it, or the position of the node if there are no tokens.
                        const tokensAfterField = getFieldTokens(
                            node,
                            grammar.slice(index + 1),
                        );
                        const firstTokenAfter = tokensAfterField.at(0);
                        if (firstTokenAfter) {
                            const firstPosition =
                                this.source.getTokenTextPosition(
                                    firstTokenAfter,
                                );
                            if (firstPosition !== undefined)
                                points.push(firstPosition);
                        } else {
                            const tokensBeforeField = getFieldTokens(
                                node,
                                grammar.slice(0, index),
                            );
                            const lastTokenBefore = tokensBeforeField.at(-1);
                            if (lastTokenBefore) {
                                const lastPosition =
                                    this.source.getTokenLastPosition(
                                        lastTokenBefore,
                                    );
                                if (lastPosition !== undefined)
                                    points.push(lastPosition);
                            } else {
                                const emptyPosition =
                                    this.source.getNodeFirstPosition(node);
                                if (emptyPosition) points.push(emptyPosition);
                            }
                        }
                    }
                    // If it's a list field, see if someting can be inserted in the list.
                    else if (field.kind instanceof ListOf) {
                        // Get the list values.
                        const values = node.getField(field.name);
                        if (Array.isArray(values)) {
                            // Add an insertion point for the beginning of the list.
                            const tokensBeforeField = getFieldTokens(
                                node,
                                grammar.slice(0, index),
                            );
                            const lastTokenBefore = tokensBeforeField.at(-1);
                            if (lastTokenBefore) {
                                const lastPosition =
                                    this.source.getTokenLastPosition(
                                        lastTokenBefore,
                                    );
                                if (lastPosition !== undefined)
                                    points.push(lastPosition);
                            } else {
                                const emptyPosition =
                                    this.source.getNodeFirstPosition(node);
                                if (emptyPosition) points.push(emptyPosition);
                            }

                            // No tokens before the list? See if there's a token in the list.
                            const firstValue = values[0];
                            if (firstValue !== undefined) {
                                const firstToken = firstValue.leaves().at(0);
                                if (firstToken) {
                                    const firstPosition =
                                        this.source.getTokenTextPosition(
                                            firstToken,
                                        );
                                    if (firstPosition !== undefined)
                                        points.push(firstPosition);
                                }
                            }
                            // No tokens before the list? See if there are tokens after.
                            const tokensAfterField = getFieldTokens(
                                node,
                                grammar.slice(index + 1),
                            );
                            const firstTokenAfter = tokensAfterField.at(0);
                            if (firstTokenAfter) {
                                const firstPosition =
                                    this.source.getTokenTextPosition(
                                        firstTokenAfter,
                                    );
                                if (firstPosition !== undefined)
                                    points.push(firstPosition);
                            }

                            // Then, go through each value of the list and add an insertion point after the last token of each element.
                            // But find the position of the whitespace after it.
                            for (const value of values) {
                                const tokens = value.leaves();
                                const lastToken = tokens.at(-1);
                                if (lastToken) {
                                    const lastPosition =
                                        this.source.getTokenLastPosition(
                                            lastToken,
                                        );

                                    if (lastPosition !== undefined) {
                                        const nextToken =
                                            this.source.getTokenAfterNode(
                                                lastToken,
                                            );
                                        const nextPosition = nextToken
                                            ? this.source.getTokenTextPosition(
                                                  nextToken,
                                              )
                                            : undefined;
                                        points.push(
                                            nextPosition ?? lastPosition,
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Remove duplicates, then sort by source position. Precompute each
        // point's position ONCE into a map so the comparator is O(1): the old
        // comparator called getNodeFirstPosition per comparison (O(N) each),
        // making the sort O(N · P log P) per call.
        const unique = Array.from(new Set(points));
        const positionOf = (point: Node | number) =>
            point instanceof Node
                ? point instanceof Token
                    ? (this.source.getTokenTextPosition(point) ?? 0)
                    : (this.source.getNodeFirstPosition(point) ?? 0)
                : point;
        const positions = new Map<Node | number, number>();
        for (const point of unique) positions.set(point, positionOf(point));
        const sorted = unique.sort((a, b) => {
            const aPosition = positions.get(a) ?? 0;
            const bPosition = positions.get(b) ?? 0;
            return aPosition === bPosition && typeof a === 'number'
                ? -1
                : aPosition - bPosition;
        });
        this.source.setCachedBlockPositions(sorted);
        return sorted;
    }

    /** Move to the next node or position in blocks mode. */
    moveInlineBlock(direction: -1 | 1): Caret | LocaleTextAccessor {
        // Find the current position.
        const currentPosition = isPosition(this.position)
            ? this.position
            : isRange(this.position)
              ? this.position[0]
              : direction < 0
                ? this.source.getNodeFirstPosition(this.position)
                : this.source.getNodeLastPosition(this.position);

        // No current position for some reason? No change;
        if (currentPosition === undefined)
            return (l) => l.ui.source.cursor.ignored.noMove;

        // Get all eligible caret positions in blocks mode, in the order in which
        // we'll search for the next position. getBlockPositions() returns a
        // cached array, so copy before reversing — reverse() mutates in place and
        // would corrupt the cache (sending later left-moves to the program start).
        const positions =
            direction < 0
                ? [...this.getBlockPositions()].reverse()
                : this.getBlockPositions();

        // Go through all of the eligible positions
        const onNode = this.isNode();
        for (const possible of positions) {
            const possibleIsIndex = typeof possible === 'number';
            const possibleIndex = possibleIsIndex
                ? possible
                : this.source.getNodeFirstPosition(possible);
            // Is this position after the current position, or at the same position, but moving from a node? This is the next position.
            if (
                possibleIndex !== undefined &&
                // Moving next?
                (direction > 0
                    ? // Is the possible index after the current index?
                      possibleIndex > currentPosition ||
                      // Is the possible index the same as the current index but we're currently on a node and the possible is an index?
                      (possibleIndex === currentPosition &&
                          onNode &&
                          possibleIsIndex) ||
                      // Are not on a node and the possible index is a node at the current position?
                      (!onNode &&
                          !possibleIsIndex &&
                          possibleIndex === currentPosition)
                    : // Moving previous?
                      // Is the possible index before the current position?
                      possibleIndex < currentPosition ||
                      // Is the current position a node and the possible index is at the node's first position?
                      (onNode &&
                          typeof possible === 'number' &&
                          possibleIndex === currentPosition))
            ) {
                return this.withPosition(possible);
            }
        }
        return (l) => l.ui.source.cursor.ignored.noMove;
    }

    /**
     * Extend (or shrink) a sibling selection by moving its focus one node along
     * its list, anchoring on the current node the first time. The keyboard
     * counterpart of a text range's expandInline, and refused at the ends of the
     * list rather than silently doing nothing.
     */
    expandNode(direction: -1 | 1): Caret | LocaleTextAccessor {
        if (!(this.position instanceof Node))
            return (l) => l.ui.source.cursor.ignored.noMove;
        const next = siblingOf(this.source.root, this.position, direction);
        if (next === undefined) return (l) => l.ui.source.cursor.ignored.noMove;
        // Anchor stays put, so moving back toward it shrinks the selection and
        // returning to it collapses the selection entirely.
        const anchor = this.anchor ?? this.position;
        return next === anchor
            ? this.withPosition(next).withoutRange()
            : this.withPosition(next).withRange(anchor);
    }

    expandInline(amount: number) {
        // Currently a position? Create a range with the current position as the start, and the end with the adjustment.
        if (isPosition(this.position)) {
            return this.withPosition([
                this.position,
                Math.max(
                    0,
                    Math.min(
                        this.position + amount,
                        this.source.getCode().getLength(),
                    ),
                ),
            ]);
        }
        // Already a range? Expand the end.
        else if (this.isRange()) {
            const [start, end] = this.position;
            return this.withPosition([
                start,
                Math.max(
                    0,
                    Math.min(end + amount, this.source.getCode().getLength()),
                ),
            ]);
        }
        // Node? Don't do anything.
        else return this;
    }

    atLineBoundary(start: boolean): Caret {
        let position = isNode(this.position)
            ? this.source.getNodeFirstPosition(this.position)
            : isPosition(this.position)
              ? this.position
              : this.position[0];

        if (position === undefined) return this;
        if (start) {
            if (this.source.code.at(position - 1) === '\n') return this;
            do {
                position--;
                if (this.source.code.at(position) === '\n')
                    return this.withPosition(position + 1);
            } while (position > 0);
            return this.withPosition(0);
        } else {
            if (this.source.code.at(position) === '\n') return this;
            do {
                position++;
                if (this.source.code.at(position) === '\n')
                    return this.withPosition(position);
            } while (position < this.source.code.getLength());
            return this.withPosition(this.source.code.getLength());
        }
    }

    atStart(): Caret {
        return this.withPosition(0);
    }

    atEnd(): Caret {
        return this.withPosition(this.source.code.getLength());
    }

    getParentOfOnlyChild(token: Token): Node {
        const parent = this.source.root.getParent(token);
        return parent && parent.hasOneLeaf() && parent.leaves()[0] === token
            ? parent
            : token;
    }

    getTextPosition(start: boolean, offset = 0): number | undefined {
        if (isNode(this.position)) {
            // Get the first or last token of the given node.
            const tokens = this.position.nodes(
                (n): n is Token => n instanceof Token,
            );
            const first = tokens[0];
            const last = tokens[tokens.length - 1];
            if (start && first) {
                const index = this.source.getTokenTextPosition(first);
                if (index !== undefined) return index + offset;
            } else if (!start && last) {
                const index = this.source.getTokenTextPosition(last);
                if (index !== undefined)
                    return index + last.getTextLength() + offset;
            }
            return undefined;
        } else if (isPosition(this.position)) return this.position;
        else return this.position[0];
    }

    getPlaceholderAtPosition(position: number): Node | undefined {
        // Get the token at the position.
        const tokenAtPosition = this.source.getTokenAt(position, false);
        if (tokenAtPosition === undefined) return undefined;
        // If the token is a placeholder token, get the placeholder ancestor it's in.
        if (tokenAtPosition.isSymbol(Sym.Placeholder))
            return this.source.root
                .getAncestors(tokenAtPosition)
                .find((a) => a.isPlaceholder());
        else return undefined;
    }

    withPosition(
        position: CaretPosition,
        entry?: Entry,
        /** Goal pixel-x to remember for visual vertical movement. Omitted by all
         *  non-vertical callers, which clears it (the desired reset). */
        visualColumn?: number,
    ): Caret {
        if (
            (typeof position === 'number' && isNaN(position)) ||
            (Array.isArray(position) &&
                (isNaN(position[0]) || isNaN(position[1])))
        ) {
            console.error('NaN on caret set!');
            console.trace();
            return this;
        }
        // No anchor is passed on purpose: repositioning collapses a selection,
        // the same rule visualColumn follows. Everything that means to keep a
        // selection goes through withRange instead.
        return new Caret(
            this.source,
            typeof position === 'number'
                ? Math.max(
                      0,
                      Math.min(position, this.source.getCode().getLength()),
                  )
                : position,
            entry ?? this.entry,
            this.addition,
            visualColumn,
        );
    }

    // The with* transforms below all preserve visualColumn (the visual goal
    // column). Only withPosition (an explicit reposition) and the edit
    // constructors reset it, so it survives the incidental transforms applied
    // when committing a caret (e.g. Editor.handleEdit) yet still clears the
    // moment a non-vertical command repositions the caret. See visualColumn.

    withSource(source: Source) {
        // A reparse only preserves node identity where the hash-reuse pass
        // matched, so a selection whose ends didn't survive is dropped rather
        // than carried as a pair of nodes the new source has never heard of.
        const anchor =
            this.anchor !== undefined &&
            source.has(this.anchor) &&
            this.position instanceof Node &&
            source.has(this.position)
                ? this.anchor
                : undefined;
        return new Caret(
            source,
            this.position,
            this.entry,
            this.addition,
            this.visualColumn,
            anchor,
        );
    }

    withEntry(entry: Entry) {
        return new Caret(
            this.source,
            this.position,
            entry,
            this.addition,
            this.visualColumn,
            this.anchor,
        );
    }

    withAddition(addition: Node | undefined) {
        return new Caret(
            this.source,
            this.position,
            this.entry,
            addition,
            this.visualColumn,
            this.anchor,
        );
    }

    withoutAddition() {
        return new Caret(
            this.source,
            this.position,
            this.entry,
            undefined,
            this.visualColumn,
            this.anchor,
        );
    }

    /** Clear the visual goal column, so the next vertical move recomputes it from
     *  the current position. Applied to the result of every non-vertical command
     *  (e.g. left/right/home/end), so any horizontal move updates the goal column
     *  — including no-op moves at a boundary that return the caret unchanged. */
    withoutVisualColumn(): Caret {
        return this.visualColumn === undefined
            ? this
            : new Caret(
                  this.source,
                  this.position,
                  this.entry,
                  this.addition,
                  undefined,
                  this.anchor,
              );
    }

    /**
     * This caret with a contiguous sibling selection running from `anchor` to the
     * current node position. Returns this caret unchanged when the two aren't
     * siblings in one list field, so an invalid selection can never be built.
     */
    withRange(anchor: Node): Caret {
        if (
            !(this.position instanceof Node) ||
            getSiblingRange(this.source.root, anchor, this.position) ===
                undefined
        )
            return this;
        return new Caret(
            this.source,
            this.position,
            this.entry,
            this.addition,
            this.visualColumn,
            anchor,
        );
    }

    /** This caret with any selection collapsed to its focus node. */
    withoutRange(): Caret {
        return this.anchor === undefined
            ? this
            : new Caret(
                  this.source,
                  this.position,
                  this.entry,
                  this.addition,
                  this.visualColumn,
                  undefined,
              );
    }

    /**
     * The text span a node selection covers, from the first selected node's start
     * to the last one's end. Because a selection is always a contiguous run, this
     * is exactly the text between them, which is what lets copying and the screen
     * reader's native field selection reuse the text-range paths unchanged.
     */
    getSelectionSpan(): [number, number] | undefined {
        const selected = this.getSelectedNodes();
        const firstNode = selected[0];
        const lastNode = selected.at(-1);
        if (firstNode === undefined || lastNode === undefined) return undefined;
        const start = this.source.getNodeFirstPosition(firstNode);
        const end = this.source.getNodeLastPosition(lastNode);
        return start === undefined || end === undefined
            ? undefined
            : [start, end];
    }

    /** True if more than one node is selected. */
    isRangeOfNodes(): this is { position: Node } {
        return this.anchor !== undefined && this.position instanceof Node;
    }

    /** The sibling run this caret selects, if it selects more than one node. */
    getSelectedRange(): SiblingRange | undefined {
        return this.anchor !== undefined && this.position instanceof Node
            ? getSiblingRange(this.source.root, this.anchor, this.position)
            : undefined;
    }

    /**
     * Every node this caret selects, in document order: the whole run when there
     * is one, the single node when the position is a node, and nothing when the
     * caret is a text position or range.
     */
    getSelectedNodes(): Node[] {
        const range = this.getSelectedRange();
        if (range) return nodesInRange(range);
        return this.position instanceof Node ? [this.position] : [];
    }

    insertNode(node: Node, offset: number): Edit | undefined {
        // A run of selected nodes is replaced by the inserted node, the way a
        // single selected node is. Removal first, then the ordinary text insert.
        const range = this.getSelectedRange();
        if (range !== undefined) {
            const removal = withoutRun(this.source, range);
            if (removal === undefined) return undefined;
            return new Caret(
                removal.source,
                removal.position,
                undefined,
                undefined,
            ).insertNode(node, offset);
        }
        if (isNode(this.position)) {
            const position = this.source.getNodeFirstPosition(this.position);
            if (position === undefined) return undefined;

            const newSource = this.source.replace(this.position, node);
            return [
                newSource,
                new Caret(newSource, position + offset, undefined, node),
            ];
        } else if (isRange(this.position)) {
            let newSource: Source | undefined = this.source;
            const [start, end] = this.position;
            // Without selection
            newSource = newSource.withoutGraphemesBetween(start, end);
            if (newSource === undefined) return undefined;
            // With node text
            newSource = newSource.withGraphemesAt(
                node.toWordplay(getPreferredSpaces(node)),
                start,
            );
            if (newSource === undefined) return undefined;
            return [
                newSource,
                new Caret(newSource, start + offset, undefined, node),
            ];
        } else {
            const position = this.position;
            if (position === undefined) return;
            const newSource = this.source.withGraphemesAt(
                node.toWordplay(getPreferredSpaces(node)),
                position,
            );
            if (newSource === undefined) return undefined;

            return [
                newSource,
                new Caret(
                    newSource,
                    position + offset,
                    undefined,
                    newSource.getTokenAt(position),
                ),
            ];
        }
    }

    /** Insert text at the current position. If complete is true, will automatically close a delimited symbol. */
    insert(
        text: string,
        // Whether in blocks mode, meaning no syntax errors allowed.
        blocks: boolean,
        project: Project,
        complete = true,
        // Called when a blocks-mode insertion is rejected because it would introduce conflicts, with
        // those conflicts and the source that would have resulted. Lets callers (e.g. paste) explain why.
        onBlockReject?: (conflicts: Conflict[], source: Source) => void,
        // When true (used by paste in blocks mode), replace any placeholders in the inserted region
        // with their type's default expression, so pasted code evaluates without a placeholder
        // exception — the same behavior as dropping a concept from the palette.
        fillPlaceholders = false,
    ): Edit | ProjectRevision | LocaleTextAccessor {
        // Normalize the mystery string, ensuring it follows Unicode normalization form.
        text = text.normalize();

        // Several nodes selected? Remove the run first and insert where it was,
        // the same two steps a selected text range takes. Routed through delete
        // so the blocks-mode soundness gate applies to the removal too.
        if (this.getSelectedRange() !== undefined) {
            const removal = this.delete(project, false, blocks);
            if (removal === undefined)
                return (l) => l.ui.source.cursor.ignored.noInsert;
            if (!Array.isArray(removal)) return removal;
            return removal[1].insert(
                text,
                blocks,
                project,
                complete,
                onBlockReject,
                fillPlaceholders,
            );
        }

        if (blocks) {
            // Don't permit tabs or newlines unless inside a block editable token.
            if (text == '\t')
                return (l) => l.ui.source.cursor.ignored.blockSpace;
        }

        // See if it's a rename.
        const renameEdit = project
            ? this.insertRename(text, project)
            : undefined;
        if (renameEdit) return [renameEdit[0], renameEdit[1]];

        let newSource: Source | undefined;
        let newPosition: number | Node;
        let originalPosition: number;

        // Does this insertion complete a delimiter? Just advance the caret.
        if (this.insertionCompletesDelimiter(text))
            return [this.source, this.withPosition(this.position + 1)];

        // Before doing insertion, see if a node is selected, and if so, wrap or remove it.
        if (this.position instanceof Node) {
            // Is this a placeholder being replaced with numbers? Replace it, preserving units.
            if (
                tokens(text)[0]?.isSymbol(Sym.Number) === true &&
                this.position instanceof ExpressionPlaceholder &&
                this.position.type instanceof NumberType &&
                this.position.type.unit instanceof Unit
            ) {
                newSource = this.source.replace(
                    this.position,
                    new NumberLiteral(
                        new Token(text, Sym.Number),
                        this.position.type.unit.clone(),
                    ),
                );
                newPosition =
                    (this.source.getNodeFirstPosition(this.position) ?? 0) + 1;
                return [
                    newSource,
                    this.withSource(newSource).withPosition(newPosition),
                ];
            }

            // Typing a number over a selected number in blocks changes only the
            // number: losing the unit or percent would silently change its meaning.
            if (
                blocks &&
                this.position instanceof NumberLiteral &&
                isLoneNumber(text)
            ) {
                const start = this.source.getNodeFirstPosition(this.position);
                if (start !== undefined) {
                    const percent =
                        this.position.isPercent() && !text.endsWith('%');
                    const literal = this.position.withNumber(
                        new Token(percent ? `${text}%` : text, Sym.Number),
                    );
                    const revised = this.source.replace(this.position, literal);
                    return [
                        revised,
                        this.withSource(revised)
                            .withPosition(
                                start + new UnicodeString(text).getLength(),
                            )
                            .withAddition(literal),
                    ];
                }
            }

            // Is this a placeholder and we're typing space? Do nothing
            if (
                this.position instanceof ExpressionPlaceholder &&
                text === ' '
            ) {
                return this;
            }

            // Try wrapping the node
            const wrap = this.wrap(project, text, blocks);
            if (wrap !== undefined) {
                // Wraps are grammar-built, but blocks mode still applies the standard gate so no
                // edit path can slip a structural break through.
                if (
                    blocks &&
                    Array.isArray(wrap) &&
                    wrap[0] instanceof Source
                ) {
                    const conflicts = project.getNewConflicts(
                        this.source,
                        wrap[0],
                    );
                    if (conflicts.length > 0) {
                        onBlockReject?.(conflicts, wrap[0]);
                        return (l) => l.ui.source.cursor.ignored.noError;
                    }
                }
                return wrap;
            }

            // If that didn't do anything, try deleting the node.
            const edit = this.deleteNode(this.position, false, project);
            // If that didn't do anything, do nothing; it's not removeable.
            if (edit === undefined)
                return (l) => l.ui.source.cursor.ignored.noDelete;
            if (!Array.isArray(edit)) return edit;
            const [source, caret] = edit;
            if (!isPosition(caret.position))
                return (l) => l.ui.source.cursor.ignored.noDelete;

            // Otherwise, we deleted it! Update the source and position.
            newSource = source;
            newPosition = caret.position;
            originalPosition = caret.position;
        }
        // If it's a single position, do nothing.
        else if (isPosition(this.position)) {
            newSource = this.source;
            newPosition = this.position;
            originalPosition = this.position;
        }
        // If it's a range, delete the range.
        else {
            // Swap if out of order.
            let [start, end] = this.position;
            if (start > end) {
                const temp = start;
                start = end;
                end = temp;
            }
            if (start === end) {
                newSource = this.source;
                newPosition = start;
                originalPosition = start;
            } else {
                const edit = this.source.withoutGraphemesBetween(start, end);
                if (edit === undefined)
                    return (l) => l.ui.source.cursor.ignored.noDelete;
                newSource = edit;
                newPosition = start;
                originalPosition = start;
            }
        }

        // Construct a new caret based on the revision.
        const newCaret = this.withSource(newSource).withPosition(newPosition);

        // Let's see if we should do any delimiter completion before we insert.
        const completion = complete
            ? completeInsertion(project, newCaret, text, blocks)
            : undefined;

        // Update the source, position, and text of delimiter completion, if there is one.
        if (completion) {
            const [newSource, newPosition] = completion;

            // Finally, if we're in blocks mode, verify that the insertion was valid.
            if (blocks) {
                const conflicts = project.getNewConflicts(
                    this.source,
                    newSource,
                );
                if (conflicts.length > 0) {
                    onBlockReject?.(conflicts, newSource);
                    return (l) => l.ui.source.cursor.ignored.noError;
                }
            }

            return [
                newSource,
                this.withSource(newSource).withPosition(newPosition),
            ];
        }
        // No autocomplete,
        else {
            // Insert the possibly revised text.
            const lengthBeforeInsert = newSource.getCode().getLength();
            newSource = newSource.withGraphemesAt(text, newPosition);

            // Did we somehow get no source? Bail.
            if (newSource === undefined)
                return (l) => l.ui.source.cursor.ignored.noInsert;

            // What's the new token we added?
            const newToken = newSource.getTokenAt(originalPosition, false);

            // Advance by however many graphemes were actually added. Combining characters
            // (e.g., Hindi vowel signs) merge with the preceding grapheme rather than
            // adding a new one, so the source length may not grow by UnicodeString(text).getLength().
            newPosition =
                newPosition +
                (newSource.getCode().getLength() - lengthBeforeInsert);

            // When pasting Wordplay code in blocks mode, fill any placeholders in the just-inserted
            // region with reasonable typed defaults — the same behavior as dropping a concept from the
            // palette — so the pasted code evaluates immediately instead of throwing a placeholder
            // exception. We scope to the inserted character range so placeholders elsewhere in the
            // source are untouched, and leave placeholders whose type has no default for the creator.
            if (blocks && fillPlaceholders) {
                const insertedEnd = newPosition;
                const insertedSource = newSource;
                const context = project
                    .withSource(this.source, insertedSource)
                    .getContext(insertedSource);
                const locales = project.getLocales();
                const pairs = insertedSource.expression
                    .nodes(
                        (n): n is ExpressionPlaceholder =>
                            n instanceof ExpressionPlaceholder,
                    )
                    .filter((placeholder) => {
                        const pos =
                            insertedSource.getNodeFirstPosition(placeholder);
                        return (
                            pos !== undefined &&
                            pos >= originalPosition &&
                            pos < insertedEnd
                        );
                    })
                    .map((placeholder) => {
                        const def = ExpressionPlaceholder.getDefaultExpressions(
                            placeholder,
                            context,
                            locales,
                        )[0];
                        return def ? ([placeholder, def] as const) : undefined;
                    })
                    .filter(
                        (
                            pair,
                        ): pair is readonly [
                            ExpressionPlaceholder,
                            Expression,
                        ] => pair !== undefined,
                    );
                if (pairs.length > 0) {
                    let filled = insertedSource;
                    // Successive replace() is valid: each untouched placeholder keeps its identity
                    // until it is itself replaced (clone only rebuilds the path to the replaced node).
                    for (const [placeholder, def] of pairs)
                        filled = filled.replace(placeholder, def);
                    // Land the caret on the first still-empty placeholder in the pasted region, or just
                    // past the paste if all were filled. Filling changes the source length, so adjust.
                    const regionEnd =
                        insertedEnd +
                        (filled.getCode().getLength() -
                            insertedSource.getCode().getLength());
                    const remaining = filled.expression
                        .nodes(
                            (n): n is ExpressionPlaceholder =>
                                n instanceof ExpressionPlaceholder,
                        )
                        .find((placeholder) => {
                            const pos =
                                filled.getNodeFirstPosition(placeholder);
                            return (
                                pos !== undefined &&
                                pos >= originalPosition &&
                                pos <= regionEnd
                            );
                        });
                    newSource = filled;
                    newPosition = remaining ?? regionEnd;
                }
            }

            // Finally, if we're in blocks mode, verify that the insertion was valid.
            if (blocks) {
                const conflicts = project.getNewConflicts(
                    this.source,
                    newSource,
                );
                if (conflicts.length > 0) {
                    onBlockReject?.(conflicts, newSource);
                    return (l) => l.ui.source.cursor.ignored.noError;
                }
            }

            return [
                newSource,
                new Caret(newSource, newPosition, undefined, newToken),
            ];
        }
    }

    insertRename(text: string, project: Project) {
        // In a name or just after name that's part of a reference or a bind? Try to do a rename instead of an edit.
        if (typeof this.position !== 'number') return undefined;

        // Are we in the middle of a name or at it's end?
        const rename = this.tokenExcludingSpace?.isSymbol(Sym.Name)
            ? this.tokenExcludingSpace
            : this.tokenPrior?.isSymbol(Sym.Name) && this.atTokenEnd()
              ? this.tokenPrior
              : undefined;
        const renameParent = rename
            ? this.source.root.getParent(rename)
            : undefined;
        if (!(renameParent instanceof Name)) return undefined;

        let start: number | undefined;
        let newName: string | undefined;

        if (rename === this.tokenExcludingSpace && this.tokenExcludingSpace) {
            start = this.source.getTokenTextPosition(this.tokenExcludingSpace);
            newName =
                start === undefined
                    ? undefined
                    : this.tokenExcludingSpace
                          .getText()
                          .substring(0, this.position - start) +
                      text +
                      this.tokenExcludingSpace
                          .getText()
                          .substring(this.position - start);
        } else if (rename === this.tokenPrior && this.tokenPrior) {
            start = this.source.getTokenTextPosition(this.tokenPrior);
            newName = this.tokenPrior.getText() + text;
        }

        if (start !== undefined && newName && isName(newName)) {
            const edit = this.rename(
                renameParent,
                newName,
                project,
                this.position - start + new UnicodeString(text).getLength(),
            );
            if (edit) return edit;
        }
    }

    // If the character we're inserting is already immediately after the caret and is a matched closing deimiter, don't insert, just move the caret forward.
    // We handle three cases: a text-like token's own closing delimiter, discrete matched tokens
    // ([], {}, ()), and the doubled character auto-close leaves for a self-closing delimiter.
    insertionCompletesDelimiter(text: string): this is { position: number } {
        return (
            this.isPosition() &&
            this.tokenIncludingSpace !== undefined &&
            // Is what's being typed a closing delimiter?
            text in DelimiterOpenByClose &&
            // Is the text being typed what's already there?
            text === this.source.code.at(this.position) &&
            // Is what's being typed the closing delimiter of the text-like token the caret is in?
            // The token holds its own delimiters (a text literal, a pattern's text), so we check
            // that it opens with this close's opening delimiter and ends where the caret is.
            (this.closesTokenAtCaret(
                this.tokenIncludingSpace,
                text,
                this.position,
            ) ||
                // Is what's being typed a closing delimiter of an open delimiter?
                (this.tokenIncludingSpace.getText() in DelimiterOpenByClose &&
                    this.source.getMatchedDelimiter(
                        this.tokenIncludingSpace,
                    ) !== undefined) ||
                // Is the caret between a doubled self-closing delimiter, the state auto-close
                // leaves for a delimiter whose open and close are the same character? Those live
                // inside larger tokens (a `//` escape is part of a markup Words token, so the arms
                // above never see it), and typing over nets the same text either way.
                (DelimiterCloseByOpen[text] === text &&
                    this.source.code.at(this.position - 1) === text))
        );
    }

    /** True if typing the given close would duplicate the closing delimiter the token at the caret already ends with. */
    private closesTokenAtCaret(
        token: Token,
        close: string,
        position: number,
    ): boolean {
        const open = TextOpenByTextClose[close];
        return (
            open !== undefined &&
            // Text literals and a pattern's text are the tokens that carry their own delimiters.
            (token.isSymbol(Sym.Text) || token.isSymbol(Sym.PatternText)) &&
            token.getText().startsWith(open) &&
            this.source.getTokenLastPosition(token) === position + 1
        );
    }

    /** The words token the caret is in or immediately after, if any. Words appear both in markup and in text literals. */
    getWordsTokenAtCaret(): Token | undefined {
        if (
            this.tokenExcludingSpace !== undefined &&
            this.tokenExcludingSpace.isSymbol(Sym.Words) &&
            !this.betweenDelimiters()
        )
            return this.tokenExcludingSpace;
        if (
            this.tokenPrior !== undefined &&
            this.tokenPrior.isSymbol(Sym.Words)
        )
            return this.tokenPrior;
        return undefined;
    }

    isInsideWords() {
        return this.getWordsTokenAtCaret() !== undefined;
    }

    /** True if the caret is in the content of a text literal or markup, where a delimiter typed is
     * just a character of prose. Content with anything in it has a words token; empty content has
     * none, and is recognized by the caret sitting just before a closing delimiter whose open precedes it. */
    isInsideContent(): boolean {
        if (this.isInsideWords()) return true;
        const token = this.tokenIncludingSpace;
        if (
            !this.isPosition() ||
            token === undefined ||
            !(
                token.isSymbol(Sym.Text) ||
                token.isSymbol(Sym.Doc) ||
                token.isSymbol(Sym.Formatted)
            )
        )
            return false;
        const open = this.source.getMatchedDelimiter(token);
        const openPosition =
            open === undefined
                ? undefined
                : this.source.getTokenTextPosition(open);
        return openPosition !== undefined && openPosition < this.position;
    }

    /** True if the caret is in words that are part of markup, where formatting has meaning — as opposed to text literal words.
     * We find the nearest Markup or Translation ancestor so that nesting (e.g., a text literal inside a doc's example) resolves correctly. */
    isInsideMarkupWords() {
        const words = this.getWordsTokenAtCaret();
        if (words === undefined) return false;
        const container = this.source.root
            .getAncestors(words)
            .find(
                (ancestor) =>
                    ancestor instanceof Markup ||
                    ancestor instanceof Translation,
            );
        return container instanceof Markup;
    }

    /**
     * True if the caret sits between the two halves of a doubled code delimiter
     * (`\\`) in markup. That position is prose by tokenization — doubling escapes a
     * markup symbol, so `\\` lexes as words — but it is code by intent: anything
     * inserted there splits the pair into an example's delimiters. It is also the
     * transient state the completer itself creates when a `\\` is typed. Without
     * this, typing `\\~⊥\\` yields `\\~⊥~\\`, because the `~` pairs as markup
     * formatting a keystroke before the position becomes code.
     */
    isBetweenCodeDelimiters(): boolean {
        if (!this.isPosition()) return false;
        const token = this.tokenExcludingSpace;
        if (token === undefined || !token.isSymbol(Sym.Words)) return false;
        if (token.getText() !== CODE_SYMBOL + CODE_SYMBOL) return false;
        const start = this.source.getTokenTextPosition(token);
        return start !== undefined && this.position === start + 1;
    }

    isPlaceholderNode() {
        return this.position instanceof Node && this.position.isPlaceholder();
    }

    /** If the caret is a node, set the position to its first index */
    enter(blocks: boolean) {
        if (this.position instanceof Node) {
            const parent = this.source.root.getParent(this.position);
            // Token? Set a position.
            if (this.position instanceof Token) {
                if (
                    blocks &&
                    !Caret.isTokenTextBlockEditable(this.position, parent)
                )
                    return false;

                const index = this.source.getTokenTextPosition(this.position);
                return index !== undefined
                    ? this.withPosition(index + 1)
                    : this;
            }
            // Not a token? Choose the first, child, unless there's only one child and it's a token.
            else {
                const children = this.position.getChildren();
                const leaves = this.position.leaves();
                const first = children[0];
                if (first === undefined) return this;
                if (first instanceof Token && leaves.length === 1) {
                    if (
                        blocks &&
                        !Caret.isTokenTextBlockEditable(first, parent)
                    )
                        return false;
                    const index = this.source.getTokenTextPosition(first);
                    return index !== undefined
                        ? this.withPosition(index + 1)
                        : this;
                } else
                    return this.withPosition(
                        this.position.getChildren()[0] ?? this.position,
                    );
            }
        } else return this;
    }

    replace(old: Node, replacement: string): Edit | undefined {
        const range = this.source.getRange(old);
        if (range === undefined) return;
        const newCode = replacement;

        const newSource = this.source
            .withoutGraphemesBetween(range[0], range[1])
            ?.withGraphemesAt(newCode, range[0]);

        if (newSource === undefined) return;

        const newPosition = range[0] + newCode.length;

        return [
            newSource,
            new Caret(
                newSource,
                newPosition,
                undefined,
                newSource.getTokenAt(newPosition),
            ),
        ];
    }

    /**
     *
     * @param edited The name or reference that was edited
     * @param newName The new name
     * @param project The project being edited
     * @param offset How far from the start of the edited name to move the cursor. Relative to the name since the name's source positions are not stable since many names can change.
     * @returns A revised project and caret, or nothing
     */
    rename(
        edited: Reference | Name,
        newName: string,
        project: Project,
        offset: number,
    ): [Project, Caret, Name] | undefined {
        let name: Name | undefined;
        let definition: Definition | undefined;
        // If the edited thing is a reference, find it's definition and the corresponding name that was edited.
        if (edited instanceof Reference) {
            definition = edited.resolve(project.getContext(this.source));
            name = definition?.names.names.find(
                (n) => n.getName() === edited.getName(),
            );
        }
        // If it was a name, find the definition that the name is naming
        else {
            name = edited;
            definition = this.source.root
                .getAncestors(edited)
                .find(
                    (node): node is Definition =>
                        node instanceof DefinitionExpression ||
                        node instanceof Bind ||
                        node instanceof TypeVariable,
                );
            // Rename
        }

        // If we found both a name and a definition, find all of the references to the definition
        if (name && definition) {
            const references = project
                .getSources()
                .map((source) =>
                    source
                        .nodes()
                        .filter(
                            (node): node is Reference | NameType =>
                                (node instanceof Reference ||
                                    node instanceof NameType) &&
                                node.resolve(project.getContext(source)) ===
                                    definition &&
                                node.getName() === name?.getName(),
                        ),
                )
                .flat();

            // Remember which source we're editing.
            const sourceIndex = project.getSources().indexOf(this.source);

            // Make a new name
            const revisedName = name.withName(newName);

            // Rename the name and all the references
            const revisions: [Node, Node][] = [
                [name, revisedName],
                ...references.map((ref): [Node, Node] => [
                    ref,
                    ref.withName(newName),
                ]),
            ];

            // Revise the project and get the corresponding revised source.
            const revisedProject = project.withRevisedNodes(revisions);
            const revisedSource = revisedProject.getSources()[sourceIndex];
            if (revisedSource === undefined) return undefined;

            // Find the new source position of the edited name so we can find the new position of the caret.
            const editedRevision = revisions.find(
                (revision) => revision[0] === edited,
            );
            // Bail if we couldn't find it for some reason.
            if (editedRevision === undefined) return undefined;
            const firstName = editedRevision[1]
                .leaves()
                .find((t) => t.isSymbol(Sym.Name));
            if (firstName === undefined) return undefined;
            const start = revisedSource.getTokenTextPosition(firstName);
            // Bail if we couldn't find the start position for some reason.
            if (start === undefined) return undefined;

            // Return the revised project and caret position.
            return [
                revisedProject,
                this.withSource(revisedSource).withPosition(start + offset),
                revisedName,
            ];
        }
    }

    /**
     * Remove content in the specified direction at the current position
     * @param project The project being edited
     * @param forward If true, delete content after caret, otherwise delete content before caret.
     */
    delete(
        project: Project,
        forward: boolean,
        validOnly: boolean,
    ): Edit | ProjectRevision | LocaleTextAccessor | undefined {
        const offset = forward ? 0 : -1;

        // Several nodes selected? Remove the whole run in one edit. Checked first,
        // since a run is also a node position and would otherwise delete only its
        // focus. withoutRun does the space bookkeeping a per-node removal gets
        // wrong (see siblingRange).
        const range = this.getSelectedRange();
        if (range !== undefined) {
            if (!rangeIsRemovable(range))
                return (l) => l.ui.source.cursor.ignored.noDelete;
            const removal = withoutRun(this.source, range);
            if (removal === undefined)
                return (l) => l.ui.source.cursor.ignored.noDelete;
            // Blocks mode holds a bulk removal to the same soundness gate as
            // every other edit there.
            if (
                validOnly &&
                project.getNewConflicts(this.source, removal.source).length > 0
            )
                return (l) => l.ui.source.cursor.ignored.noError;
            return [
                removal.source,
                new Caret(
                    removal.source,
                    removal.position,
                    undefined,
                    undefined,
                ),
            ];
        }

        // In blocks, the space between two list items isn't something to delete:
        // removing it joins `3 5` into 35, which is legal and so never refused.
        if (validOnly) {
            const item = this.deleteListItemBeside(project, forward);
            if (item !== undefined) return item;
        }

        // If the position is a number, see if this is a rename
        if (isPosition(this.position)) {
            // Otherwise, figure out what to delete.
            // Are we in the middle of a name or at it's end?
            const rename = forward
                ? this.tokenExcludingSpace?.isSymbol(Sym.Name) &&
                  !this.atTokenEnd()
                    ? this.tokenExcludingSpace
                    : undefined
                : this.tokenExcludingSpace?.isSymbol(Sym.Name) &&
                    !this.atTokenStart()
                  ? this.tokenExcludingSpace
                  : this.tokenPrior?.isSymbol(Sym.Name) && this.atTokenEnd()
                    ? this.tokenPrior
                    : undefined;
            const renameParent = rename
                ? this.source.root.getParent(rename)
                : undefined;
            // If the name token is in a name or reference and the name being backspaced is more than one character, then try to rename.
            if (
                renameParent instanceof Name &&
                // Disabled  reference renaming, it's annoying.
                // || renameParent instanceof Reference
                // Don't rename if we're deleting the whole name.
                rename &&
                rename?.getTextLength() > 1
            ) {
                let start: number | undefined;
                let newName: string | undefined;

                // Are we deleting in the the middle of the name?
                if (
                    rename === this.tokenExcludingSpace &&
                    this.tokenExcludingSpace
                ) {
                    // Remember the offset of the caret
                    start = this.source.getTokenTextPosition(
                        this.tokenExcludingSpace,
                    );
                    newName =
                        start !== undefined
                            ? this.tokenExcludingSpace
                                  .getText()
                                  .substring(
                                      0,
                                      this.position -
                                          start +
                                          (forward ? 0 : -1),
                                  ) +
                              this.tokenExcludingSpace
                                  .getText()
                                  .substring(
                                      this.position - start + (forward ? 1 : 0),
                                  )
                            : undefined;
                }
                // If we're backspacing the end of the name...
                else if (rename === this.tokenPrior && this.tokenPrior) {
                    // Remmeber position at the end of the token
                    start = this.source.getTokenTextPosition(this.tokenPrior);
                    newName = this.tokenPrior
                        .getText()
                        .substring(0, this.tokenPrior.getTextLength() - 1);
                }

                // Without the character prior to the current one in the name. Only rename if the
                // shortened text is still a valid name, mirroring the insert-side rename guard —
                // otherwise the rename would print as a different token sequence at every reference.
                if (start !== undefined && newName && isName(newName)) {
                    // Try to rename, removing the character just before the caret.
                    const edit = this.rename(
                        renameParent,
                        newName,
                        project,
                        this.position - start + offset,
                    );
                    // If we succeeded, return the edit.
                    if (edit) return [edit[0], edit[1]];
                }
            }

            const before = this.source
                .getCode()
                .at(forward ? this.position : this.position - 1);
            const after = this.source
                .getCode()
                .at(forward ? this.position + 1 : this.position);

            // Is this just after a placeholder? Delete the whole placeholder.
            const placeholder = this.getPlaceholderAtPosition(
                this.position + offset,
            );
            if (placeholder)
                return this.deleteNode(placeholder, validOnly, project);

            if (before && after && DelimiterCloseByOpen[before] === after) {
                // If there's an adjacent pair of delimiters, delete them both.
                let newSource = this.source.withoutGraphemeAt(this.position);
                if (newSource)
                    newSource = newSource.withoutGraphemeAt(
                        this.position + offset,
                    );
                return newSource === undefined
                    ? undefined
                    : [
                          newSource,
                          new Caret(
                              newSource,
                              Math.max(0, this.position + offset),
                              undefined,
                              undefined,
                              undefined,
                          ),
                      ];
            } else {
                const newSource = this.source.withoutGraphemeAt(
                    this.position + offset,
                );

                // Deleting the space between two tokens must not make one of them.
                const removedCharacter = this.source
                    .getCode()
                    .at(this.position + offset);

                // Only allow valid edits? See if the deletion introduces a new blocking conflict —
                // the same bar every other blocks-mode gate uses. If it does, select the node that
                // would be deleted, as a form of confirmation; if there's nothing to select, refuse,
                // since performing the deletion would break the program's structure.
                // Two runs of words on either side are a comment's lines, and
                // joining those is what a creator means.
                const prose =
                    this.tokenPrior?.isSymbol(Sym.Words) === true &&
                    this.tokenExcludingSpace?.isSymbol(Sym.Words) === true;
                const joins =
                    !prose &&
                    removedCharacter !== undefined &&
                    /^\s$/u.test(removedCharacter) &&
                    newSource !== undefined &&
                    newSource.tokens.length < this.source.tokens.length;
                if (
                    validOnly &&
                    newSource !== undefined &&
                    (joins ||
                        project.getNewConflicts(this.source, newSource).length >
                            0)
                ) {
                    // Find the first non-token in the before/after.
                    const { before, after } = this.getNodesBetween();
                    const candidate = (forward ? after : before).find(
                        (n) => !(n instanceof Token),
                    );
                    return candidate
                        ? this.withPosition(candidate)
                        : (l) => l.ui.source.cursor.ignored.noError;
                }

                return newSource === undefined
                    ? undefined
                    : [
                          newSource,
                          new Caret(
                              newSource,
                              Math.max(0, this.position + offset),
                              undefined,
                              undefined,
                              undefined,
                          ),
                      ];
            }
        }
        // If it's a node, replace it with a placeholder, or delete it.
        else if (isNode(this.position)) {
            // Get the parent of the node.
            const node = this.position;
            const parent = this.source.root.getParent(node);

            // Is the parent a wrapper and the node is a block delimiter? Unwrap it.
            if (
                parent instanceof Block &&
                (node === parent.open || node === parent.close) &&
                !parent.isRoot() &&
                parent.statements.length === 1 &&
                parent.statements[0] !== undefined
            ) {
                const only = parent.statements[0];
                return [
                    this.source.replace(parent, only),
                    this.withPosition(only),
                ];
            }
            // Is the parent a list or set with a single element amd the deletion is one of it's delimiters? Unwrap the list or set.
            else if (
                (parent instanceof ListLiteral ||
                    parent instanceof SetLiteral) &&
                parent.values.length === 1 &&
                parent.values[0] !== undefined &&
                (this.position === parent.open ||
                    this.position === parent.close)
            ) {
                const only = parent.values[0];
                return [
                    this.source.replace(parent, only),
                    this.withPosition(only),
                ];
            }
            // Other grammar-dependent cases.
            else {
                const kind = parent?.getFieldOfChild(node)?.kind;
                const index = this.source.getNodeFirstPosition(node);
                const last = this.source.getNodeLastPosition(node);
                if (kind && index !== undefined) {
                    // If in a list or undefined is allowed, just remove it
                    if (
                        kind instanceof ListOf &&
                        kind.allowsUnconditionalNone()
                    ) {
                        return [
                            this.source.replace(node, undefined),
                            this.withPosition(index).withAddition(undefined),
                        ];
                    }
                    // If the selected node is a program, replace it with an empty program, and replace its preceding space with nothing.
                    else if (node instanceof Program) {
                        return [
                            this.source
                                .replace(node, Program.make())
                                .withSpaces(new Spaces(this.source, new Map())),
                            this.withPosition(0).withAddition(undefined),
                        ];
                    }
                    // Is the parent an expression with a single token and its field accepts expressions? Replace the parent.
                    else if (
                        kind.allowsKind(Expression) &&
                        parent instanceof Expression &&
                        node instanceof Token &&
                        parent.hasOneLeaf()
                    ) {
                        const placeholder = ExpressionPlaceholder.make();
                        return [
                            this.source.replace(
                                parent,
                                ExpressionPlaceholder.make(),
                            ),
                            this.withPosition(placeholder).withAddition(
                                undefined,
                            ),
                        ];
                    }
                    // If the node allows and requires an expression, replace it with an expression placeholder, since it's required,
                    // unless it's already an expression placeholder.
                    else if (
                        !(node instanceof ExpressionPlaceholder) &&
                        !(kind instanceof ListOf) &&
                        kind.allowsKind(Expression)
                    ) {
                        const placeholder = ExpressionPlaceholder.make();
                        return [
                            this.source.replace(node, placeholder),
                            this.withPosition(placeholder).withAddition(
                                undefined,
                            ),
                        ];
                    }
                    // Otherwise, delete the sequence of characters if allowed.
                    else if (last !== undefined) {
                        return this.deleteNode(node, validOnly, project);
                    }
                }
            }
            // Otherwise, do nothing.
        }
        // Range? Delete the range.
        else {
            const [start, stop] = this.position;
            // No range deletions in valid only unless both positions are in the same token.
            if (
                validOnly &&
                this.source.getTokenAt(start) !== this.source.getTokenAt(stop)
            )
                return;

            const begin = Math.min(start, stop);
            const end = Math.max(start, stop);

            const newSource = this.source.withoutGraphemesBetween(begin, end);
            if (newSource === undefined) return;

            // Same-token isn't structurally sound on its own — a range inside one text token can
            // include its opening quote — so apply the standard blocks-mode gate to the result.
            if (
                validOnly &&
                project.getNewConflicts(this.source, newSource).length > 0
            )
                return (l) => l.ui.source.cursor.ignored.noError;

            return [
                newSource,
                this.withPosition(begin).withAddition(undefined),
            ];
        }
    }

    /**
     * Backspace or Delete from the space beside a list item, or on a selected
     * item: remove the whole item, leaving the caret in the gap with space on
     * both sides, so typing next fills the gap rather than extending a neighbor
     * and pressing again removes the next item along. An item with several parts
     * is selected first, since it's too much to lose to one key.
     */
    private deleteListItemBeside(
        project: Project,
        forward: boolean,
    ): Edit | LocaleTextAccessor | undefined {
        let item: Node | undefined;
        if (isPosition(this.position)) {
            const beside = this.source
                .getCode()
                .at(forward ? this.position : this.position - 1);
            if (beside === undefined || !/^\s$/u.test(beside)) return undefined;
            const next = this.source.getTokenAt(this.position);
            const token = forward
                ? next
                : next && this.source.getTokenBefore(next);
            if (token === undefined) return undefined;
            item = this.source.root
                .getSelfAndAncestors(token)
                .find((node) => this.isListItem(node));
            // Only the item right beside the space, not a list around it.
            const leaves = item?.leaves();
            if (
                item === undefined ||
                (forward ? leaves?.[0] : leaves?.at(-1)) !== token
            )
                return undefined;
            if (!item.hasOneLeaf()) return this.withPosition(item);
        } else if (
            isNode(this.position) &&
            this.position instanceof Expression &&
            this.isListItem(this.position)
        )
            item = this.position;
        else return undefined;

        const range = this.source.getRange(item);
        if (range === undefined) return undefined;
        const code = this.source.getCode();
        let [start, end] = range;
        while (start > 0 && code.at(start - 1) === ' ') start--;
        while (code.at(end) === ' ') end++;
        const before = start > 0 ? code.at(start - 1) : undefined;
        const after = code.at(end);
        // No padding where a bracket or a line break already separates.
        const opens =
            before === '\n' ||
            before === '\t' ||
            before === '[' ||
            before === '{';
        const closes = after === '\n' || after === ']' || after === '}';
        const gap = (opens ? '' : ' ') + (closes ? '' : ' ');
        // A line's indentation isn't part of the gap.
        if (before === '\n') start = range[0];

        const removed = this.source.withoutGraphemesBetween(start, end);
        const revised =
            gap === '' ? removed : removed?.withGraphemesAt(gap, start);
        if (revised === undefined) return undefined;
        if (project.getNewConflicts(this.source, revised).length > 0)
            return (l) => l.ui.source.cursor.ignored.noError;
        return [
            revised,
            new Caret(
                revised,
                start + (opens ? 0 : 1),
                undefined,
                undefined,
                undefined,
            ),
        ];
    }

    /** Whether a node is one of a list or set literal's values. */
    private isListItem(node: Node): boolean {
        const parent = this.source.root.getParent(node);
        return (
            node instanceof Expression &&
            (parent instanceof ListLiteral || parent instanceof SetLiteral) &&
            parent.values.includes(node)
        );
    }

    deleteNode(
        node: Node,
        validOnly: boolean,
        project: Project,
    ): Revision | LocaleTextAccessor {
        // If valid only, check to see if the node is in a list or represents an optional field.
        const parent = this.source.root.getParent(node);
        // Keep track if there's an empty field that has a dependency.
        let dependency: Node | Node[] | undefined = undefined;
        if (validOnly) {
            if (parent) {
                const field = parent.getFieldOfChild(node);
                if (field !== undefined) {
                    const value = parent.getField(field.name);
                    let permittingKind: FieldKind | undefined = undefined;
                    if (
                        field.kind instanceof ListOf &&
                        ((Array.isArray(value) && value.length > 1) ||
                            field.kind.allowsEmpty)
                    ) {
                        permittingKind = field.kind;
                    } else {
                        // If the deletion isn't a list with more than one element or a list that allows empty, or an emptyable field, ignore the deletion.
                        const kinds = field.kind?.enumerateFieldKinds() ?? [];
                        for (const kind of kinds) {
                            if (
                                kind instanceof ListOf &&
                                ((Array.isArray(value) && value.length > 1) ||
                                    kind.allowsEmpty)
                            ) {
                                permittingKind = kind;
                                break;
                            }
                            if (kind instanceof Empty) {
                                permittingKind = kind;
                                if (kind.dependency)
                                    dependency = parent.getField(
                                        kind.dependency.name,
                                    );
                                break;
                            }
                        }
                    }
                    if (permittingKind === undefined)
                        return (l) => l.ui.source.cursor.ignored.noDelete;
                }
            } else return (l) => l.ui.source.cursor.ignored.noDelete;
        }

        let nodesToDelete = [
            node,
            ...(Array.isArray(dependency)
                ? dependency
                : dependency
                  ? [dependency]
                  : []),
        ];
        let newSource: Source | undefined = this.source;
        let firstPosition = Math.min(
            ...nodesToDelete
                .map((n) => this.source.getNodeFirstPosition(n) ?? undefined)
                .filter((p): p is number => p !== undefined),
        );
        for (const nodeToRemove of nodesToDelete) {
            const range = newSource.getRange(nodeToRemove);
            if (range === undefined)
                return (l) => l.ui.source.cursor.ignored.noDelete;
            newSource = newSource.withoutGraphemesBetween(range[0], range[1]);
            if (newSource === undefined)
                return (l) => l.ui.source.cursor.ignored.noDelete;
        }

        if (firstPosition === undefined)
            return (l) => l.ui.source.cursor.ignored.noDelete;

        // If only valid, ensure the edit is valid.
        if (
            validOnly &&
            project.getNewConflicts(this.source, newSource).length > 0
        )
            return (l) => l.ui.source.cursor.ignored.noError;

        return [
            newSource,
            new Caret(
                newSource,
                firstPosition,
                undefined,
                undefined,
                undefined,
            ),
        ];
    }

    wrap(
        project: Project,
        key: string,
        // Whether in blocks mode, which navigates by node rather than by text position.
        blocks = false,
    ): Revision | undefined {
        // Several nodes selected? Wrap the whole run in one container. This is the
        // operation multiple selection exists for, and the reason a run must be
        // contiguous siblings: they can be replaced by one node in their own list.
        const range = this.getSelectedRange();
        if (range !== undefined) return this.wrapRange(range, key);

        let node = this.position instanceof Node ? this.position : undefined;
        if (node instanceof Token && !node.isSymbol(Sym.End))
            node = this.source.root.getParent(node);
        if (node === undefined || !(node instanceof Expression))
            return undefined;
        let wrapper: Expression | undefined = undefined;
        let caretTarget: CaretPosition | undefined;

        // Tokenize the insertion
        const keyTokens = tokens(key);
        // We expect exactly two tokens, the key token and the end token. Otherwise, we don't wrap.
        if (keyTokens.length !== 2 || keyTokens[1]?.isSymbol(Sym.End) !== true)
            return;

        const token = tokens(key)[0];
        if (token === undefined) return;

        /** Wrapping a bare placeholder in a list or set is really a request for an empty one
         * to type into, so skip the placeholder entirely. Only these two, because an empty
         * block is an ExpectedEndingExpression conflict. Blocks mode keeps the placeholder,
         * since it has no text positions to land between the delimiters. */
        const empty =
            !blocks &&
            node instanceof ExpressionPlaceholder &&
            (token.isSymbol(Sym.ListOpen) || token.isSymbol(Sym.SetOpen));

        // Wrap in a block
        if (token.isSymbol(Sym.EvalOpen)) wrapper = Block.make([node]);
        // Wrap in a list
        else if (token.isSymbol(Sym.ListOpen))
            wrapper = ListLiteral.make(empty ? [] : [node]);
        // Wrap in a set
        else if (token.isSymbol(Sym.SetOpen))
            wrapper = SetLiteral.make(empty ? [] : [node]);
        // Wrap in a binary evlauate if an operator
        else if (token.isSymbol(Sym.Operator)) {
            const context = project.getNodeContext(node);
            const type = node.getType(context);
            const definition = type.getDefinitionOfNameInScope(key, context);
            if (
                definition &&
                definition instanceof FunctionDefinition &&
                definition.inputs.length === 1
            ) {
                const right = ExpressionPlaceholder.make();
                caretTarget = right;
                wrapper = new BinaryEvaluate(node, Reference.make(key), right);
            }
        }
        if (wrapper === undefined) return;

        const newSource = this.source.replace(node, wrapper);

        /** Land the caret inside the new wrapper rather than selecting it: selecting the
         * container means the next thing typed replaces what was just made. An emptied
         * list or set gets a text position between its delimiters; a wrapped placeholder
         * stays selected so typing overwrites it; anything else gets a position just
         * before the closing delimiter, ready for the next entry. */
        caretTarget ??= empty
            ? (newSource.getNodeFirstPosition(wrapper) ?? 0) + 1
            : node instanceof ExpressionPlaceholder
              ? node
              : (newSource.getNodeLastPosition(node) ?? wrapper);

        return [
            newSource,
            this.withSource(newSource)
                .withAddition(wrapper)
                .withPosition(caretTarget),
        ];
    }

    /**
     * Replace a run of selected siblings with one container holding them all.
     * Only the container wrappers apply — a binary operator takes a single left
     * operand, so it has nothing to do with a run and declines.
     */
    private wrapRange(range: SiblingRange, key: string): Revision | undefined {
        const nodes = nodesInRange(range);
        if (!nodes.every((node) => node instanceof Expression))
            return undefined;

        const keyTokens = tokens(key);
        if (keyTokens.length !== 2 || keyTokens[1]?.isSymbol(Sym.End) !== true)
            return;
        const token = keyTokens[0];
        if (token === undefined) return;

        const wrapper: Expression | undefined = token.isSymbol(Sym.EvalOpen)
            ? Block.make(nodes)
            : token.isSymbol(Sym.ListOpen)
              ? ListLiteral.make(nodes)
              : token.isSymbol(Sym.SetOpen)
                ? SetLiteral.make(nodes)
                : undefined;
        if (wrapper === undefined) return;

        // The run's own list has to accept the container standing in for it.
        if (!(listKindOf(range)?.allowsItem(wrapper) ?? false)) return;

        const newList = [
            ...range.list.slice(0, range.start),
            wrapper,
            ...range.list.slice(range.end + 1),
        ];
        const newParent = range.parent.replace(range.list, newList, 'silent');
        if (newParent === range.parent) return;

        const expression = this.source.expression;
        const newProgram =
            range.parent === expression && newParent instanceof Program
                ? newParent
                : expression.replace(range.parent, newParent);

        // The container takes the run's place, so it inherits the run's leading
        // space and the run's first node starts fresh inside it.
        const firstNode = nodes[0];
        const lastNode = nodes.at(-1);
        if (firstNode === undefined || lastNode === undefined) return undefined;
        const spaces = this.source.spaces
            .withSpace(wrapper, this.source.spaces.getSpace(firstNode))
            .withSpace(firstNode, '');

        let newSource = this.source.withProgram(newProgram, spaces);
        newSource = newSource.withSpaces(
            getPreferredSpaces(newParent, newSource.spaces),
        );

        // Land just before the closing delimiter, ready for the next entry —
        // the same place a single-node wrap leaves the caret.
        const caretTarget = newSource.getNodeLastPosition(lastNode) ?? wrapper;

        return [
            newSource,
            this.withSource(newSource)
                .withAddition(wrapper)
                .withPosition(caretTarget),
        ];
    }

    adjustLiteral(node: Node | undefined, direction: -1 | 1): Edit | undefined {
        // Find the token we're at
        const token = node
            ? node
            : isPosition(this.position)
              ? (this.tokenExcludingSpace ?? this.tokenPrior)
              : isRange(this.position)
                ? undefined
                : this.position;

        if (token === undefined) return;

        const ancestors = [token, ...this.source.root.getAncestors(token)];
        for (const ancestor of ancestors) {
            const revision = ancestor.adjust(direction);
            if (revision) {
                const newSource = this.source.replace(ancestor, revision);
                return [
                    newSource,
                    this.withPosition(revision)
                        .withSource(newSource)
                        .withAddition(revision),
                ];
            }
        }
    }

    getDescription(
        type: Type | undefined,
        conflicts: Conflict[],
        context: Context,
        verbosity: Verbosity = 'normal',
    ): string {
        const locales = context.getBasis().locales;

        // Terse is the position alone. The clauses it drops — the type, the
        // delimiter match, the conflict count — are also the expensive ones,
        // so a terse reader pays less per keystroke, not just hears less.
        if (verbosity === 'terse')
            return this.getPositionDescription(undefined, context, verbosity);

        /** Get description of conflicts */
        const conflictDescription =
            conflicts.length > 0
                ? locales
                      .concretize((l) => l.ui.edit.conflicts, {
                          count: conflicts.length,
                      })
                      .toText()
                : undefined;

        /** If on a delimiter, say where its match is (or that it's unmatched). */
        const delimiterDescription = this.getDelimiterMatchDescription(locales);

        return `${this.getPositionDescription(type, context, verbosity)}${
            delimiterDescription ? `, ${delimiterDescription}` : ''
        }${conflictDescription ? `, ${conflictDescription}` : ''}`;
    }

    /** Verbose only: the construct a node sits in, so a reader who has lost
     *  their place in the tree can hear it. The program and the root block are
     *  every top-level statement's parent, so they say nothing. */
    private getParentDescription(
        node: Node,
        locales: Locales,
        context: Context,
        verbosity: Verbosity,
    ): string {
        if (verbosity !== 'verbose') return '';
        let parent = this.source.root.getParent(node);
        // A token is already named by the node whose only text it is (`2` is
        // "number 2"), so the construct worth hearing is that node's parent.
        if (
            node instanceof Token &&
            parent !== undefined &&
            parent.leaves().length === 1
        )
            parent = this.source.root.getParent(parent);
        if (
            parent === undefined ||
            parent instanceof Program ||
            (parent instanceof Block && parent.isRoot())
        )
            return '';
        return `, ${locales
            .concretize((l) => l.ui.edit.parent, {
                parent: new NodeRef(parent, locales, context),
            })
            .toText()}`;
    }

    /**
     * If the caret has selected a structural bracket, describe where its match
     * is using line-relative phrasing (line numbers are optional and columns
     * are grapheme-fuzzy, so relative is more reliable than absolute). Mirrors
     * the visual match highlight, which also fires when the position is a Token.
     */
    getDelimiterMatchDescription(locales: Locales): string | undefined {
        const token = this.position;
        if (
            !(token instanceof Token) ||
            !this.source.getDelimiterDepths().has(token)
        )
            return undefined;

        const match = this.source.getMatchedDelimiter(token);
        if (match === undefined)
            return locales
                .concretize((l) => l.ui.edit.delimiterUnmatched)
                .toText();

        const name = match.getLabel(locales);
        const tokenLine = this.source.getLine(token);
        const matchLine = this.source.getLine(match);
        if (
            tokenLine === undefined ||
            matchLine === undefined ||
            tokenLine === matchLine
        )
            return locales
                .concretize((l) => l.ui.edit.delimiterMatchedSameLine, { name })
                .toText();

        const delta = matchLine - tokenLine;
        return delta > 0
            ? locales
                  .concretize((l) => l.ui.edit.delimiterMatchedBelow, {
                      name,
                      lines: delta,
                  })
                  .toText()
            : locales
                  .concretize((l) => l.ui.edit.delimiterMatchedAbove, {
                      name,
                      lines: -delta,
                  })
                  .toText();
    }

    /** Always returns text: the caller interpolates this into an announcement,
     *  so a missing branch here would speak the literal word "undefined". */
    getPositionDescription(
        type: Type | undefined,
        context: Context,
        verbosity: Verbosity = 'normal',
    ): string {
        const locales = context.getBasis().locales;

        /** If a node was added, describe the addition. */
        if (this.addition) {
            return (
                locales
                    .concretize((l) => l.ui.edit.node, {
                        node: new NodeRef(this.addition, locales, context),
                        type:
                            type && !describesOwnType(this.addition)
                                ? new NodeRef(type, locales, context)
                                : undefined,
                    })
                    .toText() +
                this.getParentDescription(
                    this.addition,
                    locales,
                    context,
                    verbosity,
                )
            );
        }

        /** If several nodes are selected, say how many and which ends they run
         * between. A bare count is the same words for every selection of that
         * size, so it would be heard once and then sound broken; the ends are
         * what actually differ from one selection to the next. */
        const selected = this.getSelectedNodes();
        const firstSelected = selected[0];
        const lastSelected = selected.at(-1);
        if (
            selected.length > 1 &&
            firstSelected !== undefined &&
            lastSelected !== undefined
        ) {
            return (
                locales
                    .concretize((l) => l.ui.source.cursor.selectedNodes, {
                        count: selected.length,
                        first: new NodeRef(firstSelected, locales, context),
                        last: new NodeRef(lastSelected, locales, context),
                    })
                    .toText() +
                this.getParentDescription(
                    firstSelected,
                    locales,
                    context,
                    verbosity,
                )
            );
        }

        /** If the caret is a node, describe the node. */
        if (isNode(this.position)) {
            return (
                locales
                    .concretize((l) => l.ui.edit.node, {
                        node: new NodeRef(this.position, locales, context),
                        // Skip the type when the description already conveys it:
                        // "number 1, number type" says number twice.
                        type:
                            type && !describesOwnType(this.position)
                                ? new NodeRef(type, locales, context)
                                : undefined,
                    })
                    .toText() +
                this.getParentDescription(
                    this.position,
                    locales,
                    context,
                    verbosity,
                )
            );
        }

        /** If the position is a range, say how much is selected and what it
         *  says. Character offsets ("selection from 412 to 431") tell a screen
         *  reader user nothing about what they just selected. */
        if (isRange(this.position)) {
            const [start, end] = this.position;
            const selected = this.source
                .getGraphemesBetween(start, end)
                .toString();
            return locales
                .concretize((l) => l.ui.source.cursor.selected, {
                    count: Math.abs(end - start),
                    // Long selections are previewed: the point is to confirm
                    // what was selected, not to read it all back.
                    text:
                        selected.length > SelectionPreviewLength
                            ? `${selected.slice(0, SelectionPreviewLength)}…`
                            : selected,
                })
                .toText();
        }

        const { before, after } = this.getNodesBetween();
        const beforeNode = before[0];
        const afterNode = after[0];

        // Inside a token? Say what text we're in and what characters we're between.
        // Not the end token: it has no text, so a caret at the end of the
        // source read "in end, between start and end" wherever it followed —
        // the same words after every edit there. Falling through says what the
        // caret comes after instead.
        if (
            this.tokenExcludingSpace &&
            !this.tokenExcludingSpace.isSymbol(Sym.End)
        ) {
            // Where is the cursor in the token, relative to the token's start?
            const tokenPosition = this.source.getTokenTextPosition(
                this.tokenExcludingSpace,
            );
            const relativeIndex =
                tokenPosition === undefined
                    ? undefined
                    : this.position - tokenPosition;
            // Text in a tagged literal is read in its own language (#111); the
            // sentence around it stays in the reader's.
            const language = this.getLanguage();
            const inputs =
                this.tokenExcludingSpace.getDescriptionInputs(locales);
            // A caret at a token's first character has nothing before it but
            // does have something after; a truthiness test here once said
            // "between start and end" at the start of every token.
            const before =
                relativeIndex !== undefined && relativeIndex > 0
                    ? this.tokenExcludingSpace.text.at(relativeIndex - 1)
                    : undefined;
            const after =
                relativeIndex !== undefined
                    ? this.tokenExcludingSpace.text.at(relativeIndex)
                    : undefined;
            return locales
                .concretize((l) => l.ui.edit.inside, {
                    token:
                        language !== undefined &&
                        typeof inputs.text === 'string'
                            ? locales.concretize(
                                  (l) => l.node.Token.description,
                                  {
                                      label: inputs.label,
                                      text: markLanguage(inputs.text, language),
                                  },
                              )
                            : new NodeRef(
                                  this.tokenExcludingSpace,
                                  locales,
                                  context,
                              ),
                    // Character before cursor, if there is one
                    before:
                        before === undefined
                            ? undefined
                            : markLanguage(before, language),
                    // Character after cursor, if there is one
                    after:
                        after === undefined
                            ? undefined
                            : markLanguage(after, language),
                })
                .toText();
        }
        // Describe the empty line
        else if (this.isEmptyLine()) {
            return locales
                .concretize((l) => l.ui.edit.line, {
                    before: beforeNode
                        ? new NodeRef(beforeNode, locales, context)
                        : undefined,
                    after: afterNode
                        ? new NodeRef(afterNode, locales, context)
                        : undefined,
                })
                .toText();
        }
        // Describe the tokens we're between or before.
        else if (this.tokenIncludingSpace) {
            if (this.tokenPrior && this.tokenPrior !== this.tokenIncludingSpace)
                return locales
                    .concretize((l) => l.ui.edit.between, {
                        before: beforeNode
                            ? new NodeRef(beforeNode, locales, context)
                            : undefined,
                        after: afterNode
                            ? new NodeRef(afterNode, locales, context)
                            : undefined,
                    })
                    .toText();
            else
                return locales
                    .concretize((l) => l.ui.edit.before, {
                        after: afterNode
                            ? new NodeRef(afterNode, locales, context)
                            : undefined,
                    })
                    .toText();
        }

        // Nothing more specific applied (e.g., an empty source has no token to
        // describe). Say where we are rather than returning undefined.
        return locales.getPrimaryPlainText(
            (l) => l.ui.source.cursor.unknownPosition,
        );
    }

    /** The BCP 47 language of the literal the caret is in, if it is tagged. Only
     *  the literal's own words are in it; describe everything else in the
     *  reader's language and mark the words (see spokenLanguage.ts). */
    getLanguage(): string | undefined {
        if (this.position instanceof Node) return undefined;
        const token =
            this.tokenExcludingSpace ?? this.tokenIncludingSpace ?? undefined;
        if (token === undefined) return undefined;
        const ancestors = this.source.root.getAncestors(token);
        const text = ancestors.find(
            (a): a is LanguageTagged => a instanceof LanguageTagged,
        );
        return text?.language?.getBCP47();
    }

    /** Toggles an elision at the current position */
    elide(): Edit | undefined {
        const source = this.source;
        const code = source.getCode();

        // If it's a position...
        if (this.isPosition()) {
            // Check if the position is inside an elision, including the directly before and after the elision symbols.
            const token = source.getTokenWithSpaceAt(this.position);
            // Is the caret at a position inside an elision? Unwrap any elisions.
            if (token) {
                const space = source.getSpaces().getSpace(token);
                if (space.indexOf(ELISION_SYMBOL) >= 0) {
                    const start = source.getNodeFirstPosition(token);
                    const end = source.getNodeLastPosition(token);
                    if (start !== undefined && end !== undefined)
                        return [
                            source.withCode(
                                code.substring(
                                    0,
                                    start -
                                        new UnicodeString(space).getLength(),
                                ) +
                                    space.replaceAll(ELISION_SYMBOL, '') +
                                    code.substring(start, code.getLength()),
                            ),
                            this.withPosition(this.position - 1),
                        ];
                    else return undefined;
                }
            }
        }

        // If this is a node, elide the node, otherwise, find the first expression parent of the token we're at, excluding space.
        const node = this.isNode()
            ? this.position
            : this.tokenExcludingSpace
              ? this.source.root
                    .getAncestors(this.tokenExcludingSpace)
                    .find((n) => n instanceof Expression)
              : undefined;

        /** The caret is a node selection, elide the node. */
        if (node) {
            const start = source.getNodeFirstPosition(node);
            const end = source.getNodeLastPosition(node);
            if (start !== undefined && end !== undefined) {
                return [
                    source.withCode(
                        code.substring(0, start) +
                            ELISION_SYMBOL +
                            code.substring(start, end) +
                            ELISION_SYMBOL +
                            code.substring(end, code.getLength()),
                    ),
                    this.withPosition(start + 1),
                ];
            }
        } else if (this.isPosition())
            // If it's not, insert a new elision and place the caret inside it.
            return [
                source.withCode(
                    code.substring(0, this.position) +
                        ELISION_SYMBOL +
                        ELISION_SYMBOL +
                        code.substring(this.position, code.getLength()),
                ),
                this.withPosition(this.position + 1),
            ];
    }
}

/** Whether text is one number and nothing else, so `5m` or `5 )` pasted over a
 *  number isn't taken for its digits. */
function isLoneNumber(text: string): boolean {
    const [first, ...rest] = tokens(text);
    return (
        first !== undefined &&
        first.isSymbol(Sym.Number) &&
        first.getText() === text &&
        rest.every((token) => token.isSymbol(Sym.End))
    );
}
