import NoExpressionType from '#nodes/NoExpressionType.ts';
import conciseRef from '#nodes/conciseRef.ts';
import type Node from '#nodes/Node.ts';
import type Conflict from '#conflicts/Conflict.ts';
import DuplicateName from '#conflicts/DuplicateName.ts';
import { getKeywordShadowConflicts } from '#conflicts/ShadowsKeyword.ts';
import { DuplicateShare } from '#conflicts/DuplicateShare.ts';
import IncompatibleType from '#conflicts/IncompatibleType.ts';
import { MissingShareLanguages } from '#conflicts/MissingShareLanguages.ts';
import UnexpectedEtc from '#conflicts/UnexpectedEtc.ts';
import UnusedBind from '#conflicts/UnusedBind.ts';
import type {
    InsertContext,
    ReplaceContext,
} from '#edit/revision/EditContext.ts';
import type LocaleText from '#locale/LocaleText.ts';
import NodeRef from '#locale/NodeRef.ts';
import type { NodeDescriptor } from '#locale/NodeTexts.ts';
import {
    ETC_SYMBOL,
    PLACEHOLDER_SYMBOL,
    SHARE_SYMBOL,
} from '#parser/Symbols.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import type { StreamCreator } from '#runtime/Evaluator.ts';
import Finish from '#runtime/Finish.ts';
import Halt from '#runtime/Halt.ts';
import Start from '#runtime/Start.ts';
import type Step from '#runtime/Step.ts';
import ExceptionValue from '#values/ExceptionValue.ts';
import type Value from '#values/Value.ts';
import ValueException from '#values/ValueException.ts';
import { Purpose } from '#concepts/Purpose.ts';
import type Locales from '#locale/Locales.ts';
import Characters from '../lore/BasisCharacters';
import AnyType from '#nodes/AnyType.ts';
import BindToken from '#nodes/BindToken.ts';
import Block from '#nodes/Block.ts';
import type { CallGraph } from '#db/projects/Analysis.ts';
import type Context from '#nodes/Context.ts';
import type Definition from '#nodes/Definition.ts';
import Docs from '#nodes/Docs.ts';
import DocumentedExpression from '#nodes/DocumentedExpression.ts';
import Evaluate from '#nodes/Evaluate.ts';
import Expression, {
    ExpressionKind,
    type GuardContext,
} from '#nodes/Expression.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import FunctionType from '#nodes/FunctionType.ts';
import { concretizeType } from '#nodes/Generics.ts';
import ListType from '#nodes/ListType.ts';
import type Name from '#nodes/Name.ts';
import Names from '#nodes/Names.ts';
import NameType from '#nodes/NameType.ts';
import {
    any,
    node,
    none,
    type Grammar,
    type Replacement,
} from '#nodes/Node.ts';
import StructureDefinition from '#nodes/StructureDefinition.ts';
import { Sym } from '#nodes/Sym.ts';
import Token from '#nodes/Token.ts';
import Type from '#nodes/Type.ts';
import TypePlaceholder from '#nodes/TypePlaceholder.ts';
import type TypeSet from '#nodes/TypeSet.ts';
import TypeToken from '#nodes/TypeToken.ts';
import { getPublishedShareConflicts } from '#nodes/publishedShare.ts';
import { getMisplacedShareConflicts } from '#nodes/util.ts';

/** Whether a node makes a stream, decided by descriptor: importing Evaluate
 *  or Reaction here would make an import cycle. */
function isStreamCreator(node: Node): node is StreamCreator {
    const descriptor = node.getDescriptor();
    return descriptor === 'Evaluate' || descriptor === 'Reaction';
}

export default class Bind extends Expression {
    readonly docs: Docs;
    readonly share: Token | undefined;
    readonly names: Names;
    readonly etc: Token | undefined;
    readonly dot: Token | undefined;
    readonly type: Type | undefined;
    readonly colon: Token | undefined;
    readonly value: Expression | undefined;

