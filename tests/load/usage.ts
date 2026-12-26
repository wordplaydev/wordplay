/**
 * What the test project did between two times, from Cloud Monitoring: document
 * reads, writes and deletes, and each function's invocations.
 *
 *   npx tsx tests/load/usage.ts <start ISO> <end ISO>
 *
 * Monitoring trails by a few minutes, so read a window that ended a while ago.
 * The service account needs the Monitoring Viewer role.
 */
import { adminApp, LoadProject } from './environment';

const [start = '', end = ''] = process.argv.slice(2);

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
}

await main();
