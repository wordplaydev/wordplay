import { isUnknowable } from '#nodes/damage.ts';
import type Conflict from '#conflicts/Conflict.ts';
import ReferenceCycle from '#conflicts/ReferenceCycle.ts';
import { UnexpectedTypeVariable } from '#conflicts/UnexpectedTypeVariable.ts';
import { UnknownName } from '#conflicts/UnknownName.ts';
import type {
    InsertContext,
    ReplaceContext,
} from '#edit/revision/EditContext.ts';
import Refer from '#edit/revision/Refer.ts';
import type LocaleText from '#locale/LocaleText.ts';
import NodeRef from '#locale/NodeRef.ts';
import type { NodeDescriptor } from '#locale/NodeTexts.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import StartFinish from '#runtime/StartFinish.ts';
import type Step from '#runtime/Step.ts';
import NameException from '#values/NameException.ts';
import type Value from '#values/Value.ts';
import { Purpose } from '#concepts/Purpose.ts';
import type Locales from '#locale/Locales.ts';
import type { TemplateInput } from '#locale/Locales.ts';
import BinaryEvaluate from '#nodes/BinaryEvaluate.ts';
import Evaluate from '#nodes/Evaluate.ts';
import Bind from '#nodes/Bind.ts';
import Borrow from '#nodes/Borrow.ts';
import type Context from '#nodes/Context.ts';
import type Definition from '#nodes/Definition.ts';
import Delete from '#nodes/Delete.ts';
import Expression, {
    canRecordGuard,
    type GuardContext,
} from '#nodes/Expression.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import FunctionType from '#nodes/FunctionType.ts';
import getGuards from '#nodes/getGuards.ts';
import Insert from '#nodes/Insert.ts';
import NameToken from '#nodes/NameToken.ts';
import type Node from '#nodes/Node.ts';
import {
    any,
    ListOf,
    node,
    type Grammar,
    type Replacement,
} from '#nodes/Node.ts';
import PropertyReference from '#nodes/PropertyReference.ts';
import Row from '#nodes/Row.ts';
import Select from '#nodes/Select.ts';
import TableType from '#nodes/TableType.ts';
import Update from '#nodes/Update.ts';
import Reaction from '#nodes/Reaction.ts';
import SimpleExpression from '#nodes/SimpleExpression.ts';
import Source from '#nodes/Source.ts';
import StreamDefinition from '#nodes/StreamDefinition.ts';
import StreamType, { isStreamBind } from '#nodes/StreamType.ts';
import StructureDefinition from '#nodes/StructureDefinition.ts';
import getSuggestionScope from '#nodes/suggestionScope.ts';
import { Sym } from '#nodes/Sym.ts';
import Token from '#nodes/Token.ts';
import Type from '#nodes/Type.ts';
import TypeSet from '#nodes/TypeSet.ts';
import StructureType from '#nodes/StructureType.ts';
import TypeVariable from '#nodes/TypeVariable.ts';
import {
    checksTypes,
    resolveToConstantLeaf,
    guardsTypesAround,
} from '#nodes/typeGuards.ts';
import UnaryEvaluate from '#nodes/UnaryEvaluate.ts';
import UnionType from '#nodes/UnionType.ts';
import BooleanType from '#nodes/BooleanType.ts';
import {
    getImplicitInputBind,
    getShorthandCandidates,
} from '#nodes/inputShorthand.ts';
import UnknownNameType from '#nodes/UnknownNameType.ts';

/**
 * A reference to some Definition. Can optionally take the definition which it refers,
 * which is helpful when reasoning about References that aren't situated in a program (e.g, example code),
 * but nevertheless have a known definition to which they refer. This is also helpful
 * in localization, allowing us to easily switch definitions.
 */
export default class Reference extends SimpleExpression {
    readonly name: Token;
    readonly definition: Definition | undefined;

    constructor(name: Token, definition?: Definition) {
        super();

        this.name = name;
        this.definition = definition;

        this.computeChildren();
    }

    static make(name: string, definition?: Definition) {
        return new Reference(NameToken(name), definition);
    }

