import Expression from '#nodes/Expression.ts';
import Caret from '#edit/caret/Caret.ts';
import {
    AssignmentPoint,
    getInsertionPoint,
    InsertionPoint,
    kindAcceptsDrop,
} from '#edit/drag/Drag.ts';
import Block from '#nodes/Block.ts';
import type Context from '#nodes/Context.ts';
import ListLiteral from '#nodes/ListLiteral.ts';
import Literal from '#nodes/Literal.ts';
import Node, { ListOf } from '#nodes/Node.ts';
import type Program from '#nodes/Program.ts';
import Reference from '#nodes/Reference.ts';
import SetLiteral from '#nodes/SetLiteral.ts';
import type Source from '#nodes/Source.ts';
import Token from '#nodes/Token.ts';
import Unit from '#nodes/Unit.ts';
import { TAB_WIDTH } from '#parser/Spaces.ts';
import {
    buildRows,
    targetRowPositionFromSpan,
    type Row,
    type RowMember,
} from '#components/editor/caret/rowModel.ts';
import {
    graphemeOffsetAt,
    locateCaretRect,
} from '#components/editor/highlights/measureTokenSegment.ts';
import type {
    Axes,
    LogicalRect,
    RectLike,
} from '#components/editor/util/axes.ts';

/**
 * Given a rendered source, and a pointer event, find the empty list insertion under the
 * pointer and return the corresponding index into the buffer.
 * */
export function getEmptyList(
    source: Source,
    event: PointerEvent,
): number | undefined {
    // If the token is over an empty list, insertion point for that list.
    const el = document.elementFromPoint(event.clientX, event.clientY);

    const emptyView = el?.closest(`.empty`);
    if (
        emptyView instanceof HTMLElement &&
        emptyView.dataset.field &&
        emptyView.dataset.nodeid
    ) {
        const node = source.getNodeByID(parseInt(emptyView.dataset.nodeid));
        const field = emptyView.dataset.field;
        if (node === undefined) return undefined;
        const adjacentBefore = node.getAdjacentFieldNode(field, true);
        if (adjacentBefore !== undefined)
            return source.getNodeLastPosition(adjacentBefore);
        const adjacentAfter = node.getAdjacentFieldNode(field, false);
        if (adjacentAfter !== undefined)
            return source.getNodeFirstPosition(adjacentAfter);
        return source.getNodeFirstPosition(node);
    }
    return undefined;
}

/** Get the node under the pointer for the given rendered source */
export function getNodeAt(
    source: Source,
    event: PointerEvent | MouseEvent,
    includeTokens: boolean,
    // Optional pre-resolved element under the pointer. Pass this to avoid a
    // second document.elementFromPoint (a forced reflow) when the caller already
    // hit-tested the same point — e.g. hover resolves both the token and
    // non-token node from one elementFromPoint.
    resolved?: Element | null,
) {
    const el =
        resolved !== undefined
            ? resolved
            : document.elementFromPoint(event.clientX, event.clientY);
    // Only return a node if hovering over its text. Space isn't eligible.
    if (el instanceof HTMLElement) {
        const nodeView = el.closest(
            `.node-view${includeTokens ? '' : `:not(.Token)`}`,
        );
        if (nodeView instanceof HTMLElement && nodeView.dataset.id) {
            const node = source.expression.getNodeByID(
                parseInt(nodeView.dataset.id),
            );
            // An empty unit is only where a unit would go. Picked for itself, a
            // press beside a number selected or dragged nothing anyone could see.
            if (node instanceof Unit && node.isEmpty())
                return source.root.getParent(node) ?? node;
            return node;
        }
    }
    return undefined;
}

/** Given a source context, a node being dragged, and a pointer event, identify the list insertion or field assignment under the pointer. */
/** Given a pointer event, find the insertion points in blocks mode. */
export function getBlockInsertionPoint(
    context: Context,
    event: PointerEvent,
    candidate: Node[],
    axes?: Axes,
): InsertionPoint | AssignmentPoint | undefined {
    // Find the node under the pointer. With none, the pointer is in the empty
    // part of the editor, which is the start or the end of the program.
    const nodeUnderPointer = getNodeAt(context.source, event, false);
    if (nodeUnderPointer === undefined)
        return getProgramEdgeInsertionPoint(context, event, candidate, axes);

    // Don't allow parents to be inserted into their children.
    // Nothing being dragged can receive its own drop.
    if (candidate.some((node) => node.contains(nodeUnderPointer)))
        return undefined;

    // Does the node under the pointer have an empty or node-list inside it?
    const el = document.elementFromPoint(event.clientX, event.clientY);
    if (!(el instanceof HTMLElement)) return undefined;

    // Find the empty view closest to the element under the pointer.
    const emptyView = el.closest(`.empty`);
    if (emptyView instanceof HTMLElement && emptyView.dataset.field) {
        // The empty view names its own node: the node under the pointer is the
        // number when the empty field is its unit's.
        const owner = emptyView.dataset.nodeid
            ? context.source.expression.getNodeByID(
                  parseInt(emptyView.dataset.nodeid),
              )
            : undefined;
        const point = getEmptyInsertionPoint(
            owner ?? nodeUnderPointer,
            emptyView.dataset.field,
            candidate,
            context,
        );
        if (point) return point;
    }

    const pressed = getNodeAt(context.source, event, true, el);
    const bracket = getBracketInsertionPoint(
        context.source,
        pressed,
        candidate,
    );
    if (bracket) return bracket;

    // The list's own padding, outside its brackets, is the same: the nearer end.
    // A gap between two items is inside the list's own row, and is between them.
    const view = el.closest('.node-view');
    const row = el.closest('.node-list');
    if (
        (pressed instanceof ListLiteral || pressed instanceof SetLiteral) &&
        !(row !== null && view !== null && view.contains(row))
    ) {
        // Only for a list on one line. Written down the page, or wrapped, its
        // ends aren't its left and right, and the nearest row decides instead.
        const span =
            view instanceof HTMLElement && onOneLine(view)
                ? spanAlong(true, view.getBoundingClientRect(), event, axes)
                : undefined;
        const padding =
            span === undefined
                ? undefined
                : getBracketInsertionPoint(
                      context.source,
                      span.pointer < (span.start + span.end) / 2
                          ? pressed.open
                          : pressed.close,
                      candidate,
                  );
        if (padding) return padding;
    }

    const list = el.closest('.node-list');
    const point =
        (list instanceof HTMLElement
            ? getListInsertionPoint(
                  list,
                  nodeUnderPointer,
                  event,
                  candidate,
                  axes,
              )
            : undefined) ??
        getItemEdgeInsertionPoint(context.source, el, event, candidate, axes);
    if (point) return point;

    // The program and its root block are the views that fill the editor
    // around and below the statements, so a pointer over either, off any
    // statement, is in that same empty part: the edge of the program.
    const program = context.source.expression;
    return nodeUnderPointer === program ||
        nodeUnderPointer === program.expression
        ? getProgramEdgeInsertionPoint(context, event, candidate, axes)
        : undefined;
}

