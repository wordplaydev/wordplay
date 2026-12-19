import { isDamaged } from '#nodes/damage.ts';
import conciseRef from '#nodes/conciseRef.ts';
import { Purpose } from '#concepts/Purpose.ts';
import type Conflict from '#conflicts/Conflict.ts';
import { getEvaluateAnalyzers } from '#conflicts/evaluateAnalyzers.ts';
import IncompatibleInput from '#conflicts/IncompatibleInput.ts';
import MissingInput from '#conflicts/MissingInput.ts';
import NotInstantiable from '#conflicts/NotInstantiable.ts';
import SeparatedEvaluate from '#conflicts/SeparatedEvaluate.ts';
import UnclosedDelimiter from '#conflicts/UnclosedDelimiter.ts';
import UnexpectedInput from '#conflicts/UnexpectedInput.ts';
import UnexpectedTypeInput from '#conflicts/UnexpectedTypeInput.ts';
import UnknownInput from '#conflicts/UnknownInput.ts';
import type {
    InsertContext,
    ReplaceContext,
} from '#edit/revision/EditContext.ts';
import Refer from '#edit/revision/Refer.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type { NodeDescriptor } from '#locale/NodeTexts.ts';
import Bind from '#nodes/Bind.ts';
import Evaluation from '#runtime/Evaluation.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import Finish from '#runtime/Finish.ts';
import Halt from '#runtime/Halt.ts';
import Start from '#runtime/Start.ts';
import StartEvaluation from '#runtime/StartEvaluation.ts';
import type Step from '#runtime/Step.ts';
import ExceptionValue from '#values/ExceptionValue.ts';
import FunctionException from '#values/FunctionException.ts';
import FunctionValue from '#values/FunctionValue.ts';
import ListValue from '#values/ListValue.ts';
import StructureDefinitionValue from '#values/StructureDefinitionValue.ts';
import UnimplementedException from '#values/UnimplementedException.ts';
import type Value from '#values/Value.ts';
import ValueException from '#values/ValueException.ts';
import type Locales from '#locale/Locales.ts';
import Characters from '../lore/BasisCharacters';
import StreamDefinitionValue from '#values/StreamDefinitionValue.ts';
import TypeException from '#values/TypeException.ts';
import AnyType from '#nodes/AnyType.ts';
import BasisType from '#nodes/BasisType.ts';
import Block from '#nodes/Block.ts';
import type Context from '#nodes/Context.ts';
import EvalCloseToken from '#nodes/EvalCloseToken.ts';
import EvalOpenToken from '#nodes/EvalOpenToken.ts';
import Expression, {
    ExpressionKind,
    type GuardContext,
} from '#nodes/Expression.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import FunctionType from '#nodes/FunctionType.ts';
import getConcreteExpectedType from '#nodes/Generics.ts';
import Input from '#nodes/Input.ts';
import ListType from '#nodes/ListType.ts';
import Names from '#nodes/Names.ts';
import NameType from '#nodes/NameType.ts';
import NeverType from '#nodes/NeverType.ts';
import type Node from '#nodes/Node.ts';
import {
    any,
    list,
    node,
    none,
    type Grammar,
    type Replacement,
} from '#nodes/Node.ts';
import { NonFunctionType } from '#nodes/NonFunctionType.ts';
import PropertyReference from '#nodes/PropertyReference.ts';
import Reference from '#nodes/Reference.ts';
import StreamDefinition from '#nodes/StreamDefinition.ts';
import StreamDefinitionType from '#nodes/StreamDefinitionType.ts';
import StreamType from '#nodes/StreamType.ts';
import StructureDefinition from '#nodes/StructureDefinition.ts';
import StructureDefinitionType from '#nodes/StructureDefinitionType.ts';
import StructureType from '#nodes/StructureType.ts';
import getSuggestionScope from '#nodes/suggestionScope.ts';
import { Sym } from '#nodes/Sym.ts';
import type Token from '#nodes/Token.ts';
import type Type from '#nodes/Type.ts';
import NoneType from '#nodes/NoneType.ts';
import TypeInputs from '#nodes/TypeInputs.ts';
import UnparsableExpression from '#nodes/UnparsableExpression.ts';
import type TypeSet from '#nodes/TypeSet.ts';
import TypeVariable from '#nodes/TypeVariable.ts';
import UnionType from '#nodes/UnionType.ts';
import getInputShorthand from '#nodes/inputShorthand.ts';
import Push from '#runtime/Push.ts';
import BoolValue from '#values/BoolValue.ts';
import { getEvaluationInputConflicts } from '#nodes/util.ts';
import { isTailCall } from '#nodes/tailCall.ts';
import { must } from '#util/nullable.ts';

type Mapping = {
    expected: Bind;
    given: undefined | Expression | Expression[] | Input;
    /**
     * Set when `given` is a bare Reference filling `expected` by name rather than by position.
     * `implicit` means it names nothing in scope and so stands in for ⊤. Cached here because
     * `getInputMapping` has already computed it, so the two can never disagree.
     */
    shorthand?: { implicit: boolean };
};

type InputMapping = { inputs: Mapping[]; extra: (Expression | Input)[] };

/**
 * Whether a function whose output is `given` should be offered for a slot
 * expecting `expected`. Accepts an exact fit, and also a function that fits
 * once a possible ø is removed (e.g. `÷`/`%`, which yield `# | ø`) — so common
 * operations stay discoverable in typed slots and the none-handling conflict's
 * `??` quick-fix guides the creator to account for the ø.
 */
