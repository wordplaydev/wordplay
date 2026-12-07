import { getDelimiterConflicts } from '#conflicts/UnopenedDelimiter.ts';
import type Conflict from '#conflicts/Conflict.ts';
import { getKeywordShadowConflicts } from '#conflicts/ShadowsKeyword.ts';
import { DisallowedInputs } from '#conflicts/DisallowedInputs.ts';
import { IncompleteImplementation } from '#conflicts/IncompleteImplementation.ts';
import NotAnInterface from '#conflicts/NotAnInterface.ts';
import ClosedInterface from '#conflicts/ClosedInterface.ts';
import { UnimplementedInterface } from '#conflicts/UnimplementedInterface.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type { NodeDescriptor } from '#locale/NodeTexts.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import Finish from '#runtime/Finish.ts';
import Initialize from '#runtime/Initialize.ts';
import Start from '#runtime/Start.ts';
import StartFinish from '#runtime/StartFinish.ts';
import type Step from '#runtime/Step.ts';
import InternalException from '#values/InternalException.ts';
import StructureDefinitionValue from '#values/StructureDefinitionValue.ts';
import type Value from '#values/Value.ts';
import { Purpose } from '#concepts/Purpose.ts';
import type Locales from '#locale/Locales.ts';
import Characters from '../lore/BasisCharacters';
import { SHARE_SYMBOL } from '#parser/Symbols.ts';
import Bind from '#nodes/Bind.ts';
import Block from '#nodes/Block.ts';
import type Context from '#nodes/Context.ts';
import ConversionDefinition from '#nodes/ConversionDefinition.ts';
import type Definition from '#nodes/Definition.ts';
import DefinitionExpression from '#nodes/DefinitionExpression.ts';
import Docs from '#nodes/Docs.ts';
import EvalCloseToken from '#nodes/EvalCloseToken.ts';
import EvalOpenToken from '#nodes/EvalOpenToken.ts';
import Evaluate from '#nodes/Evaluate.ts';
import Expression, {
    ExpressionKind,
    type GuardContext,
} from '#nodes/Expression.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import Names from '#nodes/Names.ts';
import NameType from '#nodes/NameType.ts';
import type Node from '#nodes/Node.ts';
import {
    list,
    node,
    optional,
    type Grammar,
    type Replacement,
} from '#nodes/Node.ts';
import Reference from '#nodes/Reference.ts';
import StructureDefinitionType from '#nodes/StructureDefinitionType.ts';
import StructureType from '#nodes/StructureType.ts';
import { Sym } from '#nodes/Sym.ts';
import Token from '#nodes/Token.ts';
import Type from '#nodes/Type.ts';
import type TypeSet from '#nodes/TypeSet.ts';
import TypeToken from '#nodes/TypeToken.ts';
import TypeVariables from '#nodes/TypeVariables.ts';
import {
    getEvaluationInputConflicts,
    getMisplacedShareConflicts,
} from '#nodes/util.ts';
import { getPublishedShareConflicts } from '#nodes/publishedShare.ts';
import { must } from '#util/nullable.ts';

export default class StructureDefinition extends DefinitionExpression {
    readonly docs: Docs;
    readonly share: Token | undefined;
    readonly type: Token;
    readonly names: Names;
    readonly interfaces: Reference[];
    readonly types: TypeVariables | undefined;
    readonly open: Token;
    readonly inputs: Bind[];
    readonly close: Token | undefined;
    readonly expression: Block | undefined;

    // PERF: Cache definitions to avoid having to recreate the list.
    #definitionsCache: Map<Node, Definition[]> = new Map();

    /** Optional native builder for `↑` static binds. Set by basis-structure
     *  creators (e.g., `createColorType`) whose static-bind values are
     *  better constructed directly in TypeScript than evaluated from
     *  Wordplay source. User-defined structures get their statics populated
     *  by the normal compile + evaluate flow (see `compile`/`evaluate`
     *  below), but basis structures are looked up via
     *  `Evaluation.resolveDefault` and never reach that flow — so they
     *  opt in to a builder that runs once on first static-member access,
     *  with its result cached. */
    staticBuilder?: (
        evaluator: import('#runtime/Evaluator.ts').default,
        def: StructureDefinition,
    ) => Map<Bind, Value>;

