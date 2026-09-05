# Claude Watermark for Claude Code, Codex and Cursor

Clean and rewrite an AI-assisted draft without moving it out of your editor.

**[Try the free browser checker](https://claudewatermark.xyz/?utm_source=github&utm_medium=readme&utm_campaign=agent_skill_sep2026)** · **[Creator workflow](https://claudewatermark.xyz/for-creators?utm_source=github&utm_medium=readme&utm_campaign=pdf_ebook_sep2026)** · **[Installation guide](https://claudewatermark.xyz/install)**

## Install once

Requires Node.js 20 or later.

```bash
npx skills add OfirYC/claude-watermark --skill claude-watermark --agent codex claude-code cursor -g -y
```

The Skill bundles its CLI. You do not need a separate npm package, an API key or MCP configuration.

Then ask your agent:

> Use claude-watermark to rewrite the introduction in draft.md. Preserve the citations and show me the result before replacing the file.

The first use opens browser sign-in. Your agent then uses the same account and rewrite credits as the website. It takes the text from your file or conversation, so you do not have to paste it again.

## What you get

- Cleanup of detectable copy-paste artifacts, including Claude HTML classes and invisible Unicode.
- A hosted rewrite pass that changes sentence structure and wording, followed by a meaning-and-citation repair pass.
- A clear credit shortfall and top-up link when a draft exceeds your available balance.
- The rewritten text returned directly to your agent for review.

Browser checking and basic cleanup are free, unlimited and need no account. Hosted rewrites use credits. A **$3 document pass covers 5,000 words**, with larger one-time packs and monthly plans available. Credits never expire. [See current pricing](https://claudewatermark.xyz/pricing?mode=topup&utm_source=github&utm_medium=readme&utm_campaign=agent_skill_sep2026).

## Privacy and watermark status

Browser checking runs locally. The Skill sends the selected text to the hosted rewrite service and its model provider; the service does not retain the text.

Anthropic’s statistical watermark is carried in word choice. A rewrite changes that wording, but this Skill does not have access to Anthropic’s private-preview detector and cannot certify watermark removal. It does not remove C2PA credentials from PDF or image files.

For a free, offline artifact scanner, see our separate [open-source detector](https://github.com/OfirYC/claude-watermark-checker).

Independent product, not affiliated with Anthropic, OpenAI or Cursor.
