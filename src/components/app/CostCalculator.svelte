<!-- What running Wordplay costs a month, from src/costs/, starting from the published usage counts. -->
<script lang="ts">
    import Subheader from '#components/app/Subheader.svelte';
    import { getAnnouncer } from '#components/project/Contexts.ts';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import Slider from '#components/widgets/Slider.svelte';
    import { monthlyCost, type Service } from '#costs/costModel.ts';
    import { Prices } from '#costs/prices.ts';
    import {
        DefaultUsage,
        PublicStatsSchema,
        usageFromStats,
        type PublicStats,
    } from '#costs/publicStats.ts';
    import { Rates } from '#costs/rates.ts';
    import { locales } from '#db/Database.ts';
    import { firestore } from '#db/firebase.ts';
    import { toBCP47 } from '#locale/Locale.ts';
    import { doc, getDoc } from 'firebase/firestore';
    import { onMount, tick } from 'svelte';

    /** A gift's size, in dollars, for the "what a gift pays for" sentence. */
    const Gift = 25;

    let classes = $state(DefaultUsage.classes);
    let studentsPerClass = $state(DefaultUsage.studentsPerClass);
    let lessonsPerWeek = $state(DefaultUsage.lessonsPerWeek);
    let minutesPerLesson = $state(DefaultUsage.minutesPerLesson);
    let creators = $state(DefaultUsage.creators);
    let creatorHoursPerWeek = $state(DefaultUsage.creatorHoursPerWeek);
    let stats: PublicStats | undefined = $state(undefined);

    onMount(async () => {
        if (firestore === undefined) return;
        try {
            const snapshot = await getDoc(doc(firestore, 'stats', 'public'));
            const parsed = PublicStatsSchema.safeParse(snapshot.data());
            if (!parsed.success) return;
            stats = parsed.data;
            const usage = usageFromStats(parsed.data);
            classes = usage.classes;
            studentsPerClass = usage.studentsPerClass;
            creators = usage.creators;
        } catch (error) {
            // Offline or refused: the defaults are still a fair estimate.
            console.warn('Could not read the usage counts', error);
        }
    });

    let estimate = $derived(
        monthlyCost(
            {
                classes: classes ?? 0,
                studentsPerClass: studentsPerClass ?? 0,
                lessonsPerWeek: lessonsPerWeek ?? 0,
                minutesPerLesson: minutesPerLesson ?? 0,
                creators: creators ?? 0,
                creatorHoursPerWeek: creatorHoursPerWeek ?? 0,
            },
            Rates,
            Prices,
        ),
    );

    let language = $derived(toBCP47($locales.getLocale()));
    function money(dollars: number): string {
        const options: Intl.NumberFormatOptions = {
            style: 'currency',
            currency: 'USD',
            maximumFractionDigits:
                dollars >= 100 || Number.isInteger(dollars) ? 0 : 2,
        };
        try {
            return new Intl.NumberFormat(language, options).format(dollars);
        } catch (_) {
            return new Intl.NumberFormat(undefined, options).format(dollars);
        }
    }
    function count(value: number): string {
        try {
            return new Intl.NumberFormat(language).format(Math.round(value));
        } catch (_) {
            return String(Math.round(value));
        }
    }

    let total = $derived(
        $locales
            .concretize((l) => l.ui.page.donate.calculator.total, {
                cost: money(estimate.total),
            })
            .toText(),
    );
    let giftHours = $derived(
        estimate.total > 0 && estimate.classHours > 0
            ? Math.round((Gift * estimate.classHours) / estimate.total)
            : undefined,
    );

    const ServiceOrder: Service[] = [
        'reads',
        'writes',
        'deletes',
        'storage',
        'functions',
        'hosting',
        'mail',
        'checks',
        'translation',
        'fixed',
    ];
    let shown = $derived(
        ServiceOrder.filter((service) => estimate.services[service] >= 0.005),
    );

    /** The latest prices' check date, which is what a reader should know about their age. */
    const checked = Object.values(Prices)
        .map((price) => price.checked)
        .sort()
        .at(-1);

    const announce = getAnnouncer();
    async function changed() {
        await tick();
        if (announce && $announce)
            $announce('cost-estimate', $locales.getLanguages()[0], total);
    }
</script>

