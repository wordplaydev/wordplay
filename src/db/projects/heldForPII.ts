import { PossiblePII } from '#conflicts/PossiblePII.ts';
import type Project from '#db/projects/Project.ts';

/**
 * Whether a save of this project is held back from the cloud. Possible
 * personal information stops only a project anyone can see: held while
 * private too, a project with a name in it was never saved at all, and its
 * author lost it with the device.
 */
export function heldForPII(project: Project): boolean {
    // The cheap test first: analyzing is the cost, and most projects are private.
    return (
        project.isPublic() &&
        project
            .analyze()
            .conflicts.some((conflict) => conflict instanceof PossiblePII)
    );
}
