# Development Plan: devdigest-mcp (пакет `mcp/`) і дві зміни в `server/`

Вимоги, рішення (D1–D14), межі, припущення (A1–A6), залежності, зміни API, тестування й критерії готовності:
[`devdigest-mcp.md`](devdigest-mcp.md). План склав агент `planner`; основна сесія виправила статус
валідації (422), закрила питання про журнал викликів `MockLLMProvider` і після звірки з
`onion-architecture` додала: тест межі (T8), оновлення агентів і skill (T9), тест контракту (T1),
звуження `verdict` у мапері (T2).

**Мета:** локальний stdio MCP-сервер із п'ятьма інструментами як тонкий проксі над REST API, плюс
`GET /runs/:id` і перевірка порожнього diff у `server/`.

**Поза обсягом:** spec «Out of scope», а також workspace-scoping наявного `GET /runs/:id/trace`, `mcp/`
у `scripts/dev.sh`, зміни клієнтського UI.

## Модулі, правила, skills

| Модуль | Зміна | Skills | Врахувати (INSIGHTS) |
|---|---|---|---|
| server | `GET /runs/:id`, перевірка порожнього diff | onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod | 2026-12-04 empty diff; 12-03 intent → openrouter mock; 12-03 depcruise; 12-01 MockGitClient; 11-21 notNull; 11-20 `appWith`/`setupRepoAndPr` |
| client | лише копія контракту | zod | — |
| mcp (новий) | увесь пакет | typescript-expert, security | 2026-12-04 SDK v2 потребує zod ^4.2 |

- `GET /runs/:id` іде routes → service → repository; Drizzle лише в `repository/`. Чужий або невідомий run → `NotFoundError`.
- Контракт змінюється в обох копіях `vendor/shared`.
- `mcp/` не імпортує `@devdigest/shared`; stdout належить протоколу, логи йдуть у stderr; API URL лише loopback.

## Перевірити першими

- **A3 (у T4):** у встановлених `.d.ts` знайти `instructions` в опціях `McpServer`, `_meta` у конфігу `registerTool`, сигнатуру `registerTool`, `ctx.mcpReq` (`signal`, `notify`, `_meta.progressToken`), `InMemoryTransport`. Записати в `mcp/INSIGHTS.md`.
- **A4 (у T9):** з кореня репо `claude mcp list` має показати `devdigest` як connected із відносним шляхом (спершу може знадобитися схвалити project server).

## Порядок

`T1 → T2` та `T3` (сервер) і `T4 → T5 → T6 → T7 → T8` (MCP) незалежні. T9 після T4, T10 після T8, T11 останнім.
T2 і T3 редагують той самий `reviews.it.test.ts`: один виконавець робить їх послідовно.

## Завдання

### T1 — Контракт `RunDetail` (shared)
- Файли: `server/src/vendor/shared/contracts/review-api.ts`, `client/src/vendor/shared/contracts/review-api.ts`, `server/test/contracts.test.ts`.
- Тест (спершу, падає без контракту): `RunDetail` приймає `review: null` і повний review, відхиляє відсутній `pr_id`.
- Зміна: `RunDetail = z.object({ run: RunSummary, pr_id: z.string(), review: ReviewRecord.nullable() })` і тип; імпорт `RunSummary` з `./trace.js`.
- Перевірка: `pnpm exec vitest run test/contracts.test.ts` у `server/`; `pnpm typecheck` у `server/` і `client/`, `npm run typecheck` у `reviewer-core/`.
- Залежить: —

