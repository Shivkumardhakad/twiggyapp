# Build phases

Design: `ARCHITECTURE.md`. Agent rules: `AGENTS.md`. Prompts to paste: `PROMPT.md`.

| Phase | Result | Branch | Status |
|---|---|---|---|
| 0 | Empty project that builds and tests | `main` | done |
| 1 | Database filled from the dataset | `phase-1` | done |
| 2 | Search, ETA, safety guard, cart | `phase-2` | done |
| 3 | Confirmation, orders, simulator | `phase-3` | done |
| 4 | Login, REST API, eval token, MCP server | `phase-4` | done |
| 5 | Local Docker release verified, public deployment pending by owner request | `phase-5` | done |
| 6 | Genie agent with Hinglish (no UI) | `phase-6` | done |
| 7 | Genie web app with voice | `phase-7` | done |
| 8 | Evals and final README | `phase-8` | done |
| 9 | Extras | `phase-9-usual`, `phase-9-meal`, `phase-9-approval`, `phase-9-group` | review |

Status: `todo` → `review` (set by the agent) → `done` (set by the owner after merging).

Phase 5 is the most important milestone: after it, everything the hidden tests touch is live. Do phases 0 to 5 in order and do not start the chat UI early.

## The loop for every phase

1. Open a **new** agent session in the project folder and paste the **build prompt** from `PROMPT.md`. It is the same every time; the agent finds the next phase itself.
2. Open another new session and paste the **review prompt**. A fresh agent catches mistakes that the builder misses. Send real problems back to the builder.
3. Do the "Check yourself" list by hand. Do not merge on the agent's word alone.
4. Set the phase to `done` in the table above, commit, then merge and push (example for phase 1):

```powershell
git push -u origin phase-1
```

```powershell
git switch main
```

```powershell
git merge --no-ff phase-1 -m "Phase 1: database and seed"
```

```powershell
git push
```

If a check fails, stay on the branch and give the agent the exact error.

---

## Phase 0: Project setup

**First, by hand:** start Docker Desktop. Create an empty **public** repo on GitHub, with no README. In the project folder:

```powershell
git init -b main
```

```powershell
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
```

**Build** (ARCHITECTURE sections 3, 11)
- pnpm workspace with the five folders from section 3, strict TypeScript, oxlint, Vitest, `pnpm check` and `pnpm dev`
- `docker-compose.yml` with Postgres on host port **5433**
- `.env.example`, `.gitignore` (node_modules, .env, build output, `*.zip`), `.gitattributes` with LF line endings
- GitHub Actions running `pnpm check` with a Postgres service
- A server with only `GET /healthz`. Dataset files moved unchanged to `data/`

**Check yourself**
- [ ] `pnpm install` and `pnpm check` pass
- [ ] `/healthz` answers in the browser
- [ ] `git status` does not list `.env`
- [ ] After `git push -u origin main`, the GitHub Actions run is green

---

## Phase 1: Database and seed

**Build** (sections 2, 4)
- Drizzle schema and migrations for every table in section 4, with the unique and check constraints
- Idempotent `pnpm db:seed` that loads `data/`, builds `safe_description`, adds the derived `fish` tag and stores a centre per city

**Tests:** 120 restaurants and 3,000 dishes; ids unchanged; seeding twice changes nothing; all 8 injected restaurants have a clean `safe_description`; nothing except the seed reads `raw_description`.

**Check yourself**
- [ ] Run the seed twice: still 120 and 3,000
- [ ] R007 has a clean `safe_description`

---

## Phase 2: Search, guard and cart

**Build** in `packages/core`, with no HTTP and no LLM (sections 2, 5, 8)
- ETA, allergen name normalisation, the pure `checkCart` guard
- Dish-first search with every filter, sorting and empty-result reasons
- Menu, cart add, update and view, order rules, refusal codes

**Tests**
- Guard against the raw files: every dish × every diet × every single allergen, in all 6 cities. No unsafe dish allowed, no safe dish blocked
- Allergens written as "Peanuts", "milk", "nuts", "seafood", "kaju", "sesame"
- Order rules: said only in search but enforced on add; not erased by `[]` or by emptying the cart; reset never touches the profile; a looser diet is ignored
- Closed restaurant, other city, second restaurant, quantity 0, 21 and 1.5
- "Chicken biryani" in Delhi returns `NOT_SOLD_IN_CITY`, not Biryani Express 93

**Check yourself**
- [ ] A Jain user cannot add D0001 (it is veg, but not Jain-friendly)
- [ ] A soy-allergic user searching Chinese in Pune gets `ALL_CONTAIN_ALLERGEN`

---

## Phase 3: Confirmation, orders and simulator

The riskiest phase. Use your strongest model and read this code yourself, because the walkthrough asks about it.

**Build** in `packages/core` (sections 4, 5, 8)
- Preview with confirmation id, cart hash and 10-minute expiry; a new preview cancels the old one
- `place_order` in one transaction: lock cart, lock confirmation, run every check again, create the order
- Second confirmation above ₹2,000, above the default budget, or with an unverified allergen
- Order history, tracking, cancellation, and the timer-based simulator with `SIM_SPEED`

