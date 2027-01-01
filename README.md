# Wendara CI Actions

Reusable GitHub Actions **workflows** and **helper scripts** for Wendara’s engineering stack.

- **One place** to codify CI/CD standards.
- **Contract‑first** automation for OpenAPI (lint, semantic diff guard, changelog, Redoc, selective publish).
- **Backend** pipelines for Java 21 + Gradle + Spring Boot + **Jib**.
- **Web/Mobile** pipelines for Node/TypeScript (React, Next.js, React Native).
- **Post‑release sync** from `main` back to `develop`.

---

## Table of Contents

- [Purpose](#purpose)
- [Folder Structure](#folder-structure)
- [Conventions & Assumptions](#conventions--assumptions)
- [Reusable Workflows](#reusable-workflows)
  - [API‑first (`reusable-api-contracts.yml`)](#apifirst-reusable-api-contractsyml)
  - [Contract Validation Only (`reusable-verify-contracts.yml`)](#contract-validation-only-reusable-verify-contractsyml)
  - [Java Backend (`reusable-java-backend.yml`)](#java-backend-reusable-java-backendyml)
  - [Backend Deploy (`reusable-backend-deploy.yml`)](#backend-deploy-reusable-backend-deployyml)
  - [Node Web Apps (`reusable-node-web.yml`)](#node-web-apps-reusable-node-webyml)
  - [Static Web Deploy (`reusable-web-deploy.yml`)](#static-web-deploy-reusable-web-deployyml)
  - [Node Mobile Apps (`reusable-node-mobile.yml`)](#node-mobile-apps-reusable-node-mobileyml)
  - [Manual API Release (`reusable-manual-api-release.yml`)](#manual-api-release-reusable-manual-api-releaseyml)
- [Helper Scripts](#helper-scripts)
- [Reviewdog & PR annotations](#reviewdog--pr-annotations)
- [API First - How Versioning, Publishing & Changelog Work](#how-versioning-publishing--changelog-work-in-api-first)
- [Backend - How Versioning, Publishing & Changelog Work](#how-versioning-publishing--changelog-work-in-java-backend)
- [Post‑release Sync (main → develop)](#postrelease-sync-main--develop)
- [Redoc Previews](#redoc-previews)
- [Using These Workflows Across Repos](#using-these-workflows-across-repos)
- [AI-assisted development](#ai-assisted-development)
- [Requirements](#requirements)
- [Troubleshooting](#troubleshooting)

---

## Purpose

Centralize and reuse CI/CD logic across Wendara repositories while enforcing consistent quality gates:

- **OpenAPI**: YAML sanity, lint, **semantic diff guard** (breaking change detection), **changelog generation**, **Redoc
  ** previews, and **selective publishing** (only changed APIs).
- **Backend**: Java 21 + Gradle quality gates, unit tests & coverage, image build with **Jib**, OWASP security check.
- **Web/Mobile**: Type checks, ESLint, unit tests, optional build.

---

## Folder Structure

```
wendara-ci-actions/
├─ .editorconfig
├─ .gitattributes
├─ .commitlintrc.json
├─ README.md
├─ scripts/
│  ├─ clean-ghcr-snapshots.sh              # Clean old GHCR snapshot versions
│  ├─ read-gradle-version.sh               # Resolve gradle version (env → code/gradle.properties → latest tag)
│  ├─ read-version-node.sh                  # Resolve package.json version
│  ├─ bump-gradle-version.sh               # Update code/gradle.properties (used by semantic-release)
│  ├─ api-first/
│  │  ├─ api-oasdiff-guard.sh              # OpenAPI semantic diff guard
│  │  ├─ oasdiff-changelog.sh              # Generate changelog entries from diff
│  │  ├─ redoc-build.sh                    # Build Redoc preview from spec
│  │  └─ verify-all-specs.sh               # Validate all specs in repo
│  ├─ java/
│  │  ├─ gradle-quality.sh                 # checkstyle, pmd, spotbugs (no tests here)
│  │  ├─ run-java-unit-tests.sh            # Run unit tests + coverage (Jacoco)
│  │  ├─ start-java-integration-env.sh     # Start Docker Compose (Mongo pinned + healthcheck)
│  │  ├─ run-java-integration-tests.sh     # Run integration tests and summarize failures
│  │  ├─ summarize-java-test-failures.sh   # Print failed JUnit test details from XML reports
│  │  └─ stop-java-integration-env.sh      # Stop Docker Compose
│  ├─ web/
│  │  ├─ build-web-dist.sh                 # Build web dist output
│  │  └─ package-web-dist.sh               # Package dist into versioned tgz + sha256
└─ .github/
   └─ workflows/
      ├─ reusable-api-contracts.yml
      ├─ reusable-verify-contracts.yml
      ├─ reusable-java-backend.yml              # Java backend CI (Gradle, tests, semantic-release, Jib)
      ├─ reusable-node-web.yml
      ├─ reusable-node-mobile.yml
      ├─ mobile-build.yml
      └─ reusable-manual-post-release.yml
```

---

## Conventions & Assumptions

- **Branches**: `develop` (integration) and `main` (stable).
- **API layout** in consumer repos (e.g., `wendara-api-definitions`):
  - `apis/<transport>/<apiName>/<major>/openapi.yaml`
  - Optional **per‑API** `metadata.yml`
  - Optional **root** `metadata.yml` for publishing whitelist
- **Version source of truth**: `info.version` inside each `openapi.yaml`
- **Version flavor**: `develop` → `x.y.z-SNAPSHOT`, `main` → `x.y.z` stable
- **Conventional Commits** enforced across all repos

---

## Reusable Workflows

### API‑first (`reusable-api-contracts.yml`)

End‑to‑end automation for OpenAPI contracts: lint → semantic guard → changelog → Redoc previews → selective publish →
sync PR.

**What it does**

1. Detects changed specs (`openapi.yaml`) and related per‑API `metadata.yml`; also reacts to changes in **root**
   `metadata.yml`.
2. **Validates** YAML and runs **Redocly lint** using the consumer’s `.redocly.yaml` (if present).
3. Runs **semantic diff guard** (Tufin `oasdiff`) and fails PRs on breaking changes unless the **major** version was
   bumped.
4. Generates **changelog entries** (MAJOR/MINOR/PATCH).
5. Optionally builds **Redoc HTML previews** and uploads them as artifacts.
6. **Publishes only changed APIs**:

- on `develop`: **SNAPSHOT** artifacts
- on `main`: **stable** artifacts

7. **Now also generates and publishes corresponding npm package versions for each changed API contract** (in addition to
   other artifact types), ensuring npm consumers can access the latest contract versions automatically.
8. After stable publish on `main`, opens a **PR main → develop** to keep branches in sync.

**Inputs**

| Name                  | Type    | Default | Description                                                      |
|-----------------------|---------|---------|------------------------------------------------------------------|
| `java_version`        | string  | `25`    | Java toolchain for Gradle tasks.                                 |
| `node_version`        | string  | `26`    | Node.js version for Redoc build, lint tools.                     |
| `run_redoc`           | boolean | `true`  | Build Redoc HTML previews.                                       |
| `publish_enabled`     | boolean | `false` | If true, publishes artifacts (set to `true` on `push`, not PR).  |
| `require_listed_only` | boolean | `true`  | If true, only APIs listed in root `metadata.yml` are considered. |

**Secrets**

| Secret           | Purpose                                                 |
|------------------|---------------------------------------------------------|
| `PACKAGES_TOKEN` | Token with `packages:write` (typically `GITHUB_TOKEN`). |

**Consumer example** (`wendara-api-definitions/.github/workflows/ci.yml`):

```yaml
name: API Contracts · CI

on:
  push:
    branches: [ develop, main ]
    paths:
      - "apis/*/*/*/openapi.yaml"
      - "apis/*/*/*/metadata.yml"
      - "metadata.yml"
      - ".redocly.yaml"
      - "build.gradle.kts"
      - "settings.gradle.kts"
  pull_request:
    branches: [ develop, main ]
    paths:
      - "apis/*/*/*/openapi.yaml"
      - "apis/*/*/*/metadata.yml"
      - "metadata.yml"
      - ".redocly.yaml"
  workflow_dispatch:

permissions:
  contents: write
  packages: write
  pull-requests: write

concurrency:
  group: contracts-${{ github.ref }}
  cancel-in-progress: false

jobs:
  api:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-api-contracts.yml@main
    with:
      node_version: "26"
      run_redoc: true
      publish_enabled: ${{ github.event_name == 'push' }}
      require_listed_only: true
    secrets:
      PACKAGES_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

---

### Contract Validation Only (`reusable-verify-contracts.yml`)

Standalone reusable workflow to **validate all OpenAPI specs** across a repository — regardless of whether they
changed — without publishing anything. Useful for PRs and early feedback.

**What it does**

1. Scans the repo for OpenAPI specs (`openapi.yaml`) using standard layout.
2. Validates each spec using **Redocly CLI lint**.
3. Validates that `info.version` exists and follows **semver**.
4. Annotates PRs with inline errors using **reviewdog**.
5. Runs on every PR or manually via `workflow_dispatch`. Does **not** publish artifacts.

**Requirements**

- `REVIEWDOG_GITHUB_API_TOKEN` must be set to `${{ secrets.GITHUB_TOKEN }}` to allow inline annotations.
- The script `.wendara-ci-actions/scripts/verify-all-specs.sh` must be present and executable.
- The reusable workflow must `checkout` the `ci-actions` repo to access scripts.

**Consumer example** (`wendara-api-definitions/.github/workflows/verify-contracts.yml`):

```yaml
name: Verify All Contracts

on:
  pull_request:
    branches: [ develop, main ]
  workflow_dispatch:

permissions:
  contents: read
  pull-requests: write

jobs:
  verify:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-verify-contracts.yml@main
    with:
      node_version: "26"
```

---

### Java Backend (`reusable-java-backend.yml`)

End-to-end CI for Java, Gradle and Spring Boot. Java defaults to 21 and image publishing defaults to Jib.
Consumers can opt into Java 25 and AOT publishing.

**What it does**

1. Runs Java quality gates (static): `checkstyle`, `pmd` and `spotbugs`.
2. Executes **unit tests** + **coverage** and generates **Jacoco Coverage Report**.
3. **integration tests** brings up Docker Compose, runs ITs, and tears down.
4. Runs release jobs only on pushes to `develop` or `main` after quality checks and tests pass.
5. Uses **semantic-release** to resolve the version and auto-tag commits.
6. Builds and pushes a **Docker image** with the released version using Jib by default or Gradle AOT publishing when selected.
7. On `develop`: keeps **SNAPSHOT** Docker images.
8. On `main`: publishes **stable** Docker images and creates a **sync PR** to `develop`.
9. Runs an **OWASP Dependency Check** on `main` after release.
10. Cleans up old GHCR **snapshot** images to save space.

**Image recovery**

When semantic-release skips a release, the Docker job is skipped. With shared release enabled,
AOT builds from `v<released_version>`. If Gradle fails after creating the local image, the job
retries the GHCR push once with that image. Snapshot cleanup waits for successful publication.

If publication still fails, fix the cause and select **Re-run failed jobs** on the original run.
The Docker job uses the original release outputs and rebuilds on a fresh runner. Avoid rerunning
successful jobs. The backend's **Manual Post Release** workflow is an alternative only when the
selected channel still resolves to the intended release version.
11. Prints a **pipeline summary** at the end of the workflow (only on release builds).

The quality gate job is now kept separate from unit and integration tests, so the three can run in parallel and only join again at `release`.

**Inputs**

| Name | Type | Required | Description |
|---|---|---|---|
| `gradle-build-cache` | boolean | no | Enable Gradle Actions build caching for quality and test jobs. Defaults to `false`. |
| `require-tests` | boolean | no | Require at least one non-skipped JUnit test case in each suite. Defaults to `false` for projects with optional suites. |
| `integration-gradle-properties` | string | no | Newline separated non-secret `name=value` Gradle properties passed to integration tests. |
| `integration-metrics-path` | string | no | Path to one metrics file under `code/**/build/reports/`. Empty by default. |
| `java-version` | string | no | Temurin version, default `21`. |
| `image-build-mode` | string | no | `jib` (default) or `aot`. AOT invokes `:boot:aotPublish` once per new release. |
| `ci-actions-ref` | string | no | Revision of shared scripts, default `main`. |
| `shared-release` | boolean | no | Use the shared Backend release package. Default `false`. |
| `release-channel` | string | ✅        | `develop` or `main`. Controls version flavor, Docker publishing, and sync. |
| `package-name`    | string | ✅        | GHCR package name (e.g. `wendara-backend`). Used for Docker and cleanup.   |

**Optional Gradle caching and integration measurements**

Set `gradle-build-cache: true` to use Gradle Actions caching in quality and
test jobs. Cache reuse depends on GitHub branch scope and Gradle task cacheability.
The first run can be cold. Cache writes consume GitHub cache storage.

Set `require-tests: true` for projects that require both suites. The check uses
Python 3 to read Gradle JUnit XML under `build/test-results/` in each module.
For fresh execution on every run, disable caching and up-to-date reuse of
Gradle `Test` tasks in the caller's CI configuration.

For a backend that supports context metrics, pass properties such as

```yaml
with:
  gradle-build-cache: true
  integration-gradle-properties: |
    itContextCacheMetrics=true
    itContextCacheSize=8
  integration-metrics-path: code/boot/build/reports/it-context-cache.log
```

Use a literal repository-relative path with letters, digits, hyphens or underscores
in directory names. The filename may also contain dots between name segments.
Globs, parent traversal and symbolic links are rejected.

Metrics are uploaded as `integration-test-metrics`. Do not pass credentials or
other secrets as Gradle properties or include them in the artifact. The caller
must implement the properties and produce the file. Leave metrics disabled for
normal runs. Compare elapsed time and memory on the same revision when measuring.

**Secrets**

| Secret         | Purpose                                             |
|----------------|-----------------------------------------------------|
| `GITHUB_TOKEN` | Used for semantic-release, GHCR push, and sync PRs. |
| `GPR_USER`, `GPR_TOKEN` | GitHub Packages credentials for Gradle dependencies. |

**Outputs (`workflow_call`)**

| Output             | Description                                        |
|--------------------|----------------------------------------------------|
| `published`        | `true` when semantic-release published a version.  |
| `released_version` | Released version/tag used for Docker image publish. |
| `pre_version`      | Version detected before semantic-release.          |
| `post_version`     | Version detected after semantic-release.           |

**Jobs**

| Job                 | Description                                                        |
|---------------------|--------------------------------------------------------------------|
| `quality-checks`    | Runs static analysis only (`checkstyle`, `pmd`, `spotbugs`).       |
| `unit-tests`        | Runs unit tests and generates Jacoco coverage.                     |
| `integration-tests` | Starts Docker Compose env, runs integration tests, and stops it.   |
| `release`           | Publishes release artifacts and sets version/tag.                  |
| `docker`            | Builds and pushes Docker image to GHCR.                            |
| `clean-snapshots`   | Cleans old GHCR snapshots (develop only).                          |
| `sync-pr`           | Creates a PR to sync main → develop after release.                 |
| `owasp-check`       | Runs OWASP Dependency Check and uploads report.                    |
| `summary`           | Prints a summary of the pipeline results (only on release builds). |

> **Note:** The `summary` job only runs on release builds (push to develop/main or workflow_call), not on pull requests.
> This ensures the summary reflects the full pipeline and published artifacts.

**Example usage** (`wendara-backend/.github/workflows/ci.yml`):

```yaml
name: Backend · CI

on:
  push:
    branches: [ develop, main ]
  pull_request:
  workflow_dispatch:

permissions:
  contents: write
  packages: write
  pull-requests: write
  issues: write

jobs:
  backend:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-java-backend.yml@main
    with:
      java-version: "25"
      image-build-mode: aot
      ci-actions-ref: main
      release-channel: ${{ github.event_name == 'push' && github.ref_name || '' }}
      package-name: wendara-backend
    secrets:
      GPR_USER: ${{ secrets.GPR_USER }}
      GPR_TOKEN: ${{ secrets.GPR_TOKEN }}
```

### Backend Deploy (`reusable-backend-deploy.yml`)

Reusable deploy workflow for backend environments over SSH (current target: `dev` on DigitalOcean).

**What it does**

1. Resolves target settings by environment (`dev` or `prod`).
2. Validates environment variables from GitHub Environment and SSH key availability.
3. Connects via SSH, validates that the remote deploy script exists and is executable.
4. Executes remote deploy script with selected image tag.
5. Captures full remote output as log artifact and publishes a diagnostics summary.
6. Fails this workflow if remote deployment fails.

**Inputs**

| Name              | Type   | Required | Description                                 |
|-------------------|--------|----------|---------------------------------------------|
| `target-environment` | string | no (default `dev`) | Target environment: `dev` or `prod`. |
| `release-channel` | string | yes      | Current channel. `dev` deploy uses `develop`. |
| `image-tag`       | string | yes      | Docker image tag to deploy.                 |
| `package-name`    | string | yes      | GHCR package name (e.g. `wendara-backend`). |

**Secrets**

| Secret                | Purpose                      |
|-----------------------|------------------------------|
| `DEV_SSH_PRIVATE_KEY` | SSH private key for droplet. |
| `PROD_SSH_PRIVATE_KEY` | SSH private key for prod host. |
| `GHCR_TOKEN`          | Token used by remote deploy for GHCR login. |

**Environment variables (`environment: dev`)**

| Variable        | Purpose                     |
|-----------------|-----------------------------|
| `DEV_SSH_HOST`  | Droplet host/IP.            |
| `DEV_SSH_USER`  | SSH user for deploy.        |
| `PROD_SSH_HOST` | PROD host/IP.               |
| `PROD_SSH_USER` | SSH user for prod deploy.   |
| `GHCR_USERNAME` | GHCR username for login.    |

**Diagnostics produced by the workflow**

- Console output of the remote deploy script is streamed in real time.
- A log artifact is uploaded as `backend-deploy-log-<environment>-<tag>`.
- `GITHUB_STEP_SUMMARY` includes:
  - remote exit code,
  - rollback detection (`[ROLLBACK]` marker),
  - success marker detection (`Deploy successful:` marker).

**Example caller orchestration (recommended)**

Use two independent jobs in `wendara-backend/.github/workflows/ci.yml`: one for CI/release and one for deploy.

```yaml
jobs:
  backend_ci:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-java-backend.yml@main
    with:
      java-version: "25"
      image-build-mode: aot
      ci-actions-ref: main
      release-channel: ${{ github.event_name == 'push' && github.ref_name || '' }}
      package-name: wendara-backend
    secrets:
      GPR_USER: ${{ secrets.GPR_USER }}
      GPR_TOKEN: ${{ secrets.GPR_TOKEN }}

  deploy_dev:
    needs: backend_ci
    if: >
      github.event_name == 'push' &&
      github.ref == 'refs/heads/develop' &&
      needs.backend_ci.outputs.published == 'true'
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-backend-deploy.yml@main
    with:
      target-environment: dev
      release-channel: develop
      image-tag: ${{ needs.backend_ci.outputs.released_version }}
      package-name: wendara-backend
    secrets:
      DEV_SSH_PRIVATE_KEY: ${{ secrets.DEV_SSH_PRIVATE_KEY }}
      PROD_SSH_PRIVATE_KEY: ${{ secrets.PROD_SSH_PRIVATE_KEY }}
      GHCR_TOKEN: ${{ secrets.GHCR_TOKEN }}
```

---

### Node Web Apps (`reusable-node-web.yml`)

Reusable CI for Node web applications. Pull requests run lint, TypeScript checks, the complete `npm test` suite,
and a compilation into a disposable runner directory. Validation does not package, upload, release, or deploy an
application. A push to `develop` or `main` runs the same gates before semantic-release.

The web workflow sets `HUSKY=0`, following [Husky's CI guidance](https://typicode.github.io/husky/how-to.html#ci-server-and-docker).
This disables local Git hook installation/execution on runners, including bot release and sync commits. The explicit
lint, typecheck, test, and compile jobs still gate release. A local pre-commit formatter must not inspect the checked-out
helper repository or block generated release metadata in CI. Mobile and other reusable workflows are unchanged.

When semantic-release publishes, `build` checks out the exact release tag, validates the version, builds the public
files, and creates `dist-<version>.tgz` with its SHA-256 checksum. Packages reject source maps, source/test directories,
credentials, and symlinks. Normalized tar timestamps keep repeat packaging reproducible. The package is uploaded as
`web-dist-<version>` and retained on the GitHub release; an existing release checksum must match before a retry can
reuse its asset names. DEV prerelease cleanup still applies, so keep a sufficient prerelease history for DEV rollback.

| Input | Default | Purpose |
|---|---|---|
| `release-channel` | empty | `develop` or `main`; empty disables releases |
| `shared-release` | `false` | Use the shared Node release package. |
| `node-version` | `26` | Node runtime |
| `working-directory` | `.` | Caller application directory |
| `dist-directory` | `dist` | Public build output |
| `keep-prereleases` | `10` | Retained DEV prereleases |

`GPR_USER` and `GPR_TOKEN` remain optional. Optional repository secret `CI_ACTIONS_READ_TOKEN` supplies read-only contents access for helper checkout if ci-actions is private; otherwise the GitHub token suffices. The caller must grant `contents: write`, `packages: read`,
`pull-requests: write`, and `issues: write`; write permissions are scoped to the jobs that need them.

| Job | Purpose |
|---|---|
| `lint` | ESLint |
| `typecheck` | `npm run typecheck` |
| `unit-tests` | Complete `npm test` suite; id retained for compatibility |
| `compile-check` | Disposable compilation; no published artifact |
| `release` | semantic-release after every quality gate |
| `build` | Exact-tag build, package, checksum, and retained release assets |
| `snapshot-cleanup` | DEV prerelease retention |
| `sync-pr` | Merge actual main content into develop after a stable release |
| `summary` | Package/version summary |

Workflow outputs are `published`, `released_version`, `tag`, and `artifact_name`. Deploy only after the called
workflow succeeds and `published == 'true'`. A docs/chore-only merge can produce no release and no deployment.

Migration for web consumers: implement `npm run typecheck`, and ensure `npm test` includes all unit and integration
coverage. The optional separate `integration-tests` job is removed, matching mobile's unified testing strategy.
Update branch-protection required checks accordingly. CLI helpers, artifact names, release channels, existing inputs,
and the `unit-tests` id are preserved. Mobile, backend, and API-contract workflows are unchanged by this web change.

The `sync-pr` job now merges real content rather than using the history-only `ours` strategy. Conflicts fail for
human resolution. When content changes, the existing sync-PR flow applies; identical trees can still record history
on develop. Verify branch-protection rules permit the existing history-only push behavior.
Sync labels `chore` and `sync` are optional in the web, mobile, backend, and API-contract workflows. Existing labels
are attached, but missing labels or an unavailable label listing do not prevent PR creation. No additional token permissions are required. If an older run fails
with a missing-label error after publishing a stable package, create the missing repository labels and rerun failed
jobs; do not recreate the release. Alternatively, publish that retained stable package through the consumer's manual
deployment workflow after resolving the sync separately.

Example caller:

```yaml
jobs:
  landing:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-node-web.yml@main
    with:
      release-channel: ${{ github.event_name == 'push' && github.ref_name || '' }}
      working-directory: "."
      dist-directory: "dist"
    secrets:
      GPR_USER: ${{ secrets.GPR_USER }}
      GPR_TOKEN: ${{ secrets.GPR_TOKEN }}
      CI_ACTIONS_READ_TOKEN: ${{ secrets.CI_ACTIONS_READ_TOKEN }}
```

### Static Web Deploy (`reusable-web-deploy.yml`)

Publishes existing Wendara Landing and Wendara Web releases to Cloudflare Workers Static Assets. The separate CI
workflow builds and publishes the release. Deployment checks the artifact, writes the application runtime
configuration, and uploads the static files.

| Input | Required | Purpose |
|---|---|---|
| `target-environment` | yes | `dev` or `prod` target; no GitHub Environment dependency |
| `version` | yes | Exact version without `v`; DEV requires `-develop.N`, PROD requires stable |
| `artifact-name` | no | Current-run artifact; otherwise download retained GitHub release assets |
| `application` | no | Runtime contract. Defaults to `landing`. Use `web` for the patient portal. |
| `legal-api-base-url` | Landing | Selected public HTTPS API origin for Landing |
| `api-base-url` | Web | Selected public HTTPS API origin for Web |
| `google-web-client-id` | Web | Selected public Google OAuth client ID for Web |
| `web-push-enabled` | no | Web only. Set to `true` to enable delivery. Defaults to `false`. |
| `web-push-public-key` | when enabled | Public VAPID key in base64url format |
| `web-check-url` | when enabled | HTTPS Web origin validated before deployment and checked over HTTP in production |
| `worker-name` | yes | Selected Cloudflare Worker name |
| `hostname` | Landing | Custom domain managed by the deployment when supplied |
| `cloudflare-account-id` | yes | Cloudflare account ID |

GitHub Free private repositories use **caller repository** Actions variables/secrets, not GitHub Environments or
organization settings. Configure `DEV_LEGAL_API_BASE_URL`, `PROD_LEGAL_API_BASE_URL`, `DEV_WEB_WORKER_NAME`,
`PROD_WEB_WORKER_NAME`, `DEV_WEB_HOSTNAME`, `PROD_WEB_HOSTNAME`, and `CLOUDFLARE_ACCOUNT_ID` as repository variables.
Pass the selected values through the required inputs. Pass repository secret `CLOUDFLARE_API_TOKEN` explicitly;
optional separate `DEV_CLOUDFLARE_API_TOKEN` / `PROD_CLOUDFLARE_API_TOKEN` can fall back to the shared token only.
Private Free repositories cannot use environment or organization variables/secrets; see
[GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
and [variable availability](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables).

Web passes `DEV_API_BASE_URL` or `PROD_API_BASE_URL` and the matching `DEV_GOOGLE_WEB_CLIENT_ID` or
`PROD_GOOGLE_WEB_CLIENT_ID`. Omit `hostname` when the domain is already attached to the Worker in Cloudflare.
This allows publication with an Editor token scoped to that Worker.

Optional `CI_ACTIONS_READ_TOKEN` is a repository secret with read-only contents access to the shared helper repo.
If ci-actions is private, also enable reusable-workflow access from organization repositories under its Actions
settings. That access does not expand the caller's `GITHUB_TOKEN` to clone another private repo. If ci-actions is
public, the helper-read token is unnecessary. Secrets are never passed into PR application builds or public files.
New external dependency: the official
[`cloudflare/wrangler-action@v4`](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/).

Deployment validates the target/version, checks the release exists and is not a draft, verifies the checksum,
safely extracts regular files, and rejects forbidden public files. Landing writes `runtime/landing-config.json`,
excludes DEV from indexing, and checks the deployed configuration and legal shell. Web writes `runtime-config.json`
with the API origin, registered client `web`, Google client ID, and Web Push settings. When a production Web origin
is supplied, the workflow checks the published settings and the worker MIME type for releases that include the worker.
DEV is protected by Cloudflare Access. Verify those settings and the worker in an authenticated browser.
Verify Web in a browser with access to
the environment, including sign-in and session refresh. Re-publish a retained previous version for rollback,
using the target's current runtime settings.

To update an API URL without a release, change the target repository variable (`DEV_LEGAL_API_BASE_URL` or `PROD_LEGAL_API_BASE_URL`) and manually publish the **currently deployed
version** through the caller workflow. Compiled JS/CSS stay unchanged. Cloudflare receives a new hosting deployment
containing the changed public config; no application release/build occurs. Existing open pages pick up the URL on
the next legal request. Required backend CORS and edge rules must also support the new origin/API.

```yaml
  deploy-dev:
    needs: landing
    if: github.ref == 'refs/heads/develop' && needs.landing.outputs.published == 'true'
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-web-deploy.yml@main
    permissions:
      contents: read
    with:
      target-environment: dev
      version: ${{ needs.landing.outputs.released_version }}
      artifact-name: ${{ needs.landing.outputs.artifact_name }}
      legal-api-base-url: ${{ vars.DEV_LEGAL_API_BASE_URL }}
      worker-name: ${{ vars.DEV_WEB_WORKER_NAME }}
      hostname: ${{ vars.DEV_WEB_HOSTNAME }}
      cloudflare-account-id: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.DEV_CLOUDFLARE_API_TOKEN || secrets.CLOUDFLARE_API_TOKEN }}
      CI_ACTIONS_READ_TOKEN: ${{ secrets.CI_ACTIONS_READ_TOKEN }}
```

For a Web deployment, use `application: web` and the Web API and Google client inputs in place of the Landing
API and hostname. Add the following inputs for the development portal.

```yaml
      web-push-enabled: ${{ vars.DEV_WEB_PUSH_ENABLED || 'false' }}
      web-push-public-key: ${{ vars.DEV_WEB_PUSH_PUBLIC_KEY }}
      web-check-url: ${{ vars.DEV_WEB_URL }}
```

Static delivery uses no Worker script, KV, database, analytics, or tunnel. `workers.dev` and version preview URLs
are disabled, leaving the configured custom domain as the public entry point. CI and deployment concurrency must
serialize branch releases and per-environment publishing. Configure the domain and token before enabling a caller's
automatic deployment. Publish ci-actions changes first, then update consumers. Production should eventually pin
both reusable workflows and helper checkout refs to the same reviewed version/SHA.

---

### Node Mobile Apps (`reusable-node-mobile.yml`)

Reusable CI pipeline for **React Native** and other Node.js-based mobile apps. Supports linting, type checking,
the project-defined test suite, semantic release, snapshot cleanup, and main→develop sync PRs.

**What it does**

1. Runs code quality checks:

- `npm run lint`
- `npm run typecheck`
- `npm test` (the complete Jest suite defined by the consumer)

The mobile workflow intentionally uses one test job. The consumer owns the composition of `npm test`, which may include
unit, component, screen, and mocked feature tests. Suites that require a different runtime, such as device-based E2E
tests, should use a dedicated workflow instead of an optional no-op job.

2. (Optional) Runs semantic-release for versioning and tagging on `develop`/`main`.
3. Cleans up old prereleases on `develop` (configurable count).
4. After stable release on `main`, opens a PR to sync `main` → `develop`.

**Inputs**

| Name                | Type   | Default | Description                                  |
|---------------------|--------|---------|----------------------------------------------|
| `release-channel`   | string |         | `develop` or `main`. Empty disables release. |
| `shared-release`    | boolean | `false` | Use the shared Node release package. |
| `node-version`      | string | `26`    | Node.js version for setup.                   |
| `working-directory` | string | `.`     | Directory where `package.json` lives.        |
| `keep-prereleases`  | number | `10`    | How many prereleases to keep on develop.     |

**Secrets**

| Secret       | Purpose                                 |
|--------------|-----------------------------------------|
| `GPR_USER`   | GitHub Packages user (for npm publish). |
| `GPR_TOKEN`  | GitHub Packages token.                  |
| `EXPO_TOKEN` | Expo EAS token (optional, for EAS).     |

**Jobs**

| Job                | Description                                                                                   |
|--------------------|-----------------------------------------------------------------------------------------------|
| `lint`             | Runs `npm run lint`.                                                                          |
| `typecheck`        | Runs `npm run typecheck`.                                                                     |
| `unit-tests`       | Runs the complete `npm test` suite. The legacy job id is retained for caller compatibility.  |
| `release`          | Runs semantic-release for versioning/tags (on develop/main).                                  |
| `snapshot-cleanup` | Cleans up old prereleases (develop only).                                                     |
| `sync-pr`          | Creates PR to sync main → develop after release (main only).                                  |

**Migration note:** the visible required-check context changes from `<caller job> / Unit tests` to
`<caller job> / Tests`, and `<caller job> / Integration tests (optional)` is removed. Update repository rulesets or
branch protection required checks when adopting this workflow revision. The internal `unit-tests` job id remains stable
for workflow dependencies.

**Example usage** (`wendara-mobile/.github/workflows/ci.yml`):

```yaml
name: Mobile · CI

on:
  push:
    branches: [ develop, main ]
  pull_request:
    branches: [ develop, main ]
  workflow_dispatch:

permissions:
  contents: write
  pull-requests: write
  issues: write
  checks: write

concurrency:
  group: wendara-mobile-${{ github.ref }}
  cancel-in-progress: true

jobs:
  mobile:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-node-mobile.yml@main
    with:
      node-version: "26"
      working-directory: "."
      release-channel: ${{ github.event_name == 'push' && github.ref_name || '' }}
    secrets:
      GPR_USER: ${{ secrets.GPR_USER }}
      GPR_TOKEN: ${{ secrets.GPR_TOKEN }}
      EXPO_TOKEN: ${{ secrets.EXPO_TOKEN }}
```

---

### Mobile Manual Build (`mobile-build.yml`)

Manual workflow to trigger a mobile build for a specific tag and platform using Expo EAS. Intended for on-demand
builds (e.g., QA, release candidates).

**What it does**

1. Allows manual trigger with inputs: tag, platform (android/ios/all), and EAS profile (dev/prod).
2. Validates tag format and enforces prod policy (no prerelease tags for prod).
3. Checks out the repo at the specified tag.
4. Installs dependencies and verifies build inputs.
5. Runs EAS build for Android and/or iOS as requested.
6. Summarizes build results and provides artifact links.

**Inputs**

| Name          | Type   | Required | Description                            |
|---------------|--------|----------|----------------------------------------|
| `tag`         | string | yes      | Git tag to build (e.g., v1.2.3).       |
| `platform`    | choice | yes      | Target platform: android, ios, or all. |
| `eas-profile` | choice | yes      | EAS build profile: dev or prod.        |

**Secrets**

| Secret       | Purpose                    |
|--------------|----------------------------|
| `EXPO_TOKEN` | Expo EAS token for builds. |
| `GPR_TOKEN` | Required GitHub Packages read token for private dependencies. |
| `GPR_USER` | Optional GitHub Packages username (accepted for caller compatibility). |

The dependency-install step exposes `GPR_TOKEN` through its environment so the caller repository's `.npmrc` can
resolve `${GPR_TOKEN}`. A project `.npmrc` takes precedence over the generated user configuration; selecting
`NPM_CONFIG_USERCONFIG` alone does not override that project file. EAS remote dependency installation separately uses
its configured environment token. Never print or upload tokenized npm configuration files.

**Jobs**

| Job   | Description                                  |
|-------|----------------------------------------------|
| build | Runs the EAS build for the selected options. |

**Example usage** (manual trigger):

- Go to the Actions tab in GitHub.
- Select "Mobile · Build".
- Click "Run workflow" and fill in the required inputs.

---

### Manual API Release (`reusable-manual-api-release.yml`)

Reusable workflow for manually publishing (backfilling) API contract artifacts to GitHub Packages (Maven and npm).
Maven publishing uses Temurin Java 25.
Intended for cases where historical or missing releases need to be published without triggering the full automated
pipeline.

**What it does**

1. Allows manual or workflow_call-driven publishing of a specific API contract version to Maven, npm, or both.
2. Resolves the target OpenAPI spec via the root `metadata.yml` using the provided API id, transport, and version.
3. Reads the canonical version from the spec's `info.version` (source of truth).
4. Publishes the contract as a Maven artifact (zip) and/or npm package to GitHub Packages, using the same conventions as
   the automated workflow.
5. Skips publishing if the artifact or package already exists (idempotent, logs skip).
6. Only runs on `main` branch (guarded at runtime).

**Inputs**

| Name          | Type   | Required | Default | Description                                         |
|---------------|--------|----------|---------|-----------------------------------------------------|
| `api_id`      | string | yes      |         | API id as in root `metadata.yml` (e.g., `auth`).    |
| `transport`   | string | yes      |         | Transport as in root `metadata.yml` (e.g., `rest`). |
| `api_version` | string | yes      |         | API version folder (e.g., `v1`).                    |
| `channel`     | string | no       | RELEASE | Release channel: `SNAPSHOT` or `RELEASE`.           |
| `target`      | string | no       | both    | Publishing target: `maven`, `npm`, or `both`.       |

**Secrets**

| Secret           | Purpose                                                               |
|------------------|-----------------------------------------------------------------------|
| `PACKAGES_TOKEN` | Token with `packages:write` (optional, falls back to `github.token`). |

**Jobs**

| Job              | Description                                                                   |
|------------------|-------------------------------------------------------------------------------|
| `manual_release` | Publishes the specified API contract to Maven and/or npm, skipping if exists. |

**Example usage** (`wendara-api-definitions/.github/workflows/manual-api-release.yml`):

```yaml
name: Manual API Release

on:
  workflow_dispatch:
    inputs:
      api_id:
        description: "API id as in root metadata.yml (e.g., auth)"
        required: true
        type: string
      transport:
        description: "Transport as in root metadata.yml (e.g., rest)"
        required: true
        type: string
      api_version:
        description: "API version folder (e.g., v1)"
        required: true
        type: string
      channel:
        description: "Release channel (SNAPSHOT|RELEASE). Backfill should use RELEASE."
        required: false
        default: "RELEASE"
        type: choice
        options: [ "RELEASE", "SNAPSHOT" ]
      target:
        description: "Publishing target"
        required: false
        default: "both"
        type: choice
        options: [ "both", "maven", "npm" ]

permissions:
  contents: read
  packages: write

jobs:
  manual_release:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-manual-api-release.yml@main
    with:
      api_id: "auth"
      transport: "rest"
      api_version: "v1"
      channel: "RELEASE"
      target: "both"
    secrets:
      PACKAGES_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

**Environment Variables**

The workflow defines the following environment variables for registry endpoints and package naming:

| Variable         | Example Value                                                      | Purpose                                                |
|------------------|--------------------------------------------------------------------|--------------------------------------------------------|
| `MAVEN_REPO_URL` | `https://maven.pkg.github.com/wendara-org/wendara-api-definitions` | GitHub Packages Maven registry for contract artifacts. |
| `NPM_REGISTRY`   | `https://npm.pkg.github.com`                                       | GitHub Packages npm registry for contract packages.    |
| `NPM_SCOPE`      | `@wendara-org`                                                     | npm scope for contract packages.                       |

These are used by the publishing steps and scripts to ensure all artifacts are routed to the correct registry and scope,
and to avoid hardcoding URLs in multiple places.

> **Note:** This workflow is intended for manual or backfill use only. For automated contract publishing on push/PR, use
`reusable-api-contracts.yml`.

---

## Helper Scripts

All helper scripts are located under `scripts/` and grouped by domain:

### API-first (`scripts/api-first/`)

| Script                 | Purpose                                                                               |
|------------------------|---------------------------------------------------------------------------------------|
| `api-oasdiff-guard.sh` | Runs `oasdiff` to detect **breaking changes** and classify diffs (MAJOR/MINOR/PATCH). |
| `oasdiff-changelog.sh` | Generates changelog entries from the semantic diff.                                   |
| `redoc-build.sh`       | Builds a static Redoc HTML preview for a given `openapi.yaml`.                        |
| `verify-all-specs.sh`  | Validates all OpenAPI specs in the repo (structure, semver, lint).                    |

### Java (`scripts/java/`)

| Script                          | Purpose                                                    |
|---------------------------------|------------------------------------------------------------|
| `gradle-quality.sh`             | Runs `checkstyle`, `pmd` and `spotbugs`                    |
| `run-java-unit-tests.sh`        | Executes unit tests via Gradle.                            |
| `start-java-integration-env.sh` | Starts integration test environment (e.g. Docker Compose). |
| `run-java-integration-tests.sh` | Runs integration tests and prints a short failure summary. |
| `summarize-java-test-failures.sh` | Extracts readable failure details from JUnit XML reports.  |
| `stop-java-integration-env.sh`  | Tears down integration test environment.                   |

### Utilities (`scripts/`)

| Script                    | Purpose                                                                                           |
|---------------------------|---------------------------------------------------------------------------------------------------|
| `read-gradle-version.sh`  | Reads the current release version from `env, code/gradle.properties, latest tag` (in that order). |
| `bump-gradle-version.sh`  | Writes a version string to `code/gradle.properties` and optionally commits the change.            |
| `clean-ghcr-snapshots.sh` | Deletes old GHCR Docker image snapshots (retains latest N).                                       |

---

## Reviewdog & PR annotations

All workflows use [`reviewdog`](https://github.com/reviewdog/reviewdog) to annotate PRs inline on GitHub.

Include this in your job’s env:

  ```yaml
env:
  REVIEWDOG_GITHUB_API_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

> Already included in `reusable-api-contracts.yml`, `reusable-verify-contracts.yml`, and all helper scripts (
`verify-all-specs.sh`, `gradle-quality.sh`, `node-quality.sh`).


---

## How Versioning, Publishing & Changelog Work in API First

- **Source of truth**: `info.version` in each `openapi.yaml`.
- **Branch → flavor**:
  - `develop` → publish as `x.y.z-SNAPSHOT`
  - `main` → publish as `x.y.z` (stable)
- **Selective publish**: only specs detected as changed (or whose per‑API `metadata.yml` changed) are built & published.
- **Root whitelist** (optional): if `require_listed_only: true`, only APIs listed in the **root** `metadata.yml` are
  eligible.
- **Changelog**: automatically generated via `oasdiff changelog` + Conventional Commits, attached as CI artifact or
  released note.
- **npm versioning**: for each changed API contract, a corresponding npm package version is generated and published to
  the npm registry, matching the contract versioning strategy above. This allows npm consumers to always retrieve the
  latest contract definitions via npm.

## How Versioning, Publishing & Changelog Work in Java Backend

**Repo layout (assumed):**

* Gradle project under `code/` (`code/build.gradle.kts`, `code/gradle.properties` with `version = ...`).
* Changelog under `docs/CHANGELOG.md`.
* `package.json` (and optional `.releaserc*.json`) at the **repo root** (siblings of `code/` and `docs/`).

**Branch behavior (semantic-release at repo root, Node 26):**

* **develop** → computes a **pre-release** (e.g., `v1.2.0-SNAPSHOT.1`).
  ➜ Does **not** modify `code/gradle.properties` or `docs/CHANGELOG.md`.
  ➜ Publishes a GitHub pre-release (tag only, no changelog commit).
* **main** → computes a **stable** release (e.g., `v1.2.0`).
  ➜ Updates **`code/gradle.properties`** (via `scripts/bump-gradle-version.sh`).
  ➜ Updates **`docs/CHANGELOG.md`**, creates **tag** and **GitHub Release**.
  ➜ Triggers **sync PR** (main → develop).

**How downstream jobs resolve the version** (`scripts/read-gradle-version.sh`):

1. `VERSION` env var (if provided by the workflow/step).
2. `code/gradle.properties` (`version = ...`) — source of truth on **main**.
3. Latest Git tag (leading `v` stripped) — used for **develop** pre-releases.

> Tip: pass the channel to the resolver so it prefers tags on `develop`:

```yaml
- uses: actions/checkout@v6
  with: { fetch-depth: 0 } # ensure tags are available
- name: Resolve VERSION
  id: ver
  env:
    RELEASE_CHANNEL: ${{ inputs.release-channel }}  # "develop" or "main"
  run: echo "version=$(./scripts/read-gradle-version.sh)" >> "$GITHUB_OUTPUT"
```

**Where the Gradle bump happens (main only):**

* `@semantic-release/exec` runs `scripts/bump-gradle-version.sh ${nextRelease.version}` during **prepare** on `main`.
* `@semantic-release/changelog` updates `docs/CHANGELOG.md`.
* `@semantic-release/git` commits both files; `@semantic-release/github` creates the Release.

**Docker/Jib:**

* The `docker` job uses the resolved version (from the step above) and runs:

  ```bash
  ./gradlew jib --no-daemon -Pversion="${{ steps.ver.outputs.version }}"
  ```

  Images are pushed to GHCR and tagged with the computed version (pre-release on `develop`, stable on `main`).

---

## Post‑release Sync (main → develop)

After a stable backend release, `reusable-java-backend.yml` merges `main` into a branch based on `develop`.
It opens a PR when the merge changes files, including the release changelog and Gradle version. If only the
history changes, it pushes the merge directly to `develop`. Conflicts stop the job before either push.

The mobile and API contract workflows use the history-only `ours` strategy.

When a sync PR is needed, `chore` and `sync` are optional metadata in all four workflows. Existing labels are attached;
missing labels or a failed label listing emit warnings and do not prevent PR creation. Existing PRs are reused.
Actual PR creation/listing errors still fail the job. This does not enable Actions PR creation/approval in repository
settings; that separate permission must be configured by the operator. No consumer input, secret, or permission
contract changes are required. Consumers using `@main` receive the fix after it is published here.

Run the isolated regression scenarios (four workflows × seven cases) without real GitHub mutations:

```bash
python3 scripts/tests/sync_labels_test.py
```

---

## Redoc Previews

If `run_redoc: true`, the API workflow builds one **HTML preview per changed API** and uploads it as a CI artifact, so
reviewers can inspect docs without running anything locally.

---

## Using These Workflows Across Repos

| Repo                      | Workflow                     |
|---------------------------|------------------------------|
| `wendara-api-definitions` | `reusable-api-contracts.yml` |
| `wendara-backend`         | `reusable-java-backend.yml`  |
| `wendara-landing`         | `reusable-node-web.yml`      |
| `wendara-mobile`          | `reusable-node-mobile.yml`   |
| `wendara-mobile`          | `mobile-build.yml`           |

Use `@main` while iterating, and switch to tag or SHA for production stability.

The eight Node workflows use major version `"26"`. Web and Mobile CI accept `node-version` and both contract
checks accept `node_version`. Set the corresponding input to `"24"` for a compatibility run.
Backend release, Mobile manual build, manual API release and Web deploy use Node 26 directly.

To test a candidate, use its full commit SHA in both `uses` and `ci-actions-ref`. The latter selects the
shared scripts and defaults to `main` for Web and Mobile CI, both contract checks, Backend CI, manual API
release and Web deploy. Mobile manual build does not check out shared scripts.

```yaml
jobs:
  ci:
    uses: wendara-org/wendara-ci-actions/.github/workflows/reusable-node-web.yml@<SHA>
    with:
      ci-actions-ref: "<SHA>"
      node-version: "26"
      release-channel: ""
    secrets: inherit
```

Run the checks on a pull request with deploy jobs disabled. For API contracts, set `publish_enabled: false`
and change a spec to exercise validation and Redoc. Record the resolved Node and npm versions for each run.
Test release preparation separately in an isolated repository with fixture tags and no publishing credentials.

### Shared Semantic Release

Web, Landing, Mobile and Backend continue to use `npm run release` by default. To migrate a consumer,
set `shared-release: true` in its reusable workflow call. Use Node 26.13 or newer. The release job installs
the lockfile in `.wendara-ci-actions/scripts/release`, audits the complete dependency tree and stops on
any reported vulnerability before running the script from the project root.

| Profile | develop | main |
| --- | --- | --- |
| `node` (Web, Landing, Mobile) | `vX.Y.Z-develop.N`, both package manifests | `vX.Y.Z`, both manifests and Prettier-formatted changelog |
| `backend` | `vX.Y.Z-SNAPSHOT.N`, GitHub notes only | `vX.Y.Z`, Gradle version and changelog |

Both profiles generate GitHub release notes. The Node profile updates `package.json` and
`package-lock.json` without publishing an npm package. API Definitions retains its per-contract
release and oasdiff changelog.

For a local rehearsal, use a disposable Git repository with a local `file://` origin, both branches
and a baseline tag. Check out the shared scripts at the candidate SHA and run from the project root.

```bash
cd .wendara-ci-actions/scripts/release
npm ci --ignore-scripts --include=dev --include=optional --include=peer
npm audit --audit-level=low --include=dev --include=optional --include=peer
cd ../../..
node .wendara-ci-actions/scripts/release/release.mjs node --dry-run
```

Repeat with `backend` and on both branches. Dry runs calculate versions and notes, skipping preparation
and GitHub publishing. Verify the preparation step separately before removing a consumer's local release
dependencies and scripts. Keep the local release command available until the shared path is validated.


---

## AI-assisted development

This repository includes dedicated AI collaboration guardrails to keep AI-assisted changes aligned with reusable workflow
contracts, security, permissions, secrets, release behavior, and consumer compatibility.

The main entry point is [AI Engineering Guidelines](AI_ENGINEERING_GUIDELINES.md). The default rule is:

1. Load [Always-On AI Rules](ai/00_ALWAYS.md) first.
2. Load only the task-specific rule files needed for the current work.
3. Before changing a reusable contract, inspect the workflow, README section, and at least one consumer example.

Do not load the full [`/ai`](ai/) folder by default. The rules are split to reduce token usage and keep the most
important CI/CD constraints visible to the AI assistant.

### How to use with Codex

Codex reads the root [AGENTS.md](AGENTS.md) as repository guidance. For important work, still be explicit:

```text
Read AI_ENGINEERING_GUIDELINES.md and ai/00_ALWAYS.md first. Then implement this change following only the task-specific Wendara CI rules you need.
```

For workflow contract changes:

```text
Read ai/00_ALWAYS.md, ai/02_WORKFLOW_RULES.md, and ai/04_RELEASE_AND_CONSUMER_RULES.md first. Preserve caller compatibility unless this task explicitly defines a migration.
```

For larger work, use the lightweight flow:

- Explore in the current chat: ask Codex to investigate without modifying files.
- Plan in the current chat: ask Codex for affected workflows/scripts, contracts, consumers, permissions, secrets, docs,
  and validation.
- Code in a fresh chat when useful: paste the agreed plan and ask Codex to read `ai/00_ALWAYS.md` plus only relevant
  rules.
- Code review locally: ask Codex to use `ai/prompts/code-review.md` and review the current diff before opening or
  updating a PR.

Reusable prompt templates live in [ai/prompts](ai/prompts):

- [Explore](ai/prompts/explore.md)
- [Plan](ai/prompts/plan.md)
- [Code](ai/prompts/code.md)
- [Code Review](ai/prompts/code-review.md)

These files are versioned prompt templates, not universal slash commands. Whether `/explore`, `/plan`, `/code`, or
`/code-review` exists depends on the tool you are using.

To run a local review in Codex:

```text
Use ai/prompts/code-review.md as the working mode. Review my current local diff against Wendara CI Actions rules and report only actionable findings.
```

With ClickUp context:

```text
Use ai/prompts/code-review.md as the working mode. Review my current local diff against Wendara CI Actions rules and this ClickUp task: [task link/id or pasted acceptance criteria]. The task is [up-to-date | possibly stale].
```

If there is no task, say it explicitly:

```text
Use ai/prompts/code-review.md as the working mode. Review my current local diff against Wendara CI Actions rules. No task exists for this change.
```

### How to use with GitHub Copilot

GitHub Copilot should pick up repository instructions from:

- [.github/copilot-instructions.md](.github/copilot-instructions.md)
- [.github/instructions/wendara-ci-workflows.instructions.md](.github/instructions/wendara-ci-workflows.instructions.md)
- [.github/instructions/wendara-ci-scripts.instructions.md](.github/instructions/wendara-ci-scripts.instructions.md)

Even with those files present, be explicit in important chats:

```text
Follow the repository AI instructions. Preserve workflow_call compatibility, least-privilege permissions, and secret-safe logging.
```

For complex tasks, paste or reference the relevant prompt from `ai/prompts/`.

### How to use with Claude

Claude should use [CLAUDE.md](CLAUDE.md) as its short entry point, then load
[AI_ENGINEERING_GUIDELINES.md](AI_ENGINEERING_GUIDELINES.md), [ai/00_ALWAYS.md](ai/00_ALWAYS.md), and only the specific
rules needed for the task.

For local review with Claude:

```text
Use ai/prompts/code-review.md. Review the current changes against Wendara CI workflow contracts, permissions, secrets, release, deploy, publish, script, documentation, and validation rules.
```

---

## Requirements

- **Permissions**: `GITHUB_TOKEN` (or PAT) with `packages:write` to publish artifacts/images; `pull-requests: write` for
  sync PR.
- **Runners**: All workflows pin GitHub-hosted Linux jobs to `ubuntu-24.04` to avoid automatic OS migrations
  through `ubuntu-latest`, including the [Ubuntu 26.04 rollout beginning October 19, 2026](https://github.com/actions/runner-images/issues/14748).
  This pins the OS release, not the runner image or its preinstalled tool versions. Java and Node are set up by the
  reusable workflow; Docker is required for Compose, Jib, and OWASP. Validate Ubuntu 26.04 before updating the runner
  labels. Consumers do not need to change workflow inputs or secrets; callers pinned to a tag or commit must adopt a
  revision containing this change. Jobs defined in consumer repositories must pin their own runner labels separately.

- Repos must follow folder conventions per type (API, backend, frontend)
- `GITHUB_TOKEN` must have `packages:write` and `pull-requests: write`
- Docker must be available on runner (for Compose, Jib, OWASP)
- Node and Java are auto-installed in workflows
- Consumer repo: follow the API layout, provide `.redocly.yaml` (recommended), optional `metadata.yml` (root and/or
  per‑API).
- Use `Conventional Commits` for changelog support enforced via `.commitlintrc.json`.

---

## Troubleshooting

| Problem                              | Solution                                                                                                                                              |
|--------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Diff guard fails (API)**           | Bump **major** (`v1` → `v2`) and/or increase `info.version` appropriately, then re-run.                                                               |
| **Redoc artifact missing (API)**     | Ensure `run_redoc: true` and a valid `.redocly.yaml` in the consumer repo root.                                                                       |
| **Nothing published (API)**          | Check `publish_enabled`; verify the spec actually changed and that the API is whitelisted (if enabled).                                               |
| **Changelog not generated (API)**    | Ensure you use **Conventional Commits** and that the changelog step ran successfully.                                                                 |
| **Coverage ran twice**               | By design, coverage now runs **only** in `unit-tests`. `quality-checks` is **static-only** (Checkstyle/PMD/SpotBugs).                                 |
| **Compose up but ITs flaky**         | Pin Mongo image (e.g., `mongo:7.0`) and add a **healthcheck**; wait for **healthy** before running ITs.                                               |
| **Version empty in docker step**     | Ensure the `release` job completed, `actions/checkout` used `fetch-depth: 0`, and `read-gradle-version.sh` can see `code/gradle.properties` or a tag. |
| **Changelog not updated on develop** | Intentional. Only **main** updates `docs/CHANGELOG.md` and creates a GitHub Release.                                                                  |
| **OWASP step skipped**               | Runs only on **main**, after release, and only if a version was resolved (report-only).                                                               |
| **Sync PR not created**              | Happens if no new commits landed on `main` or the release did not produce a new tag.                                                                  |
| **Gradle version not bumped (main)** | Check `scripts/bump-gradle-version.sh` exists and is executable; verify `@semantic-release/exec` is configured in the **main** config.                |
| **Git tags not found**               | Use `actions/checkout@v6` with `fetch-depth: 0` (or fetch tags before calling `read-gradle-version.sh`).                                              |
| **Image not pushed (backend)**       | Confirm GHCR login, `packages: write` permission, and Jib params (`-Pversion=...`) are set correctly.                                                 |