    static getPossibleReferences(
        /** The type expected */
        type: Type | undefined,
        /** The reference being replaced, or the node context in which a reference is being inserted */
        reference: Reference | Node,
        /** Whether to complete the reference */
        complete: boolean,
        /** The context of the edit */
        context: Context,
    ): Refer[] {
        // Find the parent.
        const parent = reference.getParent(context);

        // A matching function to see if a definition matches
        const match = (def: Definition, prefix: string, name: string) =>
            def.getNames().find((n) => n.startsWith(prefix)) ?? name;

        // If a reference is being completed, use a prefix.
        const prefix =
            reference instanceof Reference && complete
                ? reference.getName()
                : undefined;

        // Pick the right pool of definitions to suggest:
        //  - A Reference that's the name of a PropertyReference: only the
        //    subject's properties (a typo'd name shouldn't fall back to the
        //    whole scope).
        //  - A Reference that's a cell of a table-operation Row: only the
        //    table's columns.
        //  - A PropertyReference being autocompleted (existing behavior).
        //  - Otherwise: walk the surrounding scope.
        const refParent = parent;
        const contextual: Definition[] | undefined = (() => {
            if (refParent instanceof PropertyReference) {
                // The name after the dot: only what its subject has.
                if (reference !== refParent.structure)
                    return refParent.getDefinitions(refParent, context);
                // The subject of a name that is already chosen: only what has that
                // name, or `Instrument.piano` could become `robot.piano`.
                const member = refParent.name?.getName();
                if (member === undefined) return undefined;
                const having = reference
                    .getDefinitionsInScope(context)
                    .filter((def) =>
                        def instanceof StructureDefinition
                            ? def.getStaticDefinition(member, context) !==
                              undefined
                            : def instanceof Bind
                              ? def
                                    .getType(context)
                                    .getDefinitions(reference, context)
                                    .some((d) => d.hasName(member))
                              : false,
                    );
                // A name nothing has (a placeholder, a typo) rules nothing out.
                return having.length === 0 ? undefined : having;
            }
            if (refParent instanceof Row) {
                const op = refParent.getParent(context);
                const tableExpr =
                    op instanceof Select
                        ? op.table
                        : op instanceof Insert
                          ? op.table
                          : op instanceof Update
                            ? op.table
                            : op instanceof Delete
                              ? op.table
                              : undefined;
                if (tableExpr) {
                    const tt = tableExpr.getType(context);
                    if (tt instanceof TableType) return tt.getDefinitions();
                }
                return [];
            }
            return undefined;
        })();

        // A bare name among an Evaluate's inputs may be a boolean input shorthand, so the
        // function's own boolean inputs are candidates here even though they are not in scope.
        // Membership in `inputs` rather than mere parenthood keeps this off `Evaluate.fun`.
        // Appended to the scope pool, never substituted for it: a local of a similar name must
        // still complete in the same slot.
        const shorthandBinds: Bind[] =
            refParent instanceof Evaluate &&
            reference instanceof Reference &&
            refParent.inputs.includes(reference)
                ? getShorthandCandidates(refParent, reference, context)
                : [];

        // If the anchor is being replaced but isn't a reference, suggest nothing.
        // Otherwise, suggest references in the anchor node's scope that complete the prefix.
        return (
            [
                // Find all the definitions in scope. If the anchor happens to be a property reference and we're completing,
                // only find definitions in it's scope.
                ...(contextual !== undefined
                    ? contextual
                    : reference instanceof PropertyReference && complete
                      ? reference.getDefinitions(reference, context)
                      : reference.getDefinitionsInScope(context)),
                // Find all the sources in scope if the context is a borrow.
                ...(reference instanceof Borrow
                    ? context.project
                          .getSupplements()
                          .filter((s) => s !== context.source)
                    : []),
                ...shorthandBinds,
            ]
                // If there's a prefix we're completing, include
                .filter(
                    (def) =>
                        prefix === undefined ||
                        def.getNames().some((name) => name.startsWith(prefix)),
                )
                // Translate the definitions into References, or to the definitions.
                .map((definition) => {
                    // Is the function an operator? That affects how we name it.
                    const isOperator =
                        definition instanceof FunctionDefinition &&
                        definition.isOperator();
                    // Does the definition name a stream? We might generate a reference to the stream itself.
                    const streamType =
                        definition instanceof Bind &&
                        isStreamBind(definition, context)
                            ? StreamType.make(definition.getType(context))
                            : undefined;
                    if (
                        // A source?
                        definition instanceof Source ||
                        // A structure kept for the member it has: `Instrument.piano`.
                        (contextual !== undefined &&
                            definition instanceof StructureDefinition &&
                            refParent instanceof PropertyReference &&
                            reference === refParent.structure) ||
                        // Bind of acceptible type? Make a reference. A shorthand candidate
                        // skips the type test: the expected type here comes from Evaluate's
                        // positional `inputs.getType` hook, which describes whatever input the
                        // slot's *position* reaches (`size•#` for `Phrase('hi' sel`) and so
                        // says nothing about the input the name would actually fill.
                        (definition instanceof Bind &&
                            (shorthandBinds.includes(definition) ||
                                type === undefined ||
                                type.accepts(
                                    definition
                                        .getType(context)
                                        .generalize(context),
                                    context,
                                ))) ||
                        // If this definition replaced the current one and it's concrete types, would it be of an acceptable type?
                        (type instanceof FunctionType &&
                            definition instanceof FunctionDefinition &&
                            definition
                                .getType(context)
                                .accepts(type, context) &&
                            // Only accept definitions with symbolic names if a binary evaluate.
                            ((!(parent instanceof BinaryEvaluate) &&
                                !(parent instanceof UnaryEvaluate)) ||
                                definition.names.hasOperatorName())) ||
                        // If the type is a StreamType and the definition is a stream with a matching type, suggest
                        (type instanceof StreamType &&
                            streamType !== undefined &&
                            type.accepts(streamType, context))
                    ) {
                        return new Refer(
                            (name) =>
                                new Reference(
                                    new Token(
                                        // Completing? Pass the prefix to find a matching name.
                                        prefix
                                            ? match(definition, prefix, name)
                                            : name,
                                        isOperator ? Sym.Operator : Sym.Name,
                                    ),
                                ),
                            definition,
                            isOperator,
                            false,
                            undefined,
                            // A value after a dot is read as a word.
                            refParent instanceof PropertyReference &&
                                reference === refParent.name,
                        );
                    }
                    // If the anchor is in list field, and the anchor is not being replaced, offer (Binary/Unary)Evaluate in scope.
                    else if (
                        complete &&
                        reference.getParent(context)?.getFieldOfChild(reference)
                            ?.kind instanceof ListOf
                    ) {
                        if (
                            definition instanceof FunctionDefinition &&
                            // Any type?
                            (type === undefined ||
                                // A function that returns a type that matches the expected type?
                                type.accepts(
                                    definition.getOutputType(context),
                                    context,
                                ))
                        ) {
                            return new Refer(
                                (name) =>
                                    definition.getEvaluateTemplate(
                                        prefix
                                            ? match(definition, prefix, name)
                                            : name,
                                        context,
                                        true,
                                        true,
                                        undefined,
                                    ),
                                definition,
                            );
                        }
                        // Structure definition or stream definition? Make an Evaluate.
                        else if (
                            (definition instanceof StructureDefinition ||
                                definition instanceof StreamDefinition) &&
                            (type === undefined ||
                                type.accepts(
                                    definition.getType(context),
                                    context,
                                ))
                        ) {
                            return new Refer(
                                (name) =>
                                    definition.getEvaluateTemplate(
                                        prefix
                                            ? match(definition, prefix, name)
                                            : name,
                                        context,
                                        true,
                                    ),
                                definition,
                            );
                        }
                    } else return undefined;
                })
                // Filter out undefined.
                .filter((ref): ref is Refer => ref !== undefined)
        );
    }

