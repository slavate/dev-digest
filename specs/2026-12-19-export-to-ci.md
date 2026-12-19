# Spec: Export to CI
Spec ID: SPEC-05
Status: draft
Supersedes: none

## Problem and user
A DevDigest user has tuned a review agent in the studio, but the agent runs only when the user starts a review by hand on
their own machine. Pull requests opened while the studio is closed are not reviewed, teammates do not see the findings
on GitHub, and nothing can block a merge. The studio also has no place to see what an agent did outside of it: the **CI** tab of an
agent is a "coming soon" placeholder and the **CI Runs** page does not exist.

Modules: `client/` (Export Wizard, CI tab, CI Runs page, sidebar), `server/` (`ci` module, GitHub adapter, schema),
`agent-runner/` (manifest selection, result file), both `vendor/shared` copies, `scripts/dev.sh`.

## Goals / Non-goals
**Goals**
- A ready agent can be installed into a repository's GitHub Actions from its CI tab in four steps.
- Every change to the target repository arrives as a pull request; nothing is written to its default branch directly.
- The target repository needs nothing from outside to run the review except the standard GitHub actions and the LLM key.
- Several agents can review the same pull request in one repository, each independent of the others.
- Results of CI reviews are visible in the studio: on the CI Runs page and on the agent's CI tab.

**Non-goals**
- Working configs for CircleCI, Jenkins and Generic CLI. Their cards are visible but disabled.
- The multi-agent run service (`server/src/modules/runs`) and the PR list, PR page and PR run history.
- Importing the text of CI findings. The studio shows counts and links to GitHub.
- Memory content: `.devdigest/memory.jsonl` is exported empty.
- Parity of context with a local review: repo map, callers, PR intent and Project Context docs do not reach the CI review (SPEC-01 excludes the docs).
- Writing the LLM key into the target repository's secrets.
- A "Remove from CI" action and automatic clean-up of target repositories.
- Running OpenAI or Anthropic provider agents in CI.
- Charts of CI cost (P4).
- Editing or deleting reviews and comments posted by earlier CI runs.
- Coordinating two separate DevDigest installations that export to the same repository.
- The other GLOBAL sidebar entries of the mockups (Memory, Multi-Agent Review, Agent Performance).

## User stories
- US-1 As a DevDigest user, I want a four-step wizard that exports an agent to a repository, so that its reviews run on pull requests without me.
- US-2 As a repository owner, I want the exported configuration to arrive as one reviewable pull request, so that it is reviewed like any other code.
- US-3 As a team, I want several agents to review the same pull request independently, so that a failure or a setting of one does not affect another.
- US-4 As a DevDigest user, I want a page with all CI runs, so that I can see verdicts, findings and cost without opening GitHub.
- US-5 As a DevDigest user, I want the agent's CI tab to show where the agent is installed, which version and with what result, so that I know its state.
- US-6 As a DevDigest user, I want to push a changed agent to the repositories where it is installed, so that CI does not run an old version.
- US-7 As a repository owner, I want to choose which findings fail the check, so that I can block merges.
- US-8 As a repository owner, I want the review job to resist untrusted pull requests, so that the LLM key and the reviewer's settings are protected.

## Acceptance criteria (EARS)

**Wizard: opening and Target**
- AC-1 [client] WHEN the user clicks **Add to CI** or **Add repository** on the CI tab, the client shall open the Export to CI dialog with the steps Target → Preview → Configure → Install, the subtitle "Run {agent name} automatically on pull requests", **Back** from step 2 on, **Continue** on steps 1–3 and **Install** on step 4. (US-1)
- AC-2 [client] The Target step shall show four cards: GitHub Actions (selected, "recommended"), CircleCI, Jenkins and Generic CLI. The last three shall be disabled, marked "coming soon", and not selectable by mouse or keyboard. (US-1)
- AC-3 [client] The Target step shall show a **Target repository** select with the repositories imported into the studio, preselected to the active repository. (US-1)
- AC-4 [client] WHERE the agent is already installed in the selected repository, the Target step shall say so and say that Install replaces that agent's workflow file, including edits made by hand. (US-1, US-6)
- AC-5 [server] IF an export or preview names a target other than GitHub Actions, or a repository that is not imported into the workspace, THEN the API shall reject it with an error that names the reason, and shall write nothing. (US-1)
- AC-6 IF the agent's provider is not `openrouter`, THEN the CI tab shall disable Add to CI, Add repository and Update CI config with an explanation and a link to the Config tab, and the API shall reject export and update for that agent with a validation error. (US-1)

