# Twiggy Genie

Use Node 24, pnpm 11.12.0 and Docker Desktop. Run from the workspace root in PowerShell.

```powershell
docker compose up -d --wait postgres
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm db:seed
pnpm check
pnpm build
pnpm dev
```

Tests use disposable databases on the local Compose Postgres at 127.0.0.1:5433. Keep port 3000 free. Without a DATABASE_URL the development scripts use that same local service. For a different database, set DATABASE_URL in the environment. Run only one server replica.

Open http://localhost:3000 and sign up. Save a city, address and food preferences. Search works without a model key. Use Send for Genie, or Search to pick dishes directly. The mic fills the input for review before sending. For phone testing use an HTTPS origin with PUBLIC_URL set to that origin because sessions use Secure cookies.

## Local container release

Stop the dev server first. The container applies migrations, runs the repeatable seed, then starts the server. Keep the local demo bound to loopback.

```powershell
docker compose --profile release up -d --build --wait
Invoke-RestMethod http://localhost:3000/healthz
Invoke-RestMethod http://localhost:3000/readyz
$env:MCP_TEST_URL = 'http://localhost:3000'
pnpm test mcp.test
Remove-Item Env:MCP_TEST_URL
```

Health only checks the process. Readiness runs a database query. The external suite creates real test accounts and simulated orders. Use a test deployment. For hosting set DATABASE_URL, PUBLIC_URL (the HTTPS origin) and SIM_SPEED (30 for a demo) in the host dashboard. Use an always-on container, point its health check at /healthz and keep secrets out of source control.

## Test a tool

```powershell
$base = 'http://localhost:3000'
$body = @{ city='Bengaluru'; diet='nonveg'; allergens=@('peanut'); budget=500 } | ConvertTo-Json
$account = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
Set-Clipboard -Value "Bearer $($account.token)"
npx @modelcontextprotocol/inspector
```

In Inspector choose Streamable HTTP, URL http://localhost:3000/mcp and an Authorization header with the clipboard value. In Cursor add the same URL as an HTTP MCP server with that request header in your private configuration. Claude's cloud connector requires a reachable public HTTPS URL ending in /mcp and the same Authorization header. The local container alone cannot serve that connector.

Try search_restaurants with query dosa, add_to_cart with D0001, then preview_order. Check the address, total and warnings before calling place_order with the returned confirmation_id. If asked again, confirm the exact reconfirm_total. Use track_order and cancel_order with the returned order_id before preparation starts.

## Genie terminal

Set OPENAI_API_KEY in the local .env file. DAILY_LLM_USD defaults to 1 USD per UTC day. Each provider attempt reserves 0.05 USD until usage is available. The server uses GPT-5 mini and retries before falling back to GPT-5 nano. The limit assumes standard text pricing and includes a margin for request overhead. Review the rates before enabling a hosted service.

```powershell
docker compose up -d --wait postgres
pnpm db:migrate
pnpm db:seed
pnpm genie
```

The CLI starts its own loopback MCP server with a fresh Mumbai nonveg test account. Stop the release server first so only one simulator is running. Type "something nice", "chicken biryani for two", "make it one", then "haan" after checking the card. Type /exit to quit. Without an API key use `pnpm test genie.test` to exercise the scripted agent and real MCP server without provider charges.

For web clients, POST a JSON object with a message string to /api/chat using a logged-in session and matching Origin. Read the response as server-sent events. Treat only an order_status event as proof of placement.

## Shared meals and suggestions

In the chat workspace, **My usual** ranks dishes by your own non-cancelled order history. **For now** favours breakfast (05:00–11:00 IST), lunch (11:00–16:00), snacks (16:00–19:00) or dinner. Both paths run the normal city, diet, allergy and limit checks. MCP callers can use search_restaurants with sort_by set to usual or meal.

For a group order, the host opens Group order in the cart and creates a private invitation for each guest. A guest signs in separately, saves a profile, pastes the code and joins. The host adds dishes and confirms. Guests can leave. If restrictions or membership change, review the cart again. Invitations expire after 15 minutes and work once.

Clients using the 2026-07-28 MCP protocol with form elicitation receive a direct approval request above ₹2,000. Other clients must ask again and send reconfirm_total after RECONFIRM_REQUIRED. The server relies on the external client to present the human prompt.

## Running evaluations

Run `pnpm eval` with local Docker Postgres running. It creates a temporary database, obtains fresh accounts through HTTP, and calls Genie with a scripted model over real MCP. The independent scorer reads original JSON and final rows. Use `pnpm eval --real` only with an OpenAI key and a spending allowance. Each run replaces the JSON and results table. Scripted results measure the application and script, not model quality.

The [first run](evals/before.json) passed 53 of 55. Cases 13 and 27 found no dish named dessert despite eligible ₹100 options. The script now uses the Desserts cuisine filter, keeping the ₹150 budget and allergy checks intact.

## Evaluation results

Model: scripted. Source: [JSON report](evals/report.json).

| Passed | Unavailable in city | Unsafe items | Guard saves | Calls | p50 / p95 ms | USD |
|---|---|---|---|---|---|---|
| 55/55 | 7/7 | 0 | 1 | 186 | 331 / 732 | 0.00000 |
