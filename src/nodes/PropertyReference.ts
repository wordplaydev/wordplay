import type Conflict from '#conflicts/Conflict.ts';
import type {
    InsertContext,
    ReplaceContext,
} from '#edit/revision/EditContext.ts';
import Refer from '#edit/revision/Refer.ts';
import type LocaleText from '#locale/LocaleText.ts';
import NodeRef from '#locale/NodeRef.ts';
import type { NodeDescriptor } from '#locale/NodeTexts.ts';
import { PROPERTY_SYMBOL } from '#parser/Symbols.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import Finish from '#runtime/Finish.ts';
import Start from '#runtime/Start.ts';
import type Step from '#runtime/Step.ts';
import NameException from '#values/NameException.ts';
import type Value from '#values/Value.ts';
import { Purpose } from '#concepts/Purpose.ts';
import { UnknownName } from '#conflicts/UnknownName.ts';
import type Locales from '#locale/Locales.ts';
import Characters from '../lore/BasisCharacters';
import UnimplementedException from '#values/UnimplementedException.ts';
import Bind from '#nodes/Bind.ts';
import type Context from '#nodes/Context.ts';
import type Definition from '#nodes/Definition.ts';
import Expression, {
    canRecordGuard,
    type GuardContext,
} from '#nodes/Expression.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import getGuards from '#nodes/getGuards.ts';
import { guardsTypesAround } from '#nodes/typeGuards.ts';
import NameType from '#nodes/NameType.ts';
import type Node from '#nodes/Node.ts';
import { node, type Grammar, type Replacement } from '#nodes/Node.ts';
import Reference from '#nodes/Reference.ts';
import KitType from '#nodes/KitType.ts';
import StructureDefinitionType from '#nodes/StructureDefinitionType.ts';
import StructureType from '#nodes/StructureType.ts';
import { Sym } from '#nodes/Sym.ts';
import Token from '#nodes/Token.ts';
import type Type from '#nodes/Type.ts';
import type TypeSet from '#nodes/TypeSet.ts';
import TypeVariable from '#nodes/TypeVariable.ts';
import UnionType from '#nodes/UnionType.ts';
import UnknownNameType from '#nodes/UnknownNameType.ts';

/** The definition a property reference's subject type names, if the subject
 *  is a structure. Read once, so the narrowing survives the second use. */
function subjectDefinition(
    reference: PropertyReference,
    context: Context,
    name: string,
) {
    const subject = reference.getSubjectType(context);
    return subject instanceof StructureType
        ? subject.getDefinition(name)
        : undefined;
}

export default class PropertyReference extends Expression {
    readonly structure: Expression;
    readonly dot: Token;
    readonly name: Reference | undefined;

    constructor(subject: Expression, dot: Token, name?: Reference) {
        super();

        this.structure = subject;
        this.dot = dot;
        this.name = name;

        this.computeChildren();
    }

    static make(subject: Expression, name?: Reference) {
        return new PropertyReference(
            subject,
            new Token(PROPERTY_SYMBOL, Sym.Access),
            name,
        );
    }

    static getPossibleReferences(
        type: Type | undefined,
        node: Node | undefined,
        context: Context,
    ) {
        if (node instanceof PropertyReference) {
            // Ask the reference itself, so a subject naming the definition (`Sequence.`) offers
            // only its statics, exactly as resolving that name does.
            const definitions = node.getDefinitions(node, context);
            // Anything to reference? Suggest each of its properties and functions.
            if (definitions.length > 0) {
                const prefix = node.name?.getName() ?? '';
                return (
                    definitions
                        // Filter my matching prefixes
                        .filter((def) =>
                            def
                                .getNames()
                                .some((name) => name.startsWith(prefix)),
                        )
                        .map((def) =>
                            // Bind with matching type? Generate a PropertyReference to it.
                            def instanceof Bind &&
                            (type === undefined ||
                                type.accepts(def.getType(context), context))
                                ? new Refer(
                                      (name: string) =>
                                          PropertyReference.make(
                                              node.structure,
                                              Reference.make(name),
                                          ),
                                      def,
                                      false,
                                      false,
                                      undefined,
                                      // A value after a dot is read as a word.
                                      true,
                                  )
                                : // Function with a matching type? Generate an (Binary/Unary)Evaluate to it.
                                  def instanceof FunctionDefinition &&
                                    (type === undefined ||
                                        type.accepts(
                                            def.getOutputType(context),
                                            context,
                                        ))
                                  ? new Refer(
                                        (name) =>
                                            def.getEvaluateTemplate(
                                                name,
                                                context,
                                                true,
                                                true,
                                                node.structure,
                                            ),
                                        def,
                                    )
                                  : undefined,
                        )
                        .filter((node): node is Refer => node !== undefined)
                );
            }
        }

        return [];
    }

