import Bind from '#nodes/Bind.ts';
import Block from '#nodes/Block.ts';
import Conditional from '#nodes/Conditional.ts';
import type Context from '#nodes/Context.ts';
import Evaluate from '#nodes/Evaluate.ts';
import type Expression from '#nodes/Expression.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import Input from '#nodes/Input.ts';
import Is from '#nodes/Is.ts';
import ListLiteral from '#nodes/ListLiteral.ts';
import ListType from '#nodes/ListType.ts';
import SetLiteral from '#nodes/SetLiteral.ts';
import SetType from '#nodes/SetType.ts';
import Type from '#nodes/Type.ts';

/**
 * The type an expression is declared to be by whatever it's given to, if anything declares one.
 *
 * Only declarations are consulted — never an inferred type — so that asking for an expression's
 * expected type can never depend on that expression's own type, and so can't cycle. Used by
 * {@link ListLiteral} to decide whether to take a type per position.
 */
export default function getExpectedType(
    expression: Expression,
    context: Context,
): Type | undefined {
    const root = context.getRoot(expression);
    const parent = root?.getParent(expression);
    if (root === undefined || parent === undefined) return undefined;

    // A bind with a declared type, e.g. `pair•[# '']: [1 'hi']`.
    if (parent instanceof Bind && parent.value === expression)
        return parent.getSpecifiedType();

    // A type check, e.g. `[1 'hi']•[# '']`.
    if (parent instanceof Is) return parent.type;

    // A function's declared output type, e.g. `ƒ pair()•[# ''] [1 'hi']`.
    if (parent instanceof FunctionDefinition)
        return parent.output instanceof Type ? parent.output : undefined;

    // The value of a block or a conditional is the value of the expression inside it, so whatever
    // is expected of them is expected of it.
    if (parent instanceof Block && parent.getLast() === expression)
        return getExpectedType(parent, context);
    if (parent instanceof Conditional && parent.yes === expression)
        return getExpectedType(parent, context);
    if (parent instanceof Conditional && parent.no === expression)
        return getExpectedType(parent, context);

    // An input to an evaluation, named (`Input`) or positional.
    const given = parent instanceof Input ? parent : expression;
    const evaluate = parent instanceof Input ? root.getParent(parent) : parent;
    if (evaluate instanceof Evaluate)
        return evaluate
            .getInputMapping(context)
            ?.inputs.find((input) => input.given === given)
            ?.expected.getSpecifiedType();

    // An item of another list, e.g. `pairs•[[# ''] [# '']]: [[1 'a'] [2 'b']]`.
    if (parent instanceof ListLiteral) {
        // The list may be one of several things expected (an optional input).
        return getExpectedType(parent, context)
            ?.getPossibleTypes(context)
            .find((type): type is ListType => type instanceof ListType)
            ?.getTypeAt(parent.values.indexOf(expression));
    }

    // An item of a set, e.g. the notes of a chord.
    if (parent instanceof SetLiteral)
        return getExpectedType(parent, context)
            ?.getPossibleTypes(context)
            .find((type): type is SetType => type instanceof SetType)?.key;

    return undefined;
}