    constructor(
        docs: Docs | undefined,
        share: Token | undefined,
        type: Token,
        names: Names,
        interfaces: Reference[],
        types: TypeVariables | undefined,
        open: Token,
        inputs: Bind[],
        close: Token | undefined,
        block?: Block,
    ) {
        super();

        this.docs = docs ?? Docs.make();
        this.share = share;
        this.type = type;
        this.names = names;
        this.interfaces = interfaces;
        this.types = types;
        this.open = open;
        this.inputs = inputs;
        this.close = close;
        this.expression = block;

        this.computeChildren();
    }

    static make(
        docs: Docs | undefined,
        names: Names,
        interfaces: Reference[],
        types: TypeVariables | undefined,
        inputs: Bind[],
        block?: Block,
    ) {
        return new StructureDefinition(
            docs,
            undefined,
            TypeToken(),
            names instanceof Names ? names : Names.make(names),
            interfaces,
            types,
            EvalOpenToken(),
            inputs,
            EvalCloseToken(),
            block,
        );
    }

    /** Never makes sense to replace something with a structure definition. */
    static getPossibleReplacements() {
        return [];
    }

    static getPossibleInsertions() {
        return [
            StructureDefinition.make(
                undefined,
                Names.make(['_']),
                [],
                undefined,
                [],
                Block.make(),
            ),
        ];
    }

    /**
     * Used by Evaluator to get the steps for the evaluation of this structure definition.
     * Asks the block for its steps, but filters out any `↑` static
     * statements: those evaluate once at definition time (see `compile`
     * below), not per-instance. Without this filter, evaluating an
     * instance would re-run every static bind, and a self-referencing
     * static bind (e.g. `↑ red: 🌈(…)` on `Color`) would recurse forever.
     */
    getEvaluationSteps(evaluator: Evaluator, context: Context): Step[] {
        const block = this.expression;
        if (block === undefined) return [];
        const statementSteps = block.statements
            .filter((s) => {
                if (s instanceof Bind && s.isStatic(context)) return false;
                if (s instanceof FunctionDefinition && s.isStatic(context))
                    return false;
                return true;
            })
            .reduce(
                (prev: Step[], current) => [
                    ...prev,
                    ...current.compile(evaluator, context),
                ],
                [],
            );
        return [
            ...statementSteps,
            // Mirrors Block.getEvaluationSteps' trailing collect.
            new Initialize(block, (e: Evaluator) => block.collect(e)),
        ];
    }

    /** True when this structure has any `↑` static binds that need to be
     *  evaluated at definition time (when the structure value is first
     *  created in the surrounding scope). */
    hasStaticBinds(context: Context): boolean {
        return this.getStaticBindsWithValues(context).length > 0;
    }

    getDescriptor(): NodeDescriptor {
        return 'StructureDefinition';
    }

    getGrammar(): Grammar {
        return [
            {
                name: 'docs',
                kind: optional(node(Docs)),
                label: () => (l) => l.node.StructureDefinition.label.docs,
            },
            {
                name: 'share',
                kind: optional(node(Sym.Share)),
                getToken: () => new Token(SHARE_SYMBOL, Sym.Share),
                label: undefined,
            },
            {
                name: 'type',
                kind: node(Sym.Type),
                // Separated from a preceding `↑`, as `FunctionDefinition`'s `ƒ` is.
                space: true,
                label: undefined,
            },
            { name: 'names', kind: node(Names), label: undefined },
            {
                name: 'interfaces',
                kind: list(true, node(Reference)),
                space: true,
                label: () => (l) => l.node.StructureDefinition.label.interfaces,
            },
            {
                name: 'types',
                kind: optional(node(TypeVariables)),
                space: true,
                label: undefined,
            },
            { name: 'open', kind: node(Sym.EvalOpen), label: undefined },
            {
                name: 'inputs',
                kind: list(true, node(Bind)),
                space: true,
                indent: true,
                label: () => (l) => l.node.StructureDefinition.label.inputs,
            },
            { name: 'close', kind: node(Sym.EvalClose), label: undefined },
            {
                name: 'expression',
                kind: optional(node(Block)),
                space: true,
                indent: !(this.expression instanceof Block),
                label: () => (l) => l.node.StructureDefinition.label.expression,
            },
        ];
    }

