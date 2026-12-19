import { expect, test } from 'vitest';
import { hookLines, planHook } from '#util/verify-locales/cli/hook.ts';

test('a commit touching no localization file runs only prettier', () => {
    const plan = planHook(['src/components/app/Link.svelte', 'README.md'], {});
    expect(plan.corpus).toEqual([]);
    expect(hookLines(plan).join('\n')).toMatch(/that is all the hook will do/);
});

test('staged locale files run the sweep for their locales', () => {
    const plan = planHook(
        [
            'static/locales/ja-JP/sections/ui.json',
            'static/examples/es-MX/Adventure.wp',
            'README.md',
        ],
        {},
    );
    expect(plan.corpus).toHaveLength(2);
    expect(plan.locales).toEqual(['es-MX', 'ja-JP']);
    expect(plan.updates).toBe(false);
    // The way out is said whenever the hook might block.
    expect(hookLines(plan).join('\n')).toMatch(/WORDPLAY_SKIP_SWEEP=1/);
});

// The sections are the source; the assembled en-US.json is gitignored, and
// matching it was why an en-US edit used to reach neither check.
test('an en-US section edit runs the sweep and the drift warning', () => {
    const plan = planHook(['src/locale/en-US/sections/ui.json'], {});
    expect(plan.corpus).toEqual(['src/locale/en-US/sections/ui.json']);
    expect(plan.english).toEqual(['src/locale/en-US/sections/ui.json']);
});

test('the changelog rebuilds the updates page first', () => {
    expect(planHook(['CHANGELOG.md'], {}).updates).toBe(true);
});

test('WORDPLAY_SKIP_SWEEP is said, not silently obeyed', () => {
    const plan = planHook(['static/locales/ja-JP/sections/ui.json'], {
        WORDPLAY_SKIP_SWEEP: '1',
    });
    expect(plan.skipped).toBe(true);
    expect(hookLines(plan).join('\n')).toMatch(/won't be checked/);
});
