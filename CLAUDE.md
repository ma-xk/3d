# Scanmender

**This repo is public.** Nothing private goes in it: no plans, account details, or notes about people. Max's own notes are in `~/code/life/scanmender.md`, on machines that have it. Read that first, and save status there.

Read `README.md` for how both versions work.

- Scanmender, the browser version, is in `browser/` on the `browser` branch. Work there. `main` has only the older Python app.
- `browser/deploy` publishes to scanmender.com. Pushing to GitHub doesn't, but it does make the code public. Do either only when Max wants it.
- Scans never leave the person's device. Don't add anything that sends them.
- Before publishing, run `node --test browser/tests/*.test.mjs`. After an engine change, also run the real-scan check in the README.
- Never commit other people's scans.
- Plain-word commits in Max's name, no AI credit.