/** A drop on a list's own bracket goes in at that end of it. Read as a drop on
 *  the list, aiming a pixel short of its first item replaced the whole thing.
 *  Another list still replaces it, since that's a swap of like for like. */
export function getBracketInsertionPoint(
    source: Source,
    token: Node | undefined,
    candidate: Node[],
): InsertionPoint | undefined {
    if (!(token instanceof Token)) return undefined;
    const list = source.root.getParent(token);
    if (!(list instanceof ListLiteral || list instanceof SetLiteral))
        return undefined;
    if (token !== list.open && token !== list.close) return undefined;
    const kind = list.getFieldNamed('values')?.kind;
    if (
        kind === undefined ||
        !kindAcceptsDrop(kind, candidate) ||
        candidate.some(
            (node) => node instanceof ListLiteral || node instanceof SetLiteral,
        )
    )
        return undefined;
    return new InsertionPoint(
        list,
        'values',
        list.values,
        undefined,
        undefined,
        token === list.open ? 0 : list.values.length,
    );
}

/** Which end of the program a pointer over no node is at: before the first
 *  statement when it is before the statements' start along the block axis,
 *  after the last otherwise. */
export function programEdgeIndex(
    count: number,
    listStart: number | undefined,
    pointer: number,
): number {
    return listStart !== undefined && pointer < listStart ? 0 : count;
}

/** The empty area of an editor is the edge of its program: dropping below the
 *  last block appends, and above the first prepends. Without this the largest
 *  target on the screen took no drop and showed no bar. */
function getProgramEdgeInsertionPoint(
    context: Context,
    event: PointerEvent,
    candidate: Node[],
    axes: Axes | undefined,
): InsertionPoint | undefined {
    const block = context.source.expression.expression;
    const kind = block.getFieldNamed('statements')?.kind;
    if (kind === undefined || !kindAcceptsDrop(kind, candidate))
        return undefined;
    const editor = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest('.editor');
    if (!(editor instanceof HTMLElement)) return undefined;
    const list = editor.querySelector('.node-view.root-block .node-list');
    const rect =
        list instanceof HTMLElement ? list.getBoundingClientRect() : undefined;
    return new InsertionPoint(
        block,
        'statements',
        block.statements,
        undefined,
        undefined,
        programEdgeIndex(
            block.statements.length,
            rect === undefined
                ? undefined
                : axes
                  ? axes.blockStart(rect)
                  : rect.top,
            axes
                ? axes.point(event.clientX, event.clientY).block
                : event.clientY,
        ),
    );
}

export function getEmptyInsertionPoint(
    nodeUnderPointer: Node,
    fieldName: string,
    candidate: Node[],
    context: Context,
): InsertionPoint | AssignmentPoint | undefined {
    const fieldValue = nodeUnderPointer.getField(fieldName);
    const fieldInfo = nodeUnderPointer.getFieldNamed(fieldName);
    const kind = fieldInfo?.kind;

    // If it's a list and it allows the node kind being inserted, return an insertion point.
    // We don't gate on types here: type-erroring drops are permitted and explained, not blocked,
    // so insertion-point detection uses the same structural rule as node-replacement.
    if (
        fieldInfo !== undefined &&
        kind !== undefined &&
        Array.isArray(fieldValue) &&
        kind instanceof ListOf &&
        kindAcceptsDrop(kind, candidate)
    ) {
        // Special case a root block being dragged onto a root block's statements, replacing it with a replacement of the root block.
        // Makes it easier to drag onto an empty program.
        const only = candidate.length === 1 ? candidate[0] : undefined;
        if (
            nodeUnderPointer instanceof Block &&
            nodeUnderPointer.isRoot() &&
            fieldName === 'statements' &&
            only instanceof Block &&
            only.isRoot()
        ) {
            return new AssignmentPoint(context.source.expression, 'expression');
        }

        return new InsertionPoint(
            nodeUnderPointer,
            fieldName,
            fieldValue,
            undefined,
            undefined,
            0,
        );
    }
    // If it's an unassigned field, offer an assignment point. The candidate
    // is a run, so ask the drop rule rather than `kind.allows`, which takes
    // one node and so answered false for every array (fd140c343).
    else if (
        fieldValue === undefined &&
        kind !== undefined &&
        kindAcceptsDrop(kind, candidate)
    ) {
        return new AssignmentPoint(nodeUnderPointer, fieldName);
    }
}
/** Where an item and the pointer fall along the axis its list runs on: reading
 *  order when `inline`, line order otherwise. Without axes, left to right. */
function spanAlong(
    inline: boolean,
    rect: DOMRect,
    event: PointerEvent,
    axes: Axes | undefined,
): { start: number; end: number; pointer: number } {
    if (axes === undefined)
        return inline
            ? { start: rect.left, end: rect.right, pointer: event.clientX }
            : { start: rect.top, end: rect.bottom, pointer: event.clientY };
    const logical = axes.rect(rect);
    const point = axes.point(event.clientX, event.clientY);
    return inline
        ? {
              start: logical.inlineStart,
              end: logical.inlineEnd,
              pointer: point.inline,
          }
        : {
              start: logical.blockStart,
              end: logical.blockEnd,
              pointer: point.block,
          };
}

/** The least of an item, in pixels, that a drop replaces. A one-digit note is
 *  about this wide, so all of it replaces and the space around it inserts. */
const MinimumMiddle = 12;

/** Which side of an item a pointer is on: before or after its middle half,
 *  or undefined over that half, where a drop replaces the item. */
export function itemEdge(
    start: number,
    end: number,
    pointer: number,
): 'before' | 'after' | undefined {
    const length = end - start;
    const edge = Math.max(
        0,
        Math.min(length / 4, (length - MinimumMiddle) / 2),
    );
    return pointer < start + edge
        ? 'before'
        : pointer > end - edge
          ? 'after'
          : undefined;
}

/** Whether a block's first and last tokens share a line. */
function onOneLine(view: HTMLElement): boolean {
    const tokens = view.querySelectorAll('.token-view');
    const first = tokens.item(0)?.getBoundingClientRect();
    const last = tokens.item(tokens.length - 1)?.getBoundingClientRect();
    return (
        first !== undefined &&
        last !== undefined &&
        last.top < first.bottom &&
        first.top < last.bottom
    );
}

/**
 * The value or name a node is, or is part of: the first expression at or above
 * it, when that is one with nothing inside to drop on. A text's words are
 * several levels below the text, so stopping at the nearest view left every
 * text item without edges.
 */
