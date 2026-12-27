<!-- Give a student who forgot their password a new one. Before this, the only
     way was a superuser running a script with the production key. -->
<script lang="ts">
    import Notice from '#components/app/Notice.svelte';
    import Spinning from '#components/app/Spinning.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import { getAnnouncer } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import Options from '#components/widgets/Options.svelte';
    import TextField from '#components/widgets/TextField.svelte';
    import { locales } from '#db/Database.ts';
    import { resetStudentPassword } from '#db/teachers/resetStudentPassword.ts';
    import type { Class } from '#db/teachers/TeacherDatabase.svelte.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';
    import isValidPassword from '../../../login/IsValidPassword';

    let { classy }: { classy: Class } = $props();

    let student: string | undefined = $state(undefined);
    let password = $state('');
    let loading = $state(false);
    let error: LocaleTextAccessor | undefined = $state(undefined);
    /** The password just set, shown once so the teacher can write it down. */
    let changed: { username: string; password: string } | undefined =
        $state(undefined);

    const announce = getAnnouncer();

    /** Everyone on the roster who is still in the class. Which of them this
     *  teacher may change is the server's to say: a handle is private. */
    const students = $derived(
        classy.info
            .filter((info) => classy.learners.includes(info.uid))
            .map((info) => ({ value: info.uid, label: info.username })),
    );

    const complete = $derived(
        student !== undefined &&
            students.some((option) => option.value === student) &&
            isValidPassword(password),
    );

    async function change() {
        const uid = student;
        if (!complete || uid === undefined) return;
        const username =
            students.find((option) => option.value === uid)?.label ?? '';
        loading = true;
        error = undefined;
        changed = undefined;
        const result = await resetStudentPassword(classy.id, uid, password);
        loading = false;
        if (result.error === undefined) {
            changed = { username, password };
            password = '';
            if (announce && $announce)
                $announce(
                    'class-student',
                    $locales.getLanguages()[0],
                    $locales
                        .concretize((l) => l.ui.page.class.prompt.changed, {
                            username,
                        })
                        .toText(),
                );
            return;
        }
        const said: LocaleTextAccessor =
            result.error === 'not-yours'
                ? (l) => l.ui.page.class.error.notyours
                : result.error === 'daily'
                  ? (l) => l.ui.page.login.error.dailyLimit
                  : result.error === 'unverified'
                    ? (l) => l.ui.page.login.error.unverified
                    : result.error === 'invalid'
                      ? (l) => l.ui.page.login.error.invalidPassword
                      : (l) => l.ui.page.class.error.password;
        error = said;
        if (announce && $announce)
            $announce(
                'ignored',
                $locales.getLanguages()[0],
                $locales.getPrimaryPlainText(said),
            );
    }
</script>

<MarkupHTMLView markup={(l) => l.ui.page.class.prompt.password} />

<form class="control-row" onsubmit={(event) => event.preventDefault()}>
    <Options
        id="reset-password-student"
        value={student}
        label={(l) => l.ui.page.class.field.student}
        options={students}
        change={(value) => (student = value)}
        editable={!loading}
    />
    <TextField
        id="reset-password-password"
        description={(l) => l.ui.page.login.field.password.description}
        placeholder={(l) => l.ui.page.login.field.password.placeholder}
        bind:text={password}
        editable={!loading}
        validator={(pass) =>
            pass === ''
                ? true
                : !isValidPassword(pass)
                  ? (l) => l.ui.page.login.error.invalidPassword
                  : true}
    />
    {#if loading}
        <Spinning></Spinning>
    {:else}
        <Button
            background
            submit
            tip={(l) => l.ui.page.class.field.password.tip}
            label={(l) => l.ui.page.class.field.password.label}
            active={complete}
            action={change}
            testid="reset-password-button"
        />
    {/if}
</form>

{#if error}
    <Notice text={error} />
{/if}

{#if changed}
    <div data-testid="reset-password-changed">
        <MarkupHTMLView
            markup={[
                (l) => l.ui.page.class.prompt.changed,
                { username: changed.username },
            ]}
        />
        <dl>
            <dt
                ><LocalizedText
                    path={(l) => l.ui.page.login.field.username.placeholder}
                /></dt
            >
            <dd>{changed.username}</dd>
            <dt
                ><LocalizedText
                    path={(l) => l.ui.page.login.field.password.placeholder}
                /></dt
            >
            <dd>{changed.password}</dd>
        </dl>
    </div>
{/if}

<style>
    dl {
        display: grid;
        grid-template-columns: auto 1fr;
        column-gap: var(--wordplay-spacing-double);
        row-gap: var(--wordplay-spacing-half);
    }

    dd {
        margin: 0;
        font-family: var(--wordplay-code-font);
    }
</style>