function acceptsAllowingNone(
    expected: Type,
    given: Type,
    context: Context,
): boolean {
    if (expected.accepts(given, context)) return true;
    const members = given.getPossibleTypes(context);
    if (!members.some((m) => m instanceof NoneType)) return false;
    const withoutNone = members.filter((m) => !(m instanceof NoneType));
    return (
        withoutNone.length > 0 &&
        expected.accepts(
            UnionType.getPossibleUnion(context, withoutNone),
            context,
        )
    );
}

export default class Evaluate extends Expression {
    readonly fun: Expression;
    readonly types: TypeInputs | undefined;
    readonly open: Token;
    readonly inputs: (Expression | Input)[];
    readonly close: Token | undefined;

    constructor(
        func: Expression,
        types: TypeInputs | undefined,
        open: Token,
        inputs: (Expression | Input)[],
        close?: Token,
    ) {
        super();

        this.open = open;
        this.fun = func;
        this.types = types;
        this.inputs = inputs;
        this.close = close;

        this.computeChildren();
    }

    static make(func: Expression, inputs: (Expression | Input)[]) {
        return new Evaluate(
            func,
            undefined,
            EvalOpenToken(),
            inputs,
            EvalCloseToken(),
        );
    }

    static getPossibleEvaluations(
        expectedType: Type | undefined,
        anchor: Node,
        replace: boolean,
        context: Context,
    ) {
        const nodeBeingReplaced = replace ? anchor : undefined;

        // Given the node the caret has selected or is after, find out
        // if there's an evaluate on it that we should complete.
        const scopingType =
            nodeBeingReplaced instanceof Expression
                ? nodeBeingReplaced.getType(context)
                : undefined;

        // All the definitions outside the given node. When inserting beside the anchor rather
        // than replacing it, an operator anchor's scope (the left operand's members) is the
        // wrong pool — see getSuggestionScope.
        const functionsInScope =
            (replace
                ? anchor
                : getSuggestionScope(anchor, context)
            ).getDefinitionsInScope(context) ?? [];

        // All the functions inside the given node's internal scope.
        const structureFunctions = nodeBeingReplaced
            ? // If the scope is basis, get definitions in basis scope
              scopingType instanceof BasisType
                ? scopingType.getDefinitions(nodeBeingReplaced, context)
                : // If the scope is a structure, get definitions in its scope
                  scopingType instanceof StructureType
                  ? scopingType.definition.getDefinitions(
                        nodeBeingReplaced,
                        context,
                    )
                  : // If the scope names the definition itself (a selected `Sequence`), only
                    // its statics can be evaluated on it.
                    scopingType instanceof StructureDefinitionType
                    ? scopingType.getStaticDefinitions(
                          nodeBeingReplaced,
                          context,
                      )
                    : // Otherwise, nothing extra
                      []
            : [];

        // Get the definitions in the structure type we found,
        // and in the surrounding scope.
        const definitions = [
            ...functionsInScope,
            // If the anchor is selected for replacement...
            ...structureFunctions,
        ];

        // Convert the definitions to evaluate suggestions.
        return definitions
            .filter(
                (
                    def,
                ): def is
                    | FunctionDefinition
                    | StructureDefinition
                    | StreamDefinition =>
                    (def instanceof FunctionDefinition &&
                        (expectedType === undefined ||
                            acceptsAllowingNone(
                                expectedType,
                                def.getOutputType(
                                    context,
                                    // If it's a binary evaluate, we pass a hypothetical evaluate so
                                    // the output type of the function we get includes any inherited units for
                                    // number types.
                                    def.isBinary()
                                        ? def.getEvaluateTemplate(
                                              // isBinary() requires a symbolic
                                              // name, so there is at least one.
                                              must(
                                                  def.names.getNames()[0],
                                                  'a binary function name',
                                              ),
                                              context,
                                              true,
                                              true,
                                              replace &&
                                                  structureFunctions.includes(
                                                      def,
                                                  ) &&
                                                  nodeBeingReplaced instanceof
                                                      Expression
                                                  ? nodeBeingReplaced
                                                  : undefined,
                                          )
                                        : undefined,
                                ),
                                context,
                            ))) ||
                    (def instanceof StructureDefinition &&
                        !def.isInterface() &&
                        (expectedType === undefined ||
                            // Compare against the type the Evaluate would
                            // *produce* (an instance of the definition),
                            // not the definition's own type
                            // (`StructureDefinitionType`). Otherwise this
                            // filter relies on `StructureType.acceptsAll`
                            // silently unwrapping a definition as if it
                            // were an instance — a bug we've removed.
                            expectedType.accepts(
                                new StructureType(def),
                                context,
                            ))) ||
                    // If its a stream and the expected type matches the stream's type,
                    // or it's a stream type and the stream output matches the expected type.
                    (def instanceof StreamDefinition &&
                        (expectedType === undefined ||
                            expectedType.accepts(def.output, context) ||
                            (expectedType instanceof StreamType &&
                                expectedType.type.accepts(
                                    def.output,
                                    context,
                                )))),
            )
            .map((def) => {
                const type =
                    replace &&
                    structureFunctions.includes(def) &&
                    nodeBeingReplaced instanceof Expression
                        ? nodeBeingReplaced
                        : undefined;
                const defaultTemplate = new Refer(
                    (name) =>
                        def.getEvaluateTemplate(
                            name,
                            context,
                            true,
                            true,
                            type,
                        ),
                    def,
                );
                return def instanceof FunctionDefinition &&
                    def.isOptionalUnary()
                    ? [
                          new Refer(
                              (name) =>
                                  def.getEvaluateTemplate(
                                      name,
                                      context,
                                      true,
                                      true,
                                      type,
                                      true,
                                  ),
                              def,
                              true,
                              true,
                          ),
                          defaultTemplate,
                      ]
                    : [defaultTemplate];
            })
            .flat();
    }

