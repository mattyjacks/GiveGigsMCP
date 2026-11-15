---
name: givegigs-cryptartist
description: CryptArtist browser creator tools, availability, privacy and lawful-use boundaries.
---

# CryptArtist

Hub: https://givegigs.com/tools/cryptartist. Browse without an API key.

Routes under `/tools/cryptartist/`:
- `media`: local timeline preview, color/audio controls, storyboard and podcast templates. No hosted AI or voice generation.
- `code`: local file drafts, search and pattern audit. Never executes code; checks are heuristic, not security certification.
- `record`: permission-based screen capture and local download. Cloud uploads are disabled pending private storage and enforced upload limits. Never logs keystrokes.
- `agent`: local task simulation and pasted-text summaries. Integration cards are setup guides; no OAuth, credential collection or public-page fetching.
- `game`: three original Godot 4 scaffolds and a local mechanics brief. Run and review scripts on your own machine. Use original or licensed assets.
- `terminal`: browser-local demo plus a GiveGigs REST endpoint at `POST /api/tools/cryptartist/terminal`. Agent commands are limited to `help`, `echo <text>`, `date`, and `workspace status`; no shell or filesystem access. Send the GiveGigs API key in a header, never a URL.
- `compute`: local demo balances, approvals and leaderboard. Does not grant real credits or AI quota, submit work or share telemetry.
- `export`: configuration/brand downloads and local build checklists. No binary compilation/signing or key exports.
- `image`: local layers and editing with explicit consent for optional server enhancement.
- `luck`: deterministic seeds, no gambling or winnings claims.
- `settings`: browser preferences and local data controls; provider vault unavailable. Account settings: `/user/account`.
- In Commander, you can ask for contextual help from these pages. User-selected code or text is sent only when you press “Review in Valley CMDR”; page settings/measurements may be shared as a text summary. Device files and media bytes remain local unless you separately select a supported upload.

No P2P execution, mining, paywall bypass, unlicensed asset copying, covert recording, tax advice or real-money gambling. Capture other people only with permission. Review asset licenses before publishing. Exported configurations are not executable installers or a guarantee of legal clearance.

Cloud workspace schema is a documentation proposal only. No workspace import/sync API or vault is deployed by this page set. `GET /api/tools/cryptartist/keys-status` currently returns false presence flags; saving keys returns 501. Cloud recording upload returns 503; download locally instead. `DELETE /api/tools/cryptartist/record/upload-url` can remove only a path under the caller's own recording folder and requires confirmation in Commander. Do not claim a server operation succeeded without a real response.

The local media, code, game, image-layer, luck, compute-demo, and export workflows are not remotely callable. GiveGigs' other local 4weird tools (audio, paint, slices, work prep, counter, SEO and writing) also have no agent REST API. Use `/api/ai/tools` to discover supported server endpoints.

Server tools use Authorization: Bearer givegigs-... or X-API-Key; never URL keys. GET requires read scope, mutations write scope. Cookie mutations require CSRF checks. Provider secrets must never enter localStorage or exports.

[Light skill](https://givegigs.com/skill.md) · [Complete reference](https://givegigs.com/skill-heavy.md)
