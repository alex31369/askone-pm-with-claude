# ChatGPT plugin cases through Codex

The listing's review test cases (`cases.json`, the same 5 positive and 3 negative prompts as the review cases in `chatgpt-plugin/plugin.json`, pinned by `tests/unit/docs-chatgpt.test.ts`) run through Codex with AskOne's plugin endpoint attached as an MCP server. The runner checks which AskOne tool each prompt triggered and writes a report to `results/` (gitignored).

**What it proves.** Codex reads the same tool names, descriptions, input schemas and annotations ChatGPT does, so a routing miss here is a metadata problem worth fixing before a reviewer meets it. It is not ChatGPT: a different model with a coding agent's habits. A pass is evidence about the metadata, not a promise about ChatGPT, and the review recording must still come from ChatGPT itself.

**Why a local server.** Production answers a tool call only from ChatGPT's published egress ranges and expects `openai/subject`. The harness runs the same code locally in the test-only mode `CHATGPT_PLUGIN_ANY_CALLER=1`, where a call without a subject gets the fixed identity `chatgpt:test/any-caller`. Rooms are created in whatever database `.env` names: development, never production.

## Run

```sh
npx next build
CHATGPT_PLUGIN_ENABLED=1 CHATGPT_PLUGIN_ANY_CALLER=1 npx next start -p 3000
# in another shell
node evals/chatgpt-plugin/run.mjs                 # all eight
node evals/chatgpt-plugin/run.mjs --only P3,P5    # P5 needs P3 in the same run
node evals/chatgpt-plugin/run.mjs --model <model> # otherwise Codex's configured default
```

Exit code 0 means every case routed as expected. `CHATGPT_PLUGIN_ANY_CALLER` must never be set on production: with it, anyone can claim any user's rooms.
