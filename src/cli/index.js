#!/usr/bin/env node
/**
 * Thin HTTP client for Mosfeteer.
 *
 *   node src/cli/index.js <circuit> "add nmos M1 --at 120 120"
 *   node src/cli/index.js <circuit> "connect M1.s M2.s --name TAIL" "eval"
 *   node src/cli/index.js <circuit> -f script.txt   # a command a line, one batch
 *   node src/cli/index.js <circuit> - < script.txt  # the same from stdin
 *   node src/cli/index.js <circuit>      # interactive REPL bound to <circuit>
 *
 * The CLI sends commands to POST /api/circuits/<name>/cmd. Command mutations
 * write `<workspace>/<name>.json`. The browser polls the active circuit and
 * re-renders automatically.
 *
 * Server is selected with SP_SERVER (default http://127.0.0.1:47280). The
 * command language is the same one the in-browser command prompt uses; see
 * guidelines/CIRCUIT-AUTHOR.md for the reference.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const SERVER = process.env.SP_SERVER || 'http://127.0.0.1:47280';

function usage() {
  return [
    'Mosfeteer CLI — thin HTTP client over the running server.',
    '',
    'Usage:',
    `  node src/cli/index.js <circuit> "<command>" [<command> ...]`,
    `  node src/cli/index.js <circuit> -f <script>   # one command a line; the CLI sends the lines as one batch`,
    `  node src/cli/index.js <circuit> -             # the same, the script on stdin`,
    `  node src/cli/index.js <circuit>               # REPL bound to <circuit>`,
    '',
    'Environment:',
    `  SP_SERVER   base URL of the server (default ${SERVER})`,
    '',
    'Examples:',
    `  node src/cli/index.js 5t-ota "add nmos M1 --at 120 120"`,
    `  node src/cli/index.js 5t-ota "connect M1.s M2.s --name TAIL" "eval"`,
    `  node src/cli/index.js 5t-ota "svg review.svg"   # writes review.svg here`,
    '',
    'Each argument is one command, and the CLI sends each one alone. A script is one batch: the server',
    'runs its lines in order and writes the file one time; it stops at the first error, the',
    'lines before it kept, and the CLI exits 1. Blank',
    'lines and lines starting with # are skipped (an empty notes line: "notes append").',
    'Files a command reads (annotation dataplot FILE, notes load FILE) are read here and',
    'sent with it; svg FILE is written here.',
    '',
    'Commands hit POST /api/circuits/<circuit>/cmd. The browser auto-loads changes.'
  ].join('\n');
}

function isValidName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name);
}

/** The files a command reads (`annotation dataplot FILE`, `notes load
 *  FILE`), read here and sent with it: { FILE: text }. */
function commandFiles(cmd) {
  const files = {};
  for (const line of String(cmd).split('\n')) {
    const match = line.match(/^\s*(?:(?:annotation|label|annotate)\s+dataplot|notes?\s+load)\s+("[^"]+"|\S+)/i);
    if (!match) continue;
    const file = match[1].replace(/^"|"$/g, '');
    try {
      files[file] = readFileSync(file, 'utf8');
    } catch (err) {
      throw new Error(`cannot read ${file}: ${err.message}`);
    }
  }
  return files;
}

async function postCommand(circuit, cmd) {
  const url = `${SERVER}/api/circuits/${encodeURIComponent(circuit)}/cmd`;
  const files = commandFiles(cmd);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, ...(Object.keys(files).length ? { files } : {}) }),
    });
  } catch (err) {
    throw new Error(`cannot reach server at ${SERVER}: ${err.message}`);
  }
  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new Error(`server returned non-JSON (status ${response.status}): ${await response.text().catch(() => '')}`);
  }
  if (!response.ok) {
    const msg = data && data.error ? data.error : `server returned ${response.status}`;
    throw new Error(msg);
  }
  return data;
}