    static getPossibleReplacements({ node, type, context }: ReplaceContext) {
        return this.getPossibleEvaluations(type, node, true, context);
    }

    static getPossibleInsertions({ type, parent, context }: InsertContext) {
        return this.getPossibleEvaluations(type, parent, false, context);
    }

    getDescriptor(): NodeDescriptor {
        return 'Evaluate';
    }

    getGrammar(): Grammar {
        return [
            {
                name: 'fun',
                kind: node(Expression),
                getType: (context) =>
                    FunctionType.make(
                        undefined,
                        this.inputs.map((input) =>
                            Bind.make(
                                undefined,
                                Names.make(['_']),
                                input.getType(context),
                            ),
                        ),
                        new AnyType(),
                    ),
                label: () => (l) => l.node.Evaluate.label.function,
            },
            {
                name: 'types',
                kind: any(node(TypeInputs), none()),
                label: () => (l) => l.node.Evaluate.label.types,
            },
            { name: 'open', kind: node(Sym.EvalOpen), label: undefined },
            {
                name: 'inputs',
                kind: list(true, node(Input), node(Expression)),
                label: (
                    locales: Locales,
                    context: Context,
                    index: number | undefined,
                ) => {
                    if (index === undefined)
                        return (l) => l.node.Evaluate.label.inputs;
                    const child = this.inputs[index];

                    // Get the function called
                    const fun = this.getFunction(context);
                    // Didn't find it? Default label.
                    if (fun === undefined || !(child instanceof Expression))
                        return (l) => l.node.Evaluate.label.inputs;
                    // Get the mapping from inputs to binds
                    const mapping = this.getInputMapping(context);
                    // Find the bind to which this child was mapped and get its translation of this language.
                    const bind = mapping?.inputs.find(
                        (m) =>
                            m.given !== undefined &&
                            (m.given === child ||
                                (Array.isArray(m.given) &&
                                    m.given.includes(child))),
                    );
                    return bind === undefined
                        ? (l) => l.node.Evaluate.label.inputs
                        : // Not symbolic: labels are spoken.
                          () => locales.getDescriptiveName(bind.expected.names);
                },
                space: true,
                indent: true,
                // Break onto one line per input when the call doesn't fit; an
                // evaluate with many inputs is the most common long line there is.
                wrap: true,
                // The type of an input depends on the function it's calling and the position in the list.
                getType: (
                    context: Context,
                    index: number | undefined,
                ): Type => {
                    const fun = this.getFunction(context);
                    if (fun === undefined) return new NeverType();
                    // Determine the type of the next input
                    const insertionIndex = Math.min(
                        Math.max(0, index ?? 0),
                        fun.inputs.length - 1,
                    );
                    const insertionInput = fun.inputs[insertionIndex];
                    // Out of range, including a function with no inputs at all.
                    if (insertionInput === undefined) return new NeverType();
                    return insertionInput.getType(context);
                },
            },
            {
                name: 'close',
                kind: node(Sym.EvalClose),
                label: undefined,
                wrap: true,
            },
        ];
    }

    getPurpose() {
        return Purpose.Definitions;
    }

    clone(replace?: Replacement) {
        return this.cloned(
            new Evaluate(
                this.replaceChild('fun', this.fun, replace),
                this.replaceChild('types', this.types, replace),
                this.replaceChild('open', this.open, replace),
                this.replaceChild('inputs', this.inputs, replace),
                this.replaceChild('close', this.close, replace),
            ),
        );
    }

