# Load test

Drives classes of real browsers running the real app against test.wordplay.dev, then reads what the test project did from Cloud Monitoring. It answers what the launch-scale work was for: whether cost per class stays flat as classes are added, whether a teacher's view keeps up on a slow device, and whether a class can sign in at once.

Real browsers, not a script imitating them, because what a class costs depends entirely on what the app's save, listener and chat code do.

## Running it

From GitHub: the **Load test** workflow, started by hand. Each class is two jobs of about 15 students, since a class of 31 browsers needs about 19 GB and a runner has 16. A free plan runs 20 jobs at once, so at most 10 classes run together there.

From a machine with the test project's key (`wordplay-dev-service-key.json`) and the debug token in `WORDPLAY_LOAD_DEBUG_TOKEN`:

```bash
npx tsx tests/load/setupRun.ts <runId> <classes> [students] [largest]
npx tsx tests/load/driveClass.ts <runId> <class> [part] [parts] [minutes]
npx tsx tests/load/usage.ts <start ISO> <end ISO>
npx tsx tests/load/cleanup.ts <runId>
```

## Re-measuring the cost calculator's rates

The donate page's calculator ([src/costs/](../../src/costs/)) prices activity with rates measured here, so re-measure them after any change to listeners, saves, presence or chat. Run several classes for 30 minutes, then read two windows:

1. **The steady part**, from a few minutes after the classes start until they stop, with `--student-hours` set to classes × students × hours. That gives the per-student-hour rates.
2. **The whole run**, without it. What the whole run used beyond the steady part, divided by classes × students, is the per-student-lesson rate (signing in and opening the gallery).

Update each rate's `value`, `source` and `date` in [rates.ts](../../src/costs/rates.ts), and the two runs `costModel.test.ts` holds them against.

## What it relies on

- **An App Check debug token** registered for the test project's web app (`WORDPLAY_LOAD_DEBUG_TOKEN`), which every page presents, since reCAPTCHA scores a headless browser as a bot. Only the callables enforce App Check on the test project.
- **Passwords derived from that token and the username**, so the jobs of a run can sign in without passwords passing between them.
- **Monitoring Viewer** for the test project's admin service account, which `usage.ts` needs.
- **Every account named `load<runId>…`** and listed in `loadruns/<runId>`, which is how `cleanup.ts` finds what to remove. Nothing here ever runs against production: the key is refused unless it is the test project's.

## Looking closer at the teacher's page

`driveClass.ts` takes four switches in the environment, used to find what slowed a teacher's page:

- `WORDPLAY_LOAD_TEACHER_SITE` sends the teacher's browser elsewhere, such as a local `vite preview` of a build with source maps or without minifying, while students stay on the test site.
- `WORDPLAY_LOAD_PROFILE=1` writes a CPU profile of the teacher's page to `results/`.
- `WORDPLAY_LOAD_HEAP=1` writes heap snapshots of it 90 seconds in and at the end, to compare what a long session keeps.
- `WORDPLAY_LOAD_QUIET=1` has students sign in and make a project but not type: the comparison for the teacher.

The teacher goes back to the gallery rather than reloading it, so one document lasts the whole session and both the long-task log and a profile cover all of it.

## On rented machines

A class of 31 browsers needs about 18 cores by the end of 30 minutes, more than a laptop or a GitHub runner can give several classes. `vm/machines.sh` starts spot machines on the test project with your own `gcloud` sign-in, each running some classes; `vm/startup.sh` is what each machine runs. Each class writes its report to `loadruns/<runId>/reports`, so a machine can be deleted as soon as it says `done`, and every machine deletes itself after two hours regardless.

```bash
npx tsx tests/load/setupRun.ts <runId> <classes>
tests/load/vm/machines.sh start <runId> <name> <zone> n2-standard-48 "0 1 2" 30
tests/load/vm/machines.sh watch <name> <zone>
tests/load/vm/machines.sh delete <name> <zone>
```

Three classes to a 48-core machine is the most that ran without browsers starving. The machines carry the test project's key in their metadata, which is why they are deleted after the run.