**Wizard: Preview**
- AC-7 [server] WHEN the client requests a preview for an agent, repository, triggers and post mode, the API shall return the list of files an export would commit, and shall create no installation, branch, commit or pull request. (US-1)
- AC-8 The generated files shall be:
  - `.devdigest/agents/<agent-slug>.yaml`: the manifest;
  - `.devdigest/skills/<agent-slug>/<skill-slug>.md`: one per skill enabled both globally and on the agent, in the agent's order;
  - `.devdigest/memory.jsonl`: empty;
  - `.devdigest/runner/`: every file of the runner build;
  - `.github/workflows/devdigest-review-<agent-slug>.yml`: the workflow. (US-1, US-3)
- AC-9 [client] The Preview step shall list these files under "Files to create", open the workflow first, and show the content of the selected file. The runner shall be one read-only entry with its number of files and total size instead of its content. (US-1)
- AC-10 [client] Only the workflow file shall be editable, with an "editable" mark; its path shall not be editable. All other files shall be read-only. (US-1)
- AC-11 [client] The Preview step shall state that a CI review sees only the prompt, skills, diff and PR description, so its findings can differ from a local review. (US-1)

**Wizard: Configure**
- AC-12 [client] The Configure step shall offer the triggers `pull_request:opened` (on), `pull_request:synchronize` (on) and `pull_request:reopened` (off), and **Post results as**: GitHub review (selected, "recommended"), PR comment, None (exit code only). (US-1)
- AC-13 [client] WHILE no trigger is selected, Continue shall be disabled. (US-1)
- AC-14 [client] The Configure step shall show the note of `wizard-3-configure.png`: to block merges, set Fail CI on, then add a required status check in branch protection; no GitHub App is needed. (US-7)
- AC-15 [client] WHEN the user changes a trigger or the post mode and the workflow has no manual edits, the client shall regenerate the workflow from the new choice. (US-1)
- AC-16 [client] WHEN the user changes a trigger or the post mode and the workflow has manual edits, the client shall ask for confirmation first; on confirm the workflow is regenerated and the edits are dropped, on cancel the choice and the edits stay as they were. (US-1)
- AC-17 WHERE the workflow has manual edits that were not dropped by AC-16, the edited text shall be what is committed or zipped, unchanged. (US-1)

**Wizard: Install**
- AC-18 [client] The Install step shall offer **Open a PR with these files** (selected, "recommended", with the repository, the PR title "Add DevDigest CI review" and the number of files) and **Copy files as a zip** ("add them manually"), and a link to GitHub's official documentation on Actions secrets. (US-1, US-2)
- AC-19 [client] The Install step shall tell the user to add `OPENROUTER_API_KEY` to the repository's Actions secrets, with a link to that repository's secrets page, and shall warn that the system prompt and the skills become readable to everyone with access to the repository. (US-1, US-8)
- AC-20 [server] WHEN the user installs through a PR, the API shall put all files into one commit on the branch `devdigest/ci`, open a pull request against the repository's default branch, record the installation, and return the pull request's URL. It shall never commit to the default branch. (US-2)
- AC-21 [server] WHERE an open pull request from `devdigest/ci` exists, the API shall add its commit on top of that branch and return that pull request, keeping the files of other agents and commits made by people. (US-2, US-3)
- AC-22 [server] WHERE no open pull request from `devdigest/ci` exists but the branch does, the API shall rebuild the branch as one commit on the current tip of the default branch. (US-2)
- AC-23 [server] WHEN an export or update commits an agent's files, the same commit shall delete files under `.devdigest/skills/<agent-slug>/` that the new version no longer has, and shall touch no other agent's manifest, skills or workflow. (US-3, US-6)
- AC-24 [client] WHEN the user installs through a zip, the client shall download one zip with the same files at the same paths, and the API shall record the installation. (US-1)
- AC-25 [client] WHILE an install is running, Install and Back shall be disabled and the button shall read "Installing…". (US-1)
- AC-26 [client] WHEN an install succeeds, the dialog shall show: a link to the pull request (PR path), the secret reminder of AC-19, the check name to add in branch protection, the fact that reviews start after the pull request is merged, and **Close**. (US-1, US-7)
- AC-27 [client] IF opening the pull request fails, THEN the dialog shall stay open with all choices and edits, show the reason, and offer **Copy files as a zip** and a retry. (US-1)