    static getPossibleReplacements({ type, node, context }: ReplaceContext) {
        // An import's name is replaced by another its source shares, not by
        // whatever is in scope where the import is written.
        const parent = context.getRoot(node)?.getParent(node);
        if (
            node instanceof Reference &&
            parent instanceof Borrow &&
            parent.name === node
        )
            return Reference.getBorrowable(parent, context).filter(
                (refer) => !refer.definition.hasName(node.getName()),
            );
        return this.getPossibleReferences(type, node, false, context);
    }

    /** The names an import could take from the source or kit it names. */
    static getBorrowable(borrow: Borrow, context: Context): Refer[] {
        return (borrow.getBorrowedSource(context)?.getShares() ?? []).map(
            (share) => new Refer((name: string) => Reference.make(name), share),
        );
    }

    static getPossibleInsertions({
        type,
        parent,
        field,
        context,
        locales,
    }: InsertContext): (Refer | Reference)[] {
        // The name after an import's source is one of the names that source shares,
        // or one yet to be typed. The sources themselves were offered here, which
        // made `↓ band.band`.
        if (parent instanceof Borrow && field === 'name')
            return [
                ...Reference.getBorrowable(parent, context),
                Borrow.nameToTypeOver(locales),
            ];
        // The scope comes from the anchor we're inserting *beside*, which for a binary or unary
        // evaluate's operator is the left operand's members — valid in the operator position but
        // nowhere else. Replacements are unaffected: swapping the `>` in `a > 1` for another
        // operator is exactly what that scope is for.
        return this.getPossibleReferences(
            type,
            getSuggestionScope(parent, context),
            false,
            context,
        );
    }