    static getPossibleReplacements({ type, node, context }: ReplaceContext) {
        return this.getPossibleReferences(type, node, context);
    }

    static getPossibleInsertions({ type, parent, context }: InsertContext) {
        return this.getPossibleReferences(type, parent, context);
    }

    getDescriptor(): NodeDescriptor {
        return 'PropertyReference';
    }

    getGrammar(): Grammar {
        return [
            {
                name: 'structure',
                kind: node(Expression),
                label: (locales, context) => {
                    return () => this.getSubjectType(context).getLabel(locales);
                },
            },
            { name: 'dot', kind: node(Sym.Access), label: undefined },
            {
                name: 'name',
                kind: node(Reference),
                // The label is
                label: () => (l) => l.node.PropertyReference.label.property,
                // The valid definitions of the name are based on the referenced structure type, prefix filtered by whatever name is already provided.
                getDefinitions: (context: Context) => {
                    let defs = this.getDefinitions(this, context);
                    if (this.name && !this.name.isPlaceholder())
                        defs = defs.filter((def) =>
                            def
                                .getNames()
                                .some(
                                    (name) =>
                                        this.name &&
                                        name.startsWith(this.name.getName()),
                                ),
                        );
                    return defs;
                },
            },
        ];
    }

    clone(replace?: Replacement) {
        return this.cloned(
            new PropertyReference(
                this.replaceChild('structure', this.structure, replace),
                this.replaceChild('dot', this.dot, replace),
                this.replaceChild('name', this.name, replace),
            ),
        );
    }

    getPurpose() {
        return Purpose.Definitions;
    }

    computeConflicts(context: Context): Conflict[] {
        return this.name !== undefined
            ? []
            : [new UnknownName(this.dot, this.getSubjectType(context))];
    }

    getScopeOfChild(child: Node, context: Context): Node | undefined {
        // The name's scope is the structure referred to in the subject expression.
        // The subject expression's scope is this property reference's parent.
        if (child === this.name) return this.getSubjectType(context);
        else return this.getParent(context);
    }

    getDefinitions(node: Node, context: Context): Definition[] {
        const subjectType = this.getSubjectType(context);

        // Instance access — `getDefinitions` returns inputs + all block
        // statements, which already includes any `↑` static members. So
        // `m.PI` autocompletes alongside instance members.
        if (subjectType instanceof StructureType)
            return subjectType.definition.getDefinitions(node, context);
        // Definition access (e.g. `Foo.bar` where `Foo` names the structure
        // itself) — only statics are visible.
        if (subjectType instanceof StructureDefinitionType)
            return subjectType.getStaticDefinitions(node, context);
        return subjectType.getDefinitions(node, context);
    }

    resolve(context: Context): Definition | undefined {
        if (this.name === undefined) return undefined;

        const subjectType = this.getSubjectType(context);
        const name = this.name.getName();

        // Instance access — `getDefinition` already looks through block
        // statements, which includes any `↑` static members.
        if (subjectType instanceof StructureType)
            return subjectType.getDefinition(name);
        // Definition access (`Foo.bar`) — restrict to statics only.
        if (subjectType instanceof StructureDefinitionType)
            return subjectType.getStaticDefinition(name, context);
        // A borrowed kit (`colors.sunset`) — restrict to what it shares (#1373). Explicit
        // rather than left to the fallback below, which walks a scope chain: a kit's own
        // scope holds its private helpers too, and those are not the borrower's to reach.
        // `getDefinitions` above needs no arm, since the fallback already asks the type.
        if (subjectType instanceof KitType)
            return subjectType.getDefinition(name);
        return subjectType.getDefinitionOfNameInScope(name, context);
    }

    getSubjectType(context: Context): Type {
        // If it's a stream, get the type of the stream, since streams are evaluated to their values, not themselves.
        return this.structure.getType(context).withoutStream(context);
    }

    getTypeGuardKey() {
        return 'this';
    }

