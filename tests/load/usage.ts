/**
 * What the test project did between two times, from Cloud Monitoring: document
 * reads, writes and deletes, and each function's invocations.
 *
 *   npx tsx tests/load/usage.ts <start ISO> <end ISO> [--per-minute]
 *   npx tsx tests/load/usage.ts <start ISO> <end ISO> --student-hours <n>
 *
 * Per minute, it shows reads, writes and rule evaluations refused, which is
 * how a retry storm after an outage would show.
 *
 * With --student-hours, it also divides the totals by the student-hours worked
 * in the window, in the units src/costs/rates.ts takes, for re-measuring them.
 *
 * Monitoring trails by a few minutes, so read a window that ended a while ago.
 * The service account needs the Monitoring Viewer role.
 */
import { adminApp, LoadProject } from './environment';

const [start = '', end = '', mode = '', count = ''] = process.argv.slice(2);
const perMinute = mode === '--per-minute';
const studentHours = mode === '--student-hours' ? Number(count) : undefined;

async function series(token: string, metric: string, groupBy?: string) {
    const window = (new Date(end).getTime() - new Date(start).getTime()) / 1000;
    const query = new URLSearchParams({
        filter: `metric.type="${metric}"`,
        'interval.startTime': new Date(start).toISOString(),
        'interval.endTime': new Date(end).toISOString(),
        'aggregation.alignmentPeriod': `${Math.max(60, Math.round(window))}s`,
        'aggregation.perSeriesAligner': 'ALIGN_SUM',
        'aggregation.crossSeriesReducer': 'REDUCE_SUM',
    });
    if (groupBy !== undefined) query.set('aggregation.groupByFields', groupBy);
    const response = await fetch(
        `https://monitoring.googleapis.com/v3/projects/${LoadProject}/timeSeries?${query}`,
        { headers: { Authorization: `Bearer ${token}` } },
    );
    const body: unknown = await response.json();
    if (!response.ok) throw new Error(`${metric}: ${JSON.stringify(body)}`);
    const rows: Record<string, number> = {};
    const list =
        typeof body === 'object' &&
        body !== null &&
        'timeSeries' in body &&
        Array.isArray(body.timeSeries)
            ? body.timeSeries
            : [];
    for (const row of list) {
        const name: string =
            groupBy === undefined
                ? 'total'
                : String(
                      row?.resource?.labels?.function_name ??
                          row?.metric?.labels?.function_name ??
                          '?',
                  );
        let sum = 0;
        for (const point of row?.points ?? [])
            sum += Number(
                point?.value?.int64Value ?? point?.value?.doubleValue ?? 0,
            );
        rows[name] = (rows[name] ?? 0) + sum;
    }
    return rows;
}

/** One metric summed per minute, keyed by the minute it starts. */
async function byMinute(token: string, filter: string) {
    const query = new URLSearchParams({
        filter,
        'interval.startTime': new Date(start).toISOString(),
        'interval.endTime': new Date(end).toISOString(),
        'aggregation.alignmentPeriod': '60s',
        'aggregation.perSeriesAligner': 'ALIGN_SUM',
        'aggregation.crossSeriesReducer': 'REDUCE_SUM',
    });
    const response = await fetch(
        `https://monitoring.googleapis.com/v3/projects/${LoadProject}/timeSeries?${query}`,
        { headers: { Authorization: `Bearer ${token}` } },
    );
    const body: unknown = await response.json();
    if (!response.ok) throw new Error(`${filter}: ${JSON.stringify(body)}`);
    const minutes = new Map<string, number>();
    const list =
        typeof body === 'object' &&
        body !== null &&
        'timeSeries' in body &&
        Array.isArray(body.timeSeries)
            ? body.timeSeries
            : [];
    for (const row of list)
        for (const point of row?.points ?? []) {
            const at = String(point?.interval?.startTime ?? '').slice(11, 16);
            const value = Number(
                point?.value?.int64Value ?? point?.value?.doubleValue ?? 0,
            );
            minutes.set(at, (minutes.get(at) ?? 0) + value);
        }
    return minutes;
}

async function main() {
    if (
        Number.isNaN(new Date(start).getTime()) ||
        Number.isNaN(new Date(end).getTime())
    )
        throw new Error('usage: usage.ts <start ISO> <end ISO>');
    const credential = adminApp().options.credential;
    if (credential === undefined)
        throw new Error('The admin app has no credential.');
    const { access_token } = await credential.getAccessToken();
    if (perMinute) {
        const reads = await byMinute(
            access_token,
            'metric.type="firestore.googleapis.com/document/read_count"',
        );
        const writes = await byMinute(
            access_token,
            'metric.type="firestore.googleapis.com/document/write_count"',
        );
        const denied = await byMinute(
            access_token,
            'metric.type="firestore.googleapis.com/rules/evaluation_count" AND metric.label.result="DENY"',
        );
        const rows = [
            ...new Set([...reads.keys(), ...writes.keys(), ...denied.keys()]),
        ].sort();
        console.log('minute  reads  writes  denied');
        for (const minute of rows)
            console.log(
                `${minute}  ${String(reads.get(minute) ?? 0).padStart(5)}  ${String(writes.get(minute) ?? 0).padStart(6)}  ${String(denied.get(minute) ?? 0).padStart(6)}`,
            );
        return;
    }
    const report = {
        start,
        end,
        reads:
            (
                await series(
                    access_token,
                    'firestore.googleapis.com/document/read_count',
                )
            ).total ?? 0,
        writes:
            (
                await series(
                    access_token,
                    'firestore.googleapis.com/document/write_count',
                )
            ).total ?? 0,
        deletes:
            (
                await series(
                    access_token,
                    'firestore.googleapis.com/document/delete_count',
                )
            ).total ?? 0,
        functions: await series(
            access_token,
            'cloudfunctions.googleapis.com/function/execution_count',
            'resource.label.function_name',
        ),
    };
    console.log(JSON.stringify(report, null, 2));
    if (studentHours !== undefined && studentHours > 0) {
        const calls = Object.values(report.functions).reduce(
            (sum, value) => sum + value,
            0,
        );
        console.log(
            JSON.stringify(
                {
                    readsPerStudentHour: report.reads / studentHours,
                    writesPerStudentHour: report.writes / studentHours,
                    deletesPerStudentHour: report.deletes / studentHours,
                    callsPerStudentHour: calls / studentHours,
                },
                null,
                2,
            ),
        );
    }
}

await main();