export function getEdgeItem(
    source: Source,
    node: Node,
): Literal | Reference | undefined {
    const expression = source.root
        .getSelfAndAncestors(node)
        .find((ancestor) => ancestor instanceof Expression);
    return expression instanceof Literal || expression instanceof Reference
        ? expression
        : undefined;
}

/**
 * Dropping near either end of a list item inserts beside it. The gap between
 * two items is a few pixels wide, so aiming for it and missing used to replace
 * an item instead. Only for items with nothing inside to drop on (values and
 * names): a call's edges are its own inputs.
 */
function getItemEdgeInsertionPoint(
    source: Source,
    el: HTMLElement,
    event: PointerEvent,
    candidate: Node[],
    axes: Axes | undefined,
): InsertionPoint | undefined {
    // The value or name under the pointer, and its view, which sits in a list.
    const under = el.closest('.node-view');
    const pressed =
        under instanceof HTMLElement
            ? source.expression.getNodeByID(parseInt(under.dataset.id ?? ''))
            : undefined;
    const item = pressed ? getEdgeItem(source, pressed) : undefined;
    if (item === undefined) return undefined;
    let view: Element | null = under;
    while (view instanceof HTMLElement && view.dataset.id !== `${item.id}`)
        view = view.parentElement?.closest('.node-view') ?? null;
    const list = view?.parentElement;
    if (
        !(view instanceof HTMLElement) ||
        !(list instanceof HTMLElement) ||
        !list.classList.contains('node-list')
    )
        return undefined;

    const field = list.dataset.field;
    if (field === undefined) return undefined;
    const parent = source.root.getParent(item);
    const values = parent?.getField(field);
    const kind = parent?.getFieldNamed(field)?.kind;
    if (
        parent === undefined ||
        !Array.isArray(values) ||
        !(kind instanceof ListOf) ||
        !kindAcceptsDrop(kind, candidate)
    )
        return undefined;
    const index = values.indexOf(item);
    if (index < 0) return undefined;

    // Measured from the item's own text, not its view, which also holds the ▾
    // beside it: that would put the middle of a one-digit number on its ▾.
    const inline = list.dataset.direction === 'inline';
    const spans = Array.from(view.querySelectorAll('.token-view')).map(
        (token) =>
            spanAlong(inline, token.getBoundingClientRect(), event, axes),
    );
    const pointer = spans[0]?.pointer;
    if (pointer === undefined) return undefined;
    const start = Math.min(...spans.map((span) => span.start));
    const end = Math.max(...spans.map((span) => span.end));
    const edge = itemEdge(start, end, pointer);
    return edge === undefined
        ? undefined
        : new InsertionPoint(
              parent,
              field,
              values,
              undefined,
              undefined,
              edge === 'before' ? index : index + 1,
          );
}

function getListInsertionPoint(
    list: HTMLElement,
    nodeUnderPointer: Node,
    event: PointerEvent,
    candidate: Node[],
    axes: Axes | undefined,
): InsertionPoint | undefined {
    // Get the relevant metadata.
    const fieldName = list.dataset.field;
    if (fieldName === undefined) return undefined;

    const inline = list.dataset.direction === 'inline';
    const nodeList = nodeUnderPointer.getField(fieldName);
    const field = nodeUnderPointer.getFieldNamed(fieldName);
    const kind = field?.kind;

    if (
        field === undefined ||
        kind === undefined ||
        nodeList === undefined ||
        !Array.isArray(nodeList) ||
        !(kind instanceof ListOf) ||
        // The list has to take what is being dragged. Text mode filters its
        // insertion points this way; blocks mode never did, so hovering
        // unparsable code targeted that node's own list of tokens, displaced
        // the node as the target, and the drop that would have replaced it was
        // refused instead.
        !kindAcceptsDrop(kind, candidate)
    )
        return;

    // Get all the node views from the list's child nodes.
    const children = Array.from(list.childNodes).filter(
        (node): node is HTMLElement =>
            node instanceof HTMLElement && node.classList.contains('node-view'),
    );

    // Find the closest child based on the layout of the children. For block,
    // we assume a vertical list, finding the closest vertical child.
    // For inline, we assume a column of rows, finding the closest row first,
    // and then the closest child within that row.
    let closestChild: HTMLElement | undefined;
    if (inline) {
        // First, organize the children into rows.
        const rows: { child: HTMLElement; rect: DOMRect }[][] = [];
        let currentRow: { child: HTMLElement; rect: DOMRect }[] | undefined =
            undefined;
        for (const child of children) {
            const rect = child.getBoundingClientRect();
            // Is this child's top greater than the lowest bottom of the current row.
            if (
                currentRow === undefined ||
                rect.top > Math.max(...currentRow.map((c) => c.rect.bottom))
            ) {
                currentRow = [{ child, rect }];
                rows.push(currentRow);
            } else currentRow.push({ child, rect });
        }
        // Find the closest vertical row.
        const closestRow = rows
            .map((row) => {
                const top = Math.min(...row.map((c) => c.rect.top));
                const bottom = Math.max(...row.map((c) => c.rect.bottom));
                return {
                    row,
                    distance: Math.abs(
                        event.clientY - (top + (bottom - top) / 2),
                    ),
                };
            })
            .sort((a, b) => a.distance - b.distance)[0]?.row;
        if (closestRow !== undefined) {
            // Within that row, find the closest child horizontally.
            closestChild = closestRow
                .map(({ child, rect }) => {
                    return {
                        child,
                        distance: Math.abs(
                            event.clientX - (rect.left + rect.width / 2),
                        ),
                    };
                })
                .sort((a, b) => a.distance - b.distance)[0]?.child;
        }
    } else {
        closestChild = children
            .map((child) => {
                const rect = child.getBoundingClientRect();
                return {
                    child,
                    distance: Math.abs(
                        event.clientY - (rect.top + rect.height / 2),
                    ),
                };
            })
            .sort((a, b) => a.distance - b.distance)[0]?.child;
    }

    // Find the index of the closest child.
    let index = 0;
    if (closestChild === undefined) return;

    index = children.indexOf(closestChild);
    if (index === -1) return;

    // If the pointer is past the center of the closest child, insert after it.
    const { start, end, pointer } = spanAlong(
        inline,
        closestChild.getBoundingClientRect(),
        event,
        axes,
    );
    if (pointer > (start + end) / 2) index += 1;

    // We don't gate on types here: type-erroring drops are permitted and explained, not blocked,
    // so insertion-point detection uses the same structural rule as node-replacement.
    if (kindAcceptsDrop(kind, candidate)) {
        return new InsertionPoint(
            nodeUnderPointer,
            fieldName,
            nodeList,
            undefined,
            undefined,
            index,
        );
    }
}

