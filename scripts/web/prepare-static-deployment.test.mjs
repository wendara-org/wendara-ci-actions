import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(
  new URL("./prepare-static-deployment.mjs", import.meta.url),
);

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "wendara-web-deploy-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const dist = join(directory, "dist");
  mkdirSync(join(dist, "runtime"), { recursive: true });
  writeFileSync(join(dist, "index.html"), "<html>Release application</html>");
  writeFileSync(join(dist, "app.js"), "console.log('unchanged release');");
  writeFileSync(
    join(dist, "runtime/landing-config.json"),
    JSON.stringify({ version: 1, legalApiBaseUrl: null }),
  );
  writeFileSync(
    join(dist, "_headers"),
    "/runtime/*\n  Cache-Control: no-store\n",
  );
  const config = join(directory, "wrangler.json");
  const env = {
    ...process.env,
    WEB_PUSH_ENABLED: "false",
    WEB_PUSH_PUBLIC_KEY: "",
    WEB_CHECK_URL: "",
    TARGET_ENVIRONMENT: "prod",
    LEGAL_API_BASE_URL: "https://api.example",
    WEB_WORKER_NAME: "wendara-landing",
    WEB_HOSTNAME: "wendara.example",
  };
  return {
    dist,
    config,
    run: (overrides = {}) =>
      spawnSync(process.execPath, [script, dist, config], {
        env: { ...env, ...overrides },
        encoding: "utf8",
      }),
  };
}

test("configuration-only publication changes the API without changing compiled application files", (t) => {
  const f = fixture(t);
  const application = readFileSync(join(f.dist, "app.js"));
  assert.equal(f.run().status, 0);
  assert.equal(
    f.run({ LEGAL_API_BASE_URL: "https://replacement.example" }).status,
    0,
  );
  assert.equal(
    JSON.parse(readFileSync(join(f.dist, "runtime/landing-config.json")))
      .legalApiBaseUrl,
    "https://replacement.example",
  );
  assert.deepEqual(readFileSync(join(f.dist, "app.js")), application);
  const config = JSON.parse(readFileSync(f.config));
  assert.equal(config.assets.not_found_handling, "single-page-application");
  assert.equal(config.compatibility_date, "2026-10-14");
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.routes, [
    { pattern: "wendara.example", custom_domain: true },
  ]);
});

test("DEV is excluded from indexing", (t) => {
  const f = fixture(t);
  assert.equal(f.run({ TARGET_ENVIRONMENT: "dev" }).status, 0);
  assert.match(
    readFileSync(join(f.dist, "_headers"), "utf8"),
    /X-Robots-Tag: noindex, nofollow/,
  );
  assert.match(
    readFileSync(join(f.dist, "robots.txt"), "utf8"),
    /Disallow: \//,
  );
});

test("deployment rejects missing or unsafe API configuration", (t) => {
  const f = fixture(t);
  for (const value of [
    "",
    "http://api.example",
    "https://user:secret@api.example",
    "https://api.example/path",
  ]) {
    assert.notEqual(f.run({ LEGAL_API_BASE_URL: value }).status, 0);
  }
});

test("deployment rejects source maps and credentials in the public package", (t) => {
  const f = fixture(t);
  for (const file of ["app.js.map", ".env", ".npmrc.ci"]) {
    writeFileSync(join(f.dist, file), "must not be public");
    assert.notEqual(f.run().status, 0);
    rmSync(join(f.dist, file));
  }
});

test("older releases without the runtime contract cannot be reconfigured silently", (t) => {
  const f = fixture(t);
  writeFileSync(
    join(f.dist, "runtime/landing-config.json"),
    JSON.stringify({ version: 2 }),
  );
  assert.notEqual(f.run().status, 0);
});

function webFixture(t) {
  const f = fixture(t);
  const runtimePath = join(f.dist, "runtime-config.json");
  rmSync(join(f.dist, "runtime"), { recursive: true });
  rmSync(join(f.dist, "_headers"));
  writeFileSync(runtimePath, JSON.stringify({ apiClientId: "web" }));
  const env = {
    WEB_APPLICATION: "web",
    TARGET_ENVIRONMENT: "dev",
    WEB_WORKER_NAME: "wendara-web-dev",
    WEB_HOSTNAME: "",
    API_BASE_URL: "https://dev-api.example",
    GOOGLE_WEB_CLIENT_ID: "test.apps.googleusercontent.com",
  };
  return { ...f, env, runtimePath };
}

test("Web injects its API and Google client while preserving dashboard-managed routes", (t) => {
  const { env, runtimePath, ...f } = webFixture(t);
  const result = f.run(env);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(runtimePath)), {
    apiBaseUrl: env.API_BASE_URL,
    apiClientId: "web",
    googleWebClientId: env.GOOGLE_WEB_CLIENT_ID,
    webPushEnabled: false,
    webPushPublicKey: "",
  });
  const config = JSON.parse(readFileSync(f.config));
  assert.equal(config.name, env.WEB_WORKER_NAME);
  assert.equal(config.compatibility_date, "2026-11-20");
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.routes, undefined);
  assert.notEqual(f.run({ ...env, GOOGLE_WEB_CLIENT_ID: "" }).status, 0);
});

test("Web Push validates the release, key and origin before changing runtime configuration", (t) => {
  const f = webFixture(t);
  const key = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString(
    "base64url",
  );
  const env = {
    ...f.env,
    WEB_PUSH_ENABLED: "true",
    WEB_PUSH_PUBLIC_KEY: key,
    WEB_CHECK_URL: "https://portal.example",
  };
  const initial = readFileSync(f.runtimePath);
  assert.notEqual(f.run(env).status, 0);
  writeFileSync(join(f.dist, "push-worker.js"), "");
  for (const invalid of [
    { WEB_PUSH_ENABLED: "yes" },
    { WEB_PUSH_PUBLIC_KEY: "" },
    { WEB_PUSH_PUBLIC_KEY: key + "=" },
    { WEB_CHECK_URL: "" },
    { WEB_CHECK_URL: "http://portal.example" },
    { WEB_CHECK_URL: "https://portal.example/path" },
  ]) {
    assert.notEqual(f.run({ ...env, ...invalid }).status, 0);
  }
  assert.deepEqual(readFileSync(f.runtimePath), initial);
  const result = f.run(env);
  assert.equal(result.status, 0, result.stderr);
  const runtime = JSON.parse(readFileSync(f.runtimePath));
  assert.equal(runtime.webPushEnabled, true);
  assert.equal(runtime.webPushPublicKey, key);
});

test("Landing ignores Web Push settings", (t) => {
  const f = fixture(t);
  assert.equal(f.run({ WEB_PUSH_ENABLED: "true" }).status, 0);
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.dist, "runtime/landing-config.json"))),
    {
      version: 1,
      legalApiBaseUrl: "https://api.example",
    },
  );
});