    constructor(
        docs: Docs | undefined,
        share: Token | undefined,
        names: Names,
        etc: Token | undefined,
        dot?: Token,
        type?: Type,
        colon?: Token,
        value?: Expression,
    ) {
        super();

        this.docs = docs ?? Docs.make();
        this.share = share;
        this.names = names;
        this.etc = etc;
        this.dot = type !== undefined && dot === undefined ? TypeToken() : dot;
        this.type = type;
        this.colon =
            value !== undefined && colon === undefined ? BindToken() : colon;
        this.value = value;

        this.computeChildren();
    }

    getDescriptor(): NodeDescriptor {
        return 'Bind';
    }

    static make(
        docs: Docs | undefined,
        names: Names,
        type?: Type,
        value?: Expression,
        variable = false,
    ) {
        return new Bind(
            docs,
            undefined,
            names instanceof Names ? names : Names.make(names),
            variable ? new Token(ETC_SYMBOL, Sym.Etc) : undefined,
            type === undefined ? undefined : TypeToken(),
            type,
            value === undefined ? undefined : BindToken(),
            value,
        );
    }

    static getPossibleReplacements({
        node,
        context,
        type,
        locales,
    }: ReplaceContext) {
        // If the anchor is a Bind that has a declared type but no default
        // value, suggest the same Bind with a default value of the declared
        // type. Lets the user add a default in one click instead of finding
        // the empty value slot.
        if (
            node instanceof Bind &&
            node.value === undefined &&
            node.type instanceof Type
        ) {
            const defaultValue = node.type.getDefaultExpression(context);
            if (defaultValue) {
                return [
                    Bind.make(
                        node.docs.isEmpty() ? undefined : node.docs,
                        node.names,
                        node.type,
                        defaultValue,
                        node.isVariableLength(),
                    ),
                ];
            }
        }

        if (node instanceof Expression) {
            if (type === undefined || node.getParent(context) instanceof Block)
                return [
                    Bind.make(
                        undefined,
                        Names.make([
                            locales.getUnannotatedPrimaryText(
                                (l) => l.glossary.name.word,
                            ),
                        ]),
                        undefined,
                        node,
                    ),
                ];
        }

        // Falling off the end returns undefined, which getNodeRevisions reads as "offer removal".
        return [];
    }

    static getPossibleInsertions({ locales, parent }: InsertContext) {
        return [
            parent instanceof StructureDefinition ||
            parent instanceof FunctionDefinition
                ? // Inputs to a definition: include a default value so adding
                  //   the input doesn't break existing call sites with
                  //   MissingInput conflicts. The user can then refine the
                  //   type and the default.
                  Bind.make(
                      undefined,
                      Names.make([
                          locales.getUnannotatedPrimaryText(
                              (l) => l.glossary.name.word,
                          ),
                      ]),
                      TypePlaceholder.make(),
                      ExpressionPlaceholder.make(),
                  )
                : Bind.make(
                      undefined,
                      Names.make([
                          locales.getUnannotatedPrimaryText(
                              (l) => l.glossary.name.word,
                          ),
                      ]),
                      undefined,
                      ExpressionPlaceholder.make(),
                  ),
        ];
    }

    getGrammar(): Grammar {
        return [
            {
                name: 'docs',
                kind: any(node(Docs), none()),
                label: () => (l) => l.glossary.documentation.word,
            },
            {
                name: 'share',
                kind: any(node(Sym.Share), none()),
                getToken: () => new Token(SHARE_SYMBOL, Sym.Share),
                label: undefined,
            },
            {
                name: 'names',
                kind: node(Names),
                // A shared bind's `↑` introduces its names, so breaking here
                // strands the marker alone on a line — which is what
                // reformatting one did, since any revision of a `Names` re-spaces
                // it from the grammar. A bind that isn't shared still starts its
                // names on a new line.
                newline: this.share === undefined,
                // Used only when the newline above is off, i.e. after a `↑`.
                space: true,
                label: () => (l) => l.node.Bind.label.names,
            },
            {
                name: 'etc',
                kind: any(node(Sym.Etc), none()),
                getToken: () => new Token(ETC_SYMBOL, Sym.Etc),
                label: undefined,
            },
            {
                name: 'dot',
                kind: any(
                    node(Sym.Type),
                    none(['type', () => TypePlaceholder.make()]),
                ),
                label: undefined,
            },
            {
                name: 'type',
                kind: any(node(Type), none(['dot', () => TypeToken()])),
                label: () => (l) => l.node.Bind.label.type,
            },
            {
                name: 'colon',
                kind: any(
                    node(Sym.Bind),
                    none(['value', () => ExpressionPlaceholder.make()]),
                ),
                label: undefined,
            },
            {
                name: 'value',
                kind: any(
                    none(),
                    node(Expression),
                    none(['colon', () => BindToken()]),
                ),
                space: true,
                indent: true,
                // The bind field should be whatever type is expected.
                getType: (context: Context) => this.getExpectedType(context),
                label: (locales: Locales, context: Context) => {
                    const bind = this.getCorrespondingBindDefinition(context);
                    return () =>
                        bind
                            ? // Not symbolic: labels are spoken.
                              locales.getDescriptiveName(bind.names)
                            : locales.getMultilingualText(
                                  (l) => l.node.Bind.label.value,
                              );
                },
            },
        ];
    }

