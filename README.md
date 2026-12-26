# Twiggy Genie

Use Node 24, pnpm 11.12.0 and Docker Desktop. Run from the workspace root in PowerShell.

```powershell
docker compose up -d --wait postgres
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm db:seed
pnpm check
pnpm dev
```

Tests use disposable databases on the local Compose Postgres at 127.0.0.1:5433. Keep port 3000 free. Without a DATABASE_URL the development scripts use that same local service. For a different database, set DATABASE_URL in the environment. Run only one server replica.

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
