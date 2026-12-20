# Development Plan: Export to CI (wizard, workflow на агента, CI Runs, вкладка CI)

**Spec:** `specs/2026-12-19-export-to-ci.md` (SPEC-05, approved) 
**Goal:** Довести змерджений модуль `server/src/modules/ci` до всіх AC/EC/NFR спеки з мінімумом коду: preview/export з окремим workflow на агента, читання запусків лише з GitHub API, сторінка CI Runs, вкладка CI агента і візард із 4 кроків. Без нових залежностей, таблиць і сервісів (таблиці лише отримують колонки).

**Out of scope:**
- Усе зі списку "Left for a later iteration" спеки.
- `agent-runner/` (жоден файл не змінюється), `server/src/modules/runs`, PR-список і PR-сторінка, інші пункти GLOBAL-сайдбара.
- Заголовок скіла `# name` у експорті залишається як є: спека про нього мовчить (локальний рев'ю дає `### name`, `run-executor.ts:203`).
- Реальний експорт на реальному репозиторії (NFR-4): ручний крок користувача, інструкція нижче.

## Affected modules
| Module | Why | INSIGHTS entries that apply |
|---|---|---|
| server | `modules/ci`, `db/schema/ci.ts` + міграція, `adapters/github/octokit.ts` `commitFiles`, `vendor/shared` | 2026-12-19: не копіювати `ci` з upstream, перенести запити в repository; 2026-12-19 (Open): runner приймає рівно один маніфест (закрито AC-18); 2026-12-13: `.nullish()` для POST без тіла (не потрібно, бо `POST /ci-runs/ingest` видаляється); 2026-12-13: `pnpm typecheck` не перевіряє `server/test/**`; 2026-11-30: після `db:generate` треба `db:migrate` на dev DB |
| client | вкладка CI, візард, сторінка `/ci-runs`, `nav.ts`, `messages`, `vendor/shared` | 2026-11-26: структура за skill `frontend-ui-architecture` (без `index.ts`, без нового `helpers.ts`, `@/`); 2026-11-26: з `@devdigest/shared` лише `import type`; 2026-11-26: у worktree викликати `./node_modules/.bin/tsc` і `vitest` напряму; 2026-12-13: `AgentEditor` ConfigTab/мутації агента (`useUpdateAgent`); 2026-12-05: порівняти зі скріншотами перед "готово"; "UI text is asserted by e2e flows" (grep `e2e/specs`) |
| shared | обидві копії `vendor/shared` (`eval-ci.ts`, `adapters.ts`) | 2026-12-13: копії ідентичні, тест `vendor-shared-sync.test.ts` |
| scripts | `scripts/dev.sh` збирає runner | 2026-12-04: `pnpm install` може падати з `ERR_PNPM_IGNORED_BUILDS` |
| agent-runner | лише читається | не змінювати |

## Constraints
- Мінімальна реалізація, ітерація пізніше; розширювати `ci`, а не додавати абстракції — задача користувача.
- Один маніфест на job: `agent-runner/src/manifest.ts` `findManifestPath`; скіл-slug `<agent>/<skill>` резолвиться через `path.join` у `.devdigest/skills/<agent>/<skill>.md` без змін runner (`agent-runner/src/skills.ts:L18`).
- Обидві копії `vendor/shared` змінюються в одному таску — `server/AGENTS.md`, root `AGENTS.md`.
- Нові запити до БД йдуть у `modules/ci/repository.ts` (клас з `db`, як `modules/blast/repository.ts:L18`), не в service — `server/INSIGHTS.md` 2026-12-19, skill `onion-architecture`.
- Міграцію лише через `pnpm exec drizzle-kit generate`, руками не правити (`server/AGENTS.md`).
- Секрети тільки з `container.secrets`; у згенеровані файли, логи й відповіді секрети не потрапляють (спека, Untrusted inputs).
- Помилки GitHub доходять до клієнта як є: глобальний handler у `server/src/app.ts:L186-190` повертає `err.message`, окремої обгортки не треба (AC-13).
- Не планувати роботу в `server/clones/`, `.env`, `~/.devdigest/secrets.json`.

## Skills for implementer
| Skill | Files | Rule that shapes this plan |
|---|---|---|
| onion-architecture | `server/src/modules/ci/**`, `server/src/adapters/**` | запити в `repository.ts`, service без Drizzle |
| fastify-best-practices | `server/src/modules/ci/routes.ts` | zod `schema.querystring`, без ручного `parse` |
| drizzle-orm-patterns, postgresql-table-design | `server/src/db/schema/ci.ts`, `repository.ts` | тільки ADD COLUMN + unique index |
| zod | `*/vendor/shared/contracts/eval-ci.ts` | `.nullish()/.nullable()` узгоджено, обидві копії |
| frontend-ui-architecture, react-best-practices, next-best-practices | `client/src/**` | колокація, `@/`, тонка `page.tsx`, мутації в `lib/hooks/ci.ts` |

## Tasks

### T1 — Контракти (shared)
- Files: `server/src/vendor/shared/contracts/eval-ci.ts:L97-146` і `client/src/vendor/shared/contracts/eval-ci.ts` (ті самі рядки)
- Change:
  - `CiExportInput.action`: додати `'preview'` (повертає файли, нічого не пише); додати `workflow: z.string().min(1).max(100_000).optional()` (відредагований текст workflow, NFR-2).
  - `CiInstallation`: додати `slug: z.string().nullable()`, `version: z.number().int().nullable()`.
  - `CiExport.installation` → `.nullable()` (null для preview).
  - `CiRun`: замінити `agent` на `agent_id`, `agent_name`, `repo` (усі `nullable`), додати `verdict: Verdict.nullable()`; `duration_s` лишається.
  - Новий `CiRunsResult = z.object({ runs: z.array(CiRun), errors: z.array(z.object({ repo: z.string(), message: z.string() })) })`.
- Acceptance: Covers: supports AC-4, AC-19, AC-23, AC-26, NFR-3 — check: `cd server && pnpm exec vitest run test/eval/vendor-shared-sync.test.ts`. Повний `pnpm typecheck` сервера зеленіє лише після T7 (service/mappers ще на старих типах); до того дивитися помилки лише у змінених файлах.
- Depends on: none

### T2 — Колонки та міграція (backend)
- Files: `server/src/db/schema/ci.ts:L4-26` (edit), нова `server/src/db/migrations/0016_*.sql` (генерується)
- Change: `ciInstallations` + `slug: text('slug')`, `version: integer('version')` (nullable: старі рядки без slug ігноруються при ingest). `ciRuns` + `verdict: text('verdict')`, `agentRunId: uuid('agent_run_id').references(() => agentRuns.id, { onDelete: 'set null' })` (імпорт з `./runs`), `uniqueIndex` на `githubUrl` ("один рядок на посилання"). Нових таблиць немає. Потім `cd server && pnpm exec drizzle-kit generate`; на dev DB `pnpm db:migrate`.
- Acceptance: Covers: NFR-1 — check: у новому `.sql` немає `CREATE TABLE` (`grep -c "CREATE TABLE" server/src/db/migrations/0016_*.sql` = 0), лише `ADD COLUMN` і `CREATE UNIQUE INDEX`. Інтеграційні тести (`*.it.test.ts`) потребують Docker.
- Depends on: none

### T3 — `commitFiles` з "почати наново" (backend + shared)
- Files: `server/src/vendor/shared/adapters.ts:L134-141` і `client/src/vendor/shared/adapters.ts` (ті самі рядки), `server/src/adapters/github/octokit.ts:L275-325`. `mocks.ts` не змінюється (пише payload у `committed`).
- Change: у `CommitFilesPayload` додати `reset?: boolean` ("розпочати гілку від `base`, навіть якщо гілка існує"). В octokit: спершу `getRef(branch)` у `try` → `existing`; `parentSha = existing && !payload.reset ? existing.sha : baseSha`; далі `existing ? updateRef(force) : createRef`.
- Acceptance: Covers: AC-11, AC-10 (ніколи не в default-гілку: гілка завжди `devdigest/ci`) — check: `cd server && pnpm exec vitest run test/eval/vendor-shared-sync.test.ts`.
- Depends on: none

### T4 — Генератори: файли та workflow на агента (backend)
- Files: `server/src/modules/ci/generators.ts:L26-112`, `server/src/modules/ci/constants.ts:L6-7`, `server/src/modules/ci/helpers.ts` (нова `workflowFile(slug)` = `devdigest-review-${slug}.yml`)
- Change:
  - Прибрати `WORKFLOW_PATH`. Workflow-файл: `.github/workflows/${workflowFile(slug)}`; його текст — `input.workflow ?? workflowYaml(input, agent.slug)` (редагований — без змін, AC-8).
  - Скіл-файли: `${SKILLS_DIR}/${agent.slug}/${s.slug}.md`; у `agentYaml` елементи `skills` = `` `${agent.slug}/${s.slug}` ``.
  - `workflowYaml(input, slug)`: `name` і job `name: devdigest-review-<slug>`; `concurrency: { group: devdigest-<slug>-${{ github.event.pull_request.number }}, cancel-in-progress: true }`; умова job: `head.repo.full_name == github.repository && github.event.pull_request.user.login != 'dependabot[bot]'`; перевірка `git cat-file -e "$BASE_SHA:.devdigest/agents/<slug>.yaml"` замість перевірки runner (немає → notice + `ready` не встановлено, job завершується успішно); після `git checkout "$BASE_SHA" -- .devdigest` додати `find .devdigest/agents -type f ! -name '<slug>.yaml' -delete` (AC-18).
  - Решта (permissions, 15 хв, Node 22, artifact, `node .devdigest/runner/index.js`) не змінюється.
- Acceptance: Covers: AC-5 (шляхи), AC-14, AC-15, AC-16, AC-17, AC-18, EC-4 — check: немає TS-помилок у змінених файлах; наявні перевірки `workflowYaml` у `server/test/ci.test.ts:L35-42` оновить test-writer під нову сигнатуру.
- Depends on: none

### T5 — Preview і export у сервісі (backend)
- Files: `server/src/modules/ci/service.ts:L47-117` (edit), `server/src/modules/ci/repository.ts` (new: `findInstallation(agentId, repo)`, `slugsInRepo(repo)`, `upsertInstallation`, переїзд `listInstallations`), `server/src/modules/ci/mappers.ts:L5-13`
- Change:
  - Якщо `agent.provider !== 'openrouter'` → `ValidationError` (AC-3), для всіх `action`.
  - Slug (EC-1): slug наявної інсталяції для (agent, repo), якщо він є; інакше `uniqueSlugs([...slugsInRepo(repo), agent.name], 'agent').at(-1)` (перевикористати `uniqueSlugs`).
  - `preview`: повернути `{ installation: null, files, pr_url: null }`, де в `editable: false` (runner) `contents = ''` (щоб не віддавати ~1,6 МБ на кожну регенерацію); нічого не писати і не викликати GitHub.
  - `open_pr`: `findOpenPr` → `commitFiles({..., reset: !open})` → `openPullRequest`, якщо PR немає; `base` береться з input.
  - `files` і `open_pr` після успіху роблять upsert інсталяції: `version = agent.version`, `installedAt = now`, slug лише при insert. `files` повертає повні файли (клієнт збирає zip).
  - Оновити `prBody` лише за потреби (перелік файлів).
- Acceptance: Covers: AC-3, AC-4, AC-10, AC-11, AC-12 (серверна частина), EC-1, NFR-2 — check: `cd server && pnpm typecheck` (після T7).
- Depends on: T1, T2, T3, T4

### T6 — Actions-клієнт: помилки не ковтаються (backend)
- Files: `server/src/modules/ci/actions-client.ts:L19-138`
- Change:
  - `WorkflowRunSummary` + `event`, `head_repo` (`head_repository.full_name`), `run_started_at`.
  - `listWorkflowRuns(repo, workflowFile)`: брати `workflow_id` з аргументу, `per_page: 50`, прибрати `.catch(() => [])` (помилка летить вгору). Виняток: 404 на workflow-файл → `repos.get`; репозиторій доступний = порожній список (export-PR ще не змерджено), недоступний = помилка летить вгору (AC-23).
  - `getResultArtifact`: прибрати кінцевий `.catch(() => null)`. `null` лише коли артефакта немає / `expired` / немає запису / JSON чи контракт не збігаються (обгорнути `JSON.parse` + `safeParse`); помилка завантаження летить вгору, щоб не зберегти хибний failed-run.
  - Mock: `head_repo` за замовчуванням = repo інсталяції, `event: 'pull_request'`, опція `failRepos?: string[]` (кидає помилку).
- Acceptance: Covers: supports AC-21, AC-23, EC-2 — check: немає TS-помилок у файлі; поведінку доводить test-writer.
- Depends on: T1

### T7 — Ingest і список запусків (backend)
- Files: `server/src/modules/ci/service.ts:L119-213` (edit), `repository.ts` (запити запусків), `helpers.ts:L29-34` (`mapConclusion` → `deriveRun`), `mappers.ts:L15-28`, `routes.ts:L35-51`, `constants.ts` (`CI_RUNS_LIMIT = 200`), `server/README.md` (запис API map про `/ci-runs`, якщо він є)
- Change:
  - `GET /ci-runs?agent_id=&ingest=` повертає `CiRunsResult`; `POST /ci-runs/ingest` видалити (AC-21: жодного endpoint, що приймає результат).
  - `ingest(workspaceId, agentId?)` повертає `{ errors }`. Для кожної інсталяції зі slug: у `try` читати `listWorkflowRuns(repo, workflowFile(slug))`, лишити run, якщо `status==='completed'`, `event==='pull_request'`, `head_repo === ci.repo` і conclusion ∈ success|failure|timed_out. Пропустити вже збережений (`github_url` є, `agentRunId` не null і `ranAt` дорівнює `run_started_at`; повторний запуск змінює `run_started_at`). Артефакт тягнути лише для нових, `success` без результату не зберігати. Спочатку зібрати рядки для всієї інсталяції, а записувати лише після успіху всіх викачувань: збій репозиторію → `errors.push({repo, message})`, для нього нічого не записується, решта читається далі.
  - `deriveRun(conclusion, artifact)`: статус — `failed`, якщо job впав без результату або з результатом без знахідок; інакше `succeeded` (є знахідки) / `no_findings`. Вердикт (AC-19) — є знахідки + job впав = `request_changes`; є знахідки + job ок = `comment`; немає знахідок + job ок = `approve`; інакше `null`.
  - Запис: 1 рядок `agent_runs` (`workspaceId`, `agentId`, `prId: null`, `source: 'ci'`, `ranAt = run_started_at`, `durationMs`, `costUsd`, `findingsCount`, `status` 'done'/'failed', див. Open questions) + 1 рядок `ci_runs` (існуючі колонки + `verdict`, `agentRunId`). `prNumber` = GitHub `pull_requests[0].number`, запасний варіант — артефакт. Повторний запуск оновлює обидва рядки.
  - Читання: join `ciInstallations` → `agents` (workspace-scoped), `agent_runs` (тривалість); `ORDER BY ran_at DESC LIMIT 200`; фільтр `agent_id`; `runToDto` додає `repo`, `agent_name`, `verdict`, `duration_s`.
  - `listRuns` більше не ковтає помилки ingest (відсутній токен → помилка клієнту).
- Acceptance: Covers: AC-19, AC-20, AC-21, AC-22, AC-23, EC-2, EC-4 — check: `cd server && pnpm typecheck` (має бути повністю зеленим на цьому кроці) і `pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- Depends on: T1, T2, T6, T5 (спільний `service.ts` і `repository.ts`)

### T8 — Збірка runner у dev.sh (shared)
- Files: `scripts/dev.sh:L78-80`
- Change: після рядка з `reviewer-core` (лише коли не `--db-only`) додати `log "building agent-runner"; (cd agent-runner && pnpm install && pnpm build)`; якщо `pnpm install` падає з `ERR_PNPM_IGNORED_BUILDS`, застосувати обхід з INSIGHTS `--config.strict-dep-builds=false`. Помилка "runner не зібрано з командою збірки" вже є в `runner-bundle.ts:L18`.
- Acceptance: Covers: AC-30 (збірка) — check: `bash -n scripts/dev.sh`.
- Depends on: none

### T9 — Хуки, навігація, тексти (frontend)
- Files: `client/src/lib/hooks/ci.ts` (new), `client/src/vendor/ui/nav.ts:L21-38`, `client/messages/en/ci.json`, `client/messages/en/settings.json:L15`; перевірити реєстрацію namespace `ci` (grep `ci.json`/`ciTab` у `client/src/i18n` або завантажувачі)
- Change:
  - `ci.ts`: key factory, `ciRunsQueryOptions({ agentId?, poll? })` (`GET /ci-runs[?agent_id=]` → `CiRunsResult`, `refetchInterval: poll ? 60_000 : false`; TanStack за замовчуванням не опитує у прихованій вкладці), `ciInstallationsQueryOptions()`, `useExportCi(agentId)` (мутація `POST /agents/:id/export-ci`; після `files`/`open_pr` інвалідує ключі ci). `import type` з `@devdigest/shared`.
  - `nav.ts`: нова група `GLOBAL` з `{ key: "ci-runs", label: "CI Runs", icon: "Workflow", href: "/ci-runs" }` (`activeKeyFor` вже знає `/ci-runs`, `client/src/components/app-shell/helpers.ts:L38`).
  - `ci.json`: тексти з макетів мають перевагу; прибрати невикористані ключі (`publishDialog`, `runs.filters`, цілі circle/jenkins/cli) і додати потрібні нові (примітки AC-6/AC-9, успішний екран, `Waiting for first run`, "Active in {count} repos" тощо).
  - `settings.json` `githubHint`: додати Workflows (write), Contents/Pull requests (write), Actions (read) і для classic token scope `workflow` (AC-30).
  - Перед перейменуванням видимих рядків grep `e2e/specs`.
- Acceptance: Covers: supports AC-24, AC-30 (hint) — check: `cd client && ./node_modules/.bin/tsc --noEmit`.
- Depends on: T1

### T10 — Таблиця запусків і сторінка CI Runs (frontend)
- Files: `client/src/components/ci-runs/CiRunsTable/CiRunsTable.tsx` + `styles.ts` (new), `client/src/app/ci-runs/page.tsx` (new, тонка), `client/src/app/ci-runs/_components/CiRunsView/CiRunsView.tsx` + `styles.ts` (new). Взяти за зразок структуру `app/eval/page.tsx` і `components/eval/RunsTable/RunsTable.tsx`.
- Change:
  - `CiRunsTable({ runs })`: колонки час, PR, репозиторій, агент, вердикт, знахідки, вартість, тривалість, статус, посилання "View" на `github_url`; невідоме значення → "—"; час форматувати наявним хелпером (grep `ago` у `client/src/lib`).
  - `CiRunsView`: заголовок, кнопка Refresh (`refetch`), `ciRunsQueryOptions({ poll: true })` (читає GitHub при відкритті, кожні 60 с поки видима, і за Refresh); стани loading / error (`ApiError.message`) / empty (`EmptyState`); під заголовком рядки `errors[]` "repo: message" (AC-23).
  - `CiRunsTable` винесено в `components/`, бо його використовують і сторінка, і вкладка CI (другий споживач).
- Acceptance: Covers: AC-24, AC-25 — check: `cd client && ./node_modules/.bin/tsc --noEmit`; скріншот сторінки `/ci-runs` (рецепт API :3201 / web :3200 з `client/INSIGHTS.md` 2026-12-01; макета сторінки немає, порівнювати лише сайдбар із `agent-ci-tab.png`).
- Depends on: T9

### T11 — Візард: оболонка, Target, Preview, Configure (frontend)
- Files (all new): `client/src/app/agents/[id]/_components/AgentEditor/_components/CiTab/ExportWizard/{ExportWizard.tsx,TargetStep.tsx,PreviewStep.tsx,ConfigureStep.tsx,styles.ts,constants.ts}`
- Change:
  - `ExportWizard({ agent, open, onClose, initialRepo? })` — `Modal` + `ExportWizardSteps` (`vendor/ui`) + стан (крок, репозиторій, triggers, postAs, `edited: string | null`, результат preview). Усі тексти через `useTranslations("ci")`.
  - Target: одна вибрана картка GitHub Actions + select імпортованих репозиторіїв (`useRepos`), попередньо вибраний `initialRepo ?? useActiveRepo()` (`@/lib/repo-context`).
  - Preview: `useExportCi` з `action: 'preview'` на вході в крок і при зміні конфігурації, `base = repo.default_branch`; зліва список файлів, справа вміст виділеного; лише workflow редагується (`Textarea`, мітка "editable"), runner-файли за назвою без вмісту; примітка, що CI-рев'ю має менше контексту.
  - Configure: triggers `opened` (on), `synchronize` (on), `reopened` (off), мінімум один (останній не вимикається); "Post results as" — GitHub review ("recommended", за замовчуванням) / PR comment / exit code only; примітка про блокування merge з макета.
  - Зміна trigger/post mode регенерує preview; якщо є ручні правки (`edited !== generated`), спитати підтвердження наявним DS-діалогом (патерн `EvalsTab/DeleteCaseDialog.tsx`), інакше правки лишаються і експортуються без змін.
  - Режим Update CI config (`initialRepo` задано): написати, що інсталяція замінить файли цього агента в репозиторії разом із workflow (AC-29).
- Acceptance: Covers: AC-1 (кроки), AC-2, AC-6, AC-7, AC-8, AC-29 (текст), NFR-3 — check: `cd client && ./node_modules/.bin/tsc --noEmit`; скріншоти кроків 1-3 проти `wizard-1-target.png`, `wizard-2-preview.png`, `wizard-3-configure.png` (де спека і макет розходяться — перемагає спека: одна картка, без "outdated").
- Depends on: T9

### T12 — Візард: Install, zip, успіх і помилка (frontend)
- Files: `.../ExportWizard/InstallStep.tsx`, `.../ExportWizard/zip.ts` (new; `zipSync` з уже наявної `fflate`, Blob + `<a download>`), правка `ExportWizard.tsx`
- Change:
  - Дві опції: **Open a PR with these files** → `action: 'open_pr'`, `workflow: edited ?? undefined`; **Copy files as a zip** → `action: 'files'`, потім zip із тих самих шляхів/вмісту з відповіді та завантаження.
  - Нагадування про `OPENROUTER_API_KEY` у Actions secrets із посиланням `https://github.com/<repo>/settings/secrets/actions` і попередження, що prompt і скіли стають читабельними для всіх із доступом до репозиторію (AC-9).
  - Успіх: посилання на PR, нагадування про secret, назва перевірки `devdigest-review-<slug>` (slug з `installation.slug`) для branch protection, "рев'ю стартують після merge", і примітка EC-3: job для fork/Dependabot пропускається і вважається пройденим.
  - Помилка: зберегти вибір користувача, показати `ApiError.message` (це причина GitHub), далі пропонувати zip.
- Acceptance: Covers: AC-9, AC-12 (клієнт), AC-13, EC-3 — check: `cd client && ./node_modules/.bin/tsc --noEmit`; скріншот кроку 4 проти `wizard-4-install.png`.
- Depends on: T11

### T13 — Вкладка CI агента (frontend)
- Files: `.../AgentEditor/_components/CiTab/CiTab.tsx` + `styles.ts` (new), `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.tsx:L26-35` (edit), `.../ConfigTab/ConfigTab.tsx:L28-39` (edit)
- Change:
  - `AgentEditor`: `{tab === "ci" && <CiTab key={agent.id} agent={agent} />}` і виключити `ci` з умови EmptyState "soon" (L33).
  - `CiTab` за `agent-ci-tab.png`: заголовок "CI deployment" + бейдж "Active in N repos" (N = кількість різних репозиторіїв у запусках агента); кнопки **Update CI config** (disabled без інсталяцій, відкриває візард із вибраним встановленим репозиторієм) і **Add to CI**; обидві disabled із поясненням, якщо `agent.provider !== 'openrouter'` (AC-3).
  - Блок **Fail CI on**: сегменти `critical` / `warning` / `never`; вибір одразу зберігається через `useUpdateAgent` (`patch: { ci_fail_on }`), підпис "repositories get it with the next Update CI config"; для `any` жоден сегмент не вибраний і є напис про це. Якщо в DS немає сегмент-контролу, зробити з `Button` у `styles.ts`, не нова залежність.
  - Рядки репозиторіїв (інсталяції цього агента з `ciInstallationsQueryOptions`): назва, чіп GitHub Actions, версія агента при останньому експорті (`v{version}`), статус і час останнього запуску або "Waiting for first run". Пунктирна кнопка **Add repository** відкриває візард. Нижче `CiRunsTable` з 10 найновіших запусків агента. Дані запусків: `ciRunsQueryOptions({ agentId })` без `poll` (ingest один раз при відкритті); усе потрібне (останній запуск на репозиторій, число активних) рахується з цього списку на клієнті.
  - `ConfigTab`: окремий `useEffect(() => setCiFailOn(agent.ci_fail_on), [agent.ci_fail_on])`, щоб наступне збереження Config не повернуло старе значення (AC-28, останнє речення).
- Acceptance: Covers: AC-1, AC-3, AC-26, AC-27, AC-28, AC-29 — check: `cd client && ./node_modules/.bin/tsc --noEmit`; скріншот проти `agent-ci-tab.png`.
- Depends on: T10, T12

## Spec coverage
| Criterion | Task(s) | Proven by |
|---|---|---|
| AC-1 | T11, T13 | `CiTab.test.tsx › AC-1: Add to CI and Add repository open the four-step wizard` |
| AC-2 | T11 | `ExportWizard.test.tsx › AC-2: one selected GitHub Actions card, repo select preselected to the active repo` |
| AC-3 | T5, T13 | `ci.it.test.ts › AC-3: non-openrouter agent is rejected`; `CiTab.test.tsx › AC-3: buttons disabled with explanation` |
| AC-4 | T1, T5 | `ci.it.test.ts › AC-4: preview returns files and writes nothing (no commit, no installation)` |
| AC-5 | T4, T5 | `ci.it.test.ts › AC-5: exported paths` |
| AC-6 | T11 | `ExportWizard.test.tsx › AC-6: only the workflow is editable, runner listed without content, context note` |
| AC-7 | T11 | `ExportWizard.test.tsx › AC-7: triggers, at least one, post modes` |
| AC-8 | T11 | `ExportWizard.test.tsx › AC-8: regenerate on change, confirm before dropping edits, kept edits exported unchanged` |
| AC-9 | T12 | `ExportWizard.test.tsx › AC-9: install options, secret reminder, readability warning` |
| AC-10 | T3, T5 | `ci.it.test.ts › AC-10: one commit on devdigest/ci, PR to base, installation recorded` |
| AC-11 | T3, T5 | `ci.it.test.ts › AC-11: reset is true without an open PR, false with one` |
| AC-12 | T5, T12 | `ci.it.test.ts › AC-12: files action records the installation`; `ExportWizard.test.tsx › AC-12: zip has the same paths` |
| AC-13 | T12 | `ExportWizard.test.tsx › AC-13: success screen and failure keeps choices and offers zip` |
| AC-14, AC-15, AC-16, AC-17, AC-18 | T4 | `ci.test.ts › AC-14…AC-18: workflowYaml` |
| AC-19 | T7 | `ci.it.test.ts › AC-19: verdict from result and job outcome` |
| AC-20 | T7 | `ci.it.test.ts › AC-20: run stored once as agent_runs + ci_runs; skipped when stored; updated on re-run` |
| AC-21 | T6, T7 | `ci.it.test.ts › AC-21: fork and foreign-event runs ignored, GitHub PR number preferred, no ingest endpoint (404)` |
| AC-22 | T7 | `ci.it.test.ts › AC-22: statuses; skipped, cancelled and result-less success not stored` |
| AC-23 | T6, T7 | `ci.it.test.ts › AC-23: failing repo named, others read, nothing stored for it` |
| AC-24 | T9, T10 | `CiRunsView.test.tsx › AC-24: GLOBAL group, columns, "—" for unknown` |
| AC-25 | T10 | `CiRunsView.test.tsx › AC-25: loading, error, empty, refresh, 60 s poll` |
| AC-26 | T13 | `CiTab.test.tsx › AC-26: rows with version, last run or "Waiting for first run", active count` |
| AC-27 | T13 | `CiTab.test.tsx › AC-27: 10 newest runs of this agent` |
| AC-28 | T13 | `CiTab.test.tsx › AC-28: save on select, "any" has no segment`; `AgentEditor.test.tsx › AC-28: Config save keeps the new Fail CI on` |
| AC-29 | T11, T13 | `CiTab.test.tsx › AC-29: Update CI config preselects an installation, disabled without one` |
| AC-30 | T8, T9 | `bash -n scripts/dev.sh`; тексти hint — візуально; помилка "runner не зібрано" вже є (`runner-bundle.ts:L18`), нового тесту не потрібно |
| EC-1 | T5 | `ci.it.test.ts › EC-1: slug fixed at first export, unique per repo, fallback for empty slug` |
| EC-2 | T6, T7 | `ci.it.test.ts › EC-2: failed job without a valid result is listed with empty values` |
| EC-3 | T12 | `ExportWizard.test.tsx › EC-3: success screen mentions skipped fork/Dependabot jobs` |
| EC-4 | T4, T7 | `ci.test.ts › EC-4: per-agent concurrency group and job name`; `ci.it.test.ts › two agents keep separate runs` |
| NFR-1 | T2 | `grep -c "CREATE TABLE" server/src/db/migrations/0016_*.sql` = 0; `package.json` без змін |
| NFR-2 | T1, T5 | `ci.it.test.ts › NFR-2: workflow over 100000 chars rejected (422)`; в export/ingest немає LLM-виклику |
| NFR-3 | T1, T3, T9, T11 | `server/test/eval/vendor-shared-sync.test.ts`; `ExportWizard.test.tsx › NFR-3: keyboard` |
| NFR-4 | — | ручний крок користувача (нижче) |

## Verification
| Package | Command |
|---|---|
| server | `cd server && pnpm typecheck` · `pnpm exec vitest run --exclude '**/*.it.test.ts'` · `pnpm exec vitest run .it.test` (Docker) · `pnpm exec vitest run test/eval/vendor-shared-sync.test.ts` |
| reviewer-core | `cd reviewer-core && npm run typecheck && npm test` (зачеплено змінами `server/src/vendor/shared`) |
| client | `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run` (у worktree так, не `pnpm`); перед завершенням `pnpm build` на вільному :3000 |
| scripts | `bash -n scripts/dev.sh` |
| agent-runner | `git diff --stat -- agent-runner` має бути порожнім |
| Visual | скріншоти (headless Chrome, рецепт API :3201 / web :3200 із `client/INSIGHTS.md`) кроків 1-4 візарда і вкладки CI проти `specs/designs/SPEC-05/*.png`; для preview потрібен зібраний runner; на dev DB виконати `pnpm db:migrate`, нічого не мутувати (без Install) |

**NFR-4 вручну (користувач, наприкінці):**
1. Підготувати fine-grained токен (Contents, Pull requests, Workflows: write; Actions: read) у Settings і імпортувати тестовий репозиторій. У worktree: `cd agent-runner && pnpm install && pnpm build`, потім `./scripts/dev.sh`. Агент має бути на `openrouter`.
2. Експортувати агента через візард (Open a PR), змерджити export-PR, додати `OPENROUTER_API_KEY` у Actions secrets.
3. Відкрити PR з тієї ж репозиторної гілки зі свідомо ризикованою зміною та дочекатися job. Перевірити, що запуск з'явився на сторінці CI Runs.
4. Факт 1: після рев'ю `REQUEST_CHANGES` від `github-actions[bot]` запушити чисту зміну, щоб наступний рев'ю не блокував. З'ясувати, чи старий "changes requested" усе ще блокує merge (у репозиторії з required reviews).
5. Факт 2: у Settings → Branches → Branch protection → Require status checks перевірити, що в пошуку є саме `devdigest-review-<slug>` (назва job). Записати обидва факти (через `/engineering-insights`).

## For reviewers
- Безпека: `ingest` бере тільки runs власного workflow-файлу інсталяції, `event === 'pull_request'`, `head_repo === repo` (fork ніколи); немає ендпойнта, що приймає результат; PR-номер перевагою з GitHub; артефакт валідується `CiResultArtifact`, показується як текст.
- Безпека: `workflow` — єдиний вільний текст, потрапляє лише у вміст workflow-файлу (1–100 000 символів); шляхи й slug генерує сервер (`a-z0-9-`), назви/промпти агента не додають ключів у маніфест (`agentYaml` через `JSON.stringify`).
- Безпека: workflow бере `.devdigest/` з base-коміту, пропускає fork і Dependabot, має лише `contents: read` + `pull-requests: write`; перевірте, що `find ... -delete` стосується тільки `.devdigest/agents`.
- Архітектура: нові запити лише в `ci/repository.ts`; `service.ts` без Drizzle; `modules/runs` не імпортується, `agent_runs` пишеться з `ci/repository.ts`.
- Архітектура: `commitFiles.reset` — єдина зміна адаптера; клієнт читає `default_branch` із `Repo`.
- Узгодженість: назва перевірки `devdigest-review-<slug>` задана в `workflowYaml` (T4) і дублюється в тексті успішного екрана (T12), тримати разом.
- Клієнт: тільки `import type` з `@devdigest/shared`; `CiRunsTable` у `src/components/ci-runs`; без `index.ts` та нових `helpers.ts`; усі тексти через `next-intl`.
- Ризик злиття із SPEC-04 (`emdash/multi-agens-review-74u4e`): міграція 0016 і `client/src/vendor/ui/nav.ts` (GLOBAL-група). Хто мерджить другим, перегенеровує міграцію `drizzle-kit generate` (не руками) і вручну зводить `nav.ts`.

## Open questions
Defaults accepted by the user with the plan (2026-12-20).
- Старі рядки `ci_runs` (до T2) без `agent_run_id`, і старі інсталяції без `slug` — за замовчуванням: рядок без `agent_run_id` вважається "ще не збереженим" і перезаписується при ingest; інсталяція без slug ігнорується при ingest, а повторний експорт дає їй slug.
- `agent_runs.status` для CI-запусків — за замовчуванням `'done'` / `'failed'` (як у локальних запусків), а `succeeded / no_findings / failed` лише в `ci_runs.status` (AC-22); так не ламаємо читачів `agent_runs` в інших модулях.
- 404 на workflow-файл — вирішено: перевірка `repos.get`, див. T6.
- Видалити `POST /ci-runs/ingest` (його не використовує клієнт, `GET /ci-runs` робить ingest) — за замовчуванням видалити.
- Вкладка CI читає GitHub раз при відкритті, без опитування (опитування є лише на сторінці CI Runs).

## Research requests
none

## Recommendations
- Preview віддає runner-файли з порожнім `contents` (~1,6 МБ не їде на кожну регенерацію) — why: AC-6 і так не показує їх вміст — impact: уже враховано в T5, `files`/`open_pr` повертають повні файли.
- Узяти `run_started_at` замість нової колонки для розпізнавання повторного запуску — why: `html_url` не змінюється при re-run, а NFR-1 забороняє зайві колонки — impact: уже в T7.

## Execution mode
- Chosen by the user (2026-12-20): multi-agent, through `/run-plan`.
- Task groups: G1 = T1–T4 (shared + backend foundation) · G2 = T5–T8 (backend: service, actions-client, ingest, dev.sh; після G1, не паралельно з ним: спільні типи) · G3 = T9–T10 (client foundation + CI Runs; після T1, паралельно з G2: так) · G4 = T11–T13 (візард + вкладка CI; після G3)