    clone(replace?: Replacement) {
        return this.cloned(
            new Bind(
                this.replaceChild('docs', this.docs, replace),
                this.replaceChild('share', this.share, replace),
                this.replaceChild('names', this.names, replace),
                this.replaceChild('etc', this.etc, replace),
                this.replaceChild('dot', this.dot, replace),
                this.replaceChild('type', this.type, replace),
                this.replaceChild('colon', this.colon, replace),
                this.replaceChild('value', this.value, replace),
            ),
        );
    }

    /** Copy this bind, but with the given type */
    withType(type: Type) {
        return this.clone({
            original: 'type',
            replacement: type,
            report: 'console',
        });
    }

    withNames(names: Names) {
        return this.clone({
            original: 'names',
            replacement: names,
            report: 'console',
        });
    }

    /** Used to help generate function and structure types without extraneous information */
    withoutDocs() {
        return new Bind(
            undefined,
            this.share,
            this.names,
            this.etc,
            this.dot,
            this.type,
            this.colon,
            this.value,
        );
    }

    withoutValue() {
        return new Bind(
            undefined,
            this.share,
            this.names,
            this.etc,
            this.dot,
            this.type,
            undefined,
            undefined,
        );
    }

    withoutType() {
        return new Bind(
            undefined,
            this.share,
            this.names,
            this.etc,
            undefined,
            undefined,
            undefined,
            undefined,
        );
    }

    simplify(context: Context) {
        return new Bind(
            undefined,
            undefined,
            this.names.simplify(),
            this.etc,
            this.dot,
            this.type?.simplify(context),
            undefined,
        );
    }

    getPurpose() {
        return Purpose.Definitions;
    }

    isEvaluationInvolved() {
        return true;
    }

    evaluateTypeGuards(current: TypeSet, guard: GuardContext): TypeSet {
        return this.value === undefined
            ? current
            : this.value.evaluateTypeGuards(current, guard);
    }

    hasName(name: string) {
        return this.names.hasName(name);
    }
    sharesName(bind: Bind) {
        return this.names.sharesName(bind.names);
    }

    getNames(): string[] {
        return this.names.getNames();
    }

    getPreferredName(locales: LocaleText[]) {
        return this.names.getPreferredNameString(locales);
    }

    isVariableLength() {
        return this.etc !== undefined;
    }
    hasValue() {
        return this.value !== undefined;
    }

    hasDefault() {
        return !this.isRequired();
    }
    isRequired() {
        return this.value === undefined && !this.isVariableLength();
    }