/** Given a pointer event, find the insertion points in text mode. */
export function getTextInsertionPointsAt(
    caret: Caret,
    event: PointerEvent,
    getTokenViews: () => HTMLElement[],
    editor: HTMLElement | null,
    blocks: boolean,
    /** How this editor's writing mode maps physical geometry onto the inline
     *  and block axes. */
    axes: Axes,
    /** Token rects frozen at drag-start, so the insertion marker's own reflow
     *  can't perturb the line resolution mid-drag (fixes a per-pixel oscillation
     *  when dragging over a blank line). See getEndOfLinePosition. */
    rectFor?: (el: HTMLElement) => DOMRect,
): InsertionPoint[] {
    const source = caret.source;

    // Is the caret position between tokens?
    // If so, are any of the token's parents inside a list in which we could insert something?
    const position = getCaretPositionAt(
        caret,
        event,
        getTokenViews,
        editor,
        blocks,
        axes,
        rectFor,
    );

    // If we found a position, find what's between.
    if (position !== undefined) {
        // Create a caret for the position and get the token it's at.
        const caret = new Caret(
            source,
            position,
            undefined,
            undefined,
            undefined,
        );
        const token = caret.getToken();
        if (token === undefined) return [];

        // What is the space prior to this insertion point?
        const index = source.getTokenSpacePosition(token);
        if (index === undefined) return [];

        // Find what space is prior.
        const spacePrior = source.spaces
            .getSpace(token)
            .substring(0, position - index);

        // How many lines does the space prior include?
        const line = spacePrior.split('\n').length - 1;

        // What nodes are between this and are any of them insertion points?
        const { before, after } = caret.getNodesBetween();

        // If there are nodes between the point, construct insertion points
        // that exist in lists.
        return (
            [
                ...before.map((tree) =>
                    getInsertionPoint(source, tree, false, token, line),
                ),
                ...after.map((tree) =>
                    getInsertionPoint(source, tree, true, token, line),
                ),
            ]
                // Filter out duplicates and undefineds
                .filter<InsertionPoint>(
                    (
                        insertion1: InsertionPoint | undefined,
                        i1,
                        insertions,
                    ): insertion1 is InsertionPoint =>
                        insertion1 !== undefined &&
                        insertions.find(
                            (insertion2, i2) =>
                                i1 > i2 &&
                                insertion1 !== insertion2 &&
                                insertion2 !== undefined &&
                                insertion1.equals(insertion2),
                        ) === undefined,
                )
        );
    }
    return [];
}

/** A viewport coordinate to hit-test. PointerEvent satisfies this structurally,
 *  so click handlers pass their event directly; synthetic callers (e.g. visual
 *  vertical caret movement) pass a plain {clientX, clientY}. */
export type ViewportPoint = { clientX: number; clientY: number };

/** Determine an appropriate place for the text caret given a viewport point.
 *  Used for pointer clicks, which are always in the viewport, so it resolves the
 *  element via document.elementFromPoint. (Visual vertical movement uses the
 *  geometry-based resolver below, which also handles off-screen rows.) */
export function getCaretPositionAt(
    caret: Caret,
    point: ViewportPoint,
    getTokenViews: () => HTMLElement[],
    /** The editor element, for resolving a click on the actual visual row.
     *  Null only in contexts without a mounted editor, where we fall back to the
     *  source-line resolver. */
    editor: HTMLElement | null,
    /** True if in blocks editing mode */
    blocks: boolean,
    /** How this editor's writing mode maps physical geometry onto the inline
     *  and block axes. */
    axes: Axes,
    /** Optional frozen-at-drag-start token rects (see getEndOfLinePosition). Only
     *  the drag insertion path passes this; clicks/vertical movement use live
     *  geometry (the default). */
    rectFor?: (el: HTMLElement) => DOMRect,
): number | undefined {
    const source = caret.source;

    // What element is under the point?
    const elementAtCursor = document.elementFromPoint(
        point.clientX,
        point.clientY,
    );

    // If there's no element (which should be impossible), return nothing.
    if (elementAtCursor === null || !(elementAtCursor instanceof HTMLElement))
        return undefined;

    // Is the pointer over a token?
    const tokenPosition = getTokenPosition(elementAtCursor, point, caret, axes);
    if (tokenPosition !== undefined) return tokenPosition;

    // Is the pointer over space before a token?
    const spacePosition = getSpacePosition(
        point,
        elementAtCursor,
        source,
        axes,
    );
    if (spacePosition !== undefined) return spacePosition;

    if (!blocks) {
        // Resolve on the actual visual row the click is over (geometry over the
        // rendered token-views and space-texts), which is fold-correct: it never
        // walks into a folded node's hidden source-line tail or to a line below.
        // Only when there's no editor element do we use the source-line resolver.
        // (geometricCaretIndexAt itself defers to getEndOfLinePosition for rows
        // with no rendered elements, e.g. a truly empty line.)
        const fallback =
            editor !== null
                ? geometricCaretIndexAt(
                      editor,
                      caret,
                      getTokenViews,
                      axes,
                      point.clientX,
                      point.clientY,
                      rectFor,
                  )
                : getEndOfLinePosition(
                      point,
                      source,
                      getTokenViews,
                      caret,
                      axes,
                      rectFor,
                  );
        if (fallback !== undefined) return fallback;
    }

    // Otherwise, choose the last position if nothing else matches.
    return source.getCode().getLength();
}

/** The on-screen caret bar's rect. We measure .bar (not .caret, which also wraps
 *  the menu trigger and would inflate the box). Undefined when no bar is laid
 *  out, which includes a range selection. A NODE selection is the exception:
 *  CaretView does lay a bar out for one, hidden, at a scroll-placement spot
 *  rather than at the node — so callers that care where a node is must measure
 *  the node's own view instead of asking here. Remote collaborators' carets use
 *  the distinct .remote-caret class. */
export function caretBarRect(editor: HTMLElement): DOMRect | undefined {
    const bar = editor.querySelector('.caret .bar');
    if (!(bar instanceof HTMLElement)) return undefined;
    const rect = bar.getBoundingClientRect();
    return isRendered(rect) ? rect : undefined;
}

/** The bounding rect of the token at `index` — the visual row of a position that
 *  has no rendered caret bar (e.g. the moving end of a range). getBoundingClientRect
 *  works for off-screen rows too. */