    computeType(context: Context): Type {
        // Get the structure type
        const subjectType = this.getSubjectType(context);

        // Get the definition.
        const def = this.resolve(context);

        // No definition? Unknown type.
        if (def === undefined || def instanceof TypeVariable)
            return new UnknownNameType(this, this.name?.name, subjectType);

        // Get the type of the definition.
        let type = def.getType(context);

        if (def instanceof Bind && this.name) {
            if (type instanceof NameType) {
                const bindType = type.resolve(context);
                if (
                    bindType instanceof TypeVariable &&
                    subjectType instanceof StructureType
                ) {
                    const bindTypeName = bindType.getNames()[0];
                    const typeInput =
                        bindTypeName === undefined
                            ? undefined
                            : subjectType.resolveTypeVariable(bindTypeName);
                    if (typeInput) type = typeInput;
                }
            }

            // Narrow the type if it's a union.

            // Is the type a union? Find the subset of types that are feasible, given any type checks in conditionals.
            if (
                type instanceof UnionType &&
                context.getReferenceType(this, this.getTypeGuardKey()) ===
                    undefined
            ) {
                // Find any conditionals with type checks that refer to the value bound to this name.
                // Reverse them so they are in furthest to nearest ancestor, so we narrow types in execution order.
                const guards = getGuards(this, context, (n) => {
                    // This reference has a name
                    if (
                        this.name !== undefined &&
                        // The candidate node is also a PropertyReference
                        n instanceof PropertyReference &&
                        // It refers to the same definition as this reference's name.
                        def ===
                            subjectDefinition(n, context, this.name.getName())
                    ) {
                        return guardsTypesAround(n, context);
                    } else return false;
                });

                // Grab the furthest ancestor and evaluate possible types from there.
                const root =
                    guards !== undefined && guards.length > 0
                        ? guards[0]
                        : undefined;
                if (root !== undefined) {
                    const possibleTypes = type.getTypeSet(context);
                    root.evaluateTypeGuards(possibleTypes, {
                        bind: def,
                        key: this.getTypeGuardKey(),
                        context,
                    });
                }
            }

            // Did we manage to capture a guard narrowed type? Use it instead.
            type =
                context.getReferenceType(this, this.getTypeGuardKey()) ?? type;
        }
        return type;
    }

    getDependencies(): Expression[] {
        return [this.structure];
    }

    compile(evaluator: Evaluator, context: Context): Step[] {
        return [
            new Start(this),
            ...this.structure.compile(evaluator, context),
            new Finish(this),
        ];
    }

    evaluate(evaluator: Evaluator, prior: Value | undefined): Value {
        if (prior) return prior;

        const subject = evaluator.popValue(this);
        if (this.name === undefined)
            return new NameException(this, undefined, subject, evaluator);
        else if (this.name.isPlaceholder())
            return new UnimplementedException(evaluator, this.name);

        const name = this.name.getName();
        return (
            subject.resolve(name, evaluator) ??
            new NameException(this.name, this.name.name, subject, evaluator)
        );
    }

    evaluateTypeGuards(current: TypeSet, guard: GuardContext) {
        // Filter the types of the structure.
        const possibleTypes = this.structure.evaluateTypeGuards(current, guard);
        if (
            canRecordGuard(guard) &&
            this.resolve(guard.context) === guard.bind &&
            guard.key === this.getTypeGuardKey()
        )
            guard.context.setReferenceType(
                this,
                this.getTypeGuardKey(),
                UnionType.getPossibleUnion(guard.context, possibleTypes.list()),
            );
        return current;
    }

    isGuardMatch(guard: GuardContext): boolean {
        const subjectType = this.getSubjectType(guard.context);
        return (
            this.name !== undefined &&
            this.getTypeGuardKey() === guard.key &&
            subjectType instanceof StructureType &&
            guard.bind === subjectType.getDefinition(this.name.getName())
        );
    }

    getStart() {
        return this.dot;
    }

    getFinish() {
        return this.name ?? this.dot;
    }

    static readonly LocalePath = (l: LocaleText) => l.node.PropertyReference;
    getLocalePath() {
        return PropertyReference.LocalePath;
    }

    getStartExplanations(locales: Locales) {
        return locales.concretize((l) => l.node.PropertyReference.start);
    }

    getFinishExplanations(
        locales: Locales,
        context: Context,
        evaluator: Evaluator,
    ) {
        return locales.concretize((l) => l.node.PropertyReference.finish, {
            property: this.name
                ? new NodeRef(this.name, locales, context, this.name?.getName())
                : undefined,
            value: this.getValueIfDefined(locales, context, evaluator),
        });
    }

    getCharacter() {
        return Characters.Reference;
    }

    getDescriptionInputs(locales: Locales, context: Context) {
        // Prefer the resolved definition's non-symbolic name; a NodeRef to the
        // name token would speak the raw source text, emoji aliases included.
        const definition = this.resolve(context);
        return {
            name: definition
                ? locales.getDescriptiveName(definition.names)
                : this.name
                  ? this.name.getName()
                  : undefined,
        };
    }
}
