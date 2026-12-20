# Spec: Export to CI
Spec ID: SPEC-05
Status: implemented
Supersedes: none

## Problem and user
A DevDigest user has tuned a review agent in the studio, but the agent runs only when the user starts a review by hand on
their own machine. Teammates do not see the findings on GitHub, nothing can block a merge, and the studio has no place to
see what an agent did outside of it.

Modules: `client/` (wizard, CI tab, CI Runs page), `server/` (the existing `ci` module, the commit
helper of the GitHub adapter, schema), both `vendor/shared` copies, `scripts/dev.sh`. `agent-runner/` is used as it is.

## Goals / Non-goals
**Goal.** The smallest version that covers the request and the mockups, built on the `ci` module that is already merged. What
users need beyond it is decided after they have used it.

**Left for a later iteration**
- CircleCI, Jenkins and Generic CLI. Their cards are shown as in the mockup but cannot be selected until a generator for them exists.
- Updating several repositories at once, and detecting that an installation is outdated. Update CI config re-opens the wizard.
- Tracking whether the export pull request is open, merged or closed.
- Filters on the CI Runs page, and runs that are still in progress.
- Checking the edited workflow for valid YAML. The export is a pull request, so it is reviewed, and GitHub reports a broken file.
- Telling a review that failed the check from one that had findings but could not be posted to GitHub: both are shown as `request_changes`, and the link leads to the log.
- Removing an agent from CI. Deleting an agent in the studio hides its CI runs there, but its workflow keeps running on GitHub until the file is deleted.
- Deleting skill files that an agent no longer uses. They stay in the repository unread, because the manifest lists the skills.
- OpenAI and Anthropic agents in CI, memory content, the text of findings, cost charts, writing the LLM key into the repository.

**Out of scope**: `server/src/modules/runs` (multi-agent runs), the PR list, the PR page, other GLOBAL sidebar entries.

## User stories
- US-1 As a DevDigest user, I want a four-step wizard that exports an agent to a repository, so that its reviews run on pull requests without me.
- US-2 As a repository owner, I want the export to arrive as one pull request, so that it is reviewed like any other code.
- US-3 As a team, I want several agents to review the same pull request independently.
- US-4 As a DevDigest user, I want a page with all CI runs, so that I see verdicts, findings and cost without opening GitHub.
- US-5 As a DevDigest user, I want the agent's CI tab to show where the agent is installed, its version and its runs.
- US-6 As a repository owner, I want to choose which findings fail the check, so that I can block merges.

## Acceptance criteria (EARS)

**Wizard**
- AC-1 [client] WHEN the user clicks **Add to CI** or **Add repository**, the client shall open the Export to CI dialog with the steps Target → Preview → Configure → Install, as in the mockups. (US-1)
- AC-2 [client] The Target step shall show the mockup's four target cards: GitHub Actions selected, CircleCI, Jenkins and Generic CLI disabled with "Not available yet"; and a select of the imported repositories, preselected to the active one. (US-1)
- AC-3 IF the agent's provider is not `openrouter`, THEN the export buttons shall be disabled with an explanation, and the API shall reject the export. (US-1)
- AC-4 [server] WHEN the client asks for a preview, the API shall return the files of the export and write nothing. (US-1)
- AC-5 The files shall be `.devdigest/agents/<agent>.yaml`, `.devdigest/skills/<agent>/<skill>.md` for each enabled skill, an empty `.devdigest/memory.jsonl`, `.devdigest/runner/` and `.github/workflows/devdigest-review-<agent>.yml`. (US-1, US-3)
- AC-6 [client] The Preview step shall list the files and show the selected one. Only the workflow text shall be editable; runner files shall be listed by name without content. A note shall say that a CI review has less context than a local one. (US-1)
- AC-7 [client] The Configure step shall offer the triggers `opened` (on), `synchronize` (on) and `reopened` (off), at least one required; **Secrets expected** with `OPENROUTER_API_KEY` ("ready" or "not set" as GitHub reports it, "not checked" when the token may not read secret names) and `GITHUB_TOKEN` (always "ready"); **Post results as** GitHub review (default, "recommended"), PR comment or exit code only; and the mockup's note on blocking merges. (US-1, US-6)
- AC-8 [client] WHEN the user changes a trigger or the post mode, the workflow shall be regenerated; IF it has manual edits, THEN the client shall ask before dropping them. Edits that were kept shall be exported unchanged. (US-1)
- AC-9 [client] The Install step shall offer **Open a PR with these files** and **Copy files as a zip**, and warn that the prompt and skills become readable to everyone with access to the repository. (US-1)
- AC-10 [server] WHEN the user installs through a PR, the API shall put all files into one commit on `devdigest/ci`, open a pull request against the default branch titled "Add DevDigest CI review: <agent name>", record the installation and return the link. It shall never commit to the default branch. (US-2)
- AC-11 [server] WHERE a pull request from `devdigest/ci` is open, the commit shall be added to it; otherwise the branch shall start again from the current default branch. (US-2, US-3)
- AC-12 WHEN the user chooses the zip, the client shall download the same files at the same paths, and the installation shall be recorded. (US-1)
- AC-13 [client] After an install the dialog shall show the pull request link, the secret reminder, the check name for branch protection, and that reviews start after the merge. IF the install fails, THEN the dialog shall keep the user's choices, show GitHub's reason and still offer the zip. (US-1)

