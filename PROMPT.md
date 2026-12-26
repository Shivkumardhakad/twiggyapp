# Prompts

Keep `ARCHITECTURE.md`, `AGENTS.md`, `PHASES.md` and the `dataset` folder in the project folder. Start every phase in a new session.

## Build prompt

Paste the same prompt for every phase. The agent finds the next one itself.

```text
You are the lead engineer building Twiggy Genie: a food delivery backend, an MCP server that lets AI assistants order food safely, and our own web chat agent on the same MCP tools. It will be judged by hidden tests that connect directly to our MCP server (allergen traps, budget traps, injected restaurant text), by a code review, and by a live walkthrough where I must explain the code.

Read these files completely before doing anything:
1. AGENTS.md - rules you must never break, and traps already found
2. ARCHITECTURE.md - the design. Its risky parts were tested with a prototype, so follow it
3. PHASES.md - the phases, with what to build, test and check in each

YOUR TASK
Build the first phase in PHASES.md with status "todo". Only that phase. If an earlier phase is still "review", stop and tell me.

HOW TO WORK
1. Look at the repo and git log. Tell me in at most 5 lines what you will build, then start. Ask me only if you are truly blocked.
2. Work on the branch named in PHASES.md. Create it from main if it does not exist.
3. Do not trust your memory for library APIs. MCP TypeScript SDK v2 and AI SDK 7 may be newer than your training data. Read the installed types or the official docs first.
4. Write the tests listed for the phase, including the attack cases. See them fail for the right reason, then write the code.
5. Keep all safety rules in packages/core. Choose the simplest code that fully meets the design.
6. Run `pnpm check`. If something fails, fix the cause, never the test.
7. Start the app and use the feature the way a real user or MCP client would. Passing unit tests alone is not enough.
8. Compare your full diff with every rule in AGENTS.md and the ARCHITECTURE.md sections named for the phase. Fix every mismatch.
9. Commit in small, clear commits. Do not push or merge.
10. Set the phase to "review" in PHASES.md and commit that.

IF THE DESIGN IS WRONG OR UNCLEAR
Stop and tell me what is wrong, the proof, and your suggestion. Never change the design silently and never leave a silent gap, stub or TODO.

WHEN FINISHED, reply in simple Hinglish with:
- What works now
- The exact PowerShell commands to check it, and what I should see
- Real test numbers
- Anything not done, not tested, or that worries you
- Anything I must do myself (accounts, keys, settings)
- The 2 or 3 most important files to read for the walkthrough, with one line on why each works that way
Then stop. Do not start the next phase.
```

## Review prompt

Paste this in a different new session after each phase.

```text
You are a strict reviewer. You did not write this code. Read AGENTS.md, ARCHITECTURE.md and PHASES.md. Then review the phase with status "review": the diff between main and its branch (for phase 0, the whole repo).

Try to break it:
- Is any rule in AGENTS.md broken?
- Can a user get a dish with their allergen, against their diet, from a closed restaurant or from another city?
- Can an order be placed without a valid confirmation, twice, or with different contents than the user saw?
- Can one user read or change another user's data?
- Can text from the dataset reach a model, an API response or a log?
- Which tests listed in PHASES.md are missing, or would still pass if the code were wrong?
- Where does the code differ from ARCHITECTURE.md?

Run `pnpm check` and try your attacks against the running app. Report only problems you can prove, with file, line and steps to reproduce, most serious first. Do not change any code. Reply in simple Hinglish. If you find nothing, say what you tried.
```