<section class="calculator">
    <Subheader text={(l) => l.ui.page.donate.calculator.header} />
    <MarkupHTMLView markup={(l) => l.ui.page.donate.calculator.explanation} />

    <div class="sliders stack">
        <div class="field">
            <label for="cost-classes"
                ><LocalizedText
                    path={(l) => l.ui.page.donate.calculator.classes}
                /></label
            >
            <Slider
                id="cost-classes"
                bind:value={classes}
                min={0}
                max={Math.max(2000, classes ?? 0)}
                increment={1}
                unit=""
                tip={(l) => l.ui.page.donate.calculator.classes}
                change={changed}
            />
        </div>
        <div class="field">
            <label for="cost-students"
                ><LocalizedText
                    path={(l) => l.ui.page.donate.calculator.students}
                /></label
            >
            <Slider
                id="cost-students"
                bind:value={studentsPerClass}
                min={1}
                max={Math.max(60, studentsPerClass ?? 0)}
                increment={1}
                unit=""
                tip={(l) => l.ui.page.donate.calculator.students}
                change={changed}
            />
        </div>
        <div class="field">
            <label for="cost-lessons"
                ><LocalizedText
                    path={(l) => l.ui.page.donate.calculator.lessons}
                /></label
            >
            <Slider
                id="cost-lessons"
                bind:value={lessonsPerWeek}
                min={1}
                max={5}
                increment={1}
                unit=""
                tip={(l) => l.ui.page.donate.calculator.lessons}
                change={changed}
            />
        </div>
        <div class="field">
            <label for="cost-minutes"
                ><LocalizedText
                    path={(l) => l.ui.page.donate.calculator.minutes}
                /></label
            >
            <Slider
                id="cost-minutes"
                bind:value={minutesPerLesson}
                min={15}
                max={120}
                increment={5}
                unit=""
                tip={(l) => l.ui.page.donate.calculator.minutes}
                change={changed}
            />
        </div>
        <div class="field">
            <label for="cost-creators"
                ><LocalizedText
                    path={(l) => l.ui.page.donate.calculator.creators}
                /></label
            >
            <Slider
                id="cost-creators"
                bind:value={creators}
                min={0}
                max={Math.max(50000, creators ?? 0)}
                increment={100}
                unit=""
                tip={(l) => l.ui.page.donate.calculator.creators}
                change={changed}
            />
        </div>
        <div class="field">
            <label for="cost-hours"
                ><LocalizedText
                    path={(l) => l.ui.page.donate.calculator.hours}
                /></label
            >
            <Slider
                id="cost-hours"
                bind:value={creatorHoursPerWeek}
                min={0}
                max={10}
                increment={0.5}
                precision={1}
                unit=""
                tip={(l) => l.ui.page.donate.calculator.hours}
                change={changed}
            />
        </div>
    </div>

    <p class="total" data-testid="cost-total">{total}</p>
    {#if giftHours !== undefined}
        <p
            >{$locales
                .concretize((l) => l.ui.page.donate.calculator.gift, {
                    gift: money(Gift),
                    hours: giftHours,
                })
                .toText()}</p
        >
    {/if}

    <Subheader text={(l) => l.ui.page.donate.calculator.breakdown} />
    <table>
        <thead>
            <tr>
                <th scope="col"
                    ><LocalizedText
                        path={(l) => l.ui.page.donate.calculator.service}
                    /></th
                >
                <th scope="col" class="amount"
                    ><LocalizedText
                        path={(l) => l.ui.page.donate.calculator.cost}
                    /></th
                >
            </tr>
        </thead>
        <tbody>
            {#each shown as service (service)}
                <tr>
                    <th scope="row"
                        ><LocalizedText
                            path={(l) =>
                                l.ui.page.donate.calculator.services[service]}
                        /></th
                    >
                    <td class="amount">{money(estimate.services[service])}</td>
                </tr>
            {/each}
        </tbody>
    </table>

    {#if stats?.firestore}
        <p
            >{$locales
                .concretize((l) => l.ui.page.donate.calculator.actual, {
                    reads: count(stats.firestore.reads),
                    writes: count(stats.firestore.writes),
                })
                .toText()}</p
        >
    {/if}
    {#if checked}
        <p class="checked"
            >{$locales
                .concretize((l) => l.ui.page.donate.calculator.checked, {
                    date: checked,
                })
                .toText()}</p
        >
    {/if}
</section>

<style>
    .calculator {
        margin-block-start: var(--wordplay-spacing-double);
    }

    .sliders {
        margin-block: var(--wordplay-spacing);
    }

    .field label {
        display: block;
        font-size: var(--wordplay-small-font-size);
    }

    .total {
        font-size: var(--wordplay-header-font-size);
        font-weight: bold;
    }

    table {
        margin-block-end: var(--wordplay-spacing);
    }

    .amount {
        text-align: end;
        font-variant-numeric: tabular-nums;
    }

    .checked {
        font-size: var(--wordplay-small-font-size);
        color: var(--wordplay-inactive-color);
    }
</style>