function rowRectOfIndex(
    editor: HTMLElement,
    caret: Caret,
    index: number,
    axes: Axes,
): DOMRect | undefined {
    const token = caret.source.getTokenAt(index);
    if (token === undefined) return undefined;
    const view = editor.querySelector(`.token-view[data-id="${token.id}"]`);
    if (!(view instanceof HTMLElement)) return undefined;
    // The row of the position, not of the token: a token's box is the union of
    // every line it covers, which is a whole paragraph when the token is a
    // `Sym.Words` run, so a range's vertical move would step from the paragraph's
    // band rather than from the line the moving end is actually on.
    const start = caret.source.getTokenTextPosition(token);
    const at =
        start === undefined
            ? undefined
            : locateCaretRect(view, Math.max(0, index - start), axes);
    if (at !== undefined && isRendered(at)) return at;
    const rect = view.getBoundingClientRect();
    return isRendered(rect) ? rect : undefined;
}

/** Resolve the source index at horizontal `x` on the visual row whose vertical
 *  band contains `y`, using element geometry only — getBoundingClientRect and
 *  Range, which work for off-screen rows too (unlike document.elementFromPoint).
 *  This serves pointer hit-testing. Vertical caret movement has its own row
 *  model (gatherTextRows + rowModel) and a source-line fallback; the two are
 *  separate implementations of nearly the same idea and differ at the edges.
 *  Returns undefined only when there is no row at `y`. */
function geometricCaretIndexAt(
    editor: HTMLElement,
    caret: Caret,
    getTokenViews: () => HTMLElement[],
    axes: Axes,
    x: number,
    y: number,
    /** See getEndOfLinePosition: frozen-at-drag-start token rects during a drag. */
    rectFor: (el: HTMLElement) => DOMRect = (el) => el.getBoundingClientRect(),
): number | undefined {
    const at = axes.point(x, y);
    // Gather the token-views and space runs whose band across the lines contains
    // the point — i.e. everything on the target *visual* row. We resolve within
    // this row only, so a caret never escapes to another visual row of the same
    // wrapped source line (e.g. snapping to the source line's end when the point
    // is past a short row's content, instead of to that row's end).
    const onRow: { el: HTMLElement; rect: LogicalRect; space: boolean }[] = [];
    const consider = (el: HTMLElement, raw: DOMRect, space: boolean) => {
        // Filter with the scalar test, then project: this runs over every token
        // view in the source on every pointer move while a selection is being
        // dragged, and projecting first allocated three objects per token.
        if (!isRendered(raw) || !axes.containsBlock(raw, at.block)) return;
        onRow.push({ el, rect: axes.rect(raw), space });
    };
    for (const tokenView of getTokenViews())
        consider(tokenView, rectFor(tokenView), false);
    for (const spaceText of editor.querySelectorAll('.space-text'))
        if (spaceText instanceof HTMLElement)
            consider(spaceText, spaceText.getBoundingClientRect(), true);

    // No element on this row (e.g. a blank line): defer to the line-boundary
    // resolver, which derives an empty line's position from neighbouring rows,
    // and returns undefined when there's genuinely no row there (a document edge).
    if (onRow.length === 0)
        return getEndOfLinePosition(
            { clientX: x, clientY: y },
            caret.source,
            getTokenViews,
            caret,
            axes,
            rectFor,
        );

    const resolve = (item: (typeof onRow)[number], inline: number) => {
        const point = axes.client({ inline, block: at.block });
        return item.space
            ? getSpacePosition(point, item.el, caret.source, axes)
            : getTokenPosition(item.el, point, caret, axes);
    };

    // The element containing the point along the text → precise offset within it.
    for (const item of onRow) {
        if (
            at.inline >= item.rect.inlineStart &&
            at.inline <= item.rect.inlineEnd
        ) {
            const p = resolve(item, at.inline);
            if (p !== undefined) return p;
        }
    }

    // The point is in a gap, or before/after all content on this row. Clamp to
    // the nearest element's edge and resolve there, so we land at this row's
    // start/end rather than the source line's, staying on the target row.
    let nearest: (typeof onRow)[number] | undefined = onRow[0];
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const item of onRow) {
        const distance =
            at.inline < item.rect.inlineStart
                ? item.rect.inlineStart - at.inline
                : at.inline > item.rect.inlineEnd
                  ? at.inline - item.rect.inlineEnd
                  : 0;
        if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = item;
        }
    }
    // Unreachable: the row was just checked non-empty, so some element is nearest.
    if (nearest === undefined) return undefined;
    return resolve(
        nearest,
        Math.min(
            Math.max(at.inline, nearest.rect.inlineStart),
            nearest.rect.inlineEnd,
        ),
    );
}

/** The visual rectangles of an element, one per soft-wrap fragment. Defaults to
 *  the bounding box (the proven, reliable measurement) and only uses the
 *  per-fragment client rects when the element actually wraps (more than one),
 *  so a token that spans rows contributes one member per fragment instead of a
 *  single union box that would merge those rows. */
export function elementRowRects(el: HTMLElement): DOMRect[] {
    const rects = el.getClientRects();
    if (rects.length > 1) return Array.from(rects);
    return [el.getBoundingClientRect()];
}

/** Member payload for a text-mode visual row: the rendered element and whether
 *  it's a whitespace run (resolved differently than a token). */
type TextMember = { el: HTMLElement; space: boolean };

/** Whether an element is laid out at all. A blank line has extent across the
 *  lines but none along the text, so this tests the *thickness* of a rendered
 *  row — height when writing horizontally, width when writing vertically —
 *  rather than height unconditionally, which would drop every row in a
 *  vertical editor. */
export function isRendered(rect: RectLike): boolean {
    return rect.bottom - rect.top > 0 || rect.right - rect.left > 0;
}

/** Carve the editor's rendered token-views and space runs into visual rows. A
 *  blank line is a zero-WIDTH but non-zero-HEIGHT space span, so it still marks
 *  a row. Excludes folded (.hide) and zero-height elements. */
function gatherTextRows(
    editor: HTMLElement,
    getTokenViews: () => HTMLElement[],
    axes: Axes,
): Row<TextMember>[] {
    const members: RowMember<TextMember>[] = [];
    for (const tokenView of getTokenViews()) {
        if (tokenView.closest('.hide') !== null) continue;
        for (const rect of elementRowRects(tokenView))
            if (isRendered(rect))
                members.push({
                    data: { el: tokenView, space: false },
                    rect: axes.rect(rect),
                });
    }
    for (const spaceText of editor.querySelectorAll('.space-text')) {
        if (!(spaceText instanceof HTMLElement)) continue;
        if (spaceText.closest('.hide') !== null) continue;
        const rect = spaceText.getBoundingClientRect();
        if (isRendered(rect))
            members.push({
                data: { el: spaceText, space: true },
                rect: axes.rect(rect),
            });
    }
    return buildRows(members);
}

/** The bounding rect of a node's view, for anchoring a vertical move from a
 *  selected node. Undefined when the node has no laid-out view. */
