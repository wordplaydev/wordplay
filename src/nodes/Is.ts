import type Conflict from '#conflicts/Conflict.ts';
import { ImpossibleType } from '#conflicts/ImpossibleType.ts';
import type { InsertContext } from '#edit/revision/EditContext.ts';
import type LocaleText from '#locale/LocaleText.ts';
import NodeRef from '#locale/NodeRef.ts';
import type { NodeDescriptor } from '#locale/NodeTexts.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import Finish from '#runtime/Finish.ts';
import Start from '#runtime/Start.ts';
import type Step from '#runtime/Step.ts';
import BoolValue from '#values/BoolValue.ts';
import type Value from '#values/Value.ts';
import { Purpose } from '#concepts/Purpose.ts';
import type Locales from '#locale/Locales.ts';
import Characters from '../lore/BasisCharacters';
import { TYPE_SYMBOL } from '#parser/Symbols.ts';
import BooleanType from '#nodes/BooleanType.ts';
import type Context from '#nodes/Context.ts';
import Expression, { type GuardContext } from '#nodes/Expression.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import { node, type Grammar, type Replacement } from '#nodes/Node.ts';
import { Sym } from '#nodes/Sym.ts';
import Token from '#nodes/Token.ts';
import Type from '#nodes/Type.ts';
import TypePlaceholder from '#nodes/TypePlaceholder.ts';
import TypeSet from '#nodes/TypeSet.ts';
import UnionType from '#nodes/UnionType.ts';

export default class Is extends Expression {
    readonly expression: Expression;
    readonly operator: Token;
    readonly type: Type;

    constructor(left: Expression, operator: Token, right: Type) {
        super();

        this.operator = operator;
        this.expression = left;
        this.type = right;

        this.computeChildren();
    }

    static make(left: Expression, right: Type) {
        return new Is(left, new Token(TYPE_SYMBOL, Sym.Type), right);
    }

    static getPossibleReplacements() {
        return [];
    }

    static getPossibleInsertions({ type }: InsertContext) {
        return type instanceof BooleanType
            ? [
                  Is.make(
                      ExpressionPlaceholder.make(type),
                      TypePlaceholder.make(),
                  ),
              ]
            : [];
    }

    getDescriptor(): NodeDescriptor {
        return 'Is';
    }

    getGrammar(): Grammar {
        return [
            {
                name: 'expression',
                kind: node(Expression),
                label: () => (l) => l.glossary.value.word,
            },
            { name: 'operator', kind: node(Sym.Type), label: undefined },
            {
                name: 'type',
                kind: node(Type),
                label: () => (l) => l.glossary.type.word,
            },
        ];
    }

    clone(replace?: Replacement) {
        return this.cloned(
            new Is(
                this.replaceChild('expression', this.expression, replace),
                this.replaceChild('operator', this.operator, replace),
                this.replaceChild('type', this.type, replace),
            ),
        );
    }

    getPurpose() {
        return Purpose.Types;
    }

    computeType() {
        return BooleanType.make();
    }

    computeConflicts(context: Context): Conflict[] {
        // Is the type of the expression compatible with the specified type? If not, warn.
        const type = this.expression.getType(context);

        return this.isPossible(
            type instanceof UnionType
                ? type.getTypeSet(context).list()
                : [type],
            context,
        )
            ? []
            : [new ImpossibleType(this, type)];
    }

    /**
     * A check is possible when some type the value might have overlaps the checked one:
     * either the checked type accepts it, or it accepts the checked type, as an interface
     * accepts a structure that implements it (`layout•Row` where `layout•Arrangement`).
     */
    isPossible(types: Type[], context: Context): boolean {
        return types.some(
            (candidate) =>
                this.type.accepts(candidate, context) ||
                candidate.accepts(this.type, context),
        );
    }

    getDependencies(): Expression[] {
        return [this.expression];
    }

    compile(evaluator: Evaluator, context: Context): Step[] {
        return [
            new Start(this),
            ...this.expression.compile(evaluator, context),
            new Finish(this),
        ];
    }

    evaluate(evaluator: Evaluator, prior: Value | undefined): Value {
        if (prior) return prior;

        const value = evaluator.popValue(this);

        return new BoolValue(
            this,
            this.type.acceptsValue(value, evaluator.getCurrentContext()),
        );
    }

    /**
     * Type checks narrow the set to the specified type, if contained in the set and if the check is on the same bind.
     * */
    evaluateTypeGuards(current: TypeSet, guard: GuardContext) {
        // If the type checked is possible and the expression being guarded is the expression checked, then narrow to the checked type.
        return this.isPossible(current.list(), guard.context) &&
            this.expression.isGuardMatch(guard)
            ? new TypeSet([this.type], guard.context)
            : current;
    }

    guardsTypes() {
        return true;
    }

    getStart() {
        return this.operator;
    }
    getFinish() {
        return this.type;
    }

    static readonly LocalePath = (l: LocaleText) => l.node.Is;
    getLocalePath() {
        return Is.LocalePath;
    }

    getStartExplanations(locales: Locales, context: Context) {
        return locales.concretize((l) => l.node.Is.start, {
            expression: new NodeRef(this.expression, locales, context),
        });
    }

    getFinishExplanations(
        locales: Locales,
        context: Context,
        evaluator: Evaluator,
    ) {
        const result = evaluator.peekValue();
        return locales.concretize((l) => l.node.Is.finish, {
            value: result instanceof BoolValue && result.bool,
            type: new NodeRef(this.type, locales, context),
        });
    }

    getCharacter() {
        return Characters.Type;
    }

    getDescriptionInputs(locales: Locales, context: Context) {
        return {
            type: new NodeRef(this.type, locales, context),
        };
    }
}