    /**
     * Using the given and expected inputs, generates a mapping from expected to given inputs that can be reused during
     * conflict detection, compilation, and autocomplete.
     * */
    getInputMapping(context: Context): InputMapping | undefined {
        const expectedInputs = this.getExpectedInputs(context);
        if (expectedInputs === undefined) return undefined;

        // Get the given inputs.
        const givenInputs = this.inputs.slice();

        // Prepare a list of mappings.
        const mappings: InputMapping = { inputs: [], extra: [] };

        // A bare boolean name binds by name, not by position, so claim those first and take
        // them out of the stream below — otherwise the positional branch, or a variable length
        // input's sweep, would consume them before their own bind is ever reached.
        const shorthands = new Map<Bind, Mapping>();
        for (const given of this.inputs) {
            if (!(given instanceof Reference)) continue;
            const shorthand = getInputShorthand(given, context, this);
            // Can't collide: the predicate declines a second shorthand for the same bind.
            if (shorthand === undefined) continue;
            shorthands.set(shorthand.bind, {
                expected: shorthand.bind,
                given,
                shorthand: { implicit: shorthand.implicit },
            });
            givenInputs.splice(givenInputs.indexOf(given), 1);
        }

        // Loop through each of the expected types and see if the given types match.
        for (const expectedInput of expectedInputs) {
            // Already claimed by a bare boolean name?
            const claimed = shorthands.get(expectedInput);
            if (claimed) {
                mappings.inputs.push(claimed);
                continue;
            }

            // Prepare a mapping.
            const mapping: Mapping = {
                expected: expectedInput,
                given: undefined,
            };

            // If the expected input is variable length, consume all remaining inputs.
            if (expectedInput.isVariableLength()) {
                mapping.given = [];
                while (givenInputs.length > 0) {
                    const given = givenInputs.shift();
                    if (given)
                        mapping.given.push(
                            given instanceof Input ? given.value : given,
                        );
                }
            }
            // If the next input is an expression, map it on to the expected input.
            else if (givenInputs[0] instanceof Expression) {
                mapping.given = givenInputs.shift();
            }
            // If it's a named input, find the bind that has the expected name.
            else {
                // Is there a named input that matches?
                const bind = givenInputs.find(
                    (i) =>
                        i instanceof Input &&
                        expectedInput.hasName(i.getName()),
                );
                if (bind instanceof Input) {
                    // Remove it from the given inputs list.
                    givenInputs.splice(givenInputs.indexOf(bind), 1);
                    mapping.given = bind;
                }
            }
            // Otherwise, there's no given input for this optional input.

            // Add the mapping to the mappings.
            mappings.inputs.push(mapping);
        }

        // Add any extra given inputs to the extra.
        mappings.extra = givenInputs;

        // Return the final mappings. Now we have a complete spec of which expressions were provided for each function input.
        return mappings;
    }

    getInput(
        bind: Bind,
        context: Context,
    ): Expression | Expression[] | undefined {
        const mapping = this.getInputMapping(context);
        const given = mapping?.inputs.find(
            (input) => input.expected === bind,
        )?.given;
        return given instanceof Input ? given.value : given;
    }

    getLastInput(): Expression | Input | undefined {
        return this.inputs[this.inputs.length - 1];
    }

    /**
     * Given a bind of the function being evaluated and an expression, create a new evaluate that binds this name to this value instead of its current binding,
     * and if there is no current binding, create one.
     */
    withBindAs(
        bind: Bind,
        expression: Expression | undefined,
        context: Context,
        named = true,
    ): Evaluate {
        const mapping = this.getMappingFor(bind, context);
        if (mapping === undefined) return this;

        // The name to bind by. A bind with no name at all (only a malformed
        // parse produces one) can only be bound positionally.
        const bindName = bind.getNames()[0];

        // A bare boolean name fills its bind by NAME, not by position, so replacing it in
        // place with a value would hand that value to whatever input its position reaches
        // instead — `Phrase('hi' selectable)` would become `Phrase('hi' ⊥)`, i.e. a size.
        // A new value therefore becomes a named input, and unsetting removes the name so the
        // bind falls back to its default.
        if (
            mapping.shorthand !== undefined &&
            mapping.given instanceof Reference
        )
            return this.replace(
                mapping.given,
                expression === undefined || bindName === undefined
                    ? undefined
                    : Input.make(bindName, expression),
            );

        // If it's already bound, replace the binding.
        if (mapping.given instanceof Input) {
            if (expression === undefined)
                return this.replace(mapping.given, expression);
            else if (mapping.given.value)
                return this.replace(mapping.given.value, expression);
        } else if (mapping.given instanceof Expression) {
            return this.replace(mapping.given, expression);
        }
        // If it's not, then add a binding, optionally named
        else if (mapping.given === undefined && expression !== undefined) {
            return this.replace(this.inputs, [
                ...this.inputs,
                named && bindName !== undefined
                    ? Input.make(bindName, expression)
                    : expression,
            ]);
        }

        // We don't support modifications to the variable length list (yet).
        return this;
    }

    withInputAppended(expression: Expression) {
        return new Evaluate(
            this.fun,
            this.types,
            this.open,
            [...this.inputs, expression],
            this.close,
        );
    }

    getInputDefinition(input: Expression, context: Context): Bind | undefined {
        return this.getInputMapping(context)?.inputs.find(
            (map) => map.given === input,
        )?.expected;
    }

    getMappingFor(bind: Bind, context: Context) {
        // Figure out what the current mapping is.
        const mappings = this.getInputMapping(context);

        // Find the bind.
        return mappings?.inputs.find((input) => input.expected === bind);
    }

