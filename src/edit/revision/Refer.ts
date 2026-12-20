import type Locales from '#locale/Locales.ts';
import type Context from '#nodes/Context.ts';
import type Definition from '#nodes/Definition.ts';
import type Node from '#nodes/Node.ts';
import TypeVariable from '#nodes/TypeVariable.ts';

export default class Refer {
    readonly creator: (name: string, operator?: string) => Node;
    readonly definition: Definition;
    /** True if this should be rendered with an operator name */
    readonly operator: boolean;
    /** True if this is a unary operator and should be distinguished from uses of the same function as a binary operator */
    readonly unary: boolean;
    /**
     * Distinguishes two suggestions that offer the same definition in different forms — a
     * boolean input given as `name: ⊥` and as the bare-name shorthand `name`. Without it
     * `equals` reads them as the same edit and `removeDuplicates` drops one, arbitrarily,
     * with no error to say it happened.
     */
    readonly variant: string | undefined;
    /** True to write a word where the definition has one, rather than its symbol:
     *  `Instrument.trumpet`, not `Instrument.🎺`. */
    readonly worded: boolean;

    constructor(
        creator: (name: string) => Node,
        definition: Definition,
        operator: boolean = false,
        unary: boolean = false,
        variant?: string,
        worded: boolean = false,
    ) {
        this.creator = creator;
        this.definition = definition;
        this.operator = operator;
        this.unary = unary;
        this.variant = variant;
        this.worded = worded;
    }

    getNode(locales: Locales) {
        return this.creator(
            this.operator
                ? (this.definition.names.getOperatorName()?.getName() ??
                      this.definition.getPreferredName(locales.getLocales()))
                : this.worded
                  ? this.definition.names.getPreferredNameString(
                        locales.getLocales(),
                        false,
                    )
                  : this.definition.getPreferredName(locales.getLocales()),
        );
    }

    getType(context: Context) {
        return this.definition instanceof TypeVariable
            ? undefined
            : this.definition.getType(context);
    }

    equals(refer: Refer) {
        return (
            refer.definition === this.definition &&
            this.unary === refer.unary &&
            this.variant === refer.variant
        );
    }

    toString() {
        return `${this.definition.getNames()[0]}`;
    }
}