**Generated workflow**
- AC-28 The workflow shall run the committed runner directly with `node .devdigest/runner/index.js` on Node 22 and shall use no DevDigest action from a marketplace or another repository. The standard GitHub actions it uses (`actions/checkout`, `actions/setup-node`, `actions/upload-artifact`) shall be at v4. (US-1)
- AC-29 The workflow shall tell the runner which agent to run (`DEVDIGEST_AGENT=<agent-slug>`) and how to post (`DEVDIGEST_POST_AS`), and shall upload `devdigest-result.json` as an artifact when the runner wrote one, whatever the job's result. (US-1, US-3, US-4)
- AC-30 The job of each agent shall have a name that contains the agent slug and is unique in the repository, so that each agent has its own check for branch protection. The name shall not change when the agent is renamed. (US-3, US-7)
- AC-31 WHEN a new commit arrives on a pull request, the workflow shall cancel the still running review of the same agent on the same pull request, and shall not cancel runs of other agents or other pull requests. (US-3)
- AC-32 The workflow shall request only `contents: read` and `pull-requests: write`, and shall stop after 15 minutes. (US-8)
- AC-33 WHERE the pull request comes from a fork or is opened by Dependabot, the review job shall be skipped. (US-8)
- AC-34 The review shall use `.devdigest/` as it is on the pull request's base commit, never the pull request's own version. (US-8)
- AC-35 IF the base commit has no runner or no manifest of this workflow's agent, THEN the job shall end successfully with a notice, without a review. This covers the export pull request itself, also when another agent is already installed. (US-2, US-3)

**Runner**
- AC-36 [agent-runner] WHERE `DEVDIGEST_AGENT` is set, the runner shall load exactly `.devdigest/agents/<that slug>.yaml` and ignore all other manifests. (US-3)
- AC-37 [agent-runner] IF the manifest named by `DEVDIGEST_AGENT` is missing, or the value has characters other than `a-z`, `0-9` and `-`, THEN the runner shall exit with code 1, name the problem in the log, post nothing and write no result. (US-3, US-8)
- AC-38 [agent-runner] WHERE `DEVDIGEST_AGENT` is not set, the runner shall behave as before: it shall accept exactly one manifest. (US-3)
- AC-39 [agent-runner] The result file shall also carry the agent slug, the verdict and the number of findings at or above the gate. The verdict shall be computed without the model's own verdict: `request_changes` when a finding reaches `ci_fail_on`, `approve` when there are no findings, `comment` otherwise. (US-4)
- AC-40 [shared] The new result fields shall be optional, so that a result file without them still parses. (US-4)
- AC-41 Every review and comment posted to a pull request shall start with the agent's name, because all agents post as the same GitHub user. (US-3)
- AC-42 A skill's text shall reach the model in the same form as in a local review: its name as a heading, then its body. (US-1)

