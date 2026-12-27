import { z } from 'zod';

/** What `stats/public` holds (functions/src/shared PublicUsageStats), checked at the boundary. */
export const PublicStatsSchema = z.object({
    accounts: z.number(),
    activeAccounts: z.number(),
    classes: z.number(),
    students: z.number(),
    firestore: z
        .object({ reads: z.number(), writes: z.number(), deletes: z.number() })
        .nullable(),
    updated: z.number(),
});

export type PublicStats = z.infer<typeof PublicStatsSchema>;

/** Where the calculator starts when nothing has been published yet. */
export const DefaultUsage = {
    classes: 10,
    studentsPerClass: 30,
    lessonsPerWeek: 2,
    minutesPerLesson: 50,
    creators: 500,
    creatorHoursPerWeek: 1,
};

/** The calculator's starting point from the published counts: classes as they are, everyone else as creators. */
export function usageFromStats(stats: PublicStats) {
    const studentsPerClass =
        stats.classes > 0
            ? Math.max(1, Math.round(stats.students / stats.classes))
            : DefaultUsage.studentsPerClass;
    return {
        ...DefaultUsage,
        classes: stats.classes,
        studentsPerClass,
        creators: Math.max(
            0,
            stats.activeAccounts - stats.students - stats.classes,
        ),
    };
}