### T2 — `GET /runs/:id` (backend), спершу тести, що падають
- Файли: `server/test/reviews.it.test.ts`; у `server/src/modules/reviews/`: `repository/run.repo.ts`, `repository/review.repo.ts`, `repository.ts`, `service.ts`, `helpers.ts`, `routes.ts`.
- Тести: (a) done → 200, `pr_id`, одна знахідка; (b) running (вставлений рядок `agentRuns`) → `review: null`; (c) невідомий uuid → 404; (d) run іншого workspace → 404; (e) не uuid → **422**.
- Зміна: винести мапер `RunSummary` з `listRunsForPull`; `getRunForWorkspace` → `{summary, prId} | undefined`; `reviewForRun(workspaceId, runId)`; `ReviewService.getRun`; маршрут із Zod `params` і `response: RunDetail`; оновити JSDoc маршрутів. `verdict` звузити в мапері `helpers.ts` (`reviewToDto`, тип `ReviewDto.verdict` → `Verdict | null`) через `Verdict.nullable().safeParse`, без `as`; невалідне значення з БД стає `null`. Це стосується й `GET /pulls/:id/reviews`.
- Перевірка: `pnpm exec vitest run reviews.it.test` (Docker), `pnpm typecheck`.
- Залежить: T1

### T3 — Порожній diff (backend), спершу тест, що падає
- Файли: `server/test/reviews.it.test.ts`, `server/src/modules/reviews/run-executor.ts`.
- Тест: `setupRepoAndPr` з опцією без `pr_files`; `MockGitClient({ diff: '' })`. Очікування: run `failed`, `error` містить "Empty diff", у `MockLLMProvider.calls` нічого.
- Зміна: після кроку «Loading PR diff» і до `intent.deriveForRun`: якщо `diff.files.length === 0`, то `runLog.error(msg)`, `failAll(msg)`, `return`. Текст: `Empty diff: no changed files with a patch. Open the PR in DevDigest (needs a GitHub token) so its files are imported.`
- Перевірка: `pnpm exec vitest run .it.test`; `pnpm exec depcruise src --config ../.claude/skills/onion-architecture/assets/dependency-cruiser.cjs --output-type err-long` (лише змінені hunks).
- Залежить: —
- **Помітна зміна поведінки:** seed-PR #482 має `pr_files` без `patch` (`db/seed.ts`), тож без клону його рев'ю тепер одразу падає.

### T4 — Каркас `mcp/` і A3
- Файли (нові): `mcp/package.json` (`type: module`, `engines.node >=22`; `@modelcontextprotocol/server@2.4.0`, `zod@^4.2`; dev: `@modelcontextprotocol/client`, `tsx`, `typescript`, `vitest`; scripts `typecheck`, `test`), `package-lock.json`, `tsconfig.json` (за зразком `reviewer-core`, без `paths` на shared і zod), `src/index.ts`.
- Перевірка: `cd mcp && npm run typecheck`; A3 підтверджено, інакше зупинка (питання 1).
- Залежить: —

### T5 — API-клієнт, схеми, `RunResult`
- Файли (нові): `mcp/src/{api,schemas,result}.ts`, `mcp/test/{fake-api,result.test,api.test}.ts`.
- Зміна: `fetch` на `DEVDIGEST_API_URL` (дефолт `http://127.0.0.1:3001`), не-loopback зупиняє старт; Zod 4 на відповідях; помилки за spec «Errors». `result.ts` — чиста функція: без dismissed (також у `counts` і `total_findings`), сортування severity → file → start_line, обрізання 200/300, `limit/offset/next_offset`, межа 20 000 символів.
- Перевірка: `cd mcp && npm test` (сортування, dismissed, обрізання, 20k, не-loopback, unreachable, 429).
- Залежить: T4

### T6 — Інструменти читання
- Файли: `mcp/src/server.ts` (`createServer({api, pollMs, limitMs})`, усі 5 інструментів, `instructions` ≤ 600), `src/index.ts`, `test/tools.test.ts`.
- Зміна: `list_agents`, `get_findings` (з `outputSchema`; `cancelled` обробляється як `failed`: успішна відповідь зі статусом і `next_step`), `get_conventions`, `get_blast_radius`; `readOnlyHint: true`.
- Перевірка: `cd mcp && npm test`: кожен релевантний рядок «Errors»; read-інструменти не звертаються до `/repos/:id/pulls`, `GET /pulls/:id`, `…/extract`; без `system_prompt`.
- Залежить: T5