    computeConflicts(context: Context): Conflict[] {
        const conflicts = [];

        // Advisory if any name shadows a localized keyword (no-op without active keyword input).
        conflicts.push(...getKeywordShadowConflicts(this, this.names));

        const parent = this.getParent(context);

        // Etc tokens can't appear in block bindings, just structure and function definitions.
        if (this.etc && parent instanceof Block)
            conflicts.push(new UnexpectedEtc(this.etc, this));

        // If there's a type, the value must match.
        if (
            this.type !== undefined &&
            this.value &&
            this.value instanceof Expression
        ) {
            const valueType = this.value.getType(context);
            if (
                !context.isUnknownDownstream(this.value) &&
                // Pass the value expression so a `•…T` annotation can accept a
                // stream-derived value (e.g. `clk•…#ms: Time()`). (#1237)
                !this.type.accepts(valueType, context, this.value)
            )
                conflicts.push(
                    new IncompatibleType(
                        this.names,
                        this.type,
                        this.value,
                        valueType,
                    ),
                );
        }

        // Warn on duplicate names. Find all the names that appear more than once.
        for (const [, duplicate] of this.names.names.map((name1, index1) => {
            return [
                name1,
                (name1.getName() ?? '').length > 0
                    ? this.names.names.find(
                          (name2, index2) =>
                              index2 > index1 && name1.isEqualTo(name2),
                      )
                    : undefined,
            ] as const;
        })) {
            if (duplicate) conflicts.push(new DuplicateName(this, duplicate));
        }

        // It can't already be defined by another bind. Warn on similar casing.
        // Check for duplicate names, unless this is an input in an evaluate, in which
        // case the name isn't actually a binding.
        if (!this.isEvaluationInput(context)) {
            for (const name of this.names.names) {
                const text = name.getName();
                if (text !== undefined) {
                    const defs = this.getDefinitionsInScope(context);
                    const names = defs.reduce(
                        (names: Name[], def: Definition): Name[] =>
                            names.concat(def.names.names),
                        [],
                    );
                    const defsWithName = names.filter(
                        (alias) =>
                            name.getName() === alias.getName() &&
                            name !== alias &&
                            alias.getParent(context) !== this.names,
                    );

                    const [duplicate] = defsWithName;
                    if (duplicate !== undefined)
                        conflicts.push(new DuplicateName(this, duplicate));
                }
            }
        }

        // Search the project for references and warn if there aren't any.
        if (
            !this.isShared() &&
            (parent instanceof Block ||
                parent instanceof FunctionDefinition ||
                (parent instanceof StructureDefinition &&
                    parent.expression !== undefined))
        ) {
            const references = context.project.getReferences(this);
            // Don't warn on placeholder symbols.
            // Nor on an input with no name, which is what couldn't be parsed
            // among a definition's inputs, and already says so.
            if (
                references.length === 0 &&
                this.names.names.length > 0 &&
                !this.names.hasName(PLACEHOLDER_SYMBOL)
            )
                conflicts.push(new UnusedBind(this));
        }

        // What a `↑` owes its readers, once this source is published (#8).
        conflicts.push(...getPublishedShareConflicts(this, context));

        // Shares can only appear in the program's root block OR (with the
        // "static" interpretation) as a direct statement of a structure block.
        if (this.share !== undefined) {
            const atRoot = context.source.expression.expression
                .getChildren()
                .includes(this);
            const isStatic = this.isStatic(context);
            conflicts.push(
                ...getMisplacedShareConflicts(
                    this,
                    this.share,
                    isStatic,
                    context,
                ),
            );

            // Bindings must have language tags on all names to clarify what
            // language they're written in — but only for top-level shares.
            // Static binds inside a structure don't cross source files.
            if (
                atRoot &&
                !this.names.names.every((n) => n.language !== undefined)
            )
                conflicts.push(new MissingShareLanguages(this));

            // Other shares in this project can't have the same name. Only
            // applies to top-level shares; static binds don't cross sources.
            const sources = atRoot
                ? context.project.getSourcesExcept(context.source)
                : undefined;
            if (sources !== undefined) {
                for (const source of sources) {
                    if (source.expression.expression instanceof Block) {
                        for (const share of source.expression.expression.statements.filter(
                            (s): s is Bind => s instanceof Bind && s.isShared(),
                        )) {
                            if (this.sharesName(share))
                                conflicts.push(new DuplicateShare(this, share));
                        }
                    }
                }
            }
        }

        return conflicts;
    }

    /** If in an evaluate, find the function input bind to which this corresponds. */
    getCorrespondingBindDefinition(context: Context) {
        const parent = this.getParent(context);
        if (parent instanceof Evaluate) {
            return parent
                .getInputMapping(context)
                ?.inputs.find((input) => input.given === this)?.expected;
        }
        return undefined;
    }

    isEvaluationInput(context: Context) {
        const parent = this.getParent(context);
        return !(
            parent instanceof FunctionDefinition ||
            parent instanceof StructureDefinition ||
            parent instanceof Block
        );
    }