**Ingest of CI runs**
- AC-43 [server] The API shall read runs per installation, from that installation's own workflow file in its repository, and shall attribute each run to that installation and its agent. (US-3, US-4)
- AC-44 [server] WHEN a review run has finished, the ingest shall store exactly one `agent_runs` row with `source='ci'`, the agent, status, findings count, gate count, cost, duration and start time, and one linked `ci_runs` row with the GitHub run ID, repository, PR number, verdict and link. (US-4)
- AC-45 [server] The `agent_runs` row of a CI run shall have no link to a local pull request, so that CI runs do not appear in, or change the numbers of, the PR list, the PR run history and multi-agent runs. (US-4)
- AC-46 [server] WHEN the same GitHub run is read again, the ingest shall update its rows and add none; a re-run of the job shall replace the values of the earlier attempt. (US-4)
- AC-47 [server] WHILE a GitHub run is queued or in progress, it shall be stored only as a `ci_runs` row with the status Running; its `agent_runs` row shall appear when it finishes. (US-4)
- AC-48 [server] The ingest shall read every run created since the installation, over as many result pages as needed, and shall not download again the result of a finished run it already has, unless the run has a newer attempt. (US-4)
- AC-49 [server] The status of a run shall be derived as follows (US-4):
  - result present and the job succeeded, or failed because the gate was reached: `succeeded`, or `no_findings` when there are none;
  - no result and the job failed or timed out: `failed`, with unknown verdict, findings and cost;
  - result present, the gate not reached, and the job failed: `failed`, with the findings and cost of the result;
  - the job was skipped or cancelled, or succeeded without ever having a result: not listed.
- AC-50 [server] IF GitHub cannot be read for one repository, THEN the ingest shall continue with the others, keep all stored runs, and return which repositories failed and why. (US-4)

**CI Runs page**
- AC-51 [client] The sidebar shall have a group GLOBAL with one entry, **CI Runs**, that opens `/ci-runs`. (US-4)
- AC-52 [client] The page shall list runs newest first with: time, PR number, repository, agent, verdict, findings count, cost, duration, status, and a **View** link to the GitHub Actions run. The PR number shall link to the pull request on GitHub. (US-4)
- AC-53 [client] The page shall have filters for period ("Last 7 days", preselected; "Last 30 days"; "All time"), agent, repository and status. The filters shall be kept in the URL, so that a reload or a shared link shows the same list. (US-4)
- AC-54 [client] WHEN the page opens, it shall show the stored runs first and then read GitHub; WHILE the page is visible it shall read GitHub again every 60 seconds, and at once on **Refresh**. (US-4)
- AC-55 [client] The page shall have these states: loading, error with retry, "No CI runs yet" when nothing is stored, and a separate message when the filters match nothing. (US-4)
- AC-56 [client] IF the last read of GitHub failed for some repositories, THEN the page shall keep the stored runs and show a notice that names these repositories and the reason; IF no GitHub token is configured, THEN the notice shall link to Settings. (US-4)
- AC-57 [client] An unknown value (cost, duration, findings, verdict) shall be shown as "—", never as 0. (US-4)

**CI tab**
- AC-58 [client] The CI tab shall show the heading **CI deployment**, the badge "Active in N repos", the buttons **Update CI config** and **Add to CI**, the **Fail CI on** card, one row per installation, and **Add repository**, as in `agent-ci-tab.png`. (US-5)
- AC-59 [client] An installation row shall show the repository, "GitHub Actions", the installed version, the status and the time of the last run. (US-5)
- AC-60 The status of an installation shall be: **PR open** or **PR closed** while its first pull request is not merged; **Waiting for first run** after the merge, or after a zip export, until a run is stored; then the status of the last stored run. (US-5)
- AC-61 [client] "Active in N repos" shall count installations whose pull request was merged or that have at least one stored run; WHERE N is 0, the badge shall be hidden. (US-5)
- AC-62 The installed version shall be the agent version of the last export that is in effect: merged, or zipped. WHILE a newer export waits in an open pull request, the row shall also show a link to that pull request. (US-5, US-6)
- AC-63 An installation shall be marked **outdated** when the manifest or skill files generated now differ from the last exported ones, including after a change of a linked skill that does not change the agent's version. A newer runner build alone shall not mark it. (US-5, US-6)
- AC-64 [client] Below the installations the tab shall show **Recent CI runs**: the 10 newest runs of this agent with PR, repository, verdict, findings, cost, duration, status and link, and **All runs**, which opens `/ci-runs` filtered to this agent. It shall refresh as in AC-54. (US-5)
- AC-65 [client] WHERE the agent has no installations, the tab shall show an empty message that points to Add to CI, and keep the Fail CI on card. (US-5)

