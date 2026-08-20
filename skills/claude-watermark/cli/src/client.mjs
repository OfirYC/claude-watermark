import { spawn } from "node:child_process";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { join } from "node:path";

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const REWRITE_SCOPE = "mcp:rewrite";
const SCOPES = `openid offline_access ${REWRITE_SCOPE}`;

export class CliError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "CliError";
    Object.assign(this, details);
    this.code ??= "cli_error";
  }
}

function defaults(options = {}) {
  const baseUrl = validateBaseUrl(
    options.baseUrl ??
      process.env.CLAUDE_WATERMARK_BASE_URL ??
      "https://claudewatermark.xyz",
  );
  const configDir =
    options.configDir ??
    process.env.CLAUDE_WATERMARK_CONFIG_DIR ??
    join(homedir(), ".config", "claude-watermark");
  return { ...options, baseUrl, configDir, resource: `${baseUrl}/mcp` };
}

function validateBaseUrl(value) {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new CliError("Claude Watermark must use HTTPS.", { code: "invalid_base_url" });
  }
  return url.origin;
}

function credentialsPath(configDir) {
  return join(configDir, "credentials.json");
}

export async function loadCredentials(options = {}) {
  const { configDir } = defaults(options);
  try {
    return JSON.parse(await readFile(credentialsPath(configDir), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new CliError("Not authenticated. Run: claude-watermark auth login", {
        code: "unauthenticated",
      });
    }
    throw error;
  }
}

async function saveCredentials(credentials, options) {
  const { configDir } = defaults(options);
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  const path = credentialsPath(configDir);
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

async function discovery(options) {
  const { baseUrl } = defaults(options);
  const { response, body } = await fetchJson(
    `${baseUrl}/api/auth/.well-known/oauth-authorization-server`,
  );
  if (!response.ok) throw apiError(response, body, "Could not discover authentication endpoints.");
  if (!body.registration_endpoint || !body.device_authorization_endpoint || !body.token_endpoint) {
    throw new CliError("Claude Watermark does not advertise CLI authentication yet.", {
      code: "device_auth_unavailable",
    });
  }
  return body;
}

async function registerClient(metadata, options) {
  const { resource } = defaults(options);
  const { response, body } = await fetchJson(metadata.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Claude Watermark CLI",
      application_type: "native",
      token_endpoint_auth_method: "none",
      grant_types: [DEVICE_GRANT, "refresh_token"],
      scope: SCOPES,
      resources: [resource],
    }),
  });
  if (!response.ok || typeof body.client_id !== "string") {
    throw apiError(response, body, "Could not register the CLI.");
  }
  return body.client_id;
}

function form(values) {
  return new URLSearchParams(
    Object.entries(values).filter(([, value]) => value !== undefined),
  );
}

export async function login(options = {}) {
  const resolved = defaults(options);
  const metadata = await discovery(resolved);
  let existing;
  try {
    existing = await loadCredentials(resolved);
  } catch (error) {
    if (error.code !== "unauthenticated") throw error;
  }
  const clientId = existing?.clientId ?? (await registerClient(metadata, resolved));
  const { response, body: device } = await fetchJson(metadata.device_authorization_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({ client_id: clientId, scope: SCOPES, resource: resolved.resource }),
  });
  if (!response.ok) throw apiError(response, device, "Could not start browser authentication.");

  const verificationUrl = device.verification_uri_complete ?? device.verification_uri;
  await options.onVerification?.({ url: verificationUrl, userCode: device.user_code });
  await (options.openBrowser ?? openBrowser)(verificationUrl);

  let interval = Number(device.interval ?? 5);
  const expiresAt = Date.now() + Number(device.expires_in ?? 600) * 1000;
  while (Date.now() < expiresAt) {
    await (options.sleep ?? sleep)(interval * 1000);
    const token = await fetchJson(metadata.token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        grant_type: DEVICE_GRANT,
        device_code: device.device_code,
        client_id: clientId,
        resource: resolved.resource,
      }),
    });
    if (token.response.ok) {
      await saveTokenSet({ clientId, metadata, tokens: token.body }, resolved);
      return { userCode: device.user_code, verificationUrl };
    }
    if (token.body.error === "authorization_pending") continue;
    if (token.body.error === "slow_down") {
      interval += 5;
      continue;
    }
    throw apiError(token.response, token.body, "Authentication failed.");
  }
  throw new CliError("Authentication expired. Run login again.", { code: "expired_token" });
}

async function saveTokenSet({ clientId, metadata, tokens, previous = {} }, options) {
  const accessToken = tokens.access_token;
  if (typeof accessToken !== "string") {
    throw new CliError("Authentication returned no access token.", { code: "invalid_token_response" });
  }
  await saveCredentials(
    {
      clientId,
      accessToken,
      refreshToken: tokens.refresh_token ?? previous.refreshToken,
      expiresAt: Date.now() + Number(tokens.expires_in ?? 3600) * 1000,
      tokenEndpoint: metadata.token_endpoint,
    },
    options,
  );
}

async function refresh(credentials, options) {
  const resolved = defaults(options);
  if (!credentials.refreshToken) {
    throw new CliError("Session expired. Run: claude-watermark auth login", {
      code: "unauthenticated",
    });
  }
  const metadata = credentials.tokenEndpoint
    ? { token_endpoint: credentials.tokenEndpoint }
    : await discovery(resolved);
  const token = await fetchJson(metadata.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({
      grant_type: "refresh_token",
      refresh_token: credentials.refreshToken,
      client_id: credentials.clientId,
      resource: resolved.resource,
    }),
  });
  if (!token.response.ok) {
    throw new CliError("Session expired. Run: claude-watermark auth login", {
      code: "unauthenticated",
    });
  }
  await saveTokenSet(
    { clientId: credentials.clientId, metadata, tokens: token.body, previous: credentials },
    resolved,
  );
  return loadCredentials(resolved);
}

export async function request(path, init = {}, options = {}) {
  const resolved = defaults(options);
  let credentials = await loadCredentials(resolved);
  if (credentials.expiresAt <= Date.now() + 30_000) {
    credentials = await refresh(credentials, resolved);
  }

  const send = (token) =>
    fetchJson(`${resolved.baseUrl}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
        authorization: `Bearer ${token}`,
      },
    });

  let result = await send(credentials.accessToken);
  if (result.response.status === 401) {
    credentials = await refresh(credentials, resolved);
    result = await send(credentials.accessToken);
  }
  if (!result.response.ok) throw apiError(result.response, result.body, "Request failed.");
  return result.body;
}

export async function rewrite(input, options = {}) {
  if (typeof input?.text !== "string" || !input.text.trim()) {
    throw new CliError("Text is required.", { code: "invalid_request" });
  }
  return request(
    "/api/cli/rewrite",
    { method: "POST", body: JSON.stringify({ text: input.text, options: input.options ?? {} }) },
    options,
  );
}

export function accountStatus(options = {}) {
  return request("/api/cli/account", { method: "GET" }, options);
}

function apiError(response, body, fallback) {
  return new CliError(body.error_description ?? body.error ?? fallback, {
    ...body,
    code: body.code ?? body.status ?? body.error ?? `http_${response.status}`,
    httpStatus: response.status,
  });
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function openBrowser(url) {
  const [command, args] =
    platform() === "darwin"
      ? ["open", [url]]
      : platform() === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.unref();
}