    clone(replace?: Replacement) {
        return this.cloned(
            new StructureDefinition(
                this.replaceChild('docs', this.docs, replace),
                this.replaceChild('share', this.share, replace),
                this.replaceChild('type', this.type, replace),
                this.replaceChild('names', this.names, replace),
                this.replaceChild('interfaces', this.interfaces, replace),
                this.replaceChild('types', this.types, replace),
                this.replaceChild('open', this.open, replace),
                this.replaceChild('inputs', this.inputs, replace),
                this.replaceChild('close', this.close, replace),
                this.replaceChild('expression', this.expression, replace),
            ),
        );
    }

    getPurpose() {
        return Purpose.Definitions;
    }

    getNames() {
        return this.names.getNames();
    }

    hasName(name: string) {
        return this.names.hasName(name);
    }

    isShared() {
        return this.share !== undefined;
    }

    getPreferredName(locales: LocaleText[]): string {
        return this.names.getPreferredNameString(locales);
    }

    isEvaluationInvolved() {
        return true;
    }

    getEvaluateTemplate(
        nameOrLocales: Locales | string,
        context: Context,
        defaults: boolean,
        symbolic = false,
    ): Evaluate | ExpressionPlaceholder {
        // In case for some reason an input of this refers to this.
        if (context.visited(this)) return ExpressionPlaceholder.make();
        context.visit(this);
        const evaluate = Evaluate.make(
            Reference.make(
                typeof nameOrLocales === 'string'
                    ? nameOrLocales
                    : nameOrLocales.getName(this.names, symbolic),
                this,
            ),
            this.inputs
                .filter((input) => !input.hasDefault())
                .map((input) =>
                    input.type
                        ? defaults
                            ? (input.type.getDefaultExpression(context) ??
                              ExpressionPlaceholder.make())
                            : ExpressionPlaceholder.make()
                        : ExpressionPlaceholder.make(),
                ),
        );
        context.unvisit();

        return evaluate;
    }

    isEvaluationRoot() {
        return true;
    }

    getScopeOfChild(child: Node, context: Context): Node | undefined {
        // This is the scope of the expression and inputs, and its parent is for everything else.
        return child === this.expression ||
            this.inputs.some((input) => input === child)
            ? this
            : this.getParent(context);
    }

    getInputs() {
        return this.inputs.filter((i): i is Bind => i instanceof Bind);
    }

    /** Create a new structure definition with the provided inputs instead */
    withInputs(inputs: Bind[]) {
        // Identical inputs? Don't clone.
        if (
            this.inputs.length === inputs.length &&
            this.inputs.every((input, index) => input === inputs[index])
        )
            return this;
        else
            return this.clone({
                original: 'inputs',
                replacement: inputs,
                report: 'console',
            });
    }

    getTypeVariableReference(index: number): NameType | undefined {
        const typeVar = this.types?.variables[index];
        return typeVar === undefined ? undefined : typeVar.getReference();
    }

    isInterface(): boolean {
        return (
            this.inputs.length === 0 &&
            this.getImplementedFunctions().length === 0
        );
    }

    getTypeReference(): NameType {
        // Only basis definitions are asked for a type reference, and each of
        // those is named by its locale.
        return new NameType(
            must(this.getNames()[0], 'a structure definition name'),
            undefined,
            this,
        );
    }

    getReference(locales: Locales): Reference {
        return Reference.make(locales.getName(this.names), this);
    }

    getAbstractFunctions(): FunctionDefinition[] {
        return this.getFunctions(false);
    }

    getImplementedFunctions(): FunctionDefinition[] {
        return this.getFunctions(true);
    }

    implements(def: StructureDefinition, context: Context) {
        return this.interfaces.some((i) => i.refersTo(context, def));
    }