    computeConflicts(context: Context): Conflict[] {
        const conflicts: Conflict[] = [];

        if (this.close === undefined)
            conflicts.push(
                new UnclosedDelimiter(this, this.open, EvalCloseToken()),
            );

        // Get the function this evaluate is trying to... evaluate.
        const fun = this.getFunction(context);

        // The function must be a function or structure. If it's not, that's a conflict.
        // Then stop checking because we can't analyze anything.
        if (!(
            fun instanceof FunctionDefinition ||
            fun instanceof StructureDefinition ||
            fun instanceof StreamDefinition
        )) {
            // Suppress when the function expression's type is already UnknownType
            // (e.g. `foo()` where `foo` is unknown) — the root-cause conflict is
            // upstream.
            const functionOrTarget =
                this.fun instanceof PropertyReference
                    ? this.fun.structure
                    : this.fun;
            // A written-down function type names no definition, so there is nothing here
            // to check the call against — but it is a function, and saying otherwise
            // reported "expected a function, given a function" on correct code. A bad
            // argument or a missing one still halts from `compile`, which reads the same
            // binds this does.
            if (
                this.getFunctionType(context) === undefined &&
                !context.isUnknownDownstream(functionOrTarget)
            )
                conflicts.push(
                    new IncompatibleInput(
                        this.fun instanceof PropertyReference
                            ? (this.fun.name ?? this.fun)
                            : this.fun,
                        this.fun instanceof PropertyReference
                            ? this.fun.structure.getType(context)
                            : this.fun.getType(context),
                        FunctionType.make(undefined, [], new AnyType()),
                    ),
                );
            return conflicts;
        }

        // If it's a structure definition, can we create it?
        if (fun instanceof StructureDefinition) {
            // Can't create interfaces that don't have missing function definitions.
            const abstractFunctions = fun.getAbstractFunctions();
            if (abstractFunctions.length > 0)
                return [new NotInstantiable(this, fun, abstractFunctions)];
        }

        // We made it! Let's analyze the given and expected inputs and see if there are any problems.
        const expectedInputs = fun.inputs;

        // If the target inputs has conflicts with its names, defaults, or variable length inputs,
        // then we don't analyze this.
        if (getEvaluationInputConflicts(expectedInputs).length > 0)
            return conflicts;

        // Nor when where the inputs begin and end was a guess, here or where they are
        // defined: an evaluate that was never closed, or a definition holding something
        // unparsable. Each has a conflict saying so, and the inputs can't be judged until
        // it is resolved.
        if (
            this.close === undefined ||
            expectedInputs.some((input) => isDamaged(input)) ||
            (!(fun instanceof StreamDefinition) &&
                fun.open !== undefined &&
                fun.close === undefined)
        )
            return conflicts;

        // To verify that this evaluation's given inputs match the target inputs,
        // we get the mapping from expected to given, then look for various conflicts in the mapping,
        // one expected input at a time.
        const mapping = this.getInputMapping(context);

        if (mapping) {
            // Loop through each of the expected types and see if the given types match.
            for (const { expected, given } of mapping.inputs) {
                // If it's required but not given, conflict and bail.
                if (expected.isRequired() && given === undefined)
                    conflicts.push(
                        new MissingInput(
                            fun,
                            this,
                            this.close ??
                                this.inputs[this.inputs.length - 1] ??
                                this.open,
                            expected,
                        ),
                    );

                // Given a named with an incompatible name? Conflict.
                if (
                    given instanceof Input &&
                    !expected.hasName(given.getName())
                )
                    conflicts.push(
                        new UnexpectedInput(
                            fun,
                            this,
                            given instanceof Input ? given.value : given,
                        ),
                    );

                // Concretize the expected type.
                const expectedType = getConcreteExpectedType(
                    fun,
                    expected,
                    this,
                    context,
                );

                // Figure out what type this expected input is. Resolve any type variables to concrete values.
                if (given instanceof Expression || given instanceof Input) {
                    // Don't rely on the bind's specified type, since it's not a reliable source of type information. Ask it's value directly.
                    const valueExpression =
                        given instanceof Input ? given.value : given;
                    const givenType = valueExpression.getType(context);
                    if (
                        !context.isUnknownDownstream(valueExpression) &&
                        !expectedType.accepts(
                            givenType,
                            context,
                            valueExpression,
                        )
                    )
                        conflicts.push(
                            new IncompatibleInput(
                                given,
                                givenType,
                                expectedType,
                            ),
                        );
                }

                // If it's variable length verify that all inputs are an acceptable type.
                if (expected.isVariableLength() && Array.isArray(given)) {
                    let isVariableListInput = false;
                    // It's okay to provide a compatible list as the input, instead of a sequence of inputs to the evaluate.
                    const onlyGiven = given.length === 1 ? given[0] : undefined;
                    if (onlyGiven !== undefined) {
                        const lastType = onlyGiven.getType(context);
                        if (
                            lastType instanceof ListType &&
                            expectedType instanceof ListType &&
                            // A list type accepting a list type is exactly this leniency: either
                            // side without item types accepts, and positions must be compatible.
                            expectedType.accepts(lastType, context)
                        )
                            isVariableListInput = true;
                    }

                    // If it's not a list input for a variable length input, check every input to make sure it's valid.
                    if (!isVariableListInput) {
                        const itemType =
                            expectedType instanceof ListType
                                ? expectedType.getItemType(context)
                                : undefined;
                        for (const item of given) {
                            const givenType = item.getType(context);
                            if (
                                !context.isUnknownDownstream(item) &&
                                itemType !== undefined &&
                                !itemType.accepts(givenType, context)
                            )
                                conflicts.push(
                                    new IncompatibleInput(
                                        item,
                                        givenType,
                                        itemType,
                                    ),
                                );
                        }
                    }
                }
            }

            // See if any of the remaining given inputs are bound to unknown names.
            for (const given of mapping.extra) {
                if (
                    given instanceof Input &&
                    !fun.inputs.some((expected) =>
                        expected.hasName(given.getName()),
                    )
                ) {
                    conflicts.push(new UnknownInput(fun, this, given));
                }
                // What couldn't be parsed already says so, and isn't an input too many.
                else if (given instanceof UnparsableExpression) continue;
                else {
                    conflicts.push(new UnexpectedInput(fun, this, given));
                }
            }

            // Check type
            if (!(fun instanceof StreamDefinition)) {
                const expected = fun.types;
                // If there are type inputs provided, verify that they exist on the function.
                if (this.types && this.types.types.length > 0) {
                    for (const [
                        index,
                        typeInput,
                    ] of this.types.types.entries()) {
                        if (index >= (expected?.variables.length ?? 0)) {
                            conflicts.push(
                                new UnexpectedTypeInput(this, typeInput, fun),
                            );
                            break;
                        }
                    }
                }
            }
        }

        // If there are two consectutive IncompatibleInput conflicts, and the first is a StructureDefinitionType and the next is a block,
        // offer to remove the space separating them.

        const possibleEvaluates: [
            Reference,
            boolean,
            Block,
            Conflict,
            Conflict,
        ][] = [];
        conflicts.find((conflict, index, conflicts) => {
            const next = conflicts[index + 1];
            if (
                conflict instanceof IncompatibleInput &&
                (conflict.givenType instanceof StructureDefinitionType ||
                    conflict.givenType instanceof FunctionType) &&
                next instanceof IncompatibleInput &&
                next.givenNode instanceof Block
            ) {
                const ref = conflict.givenNode
                    .nodes()
                    .findLast((n): n is Reference => n instanceof Reference);
                if (ref !== undefined)
                    possibleEvaluates.push([
                        ref,
                        conflict.givenType instanceof StructureDefinitionType,
                        next.givenNode,
                        conflict,
                        next,
                    ]);
            }
        });

        for (const [
            ref,
            structure,
            block,
            first,
            second,
        ] of possibleEvaluates) {
            // Remove the two conflicts from the list.
            conflicts.splice(conflicts.indexOf(first), 1);
            conflicts.splice(conflicts.indexOf(second), 1);
            // Add a new one.
            conflicts.push(new SeparatedEvaluate(ref, block, structure));
        }

        // Let any definition-specific analyzers contribute extra conflicts
        // (e.g. Phrase's unsupported-font-format warnings). Keeps domain
        // knowledge out of this file.
        for (const analyzer of getEvaluateAnalyzers(fun))
            conflicts.push(...analyzer(this, context));

        return conflicts;
    }