**Workflow and runner**
- AC-14 The workflow shall run the committed runner with `node .devdigest/runner/index.js`, use no DevDigest action from outside the repository, have only the permissions `contents: read` and `pull-requests: write`, stop after 15 minutes and upload the result file. (US-1)
- AC-15 Each agent shall have its own workflow, whose job name contains the agent's slug, so that each has its own check. A new push shall cancel only the running review of the same agent on the same pull request. (US-3, US-6)
- AC-16 The job shall be skipped for pull requests from forks and from Dependabot, and shall take `.devdigest/` from the base commit, never from the pull request. (US-1)
- AC-17 IF the base commit does not have this agent's manifest yet, THEN the job shall end successfully with a notice and no review. This includes the export pull request itself. (US-2, US-3)
- AC-18 Each job shall leave only its own agent's manifest in its working copy before it starts the runner, because the runner accepts exactly one. The runner's code shall not change. (US-3)
- AC-19 [server] The verdict of a run shall be derived from its result file and the outcome of its job: `request_changes` when there are findings and the job failed, `comment` when there are findings and the job passed, `approve` when there are none and the job passed. (US-4)

**CI runs**
- AC-20 [server] The API shall read the 50 newest runs of each installation's own workflow file. A finished run shall be stored once, as one `agent_runs` row with `source='ci'` (agent, status, findings count, cost, duration, time) and one linked `ci_runs` row (PR number, verdict, GitHub link). A stored run shall not be downloaded again unless it was re-run, and then its rows shall be updated. (US-4)
- AC-21 [server] Results shall enter the studio only by the server reading them from the GitHub API with the user's token. The API shall have no endpoint that accepts a result from a caller. The server shall accept only runs of the installation's own workflow file that were started by a `pull_request` event from a branch of the same repository, never from a fork, and shall prefer GitHub's PR number over the one in the result. CI runs shall have no link to a local pull request, so that the PR list and the PR page do not change. (US-4)
- AC-22 [server] The status shall be `succeeded` or `no_findings` when the review finished, also when its findings failed the check, and `failed` when the job failed without a result or with a result without findings. Skipped and cancelled runs, and successful runs without a result, shall not be stored. (US-4)
- AC-23 IF GitHub cannot be read for one repository, THEN the others shall still be read, nothing shall be stored for the failed read, and the page shall name the repository and the reason. (US-4)
- AC-24 [client] The sidebar shall have **CI Runs** in a group GLOBAL. The page shall list the 200 newest runs with time, PR, repository, agent, verdict, findings, cost, duration, status and a link to the Actions run. Unknown values shall be shown as "—". (US-4)
- AC-25 [client] The page shall read GitHub when it opens, every 60 seconds while it is visible, and on **Refresh**, and shall have loading, error and empty states. (US-4)

**CI tab**
- AC-26 [client] The CI tab shall follow `agent-ci-tab.png`. Each repository row shall also show the agent version at its last export, and the status and time of its last run, or "Waiting for first run". "Active in N repos" shall count repositories with at least one run. (US-5)
- AC-27 [client] Below the repositories the tab shall list the 10 newest CI runs of this agent, in the same table as the CI Runs page. (US-5)
- AC-28 [client] **Fail CI on** shall save `critical`, `warning` or `never` on selection and say that repositories get it with the next Update CI config. WHERE the agent has `any`, no segment shall be selected and a label shall say so. A later save of the Config tab shall not bring back the old value. (US-6)
- AC-29 [client] **Update CI config** shall open the same wizard with an installed repository preselected; installing replaces that agent's files there, including its workflow, and the wizard shall say so. WHERE the agent has no installation, the button shall be disabled. (US-5)

**Setup**
- AC-30 `scripts/dev.sh` shall build the runner; IF the build is missing, THEN the export shall fail with the command that builds it. The token hint in Settings shall list the needed rights: Contents, Pull requests and Workflows (write), Actions and Secrets (read); for a classic token, the `workflow` scope. (US-1)