    getDescriptor(): NodeDescriptor {
        return 'Reference';
    }

    getGrammar(): Grammar {
        return [
            {
                name: 'name',
                // An operator too, since parseReference reads one for the `fun` of a unary or binary
                // evaluate — so `1 + 1` holds a Reference whose name is a Sym.Operator token.
                kind: any(node(Sym.Name), node(Sym.Operator)),
                uncompletable: true,
                label: () => (l) => l.node.Reference.name,
                // The valid definitions of the name are anything in scope, except for the current name.
                getDefinitions: (context: Context) =>
                    this.getDefinitionsInScope(context).filter(
                        (def) => !def.hasName(this.getName()),
                    ),
            },
        ];
    }

    getPurpose() {
        return Purpose.Definitions;
    }

    clone(replace?: Replacement) {
        return this.cloned(
            new Reference(this.replaceChild('name', this.name, replace)),
        );
    }

    isPlaceholder() {
        return this.name.isSymbol(Sym.Placeholder);
    }

    getName() {
        return this.name.getText();
    }

    withName(name: string) {
        return new Reference(NameToken(name), this.definition);
    }

    getCorrespondingDefinition(context: Context): Definition | undefined {
        // An implicit input shorthand names the input it fills. Saying so is what re-renders
        // the name in the reader's language, since `Token.getLocalizedText` localizes a name
        // token through its parent's corresponding definition — the same path a named
        // `Input`'s name token already takes.
        return this.resolve(context) ?? getImplicitInputBind(this, context);
    }

    computeConflicts(context: Context): Conflict[] {
        const bindOrTypeVar = this.resolve(context);

        const conflicts = [];

        // Is this name undefined in scope?
        if (bindOrTypeVar === undefined) {
            // An input shorthand names an input of the function being evaluated rather than
            // anything in scope, so there is nothing unknown about it. Returning early also
            // skips the cycle check below, which is right: the input's bind lives in another
            // tree, so it can never be an ancestor of this reference.
            if (getImplicitInputBind(this, context) !== undefined) return [];

            const scope = this.getScope(context);
            // Suppress when the scope is itself an UnknownType — the root-cause
            // conflict lives on whatever made the scope corrupt. Without this,
            // `missing + 10` would yield UnknownName twice: once for `missing`
            // and once for `+`, because resolving `+` on UnknownNameType also
            // fails. #1146
            if (!(scope instanceof Type && isUnknowable(scope)))
                conflicts.push(
                    new UnknownName(
                        this,
                        scope instanceof Type ? scope : undefined,
                    ),
                );
        }
        // Can't refer to type variables with a reference, those can only be mentioned in type inputs.
        else if (bindOrTypeVar instanceof TypeVariable)
            conflicts.push(new UnexpectedTypeVariable(this));

        // Is this name referred to in its bind?
        if (
            bindOrTypeVar instanceof Bind &&
            context.source.root.hasAncestor(this, bindOrTypeVar)
        ) {
            // Does this name have a parent that's a reaction, and is the bind a parent of that reaction?
            const reaction = context
                .getRoot(this)
                ?.getAncestors(this)
                ?.find((n) => n instanceof Reaction);
            const validCircularReference =
                reaction !== undefined &&
                context
                    .getRoot(reaction)
                    ?.getAncestors(reaction)
                    .includes(bindOrTypeVar);
            if (!validCircularReference)
                conflicts.push(new ReferenceCycle(this));
        }

        return conflicts;
    }