function nodeViewRect(editor: HTMLElement, node: Node): DOMRect | undefined {
    const view = editor.querySelector(`.node-view[data-id="${node.id}"]`);
    if (!(view instanceof HTMLElement)) return undefined;
    const rect = view.getBoundingClientRect();
    return isRendered(rect) ? rect : undefined;
}

/** Resolve a chosen text-mode row member to a source index at `inline`. */
function resolveTextMember(
    member: RowMember<TextMember>,
    inline: number,
    caret: Caret,
    axes: Axes,
): number | undefined {
    // Back to viewport coordinates, since the resolvers below hit-test there.
    const point: ViewportPoint = axes.client({
        inline,
        block: (member.rect.blockStart + member.rect.blockEnd) / 2,
    });
    return member.data.space
        ? getSpacePosition(point, member.data.el, caret.source, axes)
        : getTokenPosition(member.data.el, point, caret, axes);
}

/** The source index of a caret's active (moving) end — the position whose visual
 *  row anchors a vertical move when there's no rendered caret bar (a range). */
function activeEndIndex(caret: Caret): number | undefined {
    const pos = caret.position;
    if (typeof pos === 'number') return pos;
    if (Array.isArray(pos)) return pos[1];
    return caret.source.getNodeFirstPosition(pos);
}

/** The rect whose vertical center identifies the row a caret is currently on:
 *  its rendered bar when laid out, else the token at its active end (for ranges
 *  and off-screen rows, where no bar is rendered). */
export function caretOriginRect(
    editor: HTMLElement,
    caret: Caret,
    axes: Axes,
): DOMRect | undefined {
    const bar = caretBarRect(editor);
    if (bar !== undefined) return bar;
    const end = activeEndIndex(caret);
    return end === undefined
        ? undefined
        : rowRectOfIndex(editor, caret, end, axes);
}

/** Move the text caret one visual row up (-1) or down (1), keeping its
 *  horizontal pixel position. Carves the editor into a stack of visual rows,
 *  finds the row the caret is on, steps exactly one row, and lands at the
 *  horizontally nearest position — so it respects proportional fonts, tabs, wide
 *  characters, scaled delimiters, and soft-wrapped rows. Returns undefined when
 *  the rendered rows can't answer: at a document edge, at the edge of a
 *  virtualized window, or when the origin or landing can't be measured. The
 *  caller falls back to {@link Caret.moveLineVertical}, which measures nothing. */
export function moveCaretVisualVertical(
    direction: -1 | 1,
    editor: HTMLElement,
    caret: Caret,
    getTokenViews: () => HTMLElement[],
    axes: Axes,
): Caret | undefined {
    // A selected node anchors the move from its whole box (its far edge going
    // forward, near edge going back), so a move steps to the row just past the
    // node rather than somewhere inside it. The rendered "bar" for a node
    // selection is a scroll-placement spot, not the node's location, so we must
    // NOT use it.
    const node = caret.position instanceof Node ? caret.position : undefined;
    const box =
        node !== undefined
            ? nodeViewRect(editor, node)
            : caretOriginRect(editor, caret, axes);
    if (box === undefined) return undefined;
    const origin = axes.rect(box);

    // The remembered goal column from a prior vertical move, so moving through a
    // short line and back to a longer one returns to the original column;
    // otherwise anchor to the origin's leading edge.
    const goalInline = caret.visualColumn ?? origin.inlineStart;
    // For a plain caret the span is its center (a single row); for a node it's
    // the node's full extent across lines (it may cover several rows).
    const center = (origin.blockStart + origin.blockEnd) / 2;
    const from = node !== undefined ? origin.blockStart : center;
    const to = node !== undefined ? origin.blockEnd : center;
    const target = targetRowPositionFromSpan(
        gatherTextRows(editor, getTokenViews, axes),
        from,
        to,
        direction,
        goalInline,
    );
    if (target === undefined) return undefined;
    const index = resolveTextMember(target.member, target.inline, caret, axes);
    // Carry the goal column forward so the next consecutive vertical move reuses
    // it. Any non-vertical caret operation omits it via withPosition and resets.
    return index === undefined
        ? undefined
        : caret.withPosition(index, undefined, goalInline);
}

/** Expand (or shrink) the selection by one visual row up (-1) or down (1) —
 *  the Shift+Arrow counterpart of moveCaretVisualVertical. Keeps the selection's
 *  anchor fixed and moves its active end by visual row at the remembered goal
 *  column. Returns undefined for node selections or at a document edge. */
export function expandCaretVisualVertical(
    direction: -1 | 1,
    editor: HTMLElement,
    caret: Caret,
    getTokenViews: () => HTMLElement[],
    axes: Axes,
): Caret | undefined {
    const pos = caret.position;
    let anchor: number;
    let movingEnd: number;
    if (typeof pos === 'number') {
        anchor = pos;
        movingEnd = pos;
    } else if (Array.isArray(pos)) {
        anchor = pos[0];
        movingEnd = pos[1];
    } else return undefined; // Node selection: no vertical expansion.

    // The moving end's row: its caret bar when collapsed (a bar is rendered), or
    // the token at the moving end when it's already a range (no bar is rendered).
    const bar = caretBarRect(editor);
    const box = bar ?? rowRectOfIndex(editor, caret, movingEnd, axes);
    if (box === undefined) return undefined;
    const from = axes.rect(box);

    // Goal along the text: the remembered column if a run of cross-line moves is
    // in progress, else the leading edge of the bar (collapsed) or of the moving
    // end's row.
    const goalInline = caret.visualColumn ?? from.inlineStart;

    const center = (from.blockStart + from.blockEnd) / 2;
    const target = targetRowPositionFromSpan(
        gatherTextRows(editor, getTokenViews, axes),
        center,
        center,
        direction,
        goalInline,
    );
    if (target === undefined) return undefined;
    const index = resolveTextMember(target.member, target.inline, caret, axes);
    if (index === undefined) return undefined;
    // Collapse to a plain caret if the active end lands back on the anchor; a
    // zero-width range would render neither a bar nor a highlight.
    return anchor === index
        ? caret.withPosition(index, undefined, goalInline)
        : caret.withPosition([anchor, index], undefined, goalInline);
}