    getFunctions(implemented?: boolean): FunctionDefinition[] {
        if (this.expression === undefined) return [];
        return this.expression.statements
            .map((s) =>
                s instanceof FunctionDefinition
                    ? s
                    : s instanceof Bind && s.value instanceof FunctionDefinition
                      ? s.value
                      : undefined,
            )
            .filter(
                (s): s is FunctionDefinition =>
                    s !== undefined &&
                    (implemented === undefined ||
                        (implemented === true && !s.isAbstract()) ||
                        (implemented === false && s.isAbstract())),
            );
    }

    /** Gets bindings that aren't functions */
    getProperties(): Bind[] {
        if (this.expression === undefined) return [];
        return this.expression.statements.filter<Bind>(
            (s: Expression): s is Bind =>
                s instanceof Bind && !(s.value instanceof FunctionDefinition),
        );
    }

    getInterfaces(context: Context): StructureDefinition[] {
        let interfaces: StructureDefinition[] = [];
        for (const int of this.interfaces) {
            const def = int.resolve(context);
            if (def instanceof StructureDefinition) {
                interfaces.push(def);
                interfaces = [...interfaces, ...def.getInterfaces(context)];
            }
        }
        return interfaces;
    }

    computeConflicts(context: Context): Conflict[] {
        let conflicts: Conflict[] = [];

        // Advisory if the structure name shadows a localized keyword (no-op without keyword input).
        conflicts = conflicts.concat(
            getKeywordShadowConflicts(this, this.names),
        );

        // What a `↑` owes its readers, once this source is published (#8).
        conflicts = conflicts.concat(getPublishedShareConflicts(this, context));

        // ...and where a `↑` may be at all (#1373). Never static, so root is the only
        // place it means anything.
        conflicts = conflicts.concat(
            getMisplacedShareConflicts(this, this.share, false, context),
        );

        // Unclosed or unopened inputs still define the structure, so that every use of
        // it isn't unknown too.
        conflicts = conflicts.concat(
            getDelimiterConflicts(
                this,
                this.open,
                this.close,
                EvalOpenToken,
                EvalCloseToken,
            ),
        );

        // Inputs must be valid.
        conflicts = conflicts.concat(getEvaluationInputConflicts(this.inputs));

        // Interfaces must be interfaces
        for (const int of this.interfaces) {
            const def = int.resolve(context);
            if (
                def !== undefined &&
                (!(def instanceof StructureDefinition) ||
                    (def instanceof StructureDefinition && !def.isInterface()))
            )
                conflicts.push(new NotAnInterface(def, int));
        }

        // Only Wordplay's own structures may implement an interface the stage must know every
        // implementation of to draw, or the output would vanish with nothing saying why.
        const { Arrangement, Form, Effect } = context.project.shares.output;
        if (!Object.values(context.project.shares.output).includes(this))
            for (const int of this.interfaces) {
                const def = int.resolve(context);
                if (
                    def instanceof StructureDefinition &&
                    (def === Arrangement || def === Form || def === Effect)
                )
                    conflicts.push(
                        new ClosedInterface(int, def, def === Arrangement),
                    );
            }

        // If the structure has unimplemented functions, it can't have any implemented functions or any inputs.
        if (this.getAbstractFunctions().length > 0) {
            const implemented = this.getImplementedFunctions();
            if (implemented.length > 0)
                conflicts.push(new IncompleteImplementation(this));
            if (this.inputs.length > 0)
                conflicts.push(new DisallowedInputs(this));
        }

        // If the structure specifies one or more interfaces, and it provides at least one implementation, must implement all interfaces
        // (any interfaces its interfaces implement)
        if (
            this.interfaces.length > 0 &&
            this.expression instanceof Block &&
            this.expression.statements.some(
                (s) => s instanceof FunctionDefinition && !s.isAbstract(),
            )
        ) {
            for (const def of this.getInterfaces(context)) {
                const abstractFunctions = def.getAbstractFunctions();
                for (const fun of abstractFunctions) {
                    // Does this structure implement the given abstract function on the interface?
                    if (
                        !this.expression.statements.some(
                            (statement) =>
                                statement instanceof FunctionDefinition &&
                                fun.accepts(statement, context),
                        )
                    )
                        conflicts.push(
                            new UnimplementedInterface(this, def, fun),
                        );
                }
            }
        }

        return conflicts;
    }