    /**
     * Lexical resolution only, and deliberately so: an input shorthand is *not* resolved here.
     * `getInputShorthand` calls this to decide whether a bare name means the value in scope or
     * an implicit ⊤, so a shorthand-aware `resolve` would recurse — and everything that follows
     * a definition's *value* (`resolveToLeaf`, `getDependencies`, `evaluateTypeGuards`) would
     * then read the input's *default*, which is the very thing a shorthand overrides. The
     * places that do want the input ask for it explicitly.
     */
    resolve(context?: Context): Definition | undefined {
        // Ask the enclosing block for any matching names. It will recursively check the ancestors.
        return (
            this.definition ??
            (context === undefined
                ? undefined
                : this.getDefinitionOfNameInScope(this.getName(), context))
        );
    }

    refersTo(context: Context, def: StructureDefinition) {
        return this.resolve(context) === def;
    }

    getTypeGuardKey() {
        return 'this';
    }

    computeType(context: Context): Type {
        // The type is the type of the bind.
        const definition = this.resolve(context);

        // A bare name filling a boolean input is ⊤, whatever the input declares: `flipx•?|ø`
        // given as `flipx` is a Boolean, not a `?|ø`.
        if (definition === undefined) {
            if (getImplicitInputBind(this, context) !== undefined)
                return BooleanType.make();
            return new UnknownNameType(this, this.name, undefined);
        }

        // If the definition is a type variable, return unknown.
        if (definition instanceof TypeVariable)
            return new UnknownNameType(this, this.name, undefined);

        const type = definition.getType(context);

        // Otherwise, do some type guard analyis on the definition.
        // Is the type a union, or an interface a check might narrow to one of its implementers?
        // Find the subset of types that are feasible, given any type checks in conditionals.
        if (
            definition instanceof Bind &&
            (type instanceof UnionType ||
                (type instanceof StructureType &&
                    type.definition.isInterface())) &&
            context.getReferenceType(this, this.getTypeGuardKey()) === undefined
        ) {
            // Find any conditionals with type checks that refer to the value bound to this name.
            // Reverse them so they are in furthest to nearest ancestor, so we narrow types in execution order.
            const guards = getGuards(this, context, (node) => {
                // Node is a reference
                if (
                    node instanceof Reference &&
                    // And a reference to the same definition as this reference
                    definition === node.resolve(context)
                ) {
                    return guardsTypesAround(node, context);
                } else return false;
            });

            // Grab the furthest ancestor and evaluate possible types from there.
            const root = guards[0];
            if (root !== undefined) {
                const possibleTypes =
                    type instanceof UnionType
                        ? type.getTypeSet(context)
                        : new TypeSet([type], context);
                root.evaluateTypeGuards(possibleTypes, {
                    bind: definition,
                    key: this.getTypeGuardKey(),
                    context,
                });
            }
        }

        return context.getReferenceType(this, this.getTypeGuardKey()) ?? type;
    }