    isShared() {
        return this.share !== undefined;
    }

    /** True when `↑` precedes this bind AND the bind is a direct statement
     *  of a `StructureDefinition`'s block. In that position `↑` re-interprets
     *  as "static" — the value lives on the definition itself, not per
     *  instance. */
    isStatic(context: Context): boolean {
        if (this.share === undefined) return false;
        const parent = this.getParent(context);
        if (!(parent instanceof Block)) return false;
        const grand = parent.getParent(context);
        return grand instanceof StructureDefinition;
    }

    computeType(context: Context): Type {
        // Always compute the value's type, as it has side effects on streams.
        const valueType = this.value ? this.value.getType(context) : undefined;

        // What type is this binding?
        let type = this.getSpecifiedType() ?? valueType;

        // Only fall back to the inferred-from-context expected type when we
        // have *nothing* — declared type and value both absent. If the value's
        // type is corrupt (UnknownType), propagate that corruption so
        // downstream consumers can suppress cascading conflicts via
        // {@link Context.isUnknownDownstream}. (#1146)
        // A name given a `:` and then no value has no type yet, which is not the same as
        // having any type: every use of it would otherwise be held to that.
        if (
            type === undefined &&
            this.colon !== undefined &&
            this.value === undefined
        )
            return new NoExpressionType(this);

        if (type === undefined) type = this.getExpectedType(context);

        // If the type is a name, and it refers to a structure, resolve it.
        // Leave any other names (namely those that refer to type variables) to be concretized by others.
        type = type.nodes().some((t) => t instanceof NameType)
            ? type.concretize(context)
            : type;

        return type;
    }

    getSpecifiedType(): Type | undefined {
        // If it's declared, use the declaration.
        return this.type instanceof Type
            ? // Account for variable length arguments
              this.isVariableLength()
                ? ListType.make(this.type)
                : this.type
            : undefined;
    }

    getExpectedType(context: Context) {
        const expected = this.getSpecifiedType();
        if (expected) return expected;

        // No type? If the bind is in a function definition that is part of a function evaluation that takes a function input,
        // get the type from the function input.
        const parent = this.getParent(context);

        // If the parent is an evaluate and there's no value specified, see what input it corresponds to.
        if (parent instanceof Evaluate) {
            const mapping = parent.getInputMapping(context);
            const input = mapping?.inputs.find((i) => i.given === this);
            if (input) return input.expected.getType(context);
        }

        if (parent instanceof FunctionDefinition) {
            const bindIndex = parent.inputs.indexOf(this);
            const evaluate = parent.getParent(context);
            if (evaluate instanceof Evaluate) {
                const funcIndex = evaluate.inputs.indexOf(parent);
                const evalFunc = evaluate.getFunction(context);
                // A structure's inputs are binds too, so a function given to one infers the same way.
                if (
                    (evalFunc instanceof FunctionDefinition ||
                        evalFunc instanceof StructureDefinition) &&
                    funcIndex >= 0 &&
                    funcIndex < evalFunc.inputs.length
                ) {
                    const bind = evalFunc.inputs[funcIndex];
                    const functionType = bind
                        ?.getType(context)
                        .getPossibleTypes(context)
                        .find(
                            (type): type is FunctionType =>
                                type instanceof FunctionType,
                        );
                    if (functionType) {
                        const funcBind = functionType.inputs[bindIndex];
                        if (funcBind) {
                            // Only concretize THIS input's type, not the whole function type. Concretizing the
                            // whole type would also try to resolve the function's output type variable, which is
                            // inferred from the user-provided function's own type — yielding a cycle through
                            // this very bind. (See #680-related: anonymous translate function bodies.)
                            return concretizeType(
                                funcBind.getType(context),
                                evalFunc,
                                evaluate,
                                context,
                            );
                        }
                    }
                }
            }
        }
        return new AnyType();
    }

    getDefinitionOfNameInScope() {
        return undefined;
    }

