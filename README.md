# Playwright E2E and API harness

A local ticket queue with 35 Playwright checks. Fifteen exercise the REST contract. Ten browser workflows run twice in Chromium, at 1440×900 and 390×844 with touch enabled.

The test I care about most drops the response **after the server commits a new ticket**. The operator sees an error, keeps the draft and retries. The test reloads the queue and checks that exactly one ticket exists. A plain 500 before the write would miss that bug.

## Run it

Use Node.js 22 or newer and npm. CI uses Node.js 24.

```sh
npm install
npx playwright install --only-shell chromium
npm run typecheck
npm test
npm run report
```

On a fresh Linux runner, use `npx playwright install --with-deps --only-shell chromium` for the browser step.

Playwright starts and stops the server. To try the dashboard yourself, run `npm start` and open [127.0.0.1:4173](http://127.0.0.1:4173). Stop it before running tests or set a different `PORT`. The server binds to loopback. Reloading keeps tickets. Restarting the process clears them.

## Where failures show up

| Defect | Check |
| --- | --- |
| Parallel tests change each other's data | Two clients request the same ID. Only the creator can read it. An injected failure stays with that client. |
| The API adds a field, drops one or changes its type | The contract suite checks the exact response shape, allowed values, unique IDs and HTTP statuses. |
| A rejected patch changes part of a ticket | Read the full ticket before and after an invalid update and compare every field. |
| A 500 leaves a blank page | Intercept one list request with `page.route()`, check the alert, click Retry and verify all six rows return. |
| A long title pushes Edit off the phone screen | Insert 100 unbroken characters, check scroll width and verify Edit and Save remain in view. |
| A CSV leaks filtered rows or breaks on punctuation | Read the downloaded bytes and compare the header and escaped row, including a formula prefix. |

## Layout

- [app/server.mjs](app/server.mjs) serves the dashboard and JSON API using Node's HTTP module. The demo starts as Operator. Viewer hides editing controls. These roles simulate UI states and provide no API authorization.
- [fixtures/appFixture.ts](fixtures/appFixture.ts) gives every test a unique `X-Workspace-Id`. The browser and Playwright request client share it. The server seeds six tickets on first use and the fixture discards that workspace after the test.
- [pages/DashboardPage.ts](pages/DashboardPage.ts) keeps role and label locators next to the actions they drive. [Browser tests](tests/e2e.spec.ts) check persistence, keyboard focus, role changes, recovery and exports.
- [API tests](tests/api.spec.ts) call `GET /api/health`, `GET|POST /api/items` and `GET|PATCH|DELETE /api/items/:id`. A repeated create with the same `Idempotency-Key` and payload returns the original result. Changing the payload returns 409.
- `POST /api/test/fail-next` makes the next list request return 500 once. `POST /api/test/reset` clears the caller's tickets, pending failure and idempotency records. These routes exist only for the local fixture.

## Debug a failure

```sh
npm test -- --project=api
npm test -- --project=mobile --grep "lost response" --trace on
npm run report
```

[GitHub Actions](.github/workflows/ci.yml) type-checks and runs the suite on pushes and pull requests. Download the HTML report from the run and open it with `npx playwright show-report <extracted-directory>`. Failed browser tests capture screenshots. The first retry records a trace. A test that only passes on retry still fails CI. CI keeps the artifacts for 14 days.

To publish successful reports, select **GitHub Actions** as the Pages source and set the repository Actions variable `PUBLISH_REPORT` to `true`. The next successful push to `main` publishes the HTML report. The deployment job links to it. Pull requests never publish.

[Riley Lenahan](https://rillenahan1234.github.io/lenahan-systems/) · [GitHub](https://github.com/rillenahan1234)