/** Pretty-print one server response. Mutated is summarized in the header. */
function printResponse(data) {
  const header = data.mutated ? `[${data.name}] mutated` : `[${data.name}]`;
  process.stdout.write(`${header}\n`);
  for (const r of data.results || []) {
    if (r.ok) {
      if (r.text) process.stdout.write(`${r.text}\n`);
      if (r.json !== undefined && r.json !== null) process.stdout.write(`__JSON__\n${JSON.stringify(r.json)}\n`);
    } else {
      process.stdout.write(`error: ${r.error}\n`);
    }
  }
}

function printHelpAndExit(code = 0) {
  process.stdout.write(`${usage()}\n`);
  process.exit(code);
}

/** The SVG file `svg FILE` (or `export FILE`) names, else null. */
function svgFile(line) {
  const match = line.match(/^\s*(?:svg|export)\s+("[^"]+"|[^\s-]\S*)/i);
  return match ? match[1].replace(/^"|"$/g, '') : null;
}

/** Write each `svg FILE` result's drawing to FILE, here. */
function writeSvgFiles(lines, data) {
  (data.results || []).forEach((result, index) => {
    const file = result.ok && result.json?.svg ? svgFile(lines[index] || '') : null;
    if (!file) return;
    writeFileSync(file, result.json.svg);
    result.text = `wrote ${file} (${result.json.svg.length} bytes)`;
    result.json = null;
  });
}

/** A script's commands: one a line; blank lines and # comments skipped. */
function scriptLines(text) {
  return String(text).split(/\r?\n/).filter((line) => line.trim() && !/^\s*#/.test(line));
}

async function runOnce(circuit, line) {
  const data = await postCommand(circuit, line);
  // The server runs the lines it is sent trimmed, blank ones left out.
  writeSvgFiles(String(line).split('\n').map((l) => l.trim()).filter(Boolean), data);
  printResponse(data);
  if ((data.results || []).some((result) => !result.ok)) process.exitCode = 1;
  return data.mutated;
}

async function runOnceBatch(circuit, lines) {
  let mutated = false;
  for (const line of lines) {
    const lineMutated = await runOnce(circuit, line);
    if (lineMutated) mutated = true;
  }
  return mutated;
}

async function repl(circuit) {
  process.stdout.write(`sch> (${circuit}) server=${SERVER}  type 'help' for commands, 'quit' to exit\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.setPrompt('sch> ');
  rl.prompt();
  // One line at a time: a piped script gives all its lines together.
  for await (const line of rl) {
    const s = line.trim();
    if (s === 'quit' || s === 'exit' || s === 'q') break;
    if (s === 'help' || s === '?') process.stdout.write(`${usage()}\n`);
    else if (s) {
      try {
        await runOnce(circuit, s);
      } catch (err) {
        process.stdout.write(`error: ${err.message}\n`);
      }
    }
    // The end of a piped script can close the prompt before its last line runs.
    if (!rl.closed) rl.prompt();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help' || argv[0] === 'help') {
    printHelpAndExit(0);
  }
  const circuit = argv[0];
  if (!isValidName(circuit)) {
    process.stderr.write(`error: invalid circuit name "${circuit}" (must match [A-Za-z0-9][A-Za-z0-9_-]*)\n`);
    process.exit(2);
  }
  const rest = argv.slice(1);
  if (rest.length === 0) return repl(circuit);
  try {
    if (rest[0] === '-' || rest[0] === '-f' || rest[0] === '--file') {
      const file = rest[0] === '-' ? 0 : rest[1];
      if (file === undefined || rest.length > (rest[0] === '-' ? 1 : 2)) throw new Error('usage: <circuit> -f <script> | <circuit> -');
      const lines = scriptLines(readFileSync(file, 'utf8'));
      if (!lines.length) throw new Error('the script has no commands');
      await runOnce(circuit, lines.join('\n'));
      return;
    }
    await runOnceBatch(circuit, rest);
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n`);
    process.exitCode = 1;
  }
}

main();