    /**
     * Just the value expression, if there is one.
     *
     * A bind in a function or structure also depends on every call to it, since
     * those decide what value it takes — but those edges are added by the
     * project from the finished call graph, not asked for here. Asking here
     * meant reading a call graph that was still being built: a bind whose
     * callers hadn't been walked yet reported none, which is not the same
     * answer as "nothing calls this". See #808 and {@link CallGraph}.
     */
    getDependencies(): Expression[] {
        return this.value ? [this.value] : [];
    }

    getExtendedDependencies(context: Context, calls?: CallGraph): Expression[] {
        return calls === undefined
            ? this.getDependencies()
            : [...this.getDependencies(), ...calls.getCallersOfBind(this)];
    }

    /** Binds are only eligible to be constant if they are in a non-root, non-creator block. */
    isConstant(context: Context) {
        const parent = this.getParent(context);
        return (
            parent instanceof Block &&
            !parent.isRoot() &&
            !parent.isStructure() &&
            super.isConstant(context)
        );
    }

    compile(evaluator: Evaluator, context: Context): Step[] {
        // A bind evaluates its value expression, then pushes it on the stack.
        return this.value === undefined
            ? [
                  new Halt(
                      (evaluator) => new ValueException(evaluator, this),
                      this,
                  ),
              ]
            : [
                  new Start(this, (evaluator) => {
                      // Unrwap any wrapped expression from the bind's value expression.
                      const value =
                          this.value instanceof DocumentedExpression
                              ? this.value.expression
                              : this.value instanceof Block &&
                                  this.value.statements.length === 1
                                ? this.value.statements[0]
                                : this.value;

                      // If it's a reaction or evaluate, bind the names to the previous value.
                      // This allows for stream-based recurrence relations, where a stream or reaction's future values can be
                      // affected by their past values.
                      // Note, we can't use instanceof here to type guard because of circular dependencies.
                      if (value !== undefined && isStreamCreator(value)) {
                          const stream = evaluator.getStreamFor(value, true);
                          const latest = stream?.latest();
                          if (latest) evaluator.bind(this.names, latest);
                      }
                      return undefined;
                  }),
                  ...this.value.compile(evaluator, context),
                  new Finish(this),
              ];
    }

    getStart() {
        return this.colon ?? this.names;
    }

    getFinish() {
        return this.names;
    }

    evaluate(evaluator: Evaluator, prior: Value | undefined): Value {
        // Get the value we computed, or previously computed.
        const value = prior ?? evaluator.popValue(this);

        // If it's an exception, return it instead of binding.
        if (value instanceof ExceptionValue) return value;

        // Bind the value on the stack to the names.
        evaluator.bind(this.names, value);

        // Return the value of the Bind for later.
        return value;
    }

    /** True if a name and the type matches */
    isEquivalentTo(definition: Definition) {
        return (
            definition instanceof Bind &&
            this.type &&
            definition.type &&
            this.type.isEqualTo(definition.type) &&
            this.sharesName(definition)
        );
    }

    static readonly LocalePath = (l: LocaleText) => l.node.Bind;
    getLocalePath() {
        return Bind.LocalePath;
    }

    getStartExplanations(locales: Locales, context: Context) {
        return locales.concretize((l) => l.node.Bind.start, {
            value:
                this.value === undefined
                    ? undefined
                    : new NodeRef(this.value, locales, context),
        });
    }

    getFinishExplanations(
        locales: Locales,
        context: Context,
        evaluator: Evaluator,
    ) {
        return locales.concretize((l) => l.node.Bind.finish, {
            value: this.getValueIfDefined(locales, context, evaluator),
            name: new NodeRef(
                this.names,
                locales,
                context,
                // Not symbolic: spoken in step explanations.
                locales.getDescriptiveName(this.names),
            ),
        });
    }

    getDescriptionInputs(locales: Locales, context: Context) {
        return {
            // Not symbolic: an emoji name is unspeakable.
            name: locales.getDescriptiveName(this.names),
            value: this.value
                ? conciseRef(this.value, locales, context)
                : undefined,
        };
    }

    getCharacter(locales: Locales) {
        const preferredName =
            this.names.getPreferredName(locales.getLocales())?.getName() ??
            this.names.getNames()[0];
        return preferredName
            ? { symbols: preferredName ?? '' }
            : Characters.Bind;
    }

    getKind() {
        return ExpressionKind.Definition;
    }
}