    getTypeInputs(): TypeInputs | undefined {
        // Find any type inputs provided to this by seeing if there's a Reference on the tail end of the function expression.
        return this.types;
    }

    getFunction(
        context: Context,
    ): FunctionDefinition | StructureDefinition | StreamDefinition | undefined {
        const type = this.fun.getType(context);

        return type instanceof FunctionType && type.definition
            ? type.definition
            : type instanceof StructureDefinitionType
              ? type.type.definition
              : type instanceof StreamDefinitionType
                ? type.definition
                : undefined;
    }

    /** The callee's type when it names no definition, which is every function type that
     *  was written down rather than inferred — `parseType` sets no definition, and a
     *  declared type wins over a value's in `Bind.computeType`, so a function-typed input
     *  has only this. Its binds carry the names, types and defaults a call needs. */
    getFunctionType(context: Context): FunctionType | undefined {
        const type = this.fun.getType(context);
        return type instanceof FunctionType && type.definition === undefined
            ? type
            : undefined;
    }

    /** The inputs this call is mapped and compiled against, from whichever it has. */
    getExpectedInputs(context: Context): Bind[] | undefined {
        const inputs = (
            this.getFunction(context) ?? this.getFunctionType(context)
        )?.inputs;
        // An input with no name is something among a definition's inputs that couldn't
        // be parsed. It isn't an input to give anything to, and counting it as one would
        // give every input after it the value meant for the one before.
        return inputs?.some((input) => input.names.names.length === 0)
            ? inputs.filter((input) => input.names.names.length > 0)
            : inputs;
    }

    is(def: StructureDefinition | StreamDefinition, context: Context) {
        return this.getFunction(context) === def;
    }

    isOneOf(context: Context, ...types: StructureDefinition[]) {
        const fun = this.getFunction(context);
        return types.some((type) => type === fun);
    }

    isProvablyNonZero(context: Context): boolean {
        // `.length()` of a non-empty literal collection is always ≥ 1.
        if (this.fun instanceof PropertyReference) {
            const subject = this.fun.structure;
            const count = subject.getConstantLength(context);
            if (count !== undefined && count > 0) {
                const length = subject
                    .getType(context)
                    .getDefinitionOfNameInScope('length', context);
                if (
                    length !== undefined &&
                    this.getFunction(context) === length
                )
                    return true;
            }
        }
        return false;
    }

    computeType(context: Context): Type {
        const fun = this.getFunction(context);

        // If it's a function type with an output type, then return the output type.
        if (fun instanceof FunctionDefinition)
            return getConcreteExpectedType(fun, undefined, this, context);
        // If it's a structure, then this is an instantiation of the structure, so this evaluate resolves
        // to a value of the structure's type.
        else if (fun instanceof StructureDefinition) {
            // Make a concrete structure definition based on the input types, rather than using the declared types,
            // to reduce the need to declare types on the definition.
            const mapping = this.getInputMapping(context);
            const refinements = fun.inputs.map((bind) => {
                if (mapping) {
                    const map = mapping.inputs.find(
                        (input) => input.expected === bind,
                    );
                    if (map) {
                        if (map.given instanceof Expression)
                            return bind.withType(
                                map.given.getType(context).generalize(context),
                            );
                        else if (Array.isArray(map.given))
                            return bind.withType(
                                ListType.make(
                                    UnionType.getPossibleUnion(
                                        context,
                                        map.given.map((e) =>
                                            e.getType(context),
                                        ),
                                    ),
                                ).generalize(context),
                            );
                    }
                }
                return bind;
            });

            return new StructureType(
                fun,
                [...(this.types ? this.types.types : [])],
                refinements,
            );
        } else if (fun instanceof StreamDefinition) {
            // A declared output is an annotation, so a name in it is still just a name. Resolve
            // it, or `Now().year` would look up `year` on a NameType and find nothing — silently,
            // since an unknown property type reports no conflict of its own.
            const output = fun.output.concretize(context);
            // Return the type of this stream's output. Stream-ness isn't recorded here
            // any more: ∆, ←, and reactions ask the expression instead (see
            // isStreamExpression), which survives the transforms a type node doesn't.
            return output;
        }
        // A call through a written-down function type is worth what that type says it
        // outputs. Without this the type is unknown and poisons everything downstream.
        const type = this.getFunctionType(context);
        if (type !== undefined) return type.output.concretize(context);
        // Otherwise, who knows.
        else return new NonFunctionType(this.fun, this.fun.getType(context));
    }

