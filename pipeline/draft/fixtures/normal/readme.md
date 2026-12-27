# Meeting Buddy

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/acme/meeting-buddy/blob/main/LICENSE)

Meeting Buddy is a Claude skill that turns raw meeting transcripts into clean meeting notes with action items.

<p align="center"><img src="docs/demo.png" alt="demo" width="480"></p>

## What it does

- Summarizes long meeting transcripts into a one-page summary.
- Drafts a follow-up email to attendees.
- Works with a free Claude account. No API key needed.

## Install

1. Download `meeting-buddy.zip` from the [releases page](https://github.com/acme/meeting-buddy/releases).
2. Open https://claude.ai and go to **Settings > Capabilities**.
3. Click **Upload skill** and choose the zip file.

You should see "meeting-buddy" in the skills list.

For developers, you can also install from the terminal:

```sh
npx meeting-buddy install
```

## Uninstall

Open **Settings > Capabilities**, find "meeting-buddy" and click **Remove**.

## Troubleshooting

- If the upload fails, check that the file is smaller than 30 MB.
- The skill only works in English and Korean for now.

## License

MIT. See LICENSE.
