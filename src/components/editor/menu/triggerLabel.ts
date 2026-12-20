import type Project from '#db/projects/Project.ts';
import type Locales from '#locale/Locales.ts';
import type { FieldPosition } from '#nodes/Node.ts';
import type Root from '#nodes/Root.ts';

/** What a "+" or "▾" in the code is for, named after the field it fills: "add
 *  names", "choose unit". Undefined when the field has no name of its own, so
 *  the caller says something general instead. */
export function getTriggerLabel(
    locales: Locales,
    project: Project | undefined,
    root: Root | undefined,
    anchor: FieldPosition,
    insert: boolean,
    primary: boolean,
): string | undefined {
    const label = anchor.parent.getFieldNamed(anchor.field)?.label;
    if (label === undefined || project === undefined || root === undefined)
        return undefined;
    const accessor = label(
        locales,
        project.getNodeContext(anchor.parent),
        anchor.index,
        root,
    );
    const what = primary
        ? locales.getPrimaryPlainText(accessor)
        : locales.getPlainText(accessor);
    return locales
        .concretize(
            (l) => (insert ? l.ui.source.menu.add : l.ui.source.menu.choose),
            { what },
        )
        .toText();
}
