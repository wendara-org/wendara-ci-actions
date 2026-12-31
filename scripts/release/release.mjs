import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import release, { getLogger, resolveEnvCi } from "@semantic-release/core";
import { analyzeCommits } from "@semantic-release/commit-analyzer";
import { generateNotes } from "@semantic-release/release-notes-generator";
import * as changelog from "@semantic-release/changelog";
import * as git from "@semantic-release/git";
import * as github from "@semantic-release/github";
import { format, resolveConfig } from "prettier";

const changelogFile = "docs/CHANGELOG.md";
const manifests = ["package.json", "package-lock.json"];

async function updateManifests(cwd, version) {
  const paths = manifests.map((file) => join(cwd, file));
  const [manifest, lock] = await Promise.all(paths.map(async (path) =>
    JSON.parse(await readFile(path, "utf8"))
  ));
  if (!manifest.version || lock.version !== manifest.version || lock.packages?.[""]?.version !== manifest.version) {
    throw new Error("Package and lockfile versions must match before release");
  }
  manifest.version = lock.version = lock.packages[""].version = version;
  await writeFile(paths[0], JSON.stringify(manifest, null, 2) + "\n");
  await writeFile(paths[1], JSON.stringify(lock, null, 2) + "\n");
}

export async function prepare({ profile }, context) {
  const { cwd, branch, nextRelease } = context;
  const stable = branch.name === "main" && branch.type === "release";
  if (stable && nextRelease.notes) {
    await changelog.prepare({ changelogFile }, context);
  }
  if (profile === "backend") {
    if (!stable) return;
    const bump = fileURLToPath(new URL("../bump-gradle-version.sh", import.meta.url));
    execFileSync("bash", [bump, nextRelease.version], { cwd, stdio: "inherit" });
    return;
  }
  if (stable && nextRelease.notes) {
    const filepath = join(cwd, changelogFile);
    const content = await readFile(filepath, "utf8");
    const configuration = await resolveConfig(filepath);
    await writeFile(filepath, await format(content, { ...configuration, filepath }));
  }
  await updateManifests(cwd, nextRelease.version);
}

async function main() {
  const [profile, mode, ...extra] = process.argv.slice(2);
  if (!["node", "backend"].includes(profile) || (mode && mode !== "--dry-run") || extra.length) {
    throw new Error("Usage: node release.mjs <node|backend> [--dry-run]");
  }
  const dryRun = mode === "--dry-run";
  const { env, stdout, stderr } = process;
  const cwd = process.cwd();
  const envCi = resolveEnvCi({ cwd, env });
  if (!dryRun && (!envCi.isCi || envCi.isPr || env.GITHUB_EVENT_NAME !== "push" ||
      !["main", "develop"].includes(env.GITHUB_REF_NAME) || envCi.branch !== env.GITHUB_REF_NAME)) {
    throw new Error("Releases require a CI push to main or develop");
  }

  const backend = profile === "backend";
  const stable = envCi.branch === "main";
  const options = {
    dryRun,
    repositoryUrl: dryRun
      ? execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim()
      : `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}.git`,
    tagFormat: "v${version}",
    branches: [
      { name: "main" },
      { name: "develop", channel: "develop", prerelease: backend ? "SNAPSHOT" : "develop" },
    ],
  };
  const plugins = [
    [{ analyzeCommits }, { preset: "conventionalcommits" }],
    [{ generateNotes }, { preset: "conventionalcommits" }],
  ];
  if (stable || !backend) {
    const assets = backend ? ["code/gradle.properties"] : [...manifests];
    if (stable) assets.push(changelogFile);
    plugins.push([{ prepare }, { profile }], [{ ...git }, {
      assets,
      message: "chore(release): ${nextRelease.version} [skip ci]",
    }]);
  }
  if (!dryRun) plugins.push({ ...github });
  const context = { cwd, env, stdout, stderr, envCi, options, logger: getLogger({ stdout, stderr }) };
  await release({ context, plugins });
}

if (import.meta.main) await main();
