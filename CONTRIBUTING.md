Welcome! You must be here to make programming accessible to everyone in the world, regardless of language or ability. We're excited to have your help!

Learn how to contribute on our [project wiki](https://github.com/wordplaydev/wordplay/wiki).

## Accessibility

[ACCESSIBILITY.md](ACCESSIBILITY.md) says what we aim for, what we test, and where to find the barriers we know about. If your change makes something on that page untrue, update the page too.

## Localization

Run `npm run l10n` in a terminal to see what each locale needs and choose what to do about it. [LOCALIZATION.md](LOCALIZATION.md) documents every command, flag and check, and what the pre-commit hook does when you commit locale files.

## Formatting

All code is formatted with [Prettier](https://prettier.io/) ([.prettierrc.json](.prettierrc.json)), and CI rejects PRs that aren't. You shouldn't normally have to think about this: `npm install` sets up a pre-commit hook that auto-formats the files you commit, and the recommended VS Code settings format on save. If CI's formatting check does fail, run `npm run format` and commit the result.