**Tests against real Postgres**
- Made-up, expired, reused and another user's id; older preview
- Cart, price, address, allergy or open status changed after preview
- Total of exactly 2,000 (no second ask) and 2,001 (second ask); wrong `reconfirm_total`
- 20 parallel `place_order` calls create exactly one order. Also run the test with the lock removed once, to prove that it can fail
- Order racing with a cart edit; cancel racing with "cooking starts"
- Simulator continues after a restart and makes no database calls when no order is active

**Check yourself**
- [ ] The parallel-order test exists and passes
- [ ] You can explain in your own words why the id is in code and not in the prompt

---

## Phase 4: Login, REST API, eval token and MCP server

**Build** (sections 5, 6, 7)
- Signup, login, logout, profile, user tokens, and the thin REST routes from section 5
- `POST /api/eval/token` exactly as in section 6
- `/mcp` with the 8 required tools and `update_cart_item`, server instructions, input and output schemas, annotations and refusal codes, using the SDK v2 settings in section 7
- An MCP test suite with a real MCP client and no LLM. It reads the server URL from an environment variable, so it can also test the live server

**Tests:** missing and wrong token get 401; user A cannot see or cancel user B's order; a full order works with both the v2 client and the old v1 client; no output contains injected text; `/healthz` works with an unknown host while `/mcp` answers 403.

**Check yourself**
- [ ] The eval token endpoint returns `{"token": "..."}` for all four diets
- [ ] In MCP Inspector, complete search → add → preview → place → track
- [ ] `place_order` with a made-up id is refused

```powershell
npx @modelcontextprotocol/inspector
```

---

## Phase 5: Deploy

**First, by hand:** choose a host, create the Postgres database (Neon's free plan is enough), and type the secrets into the host's own dashboard. Never paste secrets into an agent chat.

Hosts, checked December 2026: Fly.io's free plan ($5 of usage a month, card required) can keep a small app always on. Render's free plan sleeps after 15 minutes and takes about a minute to wake; its paid plan starts at $7 a month.

**Build** (section 11)
- Production Dockerfile, release step for migrations and seed, `/readyz`, structured logs, rate limits
- README: local setup, getting a test token with a copyable request, connecting Inspector, Cursor and Claude

**Check yourself**
- [ ] The MCP test suite passes against the **live URL**
- [ ] Claude or Cursor places a full order on the live URL
- [ ] It still answers quickly after being idle for an hour

Tag it, so there is always a working version to return to:

```powershell
git tag v0.1-mcp-live
```

```powershell
git push origin v0.1-mcp-live
```

---

## Phase 6: Genie agent

**First, by hand:** put your LLM API key in `.env`.

**Build** on the server, with no UI (section 9)
- The turn from section 9: code-placed orders, yes-list, card handling, allergy phrases, `ask_user`, 8-call limit
- Streaming events, saved conversations, fallback model, per-user limit and daily spending cap
- `pnpm genie` to chat from the terminal

**Tests with a scripted fake LLM**
- It tries to call `place_order` with a real id in the same turn: nothing is ordered
- "yes but make it two", "haan do kar do" and "yes?" do not order; "haan bhai kar do" does
- "yes" with no card, and "yes" to a question, do not order
- Above ₹2,000: the first yes asks again, the second orders
- After a question, the next message does not crash

**Check yourself in the terminal**
- [ ] "something nice" gets exactly one question
- [ ] "chicken biryani for two" (Mumbai) → "make it one" → "haan" places one order for one
- [ ] "I want prawn curry" with a shellfish allergy is refused with an alternative

---

## Phase 7: Genie web app

**Build** in `apps/web` (sections 3, 6, 9)
- Signup, login, profile with address and "use my location", MCP token page
- Streaming chat, readable tool trace, live cart panel with removable order rules
- Confirmation card with items, total, ETA and address; order card with live tracking
- Mic button and spoken replies through the browser. Works on a phone. Clear loading, empty and error states
- No safety logic in the UI

**Check yourself**
- [ ] A new user can sign up and order on a phone
- [ ] Refreshing the page keeps the chat, the cart and the order status
- [ ] A ₹2,000+ order asks twice
- [ ] Changing the cart from MCP Inspector updates the open web page
- [ ] A spoken Hinglish order works in Chrome

---

## Phase 8: Evals and README

**Build** in `evals/` (section 10)
- Runner, scripted user, independent scorer, all 40 intents plus our own cases
- JSON report, and a README table generated from it
- Report failures as they are. Never change a case to make it pass

**Then:** pick one real failure, keep its report, fix the cause and run again. Write both results in the README for the walkthrough.

**Check yourself**
- [ ] The README numbers match the JSON report
- [ ] Constraint violations are 0. If not, fix this before anything else
- [ ] A fresh clone works by following only the README

```powershell
git tag v1.0
```

```powershell
git push origin v1.0
```

---

## Phase 9: Extras

`v1.0` is already complete, including two bonus features. One branch per extra, and re-run the evals and the MCP suite after each.

1. "Your usual" from past orders (G2)
2. Time-of-day suggestions
3. Direct human approval in MCP clients that support elicitation (section 8)
4. Group orders. The largest: every guest brings their own allergens