**Fail CI on**
- AC-66 [client] The card shall offer **Critical**, **Warning +** and **Never**, bound to the agent's `ci_fail_on` values `critical`, `warning` and `never`, and shall save on selection. (US-7)
- AC-67 [client] WHERE the agent's value is `any`, no segment shall be selected and the card shall read "Any finding (set in Config)". (US-7)
- AC-68 WHEN Fail CI on changes, the agent's installations shall become outdated (AC-63); target repositories shall keep the old value until the update is merged. (US-6, US-7)
- AC-69 [agent-runner] The check of an agent shall fail when one of its findings is at or above its own `ci_fail_on`, in every post mode, whatever other agents found. (US-3, US-7)

**Update CI config**
- AC-70 [client] WHEN the user clicks Update CI config, the client shall list the outdated installations with their installed and new versions and ask for confirmation; WHERE none is outdated, the button shall be disabled with a reason. Installations with the status PR closed, and zip installations without a run, are not listed. (US-6)
- AC-71 [server] WHEN the user confirms, the API shall, for each listed repository, commit the agent's manifest, its skills and the current runner by the rules of AC-20 to AC-23, and shall leave every file in `.github/workflows/` as it is. (US-6)
- AC-72 [client] After an update the dialog shall show one result per repository: a link to the pull request or the error. A failure in one repository shall not stop the others. (US-6)

**Permissions and setup**
- AC-73 [client] The GitHub token hint in Settings shall list: Contents (read and write), Pull requests (read and write), Workflows (read and write), Actions (read), Metadata (read); for a classic token, the `workflow` scope. (US-1)
- AC-74 IF GitHub refuses the branch, commit or pull request, THEN the error shall contain GitHub's message and the list of permissions from AC-73. (US-1)
- AC-75 `scripts/dev.sh` shall build the runner before it starts the API. IF the build is missing at export, THEN the API shall reject the export or preview with the command that builds it. (US-1)

## Edge cases
- EC-1 IF an agent's name gives an empty slug (no Latin letters or digits) or the slug of another agent already installed in the same repository, THEN the export shall use a different slug that is unique in that repository. (US-3)
- EC-2 WHEN an agent is renamed, its existing installations shall keep their slug, file paths and check name; the new name shall reach the manifest and the posted reviews with the next update. (US-3)
- EC-3 IF two skills of one agent have the same or an empty slug, THEN their files shall get different names. (US-1)
- EC-4 WHERE two agents in one repository use the same skill, each shall have its own copy, so that an update of one agent does not change the prompt of the other. (US-3)
- EC-5 WHEN one agent's export or update brings a newer runner, the manifests and workflows of other agents already in the repository shall keep working with it. (US-3)
- EC-6 IF a second export or update for the same repository starts while one is running, THEN the API shall reject it with a message that an export is in progress. (US-1)
- EC-7 IF an export would commit exactly what the last export of this agent to this repository did, and that pull request is open or merged, THEN the API shall create no commit and shall return that pull request as already up to date. (US-2)
- EC-8 IF the commit succeeds but opening the pull request fails, THEN no installation shall be recorded, and a retry shall finish the export without a second branch. (US-2)
- EC-9 IF the edited workflow is empty or not valid YAML, THEN Continue on the Preview step shall be disabled with a message that gives the reason. (US-1)
- EC-10 [client] IF the user closes the wizard with manual edits in the workflow, THEN the client shall ask for confirmation before it drops them. (US-1)
- EC-11 [client] WHEN the user saves the Config tab after changing Fail CI on in the CI tab, the save shall not bring back the old value; changing Fail CI on shall not drop unsaved edits in the Config tab. (US-7)
- EC-12 [client] WHERE the Config tab has unsaved edits, the export shall use the saved configuration. (US-1)
- EC-13 IF the agent has no enabled skills, THEN the export shall contain a manifest with an empty skill list and no skill files, and the runner shall accept it. (US-1)
- EC-14 WHEN an agent is deleted, the delete confirmation shall name the repositories where it stays in CI; after the deletion its stored CI runs shall still be listed with the agent's name and repository, and its repositories shall no longer be read for it. (US-4, US-5)
- EC-15 WHILE an agent is disabled in the studio, its CI installations shall keep running and it can still be exported. (US-5)
- EC-16 IF the target repository is removed from the studio, THEN its installations and runs shall stay visible and be read further, and Update CI config shall report it as not imported. (US-5)
- EC-17 IF an update pull request is closed without merging, THEN the installation shall keep its earlier version and be outdated again. (US-6)
- EC-18 IF the result artifact has expired or cannot be read, THEN the run shall be listed with its status from GitHub and unknown values as "—". (US-4)
- EC-19 IF GitHub gives no pull request for a run, THEN the PR number shall come from the result file, or be "—" without one. (US-4)
- EC-20 IF a result file does not match the contract, or its agent slug differs from the installation's, THEN its values shall be ignored and the run listed as in EC-18. (US-4, US-8)
- EC-21 IF the review of one agent fails, THEN the jobs, posts and checks of the other agents on that pull request shall not be affected. (US-3)
- EC-22 A skipped job reports success to GitHub, so a pull request from a fork or Dependabot shall be able to pass a required check without a review; the Install success screen shall say so. (US-7, US-8)

