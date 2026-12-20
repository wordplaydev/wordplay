# Accessibility

Wordplay is for everyone, whatever their language or ability. This page says how to tell us when something gets in your way, which settings might help, what we test, and what we know doesn't work well yet.

## Report a barrier

If something in Wordplay is hard or impossible for you to use, please tell us. Any of these works:

- **Email** [hi@wordplay.dev](mailto:hi@wordplay.dev). You don't need an account of any kind.
- **GitHub**: fill out the [accessibility barrier form](https://github.com/wordplaydev/wordplay/issues/new?template=accessibility.yml). You need a GitHub account, and anyone can read what you write.
- **In Wordplay**: sign in and open the feedback form at the bottom of the page. Other people who use Wordplay can read what you write.

Tell us what you were trying to do and what got in the way. If you can, these help too, but none of them are required:

- The page or project you were on
- Your browser and device
- Any assistive technology you use, such as a screen reader, magnifier, or switch

You don't need to tell us about a disability, or send a screenshot or recording.

## What happens next

A person reads every report. We track barriers as [issues labeled `accessibility`](https://github.com/wordplaydev/wordplay/issues?q=is%3Aissue%20state%3Aopen%20label%3Aaccessibility), and if we know a way around the problem, we'll share it with you.

We are a small community of volunteers at a university, so we can't promise when a fix will be ready.

## Our goal

Our goal is to meet the [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/) at Level AA. This is a goal, not a claim that we meet every guideline. Automated tests can only find some kinds of problems, and nobody has done a full evaluation of Wordplay.

## Settings that may help

These are in Wordplay's settings, grouped by tab:

- **Appearance**
    - _animation speed_ slows motion down or turns it off. It follows your device's setting unless you change it.
    - _theme_ chooses light or dark. It also follows your device unless you change it.
    - _project colors_ can darken bright projects when you use the dark theme.
- **Code**
    - _editor_ switches between writing code as text and as blocks.
    - _tab key_ chooses whether Tab moves to the next control, which is the default, or types a tab.
- **Sound + Music**
    - _screen reader detail_ chooses how much the code editor says.
    - _read tutorial aloud_ and _reading speed_ are for hearing the tutorial without a screen reader.
    - _caption size_ changes the size of captions for spoken output.
    - _evaluation cues_, _collision cues_, and _animation cues_ play short sounds when things happen on stage.

While you're in a project, the **Shortcuts** list shows its keyboard shortcuts, and lets you change many of them.

## What we test

On every pull request that changes more than documents, in Chromium (the engine behind Chrome and Edge):

- The [axe](https://github.com/dequelabs/axe-core) scanner checks our pages against its WCAG 2.2 Level A and AA rules, in light and dark. Any problem it finds fails the test.
- Other tests check using Wordplay with only a keyboard, the structure and announcements a screen reader depends on, and whether pages fit a narrow screen without scrolling sideways.

The same tests run every night in WebKit, the engine behind Safari.

What we don't do yet:

- **We don't regularly test with real screen readers**, such as VoiceOver, NVDA, JAWS, or TalkBack. Our tests check what we send to a screen reader, not what it's like to use one.
- We don't run tests in Firefox.

## Known limitations

**Projects that people make may not be accessible.** Creators choose their own colors, motion, and input, and we don't check their projects for barriers. However, the Wordplay language and API does impose many accessibility requirements on projects, such as mandatory descriptions of layouts and custom character drawings, screen readable renderings of output, multiple modalities of inputs and outputs.

See [all open accessibility issues](https://github.com/wordplaydev/wordplay/issues?q=is%3Aissue%20state%3Aopen%20label%3Aaccessibility), including ideas for new features.

## If you're contributing

- The [verification guide](https://github.com/wordplaydev/wordplay/wiki/verify#accessibility-tests) explains our accessibility tests and how to run them.
- The [pull request template](.github/pull_request_template.md) lists the screen reader, keyboard, and color checks to do by hand, and asks you to say what you checked.
- [CLAUDE.md](CLAUDE.md#accessibility) has the detailed rules, for people and for coding agents.
- Trying Wordplay with a screen reader and telling us how it went is some of the most useful help you can give. We have a [VoiceOver script](tests/manual/voiceover-announcements.md) you can follow.

## About this page

[Amy J. Ko](https://amyjko.phd/) maintains this page. If something here is wrong or missing, please tell us in any of the ways above.

Last reviewed: December 19, 2026.