    evaluateTypeGuards(current: TypeSet, guard: GuardContext) {
        const definition = this.resolve(guard.context);

        // Is this the name being guarded? Cache its type at this point in execution —
        // unless we're inside a bind's definition, where the narrowing isn't ours to
        // record (see GuardContext.expanding).
        if (definition === guard.bind && guard.key === this.getTypeGuardKey()) {
            if (canRecordGuard(guard))
                guard.context.setReferenceType(
                    this,
                    this.getTypeGuardKey(),
                    UnionType.getPossibleUnion(guard.context, current.list()),
                );
            return current;
        }

        // Otherwise this may name a bind that HOLDS the check — `ok: map{key} ≠ ø`,
        // used as `ok ? …`. Evaluate the bind's value so its narrowing reaches the
        // conditional; without this the conditional sees an unchanged set and narrows
        // nothing (#1285). Only binds whose value actually checks types are followed,
        // so an ordinary name in a condition doesn't drag its whole definition through
        // this traversal.
        if (
            definition instanceof Bind &&
            definition.value !== undefined &&
            !guard.expanding?.has(definition) &&
            checksTypes(definition.value, guard.context)
        )
            return definition.value.evaluateTypeGuards(current, {
                ...guard,
                expanding: new Set(guard.expanding).add(definition),
            });

        return current;
    }

    isGuardMatch(guard: GuardContext): boolean {
        // This is a guard match if it corresponds to the same bind and key
        return (
            this.resolve(guard.context) === guard.bind &&
            this.getTypeGuardKey() === guard.key
        );
    }

    getDependencies(context: Context) {
        const def = this.resolve(context);
        return def instanceof Expression ? [def] : [];
    }

    /** References are only constant if they don't refer to a stream */
    isConstant() {
        return false;
    }

    /**
     * Follow this reference — and any further reference chain through `Bind.value` — to the
     * non-reference expression it ultimately resolves to, or undefined if it doesn't resolve
     * to a bind with a value. Bounded so mutually recursive binds can't loop forever.
     */
    resolveToLeaf(context: Context, depth = 0): Expression | undefined {
        if (depth >= 16) return undefined;
        const definition = this.resolve(context);
        if (!(definition instanceof Bind) || definition.value === undefined)
            return undefined;
        return definition.value instanceof Reference
            ? definition.value.resolveToLeaf(context, depth + 1)
            : definition.value;
    }

    isProvablyNonZero(context: Context): boolean {
        // Follow the bound value upstream to its leaf and check that.
        const leaf = this.resolveToLeaf(context);
        return leaf !== undefined && leaf.isProvablyNonZero(context);
    }

    /**
     * A name for a literal collection has that collection's length, which is what lets
     * `items.length()` prove a divisor non-zero the way `[1 2 3].length()` does. Naming
     * the list is the ordinary way to write it, so without this the promise that a name
     * bound to a literal counts was true only when the literal was written inline.
     */
    getConstantLength(context?: Context): number | undefined {
        if (context === undefined) return undefined;
        // Statement binds only: an input's value is a default a caller may override,
        // so `ƒ f(items•[#]: [1 2 3])` proves nothing about the list f is given.
        const leaf = resolveToConstantLeaf(this, context);
        return leaf === this ? undefined : leaf.getConstantLength(context);
    }

    compile(): Step[] {
        return [new StartFinish(this)];
    }

    evaluate(evaluator: Evaluator, prior: Value | undefined): Value {
        if (prior) return prior;

        // Search for the name in the given evaluation context.
        return (
            evaluator.resolve(this.name.getText()) ??
            new NameException(this, this.name, undefined, evaluator)
        );
    }

    getStart() {
        return this.name;
    }

    getFinish() {
        return this.name;
    }

    static readonly LocalePath = (l: LocaleText) => l.node.Reference;
    getLocalePath() {
        return Reference.LocalePath;
    }

    getStartExplanations(locales: Locales, context: Context) {
        return locales.concretize((l) => l.node.Reference.start, {
            name: new NodeRef(this.name, locales, context),
        });
    }

    getDescriptionInputs(
        locales: Locales,
        context: Context,
    ): Record<string, TemplateInput> {
        // Prefer the definition's non-symbolic name, so a reference written
        // with an emoji alias is spoken by its text name; the raw token text
        // remains for unresolvable names (or names that ARE only symbolic).
        const definition = this.resolve(context);
        return {
            name: definition
                ? locales.getDescriptiveName(definition.names)
                : this.getName(),
        };
    }

    getCharacter() {
        return { symbols: this.name.getText() };
    }
}