### T7 — `run_agent_on_pr`
- Файли: `mcp/src/run-agent.ts`, `src/server.ts`, `test/run-agent.test.ts`.
- Зміна: repo → agent (відсутній або вимкнений → помилка до будь-якого запису) → `GET /repos/:id/pulls` → `GET /pulls/:id` → `runs/active` (той самий агент → `reused: true`) → `POST …/review` → опитування `GET /runs/:id`; progress лише з `progressToken`, у `message` є `run_id`; abort зупиняє очікування; `/cancel` не викликається; після `limitMs` → `isError` з `run_id`; `readOnlyHint: false`, `_meta["anthropic/requiresUserInteraction"]`, `outputSchema`.
- Перевірка: `cd mcp && npm test` з малими `pollMs/limitMs`: done, reused, disabled, failed, cancelled, timeout, abort, empty diff; у журналі немає `/cancel`.
- Залежить: T6 (повний прохід проти реального API також потребує T2, T3)

### T8 — Протокол, stdio, бюджет контексту, межа пакета
- Файли: `mcp/test/protocol.test.ts`, `mcp/test/stdio.test.ts`, `mcp/test/boundary.test.ts`.
- Межа: тест читає всі файли `mcp/src` і падає, якщо `import`, `export from` чи `import()` веде в `server/` або `reviewer-core/` (зокрема відносним шляхом за межі `mcp/`) чи в `@devdigest/*`. Показати, що тест падає на тимчасовому порушенні.
- Зміна: SDK client через `InMemoryTransport` (5 інструментів, `instructions` ≤ 600, `tools/list` ≤ 8 000 символів, `_meta` на місці); spawn через `tsx`: кожен рядок stdout є JSON-RPC.
- Ризик: дві `outputSchema` можуть не вміститися в 8 000. Спершу скорочувати описи; ліміт змінювати лише за погодженням.
- Перевірка: `cd mcp && npm test`.
- Залежить: T7

### T9 — `.mcp.json`, CI, перевірки, агенти
- Файли: `.mcp.json` (`command: mcp/node_modules/.bin/tsx`, `args: ["mcp/src/index.ts"]`), `.github/workflows/mcp.yml`, `.claude/skills/pr-self-review/scripts/pr-self-review.mjs` (`CHECKS`: `mcp: typecheck`, `mcp: test`; додати `mcp` у `security.paths`) і `pr-self-review.test.mjs`.
- Агенти й skill: додати `mcp/` до переліків модулів у `.claude/agents/{planner,implementer,test-writer,architecture-reviewer}.md` та `.claude/skills/engineering-insights/SKILL.md` (`mcp/INSIGHTS.md`; сам файл створює T4 або T10). В `architecture-reviewer.md` вказати, що межу `mcp/` перевіряє `mcp/test/boundary.test.ts`, а правила `ON-*` лишаються для `server/` і `reviewer-core/`. У `test-writer.md` також додати в таблицю тестових наборів рядок `mcp/` (`mcp/test/*.test.ts`, fake API з `mcp/test/fake-api.ts`, skill `typescript-expert`, `cd mcp && npm test`) і команду `npm run typecheck && npm test` (mcp) у крок перевірок. Інші інструкції агентів не змінювати.
- Перевірка: `node --test .claude/skills/pr-self-review/scripts/pr-self-review.test.mjs`; A4 (`claude mcp list`, повний після T6).
- Залежить: T4

### T10 — Документація
- Файли: `mcp/{AGENTS.md,CLAUDE.md,README.md,INSIGHTS.md}`, `mcp/docs/README.md`; root `AGENTS.md` (Map, npm), `server/README.md` (API map, порожній diff).
- Перевірка: spec «Definition of done» п. 7.
- Залежить: T8

### T11 — Ручна перевірка (запускає користувач)
1. `./scripts/dev.sh` (з T2, T3; другий API не запускати: він позначить активні прогони `failed`).
2. `npx @modelcontextprotocol/inspector --cli mcp/node_modules/.bin/tsx mcp/src/index.ts --method tools/list` → 5 інструментів.
3. Inspector UI: `list_agents`, `get_conventions`, `get_findings` з невідомим uuid, `get_blast_radius`.
4. Claude Code з кореня репо: `/mcp` (connected), `/context` (інструменти deferred).
5. **Один платний прогін** на малому PR, не відкритому в UI: з'являється підтвердження, повертаються verdict і findings; `get_findings(run_id)` дає те саме. Для довгого прогону в Inspector поставити `requestTimeout` ≥ 16 хв і перевірити progress.
- Залежить: T1–T10. Платний прогін у кроці 5 один; Inspector з довгим прогоном використовує його ж або потребує другого.