    getDependencies(context: Context): Expression[] {
        const fun = this.getFunction(context);
        const expression = fun?.expression;

        // Evaluates depend on their function, their inputs, and the function's expression.
        return [
            this.fun,
            ...this.inputs.map((input) =>
                input instanceof Input ? input.value : input,
            ),
            ...(expression === undefined ? [] : [expression]),
        ];
    }

    isConstant() {
        return false;
    }

    compile(evaluator: Evaluator, context: Context): Step[] {
        // To compile an evaluate, we need to compile all of the given and default values in
        // order of the function's declaration. This requires getting the function/structure definition
        // and finding an expression to compile for each input.
        const fun = this.getFunction(context) ?? this.getFunctionType(context);

        // Get the mapping from expected to given.
        const mapping = this.getInputMapping(context);

        // Halt if we couldn't find the function.
        if (fun === undefined || mapping === undefined)
            return [
                new Halt(
                    (evaluator) =>
                        new FunctionException(
                            evaluator,
                            this,
                            undefined,
                            this.fun,
                        ),
                    this,
                ),
            ];

        // Iterate through the inputs, compiling given or default expressions.
        const inputSteps = mapping.inputs.map((input) => {
            const { expected, given } = input;

            // If nothing was given...
            if (given === undefined) {
                // Is there a default value?
                return expected.value !== undefined
                    ? // Compile that.
                      expected.value.compile(evaluator, context)
                    : // Otherwise, halt, since a value was expected but not given.
                      [
                          new Halt(
                              (evaluator) =>
                                  new ValueException(evaluator, this),
                              this,
                          ),
                      ];
            }
            // If something was given...
            else {
                // Is it a variable length value?
                if (Array.isArray(given)) {
                    if (expected.isVariableLength())
                        return given.reduce(
                            (prev: Step[], next) => [
                                ...prev,
                                ...next.compile(evaluator, context),
                            ],
                            [],
                        );
                    // Otherwise, halt on an expected value.
                    else
                        return [
                            new Halt(
                                (evaluator) =>
                                    new ValueException(evaluator, this),
                                this,
                            ),
                        ];
                }
                // Otherwise, check its type, and either halt or evaluate.
                else {
                    // A bare boolean name that names nothing in scope stands in for ⊤: there
                    // is no expression to evaluate, so push the value the name implies.
                    if (input.shorthand?.implicit && given instanceof Reference)
                        return [new Push(given, new BoolValue(given, true))];

                    const expectedType = expected.getType(context);
                    const acceptable =
                        expectedType
                            .nodes()
                            .some(
                                (node) =>
                                    node instanceof NameType &&
                                    node.resolve(context) instanceof
                                        TypeVariable,
                            ) ||
                        expectedType.accepts(given.getType(context), context);

                    return [
                        ...(given instanceof Input
                            ? given.value
                            : given
                        ).compile(evaluator, context),
                        // Evaluate, but if the type was not acceptable, halt
                        ...(acceptable
                            ? []
                            : [
                                  new Halt(
                                      (evaluator) =>
                                          new TypeException(
                                              this,
                                              evaluator,
                                              expectedType,
                                              evaluator.popValue(this),
                                          ),
                                      this,
                                  ),
                              ]),
                    ];
                }
            }
        });

        // Evaluate the function expression, then the inputs, then evaluate this using the resulting values.
        return [
            new Start(this),
            ...inputSteps.reduce((steps: Step[], s) => [...steps, ...s], []),
            ...this.fun.compile(evaluator, context),
            new StartEvaluation(
                this,
                isTailCall(this, context),
                // Only when there's no definition to count from; otherwise the
                // definition and these steps were built from the same binds.
                this.getFunction(context) === undefined
                    ? mapping.inputs.reduce(
                          (total, { expected, given }) =>
                              total +
                              (Array.isArray(given) &&
                              expected.isVariableLength()
                                  ? given.length
                                  : 1),
                          0,
                      )
                    : undefined,
            ),
            new Finish(this),
        ];
    }

