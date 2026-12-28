<script lang="ts">
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import { getAnnouncer } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import Dialog from '#components/widgets/Dialog.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import ProgressBar from '#components/widgets/ProgressBar.svelte';
    import { locales } from '#db/Database.ts';
    import { releaseMicroBit } from '#input/MicroBit/MicroBitSource.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';

    interface Props {
        show: boolean;
        /** Connect to the board just set up; called from the dialog's own click. */
        onconnect: (name: string) => void;
    }

    let { show = $bindable(), onconnect }: Props = $props();

    // Loaded as the dialog opens, so the USB picker opens while the click that
    // asks for it still counts as one.
    const setup = import('#input/MicroBit/usbSetup.ts');

    type Step =
        | { kind: 'ready' }
        | { kind: 'installing'; percent: number | undefined }
        | { kind: 'installed'; name: string }
        | { kind: 'failed'; why: LocaleTextAccessor };
    let step: Step = $state({ kind: 'ready' });

    const announce = getAnnouncer();
    function say(message: string) {
        if (announce && $announce)
            $announce('microbit', $locales.getLanguages()[0], message);
    }

    async function choose() {
        const { setUpMicroBit } = await setup;
        const result = await setUpMicroBit((fraction) => {
            step = {
                kind: 'installing',
                percent:
                    fraction === undefined
                        ? undefined
                        : Math.round(fraction * 100),
            };
        });
        switch (result.kind) {
            case 'installed':
                // A board connected before setup may be another one, and the
                // picker would answer from its open connection.
                await releaseMicroBit();
                step = { kind: 'installed', name: result.name };
                say(
                    $locales
                        .concretize(
                            (l) => l.ui.output.microbit.setup.installed,
                            { name: result.name },
                        )
                        .toText(),
                );
                break;
            case 'cancelled':
                step = { kind: 'ready' };
                break;
            case 'unsupported':
                step = {
                    kind: 'failed',
                    why: (l) => l.ui.output.microbit.setup.unsupported,
                };
                say($locales.getPrimaryPlainText(step.why));
                break;
            case 'failed':
                step = {
                    kind: 'failed',
                    why: (l) => l.ui.output.microbit.setup.failed,
                };
                say($locales.getPrimaryPlainText(step.why));
                break;
        }
    }

    // Leaves the last step in place, since a closing dialog still draws it
    // while the picker is open, and the first step read as setup restarting.
    function connect(name: string) {
        show = false;
        onconnect(name);
    }
</script>

<Dialog
    bind:show
    header={(l) => l.ui.output.microbit.setup.header}
    explanation={(l) => l.ui.output.microbit.setup.explanation}
    closeable={step.kind !== 'installing'}
>
    <div class="stack" data-testid="microbit-setup">
        {#if step.kind === 'installing'}
            <p
                ><LocalizedText
                    path={(l) => l.ui.output.microbit.setup.installing}
                /></p
            >
            <ProgressBar
                percent={step.percent}
                label={(l) => l.ui.output.microbit.setup.installing}
            />
        {:else if step.kind === 'installed'}
            <MarkupHTMLView
                markup={[
                    (l) => l.ui.output.microbit.setup.installed,
                    { name: step.name },
                ]}
            />
            <div class="control-row">
                <Button
                    tip={(l) => l.ui.output.microbit.retry.tip}
                    action={() => {
                        if (step.kind === 'installed') connect(step.name);
                    }}
                    background
                    testid="microbit-setup-connect"
                >
                    <LocalizedText
                        path={(l) => l.ui.output.microbit.retry.label}
                    />
                </Button>
            </div>
        {:else}
            {#if step.kind === 'failed'}
                <p><LocalizedText path={step.why} /></p>
            {/if}
            <div class="control-row">
                <Button
                    tip={(l) => l.ui.output.microbit.setup.choose.tip}
                    action={choose}
                    background
                    testid="microbit-setup-choose"
                >
                    <LocalizedText
                        path={(l) => l.ui.output.microbit.setup.choose.label}
                    />
                </Button>
            </div>
        {/if}
    </div>
</Dialog>