export function getTokenPosition(
    elementAtCursor: HTMLElement,
    point: ViewportPoint,
    caret: Caret,
    axes: Axes,
): number | undefined {
    // If we've selected a token view, figure out what position in the text to place the caret.
    // Use closest() so that child elements inside a placeholder's .token-view are also handled.
    const tokenViewEl = elementAtCursor.classList.contains('token-view')
        ? elementAtCursor
        : elementAtCursor.closest('.token-view');
    if (!(tokenViewEl instanceof HTMLElement)) return undefined;

    // Find the token this corresponds to.
    const [token, tokenView] = getTokenFromElement(caret, tokenViewEl) ?? [];

    // If we found a token, find the position in it corresponding to the mouse position.
    if (!(token instanceof Token)) return undefined;
    if (!(tokenView instanceof HTMLElement)) return undefined;
    const startIndex = caret.source.getTokenTextPosition(token);
    const lastIndex = caret.source.getTokenLastPosition(token);
    if (startIndex === undefined || lastIndex === undefined) return undefined;

    // Ask the browser where each offset actually is, rather than interpolating
    // along the token's extent. Interpolation is exact only for monospace on one
    // line: prose is set in a proportional face, and a soft wrap breaks the
    // linear map even in monospace, because each line fragment holds a different
    // number of characters per pixel. A binary search over collapsed ranges
    // costs O(log n) measurements and is exact for any font, wrapping or
    // writing mode.
    const at = axes.point(point.clientX, point.clientY);
    const measured = graphemeOffsetAt(
        tokenViewEl,
        token.getTextLength(),
        at,
        axes,
    );
    if (measured !== undefined)
        return Math.max(startIndex, Math.min(lastIndex, startIndex + measured));

    // Nothing measurable — an empty token, or an environment whose ranges report
    // no rects. Fall back to the fragment the point is on and interpolate within
    // it, which is what this did before and is right on a single line.
    const rects = elementRowRects(tokenViewEl).map((rect) => axes.rect(rect));
    const extentOf = (rect: LogicalRect) => rect.inlineEnd - rect.inlineStart;
    const totalExtent = rects.reduce((sum, rect) => sum + extentOf(rect), 0);
    let chosen: LogicalRect | undefined = rects[0];
    let precedingExtent = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    let extentBefore = 0;
    for (const rect of rects) {
        const distance =
            at.block >= rect.blockStart && at.block <= rect.blockEnd
                ? 0
                : Math.abs((rect.blockStart + rect.blockEnd) / 2 - at.block);
        if (distance < bestDistance) {
            bestDistance = distance;
            chosen = rect;
            precedingExtent = extentBefore;
        }
        extentBefore += extentOf(rect);
    }
    // Nothing to interpolate within: the element measured as no rectangles at all.
    if (chosen === undefined) return undefined;

    const offset = Math.max(
        0,
        Math.min(extentOf(chosen), at.inline - chosen.inlineStart),
    );
    const newPosition = Math.max(
        startIndex,
        Math.min(
            lastIndex,
            startIndex +
                (totalExtent === 0
                    ? 0
                    : Math.round(
                          token.getTextLength() *
                              ((precedingExtent + offset) / totalExtent),
                      )),
        ),
    );
    return newPosition;
}

function getSpacePosition(
    point: ViewportPoint,
    elementAtCursor: HTMLElement,
    source: Source,
    axes: Axes,
): number | undefined {
    // Find the overall space view the cursor is in.
    const spaceView = elementAtCursor.closest('.space');
    if (!(spaceView instanceof HTMLElement)) return undefined;

    // Find the token the space is after.
    const tokenID = spaceView.dataset.id
        ? parseInt(spaceView.dataset.id)
        : null;
    if (tokenID === null || isNaN(tokenID)) return undefined;
    const token = source.getNodeByID(tokenID);
    if (!(token instanceof Token)) return undefined;

    // Find the space text we're over (may be absent when cursor is over a
    // &ZeroWidthSpace; rendered in the .before span for empty or newline-only spaces).
    const spaceTextView = elementAtCursor.closest('.space-text');
    if (!(spaceTextView instanceof HTMLElement))
        // Cursor is inside .space but not over a .space-text span.
        // Return the start of this token's space as the best approximation.
        return source.getTokenSpacePosition(token);

    // Get the line number of the space text
    const spaceLine = spaceTextView.dataset.line;
    if (spaceLine === undefined) return undefined;

    // Get the starting position of the space
    const spaceStartPosition = source.getTokenSpacePosition(token);
    if (spaceStartPosition === undefined) return undefined;

    // Get the space text overall, on this line, and before this line.
    const allSpace = source.spaces.getSpace(token);
    const lineSpace = spaceTextView.textContent;
    const lines = allSpace.split('\n');
    // Source offset from the start of this token's space to the start of the
    // target line's segment: each preceding segment's length plus its newline.
    // (slice(0,n).join('\n') dropped the newline right before this segment, so
    // blank/continuation lines resolved one char too early — which made
    // Arrow-Down onto a blank line land on the current position and do nothing.)
    const offsetToLine = lines
        .slice(0, parseInt(spaceLine))
        .reduce((sum, segment) => sum + segment.length + 1, 0);

    // Get the percent within the bounds of the space text that the pointer is.
    const spaceTextViewBounds = axes.rect(
        spaceTextView.getBoundingClientRect(),
    );
    const spaceExtent =
        spaceTextViewBounds.inlineEnd - spaceTextViewBounds.inlineStart;

    // Space text with no extent along the text (e.g. a lone newline) has nothing
    // to measure against — return the position at the start of this space line,
    // which is the end of the previous line's content.
    if (spaceExtent === 0) return spaceStartPosition + offsetToLine;

    const proportion =
        (axes.point(point.clientX, point.clientY).inline -
            spaceTextViewBounds.inlineStart) /
        spaceExtent;

    // Map the proportion to a SOURCE offset within this line. The rendered line
    // expands each tab to TAB_WIDTH columns (lineSpace is the rendered text), so
    // we can't add the rendered character count to a source position — that
    // overshoots tab lines and spills the caret into the line below. Walk the
    // SOURCE characters, accumulating rendered width, and pick the source
    // boundary nearest the pointer's rendered column.
    const sourceLine = lines[parseInt(spaceLine)] ?? '';
    const renderedTarget =
        Math.max(0, Math.min(1, proportion)) * (lineSpace?.length ?? 0);
    let renderedSoFar = 0;
    let bestOffset = 0;
    let bestDistance = renderedTarget;
    for (let i = 0; i < sourceLine.length; i++) {
        renderedSoFar += sourceLine[i] === '\t' ? TAB_WIDTH : 1;
        const distance = Math.abs(renderedSoFar - renderedTarget);
        if (distance < bestDistance) {
            bestDistance = distance;
            bestOffset = i + 1;
        }
    }
    return spaceStartPosition + offsetToLine + bestOffset;
}

/** In blocks mode, blank lines render as `.break` divs (the only navigable
 *  whitespace). A click on one resolves to that line's beginning — the source
 *  position right after its newline — which is exactly the position blocks-mode
 *  arrow movement (`Caret.getBlockPositions`) targets, so click and keyboard
 *  navigation agree. Each break is tagged with the id of the node whose leading
 *  space it belongs to and the 1-indexed newline within that space it sits on
 *  (see NodeSequenceView). Returns undefined when the click isn't on a break or
 *  the resolved line isn't actually empty. */