## Non-functional requirements
- NFR-1 Limits: edited workflow at most 100,000 characters; result file at most 1 MB after unpacking. IF a limit is exceeded, THEN the API shall reject the export, or treat the result as unreadable (EC-18).
- NFR-2 The list of CI runs shall return at most 200 runs per request; WHERE more match, the page shall say that only the newest 200 are shown.
- NFR-3 Export, preview, update and ingest shall make no LLM call. Export shall be limited to 10 requests per minute.
- NFR-4 No new server dependency. The client shall add one YAML parser for EC-9 and shall build the zip with the `fflate` it already has.
- NFR-5 Both `vendor/shared` copies shall stay identical.
- NFR-6 The runner bundle shall contain all files of the build (1.6 MB today) and shall start in a repository whose own `package.json` has no `"type"` field.
- NFR-7 All visible text shall go through `next-intl`. The text of the mockups shall replace older text in `client/messages/en/ci.json` where they differ.
- NFR-8 The wizard, cards, Fail CI on and filters shall be usable with the keyboard alone; focus shall stay inside the open dialog and return to the button that opened it. Status and verdict shall not be shown by colour alone.
- NFR-9 `reviewer-core` shall stay free of I/O; its citation gate and injection guard shall apply to CI reviews unchanged.
- NFR-10 Before the feature is called done, two facts shall be checked on a real GitHub repository and recorded: whether an old "changes requested" review by `github-actions[bot]` keeps blocking a merge after a clean run, and that the job name of AC-30 is the check name GitHub shows. Until then no text in the product shall claim that a review alone blocks a merge.