## Порядок виклику агентів

Агенти запускаються послідовно з основної сесії у feature-гілці. Тести з T1–T9 пише `implementer`
(там, де змінюється поведінка, спершу тест, що падає).

1. **`implementer`** — T1–T10 разом із запланованими тестами. Зупинка після T4, якщо A3 не підтвердилося.
2. **`test-writer`** — незалежно шукає прогалини за спекою й diff, редагує лише тести. Обсяг:
   - переривання виклику й ліміт 15 хв: `/cancel` ніколи не викликається;
   - приєднання до активного прогону без повторного `POST`;
   - кожен рядок таблиці «Errors» зі spec;
   - інструменти читання не звертаються до маршрутів, що пишуть;
   - `GET /runs/:id` не віддає прогін чужого workspace;
   - порожній diff не призводить до жодного виклику LLM.

   Знайдені баги він лише повідомляє; виправляє `implementer`. У завданні передати йому рядок `mcp/`
   і команду `cd mcp && npm test`, навіть якщо оновлений `test-writer.md` ще не підхопився в сесії.
3. **`node .claude/skills/pr-self-review/scripts/pr-self-review.mjs checks --full`** — на дереві з
   тестами `test-writer` (попередні результати `implementer` вже застаріли). Docker має працювати.
4. **`plan-verifier`** і **`architecture-reviewer`** — незалежні перевірки; `plan-verifier` бере
   збережені результати за `diff_hash`. Пункти T11 лишаються UNVERIFIED до ручної перевірки.
5. Виправлення — `implementer`, потім повтор п. 3 і точкова перевірка виправленого без нових повних рев'ю.
6. **T11** — вручну, запускає користувач.
7. `/engineering-insights` і commit / PR — основна сесія (commit і PR лише на прохання користувача).

## Зміна після реалізації (spec D15)

`.mcp.json` перенесено в `mcp/claude.mcp.json`: сервер запускається лише на вимогу, командою
`claude --mcp-config mcp/claude.mcp.json`. Це замінює відповідні частини T9, A4, T11 крок 4
(запуск `claude` з цим прапорцем) і відкрите питання 2.

## Verification

| Пакет | Команда |
|---|---|
| server | `pnpm typecheck`; `pnpm exec vitest run --exclude '**/*.it.test.ts'`; `pnpm exec vitest run .it.test` (Docker) |
| client | `pnpm typecheck` |
| reviewer-core | `npm run typecheck && npm test` |
| mcp | `npm run typecheck && npm test` |
| tooling | `node --test .claude/skills/pr-self-review/scripts/pr-self-review.test.mjs` |

## Для рев'юерів

- `GET /runs/:id`: workspace-scope і на `agent_runs`, і на `reviews`; чужий run → 404.
- Перевірка порожнього diff стоїть до intent і review.
- `mcp`: loopback-перевірка, жодного `console.log`, лише обрізані JSON-рядки з PR-даних, жодного `/cancel`, read-інструменти нічого не пишуть.
- Гонка «перевірили active, потім стартували» прийнята (A6).
- Прийняті рішення D12–D14 (відмова вимкненому агенту, захист від дубля й підготовка PR живуть у `mcp/`) — не порушення для виправлення в цьому обсязі.
- `run-executor.ts` уже імпортує `db/schema` (наявне порушення onion); T3 не має додавати нових.

## Відкриті питання (з дефолтами)

1. Якщо в SDK 2.4.0 немає per-tool `_meta` або `instructions` (A3): зупинитися після T4 і повідомити. Можливий обхід: правило `ask` для `mcp__devdigest__run_agent_on_pr` у налаштуваннях користувача. D8 не послаблювати.
2. Якщо відносний шлях у `.mcp.json` не працює (A4): `claude mcp add devdigest --scope local` з абсолютними шляхами, описати в `mcp/README.md`.
