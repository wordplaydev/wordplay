import Conflict, {
    ConflictSeverity,
    type Resolutions,
} from '#conflicts/Conflict.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type Locales from '#locale/Locales.ts';
import type Context from '#nodes/Context.ts';
import type Node from '#nodes/Node.ts';
import type Reference from '#nodes/Reference.ts';
import StructureDefinition from '#nodes/StructureDefinition.ts';

/**
 * A creator's structure implementing an interface only Wordplay's own structures may: one
 * the stage has to know each implementation of in order to draw it (@Arrangement, @Form,
 * @Effect). Before this, such a structure type-checked and then vanished, taking its group,
 * shape, or effect with it — and a custom form took the whole stage.
 */
export default class ClosedInterface extends Conflict {
    readonly ref: Reference;
    readonly closed: StructureDefinition;
    /** Whether the interface is Arrangement, which has an open alternative to point to. */
    readonly arrangement: boolean;

    constructor(
        ref: Reference,
        closed: StructureDefinition,
        arrangement: boolean,
    ) {
        super(ConflictSeverity.Error);
        this.ref = ref;
        this.closed = closed;
        this.arrangement = arrangement;
    }

    static readonly LocalePath = (locale: LocaleText) =>
        locale.node.StructureDefinition.conflict.ClosedInterface;

    getMessage() {
        return {
            node: this.ref,
            explanation: (locales: Locales) =>
                locales.concretize(
                    (l) => ClosedInterface.LocalePath(l).explanation,
                    {
                        interface: locales.getName(this.closed.names),
                        arrangement: this.arrangement,
                    },
                ),
        };
    }

    override getResolutions(context: Context, concepts: Node[]): Resolutions {
        // The same repair as NotAnInterface: drop it from the interface list.
        const parent = context.source.root.getParent(this.ref);
        if (parent instanceof StructureDefinition) {
            const filtered = parent.interfaces.filter((r) => r !== this.ref);
            const newParent = parent.replace('interfaces', filtered);
            return [
                {
                    kind: 'repair',
                    description: (locales: Locales) =>
                        locales.concretize(
                            (l) => ClosedInterface.LocalePath(l).resolution,
                        ),
                    mediator: (ctx) => ({
                        newProject: ctx.project.withRevisedNodes([
                            [parent, newParent],
                        ]),
                        newNode: newParent,
                    }),
                },
            ];
        }
        return Conflict.fallbackExplainer(this, context, concepts);
    }

    getLocalePath() {
        return ClosedInterface.LocalePath;
    }
}