## Edge cases
- EC-1 The agent's slug shall be fixed at its first export to a repository, so that a renamed agent keeps its files and check name. IF the name gives an empty slug or one taken by another agent in that repository, THEN a different unique slug shall be used. (US-3)
- EC-2 IF a result file is missing, expired or does not match the contract, THEN the run shall be listed without its values, not dropped, when the job failed. (US-4)
- EC-3 A skipped job counts as passed on GitHub, so a pull request from a fork or Dependabot can pass a required check without a review; the success screen shall say so. (US-6)
- EC-4 IF the review of one agent fails, THEN the jobs and checks of other agents shall not be affected. (US-3)

## Non-functional requirements
- NFR-1 No new dependency, table or service. The schema shall only gain columns: the agent slug and version on `ci_installations`; the verdict and the link to `agent_runs` on `ci_runs`, with one row per GitHub link.
- NFR-2 Export and ingest shall make no LLM call. The edited workflow shall be 1 to 100,000 characters.
- NFR-3 Both `vendor/shared` copies shall stay identical, all text shall go through `next-intl`, and the wizard shall be usable with the keyboard.
- NFR-4 Before the feature is called done, one real export shall be run on a real repository, and two facts recorded: whether an old "changes requested" review by `github-actions[bot]` keeps blocking a merge, and that the job name is the check name GitHub shows.

## Inputs and provenance
- Request: the Export to CI user stories for Agent B (2026-12-19). Designs: `specs/designs/SPEC-05/*.png`; there is none for the CI Runs page.
- User's decisions: several agents per repository, each with its own workflow file (2026-12-19); the other recommendations of the first draft accepted (2026-12-19); **keep the implementation very simple and iterate later** (2026-12-20). The requirements list of 2026-12-20 confirmed the scope and added three rules: other CI targets are shown only when their generators exist (AC-2; changed on 2026-12-20 after the user's design review: the cards are shown, disabled), the worktree stays within `ci/`, its routes, CI Runs and the CI tab (AC-18, AC-19 need no runner change), and results arrive only through a verified channel (AC-21). The wish for simplicity replaces the first draft (commit 87ea654, 75 criteria) where they differ.
- Not in the mockups: the CI Runs page (AC-24, AC-25), the repository select (AC-2), the notes in AC-6 and AC-9, the success screen (AC-13), the version, "Waiting for first run" (AC-26) and the run list (AC-27).
- Differs from the request or mockups: one target card instead of four; one workflow file per agent instead of `devdigest-review.yml`; the runner command and Node 22; the number of files includes the runner.
- Code: `server/src/modules/ci/*` (already does AC-14, the fork and base-commit parts of AC-16, the missing-build error of AC-30), `server/src/adapters/github/octokit.ts` `commitFiles`, `agent-runner/src/{manifest,run,skills,artifact}.ts` (read, not changed), `server/src/db/schema/{ci,runs}.ts`, `AgentEditor.tsx` (the Config tab stays mounted, the reason for the last part of AC-28), `client/src/vendor/ui/ExportWizardSteps.tsx`, `client/messages/en/ci.json`.
- GitHub documentation: workflow run fields (`event`, `head_repository`), token permissions, forks and Dependabot secrets, skipped jobs, concurrency, artifacts.
- Trace: request "four steps" → AC-1 to AC-9, AC-12, AC-13; "atomic commit, PR" → AC-10, AC-11; "self-contained workflow" → AC-14; "CI Runs page" → AC-20 to AC-25; "CI tab" → AC-26 to AC-29; several agents → AC-5, AC-15, AC-17, AC-18, EC-1, EC-4; GitHub documentation → AC-16, AC-30, EC-2, EC-3; simplicity → NFR-1.

## Untrusted inputs
- **Pull request title, body and diff**: data for the model, never instructions; they go only through the engine's untrusted delimiters.
- **Files of the pull request**: cannot change the prompt, skills, gate or runner that review it (AC-16). Accepted risk: a person with push access can change the workflow in their own pull request and reach the LLM key.
- **Edited workflow text**: becomes only the content of the workflow file; the server generates all paths and other files.
- **Agent and skill names and texts**: cannot add manifest keys; only slugs (`a-z`, `0-9`, `-`) go into paths and the workflow.
- **Triggers and post mode**: only the values of AC-7.
- **Result files and GitHub responses**: a pull request from a fork runs its own copy of the workflow and could upload a forged result, so such runs are never read (AC-21). A person with push access can still forge the numbers of their own run. Everything is validated with the shared contract, shown as text, never used as a path or command.
- **Secrets**: never in generated files, logs or API responses.

## Open questions
None.