    getDefinition(
        name: string,
    ): Bind | FunctionDefinition | StructureDefinition | undefined {
        // Definitions can be inputs...
        const inputBind = this.inputs.find(
            (i): i is Bind => i instanceof Bind && i.hasName(name),
        );
        if (inputBind !== undefined) return inputBind;

        // ...or they can be in a structure's block binds.
        return this.expression !== undefined
            ? this.expression.statements.find(
                  (i): i is FunctionDefinition | StructureDefinition | Bind =>
                      (i instanceof StructureDefinition ||
                          i instanceof FunctionDefinition ||
                          i instanceof Bind) &&
                      i.names.hasName(name),
              )
            : undefined;
    }

    /** The subset of block statements that are static (`↑ ƒ` or `↑ name:`).
     *  Static members live on the definition itself, not on instances. */
    getStaticDefinitions(context: Context): (Bind | FunctionDefinition)[] {
        if (!(this.expression instanceof Block)) return [];
        return this.expression.statements.filter(
            (s): s is Bind | FunctionDefinition =>
                (s instanceof Bind || s instanceof FunctionDefinition) &&
                s.isStatic(context),
        );
    }

    /** Resolve a name against this structure's static members only. Used by
     *  `Foo.bar` when `Foo` refers to the definition itself. */
    getStaticDefinition(
        name: string,
        context: Context,
    ): Bind | FunctionDefinition | undefined {
        return this.getStaticDefinitions(context).find((s) => s.hasName(name));
    }

    getDefinitions(node: Node, context: Context): Definition[] {
        // Does an input delare the name that isn't the one asking?
        let definitions = this.#definitionsCache.get(node);
        if (definitions === undefined) {
            // Inputs aren't bound until the object is fully constructed, so
            // an input's default-value expression can't reference its sibling
            // inputs. Exclude all inputs from scope when the asking node is
            // inside any input (the existing `i !== node` only handled the
            // case where the asker IS the input itself).
            const askerInsideInput = this.inputs.some(
                (i) => i instanceof Bind && i.contains(node),
            );
            // Static members (`↑ ƒ` / `↑ name:`) don't have access to
            // instance inputs — they live on the definition itself, so the
            // instance isn't bound yet when they evaluate. Detect by walking
            // statements: if any direct static block-statement contains the
            // asker, exclude inputs from scope.
            const askerInsideStatic =
                this.expression instanceof Block &&
                this.expression.statements.some(
                    (s) =>
                        (s instanceof Bind ||
                            s instanceof FunctionDefinition) &&
                        s.isStatic(context) &&
                        s.contains(node),
                );
            definitions = [
                ...(askerInsideInput || askerInsideStatic
                    ? []
                    : this.inputs.filter(
                          (i): i is Bind => i instanceof Bind && i !== node,
                      )),
                ...(this.types ? this.types.variables : []),
                ...(this.expression instanceof Block
                    ? this.expression.statements.filter(
                          (
                              s,
                          ): s is
                              FunctionDefinition | StructureDefinition | Bind =>
                              s instanceof FunctionDefinition ||
                              s instanceof StructureDefinition ||
                              s instanceof Bind,
                      )
                    : []),
            ];
            this.#definitionsCache.set(node, definitions);
        }
        return definitions;
    }

    /**
     * Given an execution context and input and output types, find a conversion function defined on this structure that converts between the two.
     */
    getConversion(
        context: Context,
        input: Type,
        output: Type,
    ): ConversionDefinition | undefined {
        // Find the conversion in this type's block that produces a compatible type.
        return this.expression instanceof Block
            ? this.expression.statements.find(
                  (s): s is ConversionDefinition =>
                      s instanceof ConversionDefinition &&
                      s.input instanceof Type &&
                      s.output instanceof Type &&
                      s.convertsTypeTo(input, output, context),
              )
            : undefined;
    }

    getAllConversions() {
        return this.expression instanceof Block
            ? this.expression.statements.filter(
                  (s): s is ConversionDefinition =>
                      s instanceof ConversionDefinition,
              )
            : [];
    }

