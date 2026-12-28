import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";

const [distDirectory, configPath] = process.argv.slice(2);
const {
  TARGET_ENVIRONMENT,
  WEB_APPLICATION = "landing",
  LEGAL_API_BASE_URL,
  API_BASE_URL,
  GOOGLE_WEB_CLIENT_ID,
  WEB_WORKER_NAME,
  WEB_HOSTNAME,
  WEB_PUSH_ENABLED = "false",
  WEB_PUSH_PUBLIC_KEY = "",
  WEB_CHECK_URL = "",
} = process.env;

if (
  !distDirectory ||
  !configPath ||
  !["dev", "prod"].includes(TARGET_ENVIRONMENT)
) {
  throw new Error(
    "A dist directory, config path and dev/prod target are required",
  );
}
if (!/^[a-z][a-z0-9-]{0,62}$/.test(WEB_WORKER_NAME ?? "")) {
  throw new Error("WEB_WORKER_NAME must be a valid Worker name");
}
if (!["landing", "web"].includes(WEB_APPLICATION)) {
  throw new Error("WEB_APPLICATION must be landing or web");
}
const isLanding = WEB_APPLICATION === "landing";
if (
  (isLanding || WEB_HOSTNAME) &&
  !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(WEB_HOSTNAME ?? "")
) {
  throw new Error("WEB_HOSTNAME must be a hostname without a protocol or path");
}

const api = new URL(isLanding ? LEGAL_API_BASE_URL : API_BASE_URL);
if (
  api.protocol !== "https:" ||
  api.username ||
  api.password ||
  api.pathname !== "/" ||
  api.search ||
  api.hash
) {
  const input = isLanding ? "LEGAL_API_BASE_URL" : "API_BASE_URL";
  throw new Error(input + " must be an HTTPS origin");
}

const dist = resolve(distDirectory);
if (!statSync(join(dist, "index.html")).isFile()) {
  throw new Error("The release package must contain index.html");
}
const runtimePath = join(
  dist,
  isLanding ? "runtime/landing-config.json" : "runtime-config.json",
);
const runtime = JSON.parse(readFileSync(runtimePath, "utf8"));
if (isLanding ? runtime.version !== 1 : runtime.apiClientId !== "web") {
  throw new Error(
    "This release does not support the runtime configuration contract",
  );
}

if (!isLanding && !GOOGLE_WEB_CLIENT_ID?.trim()) {
  throw new Error("GOOGLE_WEB_CLIENT_ID is required for Web");
}

function validateFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (
      entry.isSymbolicLink() ||
      /^(?:\.env(?:\..*)?|\.npmrc(?:\..*)?|\.git|node_modules|src|test)$/.test(
        entry.name,
      ) ||
      entry.name.endsWith(".map")
    ) {
      throw new Error("The release package contains a forbidden public file");
    }
    if (entry.isDirectory()) validateFiles(join(directory, entry.name));
  }
}
validateFiles(dist);

function webPushConfiguration() {
  if (!["true", "false"].includes(WEB_PUSH_ENABLED)) {
    throw new Error("web-push-enabled must be true or false");
  }
  const enabled = WEB_PUSH_ENABLED === "true";
  const key = WEB_PUSH_PUBLIC_KEY.trim();
  if (enabled) {
    const bytes = Buffer.from(key, "base64url");
    if (
      bytes.length !== 65 ||
      bytes[0] !== 4 ||
      bytes.toString("base64url") !== key
    ) {
      throw new Error(
        "A valid public VAPID key is required to enable Web Push",
      );
    }
    if (!existsSync(join(dist, "push-worker.js"))) {
      throw new Error(
        "The release must include push-worker.js to enable Web Push",
      );
    }
  }
  if (enabled || WEB_CHECK_URL) {
    const url = new URL(WEB_CHECK_URL);
    if (
      url.protocol !== "https:" ||
      ![url.origin, url.origin + "/"].includes(WEB_CHECK_URL)
    ) {
      throw new Error("A public HTTPS Web origin is required for verification");
    }
  }
  return { webPushEnabled: enabled, webPushPublicKey: key };
}

const runtimeConfig = isLanding
  ? { version: 1, legalApiBaseUrl: api.origin }
  : {
      apiBaseUrl: api.origin,
      apiClientId: "web",
      googleWebClientId: GOOGLE_WEB_CLIENT_ID.trim(),
      ...webPushConfiguration(),
    };

if (isLanding) {
  const headersPath = join(dist, "_headers");
  let headers = readFileSync(headersPath, "utf8");
  if (TARGET_ENVIRONMENT === "dev") {
    headers += "\n/*\n  X-Robots-Tag: noindex, nofollow\n";
    writeFileSync(join(dist, "robots.txt"), "User-agent: *\nDisallow: /\n");
  }
  writeFileSync(headersPath, headers);
}
writeFileSync(runtimePath, JSON.stringify(runtimeConfig, null, 2) + "\n");
writeFileSync(
  configPath,
  JSON.stringify(
    {
      name: WEB_WORKER_NAME,
      compatibility_date: isLanding ? "2026-10-14" : "2026-11-20",
      workers_dev: false,
      preview_urls: false,
      ...(WEB_HOSTNAME
        ? { routes: [{ pattern: WEB_HOSTNAME, custom_domain: true }] }
        : {}),
      assets: {
        directory: dist,
        not_found_handling: "single-page-application",
      },
    },
    null,
    2,
  ) + "\n",
);
