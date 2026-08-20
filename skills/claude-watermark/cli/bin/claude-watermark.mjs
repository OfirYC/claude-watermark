#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { stdin } from "node:process";
import { accountStatus, CliError, login, rewrite } from "../src/client.mjs";

const help = `Claude Watermark CLI

Usage:
  claude-watermark auth login
  claude-watermark auth status [--json]
  claude-watermark rewrite [--file <path>] [--tone <tone>] [--strength <strength>] [--preserve-citations] [--json]

Without --file, rewrite reads text from stdin.
`;

const args = process.argv.slice(2);
const json = args.includes("--json");

try {
  if (args[0] === "--help" || args[0] === "-h" || args.length === 0) {
    process.stdout.write(help);
  } else if (args[0] === "auth" && args[1] === "login") {
    await login({
      onVerification: ({ url, userCode }) => {
        process.stderr.write(`Open ${url}\nCode: ${userCode}\nWaiting for approval…\n`);
      },
    });
    process.stdout.write(json ? '{"status":"authenticated"}\n' : "Authenticated.\n");
  } else if (args[0] === "auth" && args[1] === "status") {
    const status = await accountStatus();
    process.stdout.write(json ? `${JSON.stringify(status)}\n` : `Authenticated — ${status.credits} credits.\n`);
  } else if (args[0] === "rewrite") {
    const flags = parseRewriteFlags(args.slice(1));
    const text = flags.file ? await readFile(flags.file, "utf8") : await readStdin();
    const result = await rewrite({ text, options: flags.options });
    process.stdout.write(json ? `${JSON.stringify(result)}\n` : `${result.text}\n`);
  } else {
    process.stdout.write(help);
    process.exitCode = 1;
  }
} catch (error) {
  const value = error instanceof CliError ? error : new CliError(error.message);
  if (json) {
    process.stderr.write(`${JSON.stringify({ status: "error", ...value, message: value.message })}\n`);
  } else if (value.code === "insufficient_credits") {
    process.stderr.write(`You need ${value.shortfall} more credits. Top up: ${value.topUpUrl}\n`);
  } else {
    process.stderr.write(`${value.message}\n`);
  }
  process.exitCode = value.code === "insufficient_credits" ? 2 : 1;
}

function parseRewriteFlags(values) {
  const options = {};
  let file;
  for (let index = 0; index < values.length; index += 1) {
    const flag = values[index];
    if (flag === "--json") continue;
    if (flag === "--file") file = requiredValue(values, ++index, flag);
    else if (flag === "--tone") options.tone = requiredValue(values, ++index, flag);
    else if (flag === "--strength") options.strength = requiredValue(values, ++index, flag);
    else if (flag === "--preserve-citations") options.preserveCitations = true;
    else if (flag === "--normalize-quotes") options.normalizeQuotes = true;
    else if (flag === "--replace-em-dashes") options.replaceEmDashes = true;
    else throw new CliError(`Unknown option: ${flag}`, { code: "invalid_option" });
  }
  return { file, options };
}

function requiredValue(values, index, flag) {
  const value = values[index];
  if (!value || value.startsWith("--")) {
    throw new CliError(`${flag} requires a value.`, { code: "invalid_option" });
  }
  return value;
}

async function readStdin() {
  if (stdin.isTTY) {
    throw new CliError("Pipe text on stdin or use --file <path>.", { code: "invalid_request" });
  }
  let value = "";
  stdin.setEncoding("utf8");
  for await (const chunk of stdin) value += chunk;
  return value;
}