    startEvaluation(evaluator: Evaluator, tail = false, pushed?: number) {
        // Get the function off the stack and bail if it's not a function.
        const definitionValue = evaluator.popValue(this);
        if (!(
            definitionValue instanceof FunctionValue ||
            definitionValue instanceof StructureDefinitionValue ||
            definitionValue instanceof StreamDefinitionValue
        ))
            return new FunctionException(
                evaluator,
                this,
                definitionValue,
                this.fun,
            );

        // Pop as many values as the definition allows, or the number of inputs provided if there's a variable input.
        // This accounts for variable length arguments.
        const count =
            pushed ??
            (definitionValue.definition.inputs.some((input) =>
                input.isVariableLength(),
            )
                ? this.inputs.length
                : definitionValue.definition.inputs.length);

        // Get all the values off the stack, getting as many as is defined.
        const values = [];
        for (let i = 0; i < count; i++) {
            const value = evaluator.popValue(this);
            if (value instanceof ExceptionValue) return value;
            else values.unshift(value);
        }

        const definition = definitionValue.definition;

        // Build the bindings using the definition's inputs and bail if there's an exception
        const bindings = buildBindings(
            evaluator,
            definition.inputs,
            values,
            this,
        );
        if (bindings instanceof ExceptionValue) return bindings;

        // For functions, get the expression, build the bindings, and start an evaluation.
        if (definitionValue instanceof FunctionValue) {
            const body = definitionValue.definition.expression;

            // Bail if the function's body isn't an expression.
            if (body === undefined)
                return new UnimplementedException(
                    evaluator,
                    body ?? definitionValue.definition,
                );

            const evaluation = new Evaluation(
                evaluator,
                this,
                definition,
                definitionValue.context,
                bindings,
            );
            // A tail call replaces the current function activation's frames
            // instead of growing the stack.
            if (tail) evaluator.startTailEvaluation(evaluation);
            else evaluator.startEvaluation(evaluation);
        }
        // For structures, start evaluating its definition.
        else if (definitionValue instanceof StructureDefinitionValue) {
            // Evaluate the structure's block with the bindings, generating an evaluation context with the
            // type's inputs and functions.
            evaluator.startEvaluation(
                new Evaluation(
                    evaluator,
                    this,
                    definition,
                    evaluator.getCurrentEvaluation(),
                    bindings,
                ),
            );
        }
        // For streams, we don't evaluate anything. Instead, we check if this node has already created a
        // stream, and if so, just return it, and if not, create it.
        else if (definitionValue instanceof StreamDefinitionValue) {
            evaluator.startEvaluation(
                new Evaluation(
                    evaluator,
                    this,
                    definition,
                    evaluator.getCurrentEvaluation(),
                    bindings,
                ),
            );
        }
    }

    evaluate(evaluator: Evaluator, prior: Value | undefined): Value {
        if (prior) return prior;

        return evaluator.popValue(this);
    }

    evaluateTypeGuards(current: TypeSet, guard: GuardContext) {
        if (this.fun instanceof Expression)
            this.fun.evaluateTypeGuards(current, guard);
        // A named argument is an Input, which extends Node rather than Expression, so
        // an `instanceof Expression` filter here skipped every named argument.
        this.inputs.forEach((input) => {
            if (input instanceof Input)
                input.value.evaluateTypeGuards(current, guard);
            else input.evaluateTypeGuards(current, guard);
        });
        return current;
    }

    getStart() {
        return this.open;
    }

    getFinish() {
        return this.close ?? this.fun;
    }

    static readonly LocalePath = (l: LocaleText) => l.node.Evaluate;
    getLocalePath() {
        return Evaluate.LocalePath;
    }

    getStartExplanations(locales: Locales) {
        return locales.concretize((l) => l.node.Evaluate.start);
    }

    getFinishExplanations(
        locales: Locales,
        context: Context,
        evaluator: Evaluator,
    ) {
        return locales.concretize((l) => l.node.Evaluate.finish, {
            value: this.getValueIfDefined(locales, context, evaluator),
        });
    }

    getDescriptionInputs(locales: Locales, context: Context) {
        const fun = this.getFunction(context);
        const names = fun?.names;
        // The first argument usually identifies the call — Phrase('hi') vs
        // Phrase('bye') — so include it concisely; the rest would make every
        // caret stop a paragraph.
        const firstGiven = this.inputs[0];
        // A named argument reads as its value, not the Input wrapper.
        const first =
            firstGiven instanceof Input ? firstGiven.value : firstGiven;
        return {
            // Not symbolic: an emoji-named function is unspeakable (unless
            // the emoji is its only name, which getName falls back to).
            name: names ? locales.getDescriptiveName(names) : undefined,
            first: first ? conciseRef(first, locales, context) : undefined,
        };
    }

    getCharacter() {
        return Characters.Evaluate;
    }

    getKind() {
        return ExpressionKind.Evaluate;
    }
}

export function buildBindings(
    evaluator: Evaluator,
    inputs: Bind[],
    values: Value[],
    creator: Expression,
): Map<Names, Value> | ExceptionValue {
    // Build the bindings, backwards because they are in reverse on the stack.
    const bindings = new Map<Names, Value>();
    for (const [i, bind] of inputs.entries()) {
        const value = values[i];

        // A variable length input takes the rest of the values, which may be none:
        // `5.min()` and `f()` for `ƒ f(n…•#)` are calls the type checker accepts.
        if (bind.isVariableLength()) {
            // If there's only one more value and it's already a list, just set it to the list.
            bindings.set(
                bind.names,
                value instanceof ListValue
                    ? value
                    : new ListValue(creator, values.slice(i)),
            );
            break;
        }

        // Are we missing an input? Throw an expected value exception.
        if (value === undefined) return new ValueException(evaluator, creator);

        // Otherwise, just set this value.
        bindings.set(bind.names, value);
    }
    return bindings;
}