    computeType(): Type {
        return new StructureDefinitionType(new StructureType(this));
    }

    getDependencies(): Expression[] {
        return this.expression instanceof Block ? [this.expression] : [];
    }

    compile(evaluator: Evaluator, context: Context): Step[] {
        const statics = this.getStaticBindsWithValues(context);
        if (statics.length === 0) return [new StartFinish(this)];
        // Bind the structure to its name *before* evaluating any static
        // bind values. Otherwise a static bind whose value references the
        // enclosing structure (e.g. `↑ red: 🌈(…)` on `Color`) would fail
        // to resolve its own type at runtime. The Finish step then
        // populates the already-bound StructureDefinitionValue's statics
        // map from the stack.
        const steps: Step[] = [
            new Start(this, (e) => {
                const closure = e.getCurrentEvaluation();
                if (closure === undefined)
                    return new InternalException(
                        this,
                        e,
                        'there is no evaluation, which should be impossible',
                    );
                const def = new StructureDefinitionValue(
                    this,
                    closure,
                    new Map(),
                );
                e.bind(this.names, def);
                return undefined;
            }),
        ];
        for (const bind of statics)
            if (bind.value)
                steps.push(...bind.value.compile(evaluator, context));
        steps.push(new Finish(this));
        return steps;
    }

    /** The subset of static block-statement binds that have a default value
     *  expression to evaluate at definition time. */
    getStaticBindsWithValues(context: Context): Bind[] {
        return this.getStaticDefinitions(context).filter(
            (s): s is Bind => s instanceof Bind && s.value !== undefined,
        );
    }

    evaluate(evaluator: Evaluator): Value {
        const closure = evaluator.getCurrentEvaluation();
        if (closure === undefined)
            return new InternalException(
                this,
                evaluator,
                'there is no evaluation, which should be impossible',
            );

        // Two compile paths converge here:
        //  1. No static binds → `StartFinish(this)` ran; just construct the
        //     StructureDefinitionValue and bind it.
        //  2. Static binds → the Start action already created and bound the
        //     definition value. The static-bind value expressions then ran
        //     between Start and Finish, leaving their values on the stack.
        //     Pop them in reverse (they were pushed in source order) and
        //     populate the already-bound StructureDefinitionValue's statics
        //     map.
        const context = closure.getContext();
        const statics = this.getStaticBindsWithValues(context);

        if (statics.length === 0) {
            const def = new StructureDefinitionValue(this, closure, new Map());
            evaluator.bind(this.names, def);
            return def;
        }

        const bound = closure.resolve(this.names);
        const def =
            bound instanceof StructureDefinitionValue
                ? bound
                : new StructureDefinitionValue(this, closure, new Map());
        for (let i = statics.length - 1; i >= 0; i--) {
            const value = evaluator.popValue(this);
            const statik = statics[i];
            if (statik !== undefined) def.statics.set(statik, value);
        }
        // In the unlikely event the Start action didn't bind (e.g. fresh
        // Definition value above), bind now.
        if (!(bound instanceof StructureDefinitionValue))
            evaluator.bind(this.names, def);
        return def;
    }

    evaluateTypeGuards(current: TypeSet, guard: GuardContext) {
        if (this.expression instanceof Expression)
            this.expression.evaluateTypeGuards(current, guard);
        return current;
    }

    getStart() {
        return this.type;
    }

    getFinish() {
        return this.names;
    }

    /** Only equal if the same structure definition. */
    isEquivalentTo(definition: Definition) {
        return definition === this;
    }

    static readonly LocalePath = (l: LocaleText) => l.node.StructureDefinition;
    getLocalePath() {
        return StructureDefinition.LocalePath;
    }

    getStartExplanations(locales: Locales) {
        return locales.concretize((l) => l.node.StructureDefinition.start);
    }

    getDescriptionInputs(locales: Locales) {
        return {
            // Not symbolic: an emoji name is unspeakable.
            name: locales.getDescriptiveName(this.names),
        };
    }

    getCharacter() {
        return Characters.Type;
    }

    getKind() {
        return ExpressionKind.Definition;
    }
}