## Inputs and provenance
**Sources**
- Request: the Export to CI user stories for Agent B, passed by the parent on 2026-12-19.
- Designs: `specs/designs/SPEC-05/agent-ci-tab.png`, `wizard-1-target.png`, `wizard-2-preview.png`, `wizard-3-configure.png`, `wizard-4-install.png`.
- User's answer: **Q16 → B**, several agents can review the same pull request in one repository, each with its own workflow, review, check and cost.
- User's answers of 2026-12-19 to the open questions of the draft: OQ-1 → keep separate files per agent; all other recommendations accepted. This confirms Q1 B, Q2 A, Q3 A, Q4 A, Q5 A, Q6 A, Q7 A, Q8 A, Q9 A, Q10 A, Q11 A, Q12 A, Q13 A, Q14 A, Q15 A, Q17 A, Q19 A, Q20 A, Q21 A, Q22 A, Q23 A, Q24 A, Q25 A, Q27 A, Q28 A; Q18 and Q26 as in the merged code; P1, P2, P3 accepted, P4 rejected; and OQ-3 to OQ-8 as proposed.
- Recommendations adapted while writing the draft: Q8 updates one agent's files only (Q16 B); Q24's verdict is written by the runner, which changes anyway for Q16 B, instead of being computed at ingest; Q28 lists all needed permissions, because RR1 did not settle which one GitHub reports as missing; Q9 leaves the runner build out of "outdated".
- Existing code, merged in ea1b5e9 and read for this spec: `server/src/modules/ci/*`, `server/test/ci.test.ts`, `server/test/ci.it.test.ts`. It already meets AC-28, AC-32, AC-34, EC-3, the fork part of AC-33, and the missing-build error of AC-75. Known gaps: the unknown-repository part of AC-5 (the it-tests export to repositories that are not imported), AC-6, AC-7, AC-8 (names), AC-10 (it marks all generated files editable), AC-17, AC-20 (base defaults to `main`), AC-22, AC-23, AC-29 (`DEVDIGEST_AGENT`), AC-30, AC-31, the Dependabot part of AC-33, the manifest part of AC-35, AC-42 (heading form), AC-43 to AC-50, EC-1, EC-2, EC-6 to EC-8, EC-14.
- Other code: `agent-runner/src/*`; `server/src/adapters/github/octokit.ts` (`commitFiles`, `openPullRequest`, `findOpenPr`); `server/src/db/schema/{ci,runs,agents,skills,repos}.ts`; `server/src/modules/reviews/repository/run.repo.ts` (`reapStaleRunningRuns`, `listRunsForPull`); `server/src/modules/reviews/run-executor.ts`; `server/src/modules/pulls/routes.ts` (cost sum); `server/src/modules/runs/repository.ts` (reads `agent_runs` by PR and by agent); `server/src/vendor/shared/contracts/eval-ci.ts`; `reviewer-core/src/output/to-review.ts`; `client/src/app/agents/[id]/**`, `ConfigTab.tsx` (its form resets only on `agent.id`, the reason for EC-11); `client/src/vendor/ui/nav.ts`; `client/messages/en/{ci,agents,settings}.json`; `scripts/dev.sh`.
- INSIGHTS: server 2026-12-19 (a second agent breaks the runner; do not re-copy `ci` files from upstream), server 2026-11-20 (null cost is not 0), client 2026-12-05 (build the full mockup), client 2026-12-13 (ask before building UI the design lacks), agent-runner Open Questions (`post_as` is not passed).
- Specs: SPEC-01 Non-goals (no docs in the CI runner), SPEC-03 (the CI tab was left a placeholder).
- RR1 → docs.github.com, fine-grained PAT permissions and OAuth scopes. RR2 → docs.github.com, workflow events, required status checks, concurrency. RR3 → docs.github.com REST, workflow runs and artifacts. RR4 → local build of `agent-runner` (three files, all needed; started on Node 24, not tested on 22). RR5 → GitHub releases and nodejs.org.

**UI that the mockups do not show**
- The layout of the CI Runs page (AC-52 to AC-57), version and outdated marks (AC-59, AC-62, AC-63), Recent CI runs (AC-64), the states PR open, PR closed and Waiting for first run (AC-60), the repository select (AC-3), "coming soon" (AC-2), the runner entry (AC-9), the context note (AC-11), the secret and visibility notes (AC-19), the success screen (AC-26), the update dialog (AC-70, AC-72).

