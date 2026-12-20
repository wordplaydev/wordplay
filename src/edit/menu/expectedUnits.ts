import Bind from '#nodes/Bind.ts';
import Dimension from '#nodes/Dimension.ts';
import type Context from '#nodes/Context.ts';
import getExpectedType from '#nodes/getExpectedType.ts';
import type Node from '#nodes/Node.ts';
import type Type from '#nodes/Type.ts';
import NoneLiteral from '#nodes/NoneLiteral.ts';
import NoneType from '#nodes/NoneType.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import NumberType from '#nodes/NumberType.ts';
import Token from '#nodes/Token.ts';
import Unit from '#nodes/Unit.ts';
import Replace from '#edit/revision/Replace.ts';

/** The number whose unit, or part of whose unit, this node is. */
export function getNumberOfUnit(
    node: Node,
    context: Context,
): NumberLiteral | undefined {
    let current: Node | undefined = node;
    if (current instanceof Token) current = current.getParent(context);
    if (current instanceof Dimension) current = current.getParent(context);
    if (!(current instanceof Unit)) return undefined;
    const parent = current.getParent(context);
    return parent instanceof NumberLiteral ? parent : undefined;
}

/** What a number is declared to be, where it is or, when it's only given a name
 *  (`tempo: 120beats/min`), by what that name is given to. */
function getDeclaredType(
    number: NumberLiteral,
    context: Context,
): Type | undefined {
    const declared = getExpectedType(number, context);
    const bind = number.getParent(context);
    if (declared !== undefined || !(bind instanceof Bind)) return declared;
    for (const reference of context.project.getReferences(bind)) {
        const type = getExpectedType(reference, context);
        if (type !== undefined) return type;
    }
    return undefined;
}

/**
 * The units that whatever this number is given to can use: note lengths for a
 * note, `beats/min` for a tempo. Undefined if nothing says, or any unit will
 * do, in which case there is nothing to prefer.
 */
export function getExpectedUnits(
    number: NumberLiteral,
    context: Context,
): Unit[] | undefined {
    const types = getDeclaredType(number, context)
        ?.getPossibleTypes(context)
        .filter((type): type is NumberType => type instanceof NumberType);
    if (types === undefined || types.length === 0) return undefined;
    const units: Unit[] = [];
    for (const { unit } of types) {
        if (!(unit instanceof Unit) || unit.isAny()) return undefined;
        if (!unit.isUnitless()) units.push(unit);
    }
    return units;
}

/** The number with each expected unit it doesn't already have, for the menu on
 *  its unit, or as it is when its unit is the only one that fits, so the menu
 *  says so rather than opening on units that don't. Offered as the whole number,
 *  because some (`beats/min`) are more than one dimension, and so no single edit
 *  inside the unit makes them. */
export function getExpectedUnitEdits(
    anchor: Node,
    context: Context,
): Replace<Node>[] {
    const number = getNumberOfUnit(anchor, context);
    const parent = number?.getParent(context);
    if (number === undefined || parent === undefined) return [];
    const expected = getExpectedUnits(number, context) ?? [];
    const others = expected.filter(
        (unit) => !(number.unit?.isEqualTo(unit) ?? false),
    );
    // Where nothing may stand in for the number (a rest among notes), that
    // leads: the ▾ beside a number is the only menu a number has in blocks.
    const none = getDeclaredType(number, context)
        ?.getPossibleTypes(context)
        .some((type) => type instanceof NoneType)
        ? [new Replace(context, parent, number, NoneLiteral.make())]
        : [];
    return [
        ...none,
        ...(others.length > 0 ? others : expected).map(
            (unit) =>
                new Replace(
                    context,
                    parent,
                    number,
                    number.withUnit(unit.clone()),
                ),
        ),
    ];
}