/** The empty-line source position a `.break` div represents, from its
 *  `data-node-id` + 1-indexed `data-newline` (set in NodeSequenceView). Shared by
 *  click placement (getBreakPosition) and blocks-mode vertical movement so the two
 *  resolve identically. Returns undefined if the element isn't a tagged break or
 *  the resolved line isn't empty. */
export function breakElementPosition(
    source: Source,
    breakEl: HTMLElement,
): number | undefined {
    const nodeID = parseInt(breakEl.dataset.nodeId ?? '');
    const newline = parseInt(breakEl.dataset.newline ?? '');
    if (Number.isNaN(nodeID) || Number.isNaN(newline) || newline < 1)
        return undefined;
    const node = source.getNodeByID(nodeID);
    if (node === undefined) return undefined;
    // The break belongs to the node's leading space, which is the space of its
    // first leaf token (Spaces.getSpace resolves a node to its first leaf).
    const leaf = node instanceof Token ? node : node.getFirstLeaf();
    if (leaf === undefined) return undefined;
    const spaceStart = source.getTokenSpacePosition(leaf);
    if (spaceStart === undefined) return undefined;
    const space = source.spaces.getSpace(leaf);
    // Find the offset just after the `newline`-th '\n' in the space.
    let count = 0;
    for (let index = 0; index < space.length; index++) {
        if (space.charAt(index) === '\n') {
            count++;
            if (count === newline) {
                const lineStart = spaceStart + index + 1;
                return source.isEmptyLine(lineStart) ? lineStart : undefined;
            }
        }
    }
    return undefined;
}

export function getBreakPosition(
    source: Source,
    point: ViewportPoint,
): number | undefined {
    const element = document.elementFromPoint(point.clientX, point.clientY);
    const breakView = element?.closest('.break[data-node-id]');
    return breakView instanceof HTMLElement
        ? breakElementPosition(source, breakView)
        : undefined;
}

function getEndOfLinePosition(
    event: ViewportPoint,
    source: Source,
    getTokenViews: () => Iterable<HTMLElement>,
    caret: Caret,
    axes: Axes,
    /** Measures a token view's rect. During a drag this returns positions
     *  frozen at drag-start so the insertion marker's own layout reflow can't
     *  shift `nearestBelowStart` and make this line resolution oscillate. */
    rectFor: (el: HTMLElement) => DOMRect = (el) => el.getBoundingClientRect(),
): number | undefined {
    const at = axes.point(event.clientX, event.clientY);
    // Otherwise, the pointer is over the editor. We only place the caret
    // in text mode, where there is a predictable grid layout.
    // We first find the closest line, then find the end of that line.
    const closestToken = Array.from(getTokenViews())
        .map((tokenView) => {
            const rect = axes.rect(rectFor(tokenView));
            return {
                view: tokenView,
                rect,
                blockDistance: Math.abs(
                    at.block - (rect.blockStart + rect.blockEnd) / 2,
                ),
                edgeDistance: Math.min(
                    Math.abs(at.inline - rect.inlineStart),
                    Math.abs(at.inline - rect.inlineEnd),
                ),
                hidden: tokenView.closest('.hide') !== null,
            };
        })
        // Keep only tokens whose band across the lines contains the pointer.
        .filter(
            (text) =>
                !text.hidden &&
                at.block >= text.rect.blockStart &&
                at.block <= text.rect.blockEnd,
        )
        // Sort by increasing distance along the text from the pointer.
        .sort((a, b) => a.edgeDistance - b.edgeDistance)[0]; // Closest.

    // If we found one, choose either the beginnng or end of the line.
    if (closestToken) {
        const [token] = getTokenFromElement(caret, closestToken.view) ?? [];
        if (token === undefined) return undefined;

        // Whether the pointer is in the empty space *after* the line's content.
        // In the logical basis this is one comparison in every writing mode —
        // to the right of the content in LTR, to the left in RTL, below it when
        // writing vertically.
        const afterLine = closestToken.rect.inlineEnd < at.inline;
        return afterLine
            ? source.getEndOfTokenLine(token)
            : (source.getTokenSpacePosition(token) ??
                  source.getStartOfTokenLine(token));
    }

    // No token is directly under the pointer (cursor is over empty space).
    // Find the nearest visible token below the cursor and use its Y position
    // and source line number—together with the line height derived from token
    // rects—to compute which empty line the cursor is on.
    //
    // We avoid <br> element rects entirely: browsers frequently report their
    // height as 0, so any Y-containment check against them is unreliable and
    // causes getCaretPositionAt to always fall through to the end-of-source
    // fallback, producing the selection flicker described above.
    let nearestBelowStart = Number.POSITIVE_INFINITY;
    let nearestBelowToken: Token | undefined;
    let lineThickness = 0;

    for (const tokenView of getTokenViews()) {
        if (tokenView.closest('.hide') !== null) continue;
        // Scalars rather than a projected rect, for the reason `consider` gives
        // above: this walks every token view in the source.
        const raw = rectFor(tokenView);
        const blockStart = axes.blockStart(raw);
        const thickness = axes.blockEnd(raw) - blockStart;
        if (thickness > lineThickness) lineThickness = thickness;
        if (blockStart > at.block && blockStart < nearestBelowStart) {
            const result = getTokenFromElement(caret, tokenView);
            if (result !== undefined) {
                nearestBelowStart = blockStart;
                nearestBelowToken = result[0];
            }
        }
    }

    // No token past the cursor: cursor is past the last line of content.
    // Return undefined so the caller falls back to source.getCode().getLength().
    if (nearestBelowToken === undefined || lineThickness === 0)
        return undefined;

    const lineBelow = source.getLine(nearestBelowToken);
    if (lineBelow === undefined) return undefined;

    // Compute which source line the cursor is on by measuring its distance
    // across the lines from the nearest following token, in line thicknesses.
    const linesAbove = Math.round(
        (nearestBelowStart - at.block) / lineThickness,
    );
    const targetLine = lineBelow - linesAbove;

    return source.getEndOfLine(targetLine);
}

function getTokenFromElement(
    caret: Caret,
    textOrSpace: Element,
): [Token, Element] | undefined {
    const tokenView = textOrSpace.closest(`.Token`);
    const token =
        tokenView === null
            ? undefined
            : getTokenByView(caret.getProgram(), tokenView);
    return tokenView === null || token === undefined
        ? undefined
        : [token, tokenView];
}

function getTokenByView(program: Program, tokenView: Element) {
    if (
        tokenView instanceof HTMLElement &&
        tokenView.dataset.id !== undefined
    ) {
        const node = program.getNodeByID(parseInt(tokenView.dataset.id));
        return node instanceof Token ? node : undefined;
    }
    return undefined;
}