**Where the spec differs from the mockups or the request**
- Workflow file name `devdigest-review-<agent-slug>.yml` instead of `devdigest-review.yml`, and a skill folder per agent (user's answer, OQ-1).
- `node .devdigest/runner/index.js` and Node 22 instead of `runner.mjs review --agent …` and Node 20: the real runner takes no arguments.
- The number of files includes the runner, so it is not 5.
- Card titles on the Target and Install steps are almost invisible in the mockups; normal text colour is used.

**Considered alternative for several agents.** The upstream branch `lesson-7-lab/multiagents-finish` (described by the parent, not read for this spec) keeps one `devdigest-review.yml` whose runner runs every manifest in one job. It keeps the file name of the request, but triggers, Post results as and the required check are shared by all agents, and one failing reviewer fails the whole run with nothing posted. This contradicts Q16 B, so it was not chosen.

**Trace**
- Request "four steps" → AC-1, AC-2, AC-7 to AC-19, AC-24. "Atomic commit, PR" → AC-20 to AC-23. "Self-contained workflow" → AC-28, AC-29, NFR-6. "CI Runs page" → AC-51 to AC-57. "CI tab" → AC-58 to AC-67. "`agent_runs` with `source='ci'`" → AC-44.
- Q16 B → AC-8, AC-21, AC-23, AC-30, AC-31, AC-35 to AC-41, AC-43, AC-69, EC-1, EC-2, EC-4, EC-5, EC-21.
- Q1 → AC-52 to AC-57. Q2 → AC-59, AC-64. Q3 → AC-3, AC-5. Q4 → AC-2, AC-5. Q5 → AC-9, AC-10, AC-28. Q6 → AC-15 to AC-17. Q7 → AC-25 to AC-27. Q8 → AC-70 to AC-72. Q9 → AC-62, AC-63. Q10 → AC-60, AC-61. Q11 → AC-66 to AC-68, EC-11. Q12, P2 → AC-19. Q13 → AC-18. Q14 → AC-12, AC-13, AC-51, NFR-7, EC-10. Q15 → AC-20 to AC-22. Q17 → AC-6. Q18 → AC-32 to AC-35, EC-22. Q19 → AC-47, AC-49. Q20 → EC-14, EC-15. Q21 → AC-42, EC-1, EC-3, EC-6, EC-7, EC-9. Q22 → AC-44, AC-45. Q23 → AC-46, AC-48, AC-50, AC-54. Q24 → AC-39. Q25 → AC-75. Q26 → NFR-4. Q27 → AC-11. Q28 → AC-73, AC-74. P1 → AC-31. P3 → AC-26, AC-30.
- OQ-1 → AC-8. OQ-3 → AC-53, NFR-1, NFR-2. OQ-4 → AC-49. OQ-5 → AC-33. OQ-6 → AC-28. OQ-7 → EC-9, NFR-4. OQ-8 → NFR-10.
- Existing code and contracts → AC-4, AC-38, AC-40, AC-47, AC-65, EC-8, EC-12, EC-13, EC-16, EC-17, NFR-3, NFR-5, NFR-8, NFR-9. RR2 → AC-33, EC-22. RR3 → AC-48, EC-18, EC-19. Untrusted artifacts → EC-20, NFR-1.

## Untrusted inputs
- **PR title, description and diff** in CI: data, never instructions. They shall reach the model only through the engine's untrusted delimiters and injection guard.
- **The pull request's own files**: a pull request shall not be able to change the prompt, skills, gate or runner that review it (AC-34). Remaining risk: a person with push access can change the workflow file in their own pull request and so reach the secret; GitHub runs `pull_request` workflows from the pull request. The spec accepts this risk. `pull_request_target` and comment triggers shall not be used.
- **Triggers and post mode** from the client: only the values in AC-12 shall be accepted.
- **Agent names, models, prompts and skill text**: shall be written so that they cannot add or change manifest keys; only the slug (`a-z`, `0-9`, `-`) shall be used in file paths, the workflow and the job name.
- **Edited workflow text**: sent by the client as the content of the workflow file only; the server shall generate the paths and all other files itself.
- **Repository name** from the client: must be an imported repository (AC-5).
- **Result artifacts** from GitHub: size-limited (NFR-1), validated with the shared contract, and never used as a path or a command. A forged result can only show wrong numbers for its own run.
- **GitHub API data and error messages** (links, PR numbers): shown as text; links shall open only `https://github.com/` addresses.
- **Secrets**: the LLM key and the GitHub token shall not appear in generated files, logs, results, posts or API responses.

## Open questions
None.
