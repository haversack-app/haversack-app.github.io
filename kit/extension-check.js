// @bun
// scripts/extension-check.ts
import { spawn } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import { delimiter, isAbsolute, join, relative, resolve } from "path";

// crates/app/ui/extensions/view.ts
var MAX_DEPTH = 32;
var MAX_NODES = 2000;
var MAX_IMAGE_BASE64 = Math.ceil(512 * 1024 / 3) * 4;
var SIZES = ["small", "body", "title", "big"];
var TONES = ["default", "muted", "accent", "warning", "destructive"];
var layout = { children: "nodes", gap: "number", align: ["start", "center", "end", "stretch"], justify: ["start", "center", "end", "between"] };
var SCHEMA = {
  column: { fields: layout },
  row: { fields: layout },
  grid: { fields: { children: "nodes", gap: "number", columns: "number" } },
  card: { fields: { children: "nodes", gap: "number" } },
  spacer: { fields: {} },
  divider: { fields: {} },
  text: { fields: { text: "string", size: SIZES, tone: TONES, bold: "boolean", mono: "boolean", wrap: "boolean" }, required: ["text"] },
  icon: { fields: { name: "string", size: SIZES, tone: TONES }, required: ["name"] },
  image: { fields: { base64: "string", path: "string", alt: "string" } },
  progress: { fields: { value: "number", label: "string" }, required: ["value"] },
  ring: { fields: { value: "number", label: "string" }, required: ["value"] },
  sparkline: { fields: { values: "numbers", tone: TONES }, required: ["values"] },
  list: { fields: { items: "items" }, required: ["items"] },
  button: { fields: { label: "string", icon: "string", variant: ["default", "secondary", "outline", "ghost", "destructive"] } },
  toggle: { fields: { value: "boolean", label: "string" }, required: ["value"] },
  slider: { fields: { min: "number", max: "number", step: "number", value: "number", label: "string" }, required: ["min", "max", "value"] },
  input: { fields: { value: "string", placeholder: "string", live: "boolean", secret: "boolean", label: "string" } },
  chips: { fields: { options: "strings", selected: "number" }, required: ["options"] }
};

// docs/api.md
var api_default = `# The Haversack API



One set of calls, three ways in:

1. **Extensions** send \`request\` messages over their stdio channel. Each call must be listed in the manifest's \`[permissions] api\` (see the extension guide).
2. **AI tools and scripts on this PC** use the local HTTP endpoint and its **UTCP manual**.
3. **MCP clients** (Claude Code, Claude Desktop) start \`haversack mcp\`, a bridge to that manual.

All three reach the same call registry and the same checks: the caller's scopes or declared calls, the module's switch, the rate limits, then the arguments, validated as the settings page and the commands validate them. Nothing reaches passwords, the keyring or any token.

## Turning it on

Settings \u203A AI access \u203A "Allow AI tools to use Haversack" (off by default). While it is off nothing listens. While it is on Haversack listens on \`127.0.0.1\` at a random port and writes \`api.json\` into its data folder (\`%APPDATA%\\dev.haversack.app\\api.json\`, on Linux \`$XDG_DATA_HOME/dev.haversack.app/api.json\`):

\`\`\`json
{ "port": 51234, "manual": "http://127.0.0.1:51234/utcp" }
\`\`\`

The file holds no token. It is deleted when AI access is switched off or Haversack quits.

**Clients** are added on the same page: a name and scopes, then the token is shown **once** (Haversack keeps only a salted SHA-256 of it). Revoke removes a client at once.

| Scope | Allows |
|---|---|
| \`read\` | the read calls below |
| \`control\` | the control calls (timers, media, brightness, volume, settings, \u2026) |
| \`sensitive\` | reading the clipboard history and the Shelf, and writing the clipboard; off by default |

Every control call of an AI client shows an island peek ("Claude Code: Start a timer"); a setting can mute those. Sensitive calls always show a stronger peek with sound and a system notification. The page's activity log keeps the last 200 calls (time, client, call, outcome), never their arguments.

## HTTP

- \`GET /utcp\`: the UTCP manual (UTCP 1.0) with every call the token's scopes allow. Each tool's HTTP call template posts to \`/call/<name>\`; its \`body_field\` is \`body\`, so a UTCP client sends the tool's \`body\` argument as the JSON body. Tool names use \`_\` (\`timer_start\`), as MCP clients need.
- \`GET /openapi.json\`: the same calls as an OpenAPI 3.1 document, filtered by the token's scopes like \`/utcp\`. Extension-only calls are in neither.
- \`POST /call/<name>\`, the arguments as a JSON object (an empty body is \`{}\`). The answer is the result as JSON.
- Every request needs \`Authorization: Bearer <token>\`.

Refusals answer JSON \`{"error": "<code>"}\`. A refused call (\`bad_args\`, \`denied\`, \`unknown_call\`, \`module_off\`, \`rate_limited\`, \`failed\`) adds \`"message"\` with details; a body that is not JSON gets \`bad_args\` without one.

| Status | \`error\` | Why |
|---|---|---|
| 400 | \`bad_args\` | the arguments are wrong (the message says how) |
| 400 | \`bad_request\` | the request is not readable HTTP |
| 401 | \`unauthorized\` | no token, or one that is unknown or revoked |
| 403 | \`denied\` | the token's scopes do not include the call |
| 403 | \`bad_host\`, \`no_browsers\` | \`Host\` is not \`127.0.0.1:<port>\` / \`localhost:<port>\`, or the request has an \`Origin\` header |
| 404 | \`unknown_call\`, \`not_found\` | no such call or path |
| 405 | \`method_not_allowed\` | not \`GET\` on \`/utcp\` or \`/openapi.json\`, not \`POST\` on \`/call/<name>\` |
| 409 | \`module_off\` | the call's module is switched off (Settings \u203A Features) |
| 411, 413 | \`length_required\`, \`too_large\` | chunked body, or a request over 64 KiB |
| 429 | \`rate_limited\` | more than 30 calls a second, or more than 10 sensitive calls a minute |
| 500 | \`failed\` | it ran and failed, or the answer would pass 1 MiB |

There are no CORS headers: browsers get nothing.

\`\`\`sh
curl -s -X POST http://127.0.0.1:51234/call/timer.start \\
  -H "Host: 127.0.0.1:51234" -H "Authorization: Bearer $HAVERSACK_TOKEN" \\
  -d '{"minutes": 25, "label": "Tea"}'
\`\`\`

## MCP

\`haversack mcp\` is a mode of the main program: a stdio MCP server that reads \`api.json\`, fetches the manual with the token in \`HAVERSACK_TOKEN\`, offers its tools 1:1 and forwards each call over HTTP. It has no logic of its own; while AI access is off it has no tools. It speaks MCP \`2026-07-28\` only: every request names its version, there is no \`initialize\`; an older client gets an error that names the version. Settings \u203A AI access shows the snippet for a new client, for example:

\`\`\`sh
claude mcp add --env HAVERSACK_TOKEN=hvs_\u2026 --transport stdio haversack -- "C:\\Users\\me\\AppData\\Local\\haversack\\haversack.exe" mcp
\`\`\`

\`\`\`json
{
  "mcpServers": {
    "haversack": {
      "command": "C:\\\\Users\\\\me\\\\AppData\\\\Local\\\\haversack\\\\haversack.exe",
      "args": ["mcp"],
      "env": { "HAVERSACK_TOKEN": "hvs_\u2026" }
    }
  }
}
\`\`\`

Haversack never edits another app's configuration itself. \`HAVERSACK_API_JSON\` points the bridge at another \`api.json\` (tests).

## Calls

\`settings.get\` and \`settings.set\` refuse the \`api\`, \`extensions\` and \`updates\` sections, \`calendar.accounts\` and every API key; \`settings.set\` also refuses what only its own page or the pill sets (pins, the bubble order, the launcher's items, the Home layout, the wallpaper per monitor) and the apps the clipboard history never records (Settings \u203A Privacy).

<!-- calls:start -->
| Call | Scope | Module | Arguments | What it does |
|---|---|---|---|---|
| \`timer.list\` | read | timer | none | The running countdowns (with their ids), the stopwatch, the focus cycle and today's water. |
| \`media.now_playing\` | read | media | none | What plays now: title, artist, app, whether it plays, position and length. |
| \`system.stats\` | read | system | none | CPU, memory and drive usage now (takes about a second). |
| \`display.list\` | read | display | none | The monitors (with their ids) and their brightness. |
| \`calendar.events\` | read | calendar | \`{from, to}\` | The events of the shown calendars between from and to (unix seconds, at most 92 days apart). |
| \`tasks.list\` | read | calendar | none | The to-dos of the shown lists, open ones first. |
| \`weather.now\` | read | weather | none | The current weather and the forecast for the chosen place. |
| \`agents.sessions\` | read | agents | none | The AI agent sessions Haversack sees and what each waits for. |
| \`agents.usage\` | read | agents | none | The AI agents' usage and their limits. |
| \`audio.volume\` | read | audio | none | The output volume in percent and whether it is muted; null without an output. |
| \`bluetooth.devices\` | read | bluetooth | none | The paired Bluetooth devices: name, kind, whether connected, battery level. |
| \`launcher.items\` | read | launcher | none | The items the user pinned to Quick launch: kind, target and name. |
| \`apps.updates\` | read | apps | none | The installed apps with an update waiting, from the last check, and when that was. |
| \`wallpaper.current\` | read | wallpaper | none | The wallpaper all monitors show: its kind, name and fit; null when unknown. |
| \`settings.get\` | read | app | \`{path}\` | A setting or a whole section by dotted path (e.g. timer.presets or timer). Secrets, accounts, extensions, updates and AI access are not readable. |
| \`modules.list\` | read | app | none | The modules and whether each is switched on. |
| \`timer.start\` | control | timer | \`{label?, minutes}\` | Starts a countdown of minutes (up to 720) with an optional label; answers its id. |
| \`timer.stop\` | control | timer | \`{id}\` | Stops the countdown with this id (from timer.list or timer.start). |
| \`media.play_pause\` | control | media | none | Plays or pauses the current media. |
| \`media.next\` | control | media | none | Skips to the next track. |
| \`media.previous\` | control | media | none | Goes back to the previous track. |
| \`display.set_brightness\` | control | display | \`{id, percent}\` | Sets a monitor's brightness, percent (the id from display.list). |
| \`audio.set_volume\` | control | audio | \`{percent}\` | Sets the output volume, percent. |
| \`audio.mute\` | control | audio | \`{on}\` | Mutes (on: true) or unmutes the output. |
| \`awake.set\` | control | awake | \`{minutes}\` | Keeps the PC awake for minutes; null keeps it awake until switched off, 0 switches it off. |
| \`tasks.add\` | control | calendar | \`{due?, title}\` | Adds a to-do to the first writable list, with an optional due date (YYYY-MM-DD). |
| \`island.peek\` | control | app | \`{body?, title}\` | Shows a short peek on the island with a title and a body. |
| \`settings.set\` | control | app | \`{path, value}\` | Sets a setting by dotted path, checked like the settings page (paths settings.get cannot read are refused). |
| \`modules.set\` | control | app | \`{id, on}\` | Switches a module on or off (ids from modules.list; not extensions). |
| \`files.add\` | control | files | \`{path?, text?}\` | Puts a file or folder (its absolute path) or a text or link on the Shelf. |
| \`launcher.open\` | control | launcher | \`{kind, target}\` | Opens an item pinned to Quick launch (kind and target from launcher.items); nothing else. |
| \`wallpaper.next\` | control | wallpaper | \`{previous?}\` | Shows the next wallpaper of the user's folder on all monitors, or the previous one. |
| \`files.list\` | sensitive | files | none | What lies on the Shelf: files, folders, links and texts, with their paths or content. |
| \`clipboard.history\` | sensitive | clipboard | \`{limit?, query?}\` | The newest clipboard history entries, optionally matching query (at most 50). |
| \`clipboard.write\` | sensitive | clipboard | \`{text}\` | Puts text on the clipboard. |
| \`calendar.push\` | control (extensions only) | calendar | \`{events, source}\` | An extension's calendar contribution: replaces the events of its source (at most 500). |
<!-- calls:end -->
`;

// scripts/extension-check.ts
var KEYS = ["id", "name", "version", "description", "author", "run", "mode", "interval", "icon", "tile", "bubble", "hotkey", "permissions", "contributes"];
var PERMISSION_KEYS = ["clipboard_write", "clipboard_read", "notify", "open", "net", "files", "api", "events"];
var EVENTS = ["agents.changed", "apps.changed", "bluetooth.changed", "calendar.changed", "display.changed", "files.changed", "media.changed", "timer.changed", "timer.finished", "wallpaper.changed", "weather.changed"];
var NATIVE_CALLS = ["notify", "clipboard.write", "open", "http.fetch", "storage.get", "storage.set", "secret.get", "secret.set"];
var CONTRIBUTION_LABELS = { clipboard_action: "label", search: "prefix", calendar: "name", pin: "label" };
var isText = (v) => typeof v === "string";
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function apiCalls() {
  return new Map([...api_default.matchAll(/^\| `([a-z_]+\.[a-z_]+)` \| (read|control|sensitive)/gm)].map((m) => [m[1], m[2]]));
}
function httpsUrl(text) {
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.host && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}
function checkManifest(source) {
  const errors = [];
  let raw;
  try {
    raw = Bun.TOML.parse(source);
  } catch (e) {
    return { errors: [`extension.toml: ${e.message}`] };
  }
  const bad = (m) => errors.push(`extension.toml: ${m}`);
  for (const key of Object.keys(raw))
    if (!KEYS.includes(key))
      bad(`unknown key ${key}`);
  const id = raw.id;
  if (!isText(id) || !/^[a-z0-9_-]{1,48}$/.test(id))
    bad("id must be 1-48 characters of a-z 0-9 - _");
  if (!isText(raw.name) || !raw.name.trim() || [...raw.name].length > 64)
    bad("name must be 1-64 characters");
  for (const key of ["version", "description", "author", "hotkey", "icon"]) {
    if (raw[key] !== undefined && !isText(raw[key]))
      bad(`${key} must be text`);
  }
  for (const key of ["version", "description", "author", "hotkey"]) {
    if (isText(raw[key]) && [...raw[key]].length > 300)
      bad(`${key} is at most 300 characters`);
  }
  const run = raw.run;
  if (!Array.isArray(run) || !run.every(isText) || !run.length || !run[0].trim() || run.length > 32 || run.some((a) => a.length > 1024)) {
    bad("run must name a program, with at most 32 arguments");
  }
  if (raw.mode !== undefined && raw.mode !== "live" && raw.mode !== "poll")
    bad('mode must be "live" or "poll"');
  if (raw.interval !== undefined && (!Number.isInteger(raw.interval) || raw.interval < 0))
    bad("interval must be a whole number");
  if (raw.mode === "poll") {
    const interval = raw.interval ?? 60;
    if (Number.isInteger(interval) && (interval < 5 || interval > 86400))
      bad("interval must be 5-86400 seconds");
  }
  if (isText(raw.icon) && !/^[a-z0-9-]{0,64}$/.test(raw.icon))
    bad("icon must be a lucide icon name");
  if (raw.tile !== undefined && !["small", "wide", "big"].includes(raw.tile))
    bad('tile must be "small", "wide" or "big"');
  if (raw.bubble !== undefined && typeof raw.bubble !== "boolean")
    bad("bubble must be true or false");
  const perms = raw.permissions ?? {};
  if (!isRecord(perms))
    bad("permissions must be a table");
  else {
    for (const [key, value] of Object.entries(perms)) {
      if (!PERMISSION_KEYS.includes(key))
        bad(`permissions: unknown key ${key}`);
      else if (key === "api") {
        const calls = apiCalls();
        if (!Array.isArray(value) || !value.every(isText) || value.length > 32)
          bad("permissions.api must be a list of at most 32 call names");
        else {
          for (const call of value) {
            if (NATIVE_CALLS.includes(call))
              bad(`permissions.api: ${call} is a call of its own; use its permission`);
            else if (!calls.has(call))
              bad(`permissions.api: ${call} is not a Haversack call (see the API reference)`);
          }
        }
      } else if (key === "events") {
        if (!Array.isArray(value) || !value.every(isText))
          bad("permissions.events must be a list of names");
        else
          for (const name of value)
            if (!EVENTS.includes(name))
              bad(`permissions.events: ${name} is not one of ${EVENTS.join(", ")}`);
      } else if (["open", "net"].includes(key)) {
        if (!Array.isArray(value) || !value.every(isText))
          bad(`permissions.${key} must be a list of text`);
        else if (value.length > 32)
          bad("at most 32 entries in open and net");
        else {
          for (const entry of value) {
            if (key === "open" && (!httpsUrl(entry) || entry.length > 1024))
              bad(`permissions.open: ${JSON.stringify(entry)} is not an https:// address`);
            if (key === "net" && !validHost(entry))
              bad(`permissions.net: ${JSON.stringify(entry)} is not a host name`);
          }
        }
      } else if (typeof value !== "boolean")
        bad(`permissions.${key} must be true or false`);
    }
  }
  const contributes = raw.contributes ?? {};
  if (!isRecord(contributes))
    bad("contributes must be a table");
  else {
    for (const [kind, value] of Object.entries(contributes)) {
      if (kind === "settings") {
        if (!isRecord(value) || Object.keys(value).length)
          bad("contributes.settings is an empty table");
        continue;
      }
      const field = CONTRIBUTION_LABELS[kind];
      if (!field) {
        bad(`contributes: unknown kind ${kind}`);
        continue;
      }
      if (!Array.isArray(value) || value.length > 8) {
        bad(`contributes.${kind}: at most 8, as [[contributes.${kind}]]`);
        continue;
      }
      const ids = new Set;
      const max = kind === "search" ? 16 : 40;
      for (const entry of value) {
        const keys = ["id", field, ...kind === "clipboard_action" ? ["kinds"] : []];
        if (!isRecord(entry) || Object.keys(entry).some((k) => !keys.includes(k)))
          bad(`contributes.${kind}: only ${keys.join(", ")}`);
        else if (!isText(entry.id) || !/^[a-z0-9_-]{1,48}$/.test(entry.id) || ids.has(entry.id))
          bad(`contributes.${kind}: ids are unique, 1-48 characters of a-z 0-9 - _`);
        else if (!isText(entry[field]) || !entry[field].trim() || [...entry[field]].length > max)
          bad(`contributes.${kind}: ${field} is 1-${max} characters`);
        else if (kind === "clipboard_action" && (!Array.isArray(entry.kinds) || !entry.kinds.length || entry.kinds.length > 2 || !entry.kinds.every((k) => k === "text" || k === "image")))
          bad('contributes.clipboard_action: kinds are "text" and/or "image"');
        if (isRecord(entry) && isText(entry.id))
          ids.add(entry.id);
      }
    }
    const perms = isRecord(raw.permissions) ? raw.permissions : {};
    if (Array.isArray(contributes.clipboard_action) && contributes.clipboard_action.length && perms.clipboard_read !== true)
      bad("contributes.clipboard_action needs clipboard_read = true");
    if (Array.isArray(contributes.calendar) && contributes.calendar.length && !(Array.isArray(perms.api) && perms.api.includes("calendar.push")))
      bad('contributes.calendar needs api = ["calendar.push"]');
  }
  return { manifest: errors.length ? undefined : raw, errors };
}
function validHost(h) {
  return h.length >= 1 && h.length <= 253 && /^[a-z0-9.-]+$/.test(h) && !/^[.-]|[.-]$/.test(h) && !h.includes("..");
}
var FIELDS = {
  tile: ["view"],
  page: ["view", "title"],
  badge: ["badge"],
  active: ["on"],
  log: ["text"],
  request: ["id", "call", "args"],
  pin: ["id", "value"],
  settings: ["view"],
  results: ["id", "items"]
};
var MAX_LINE = 1024 * 1024;
var MAX_RATE = 30;
var CONTROLS = ["button", "toggle", "slider", "input", "chips"];
function fits(view) {
  let nodes = 0;
  const stack = [[view, 0]];
  while (stack.length) {
    const [value, depth] = stack.pop();
    if (Array.isArray(value))
      for (const v of value)
        stack.push([v, depth]);
    else if (isRecord(value)) {
      if (depth >= MAX_DEPTH || ++nodes > MAX_NODES)
        return false;
      for (const v of Object.values(value))
        stack.push([v, depth + 1]);
    }
  }
  return true;
}
function kindOk(kind, field) {
  if (Array.isArray(kind))
    return kind.includes(field);
  switch (kind) {
    case "string":
      return isText(field);
    case "number":
      return typeof field === "number" && Number.isFinite(field);
    case "boolean":
      return typeof field === "boolean";
    case "strings":
      return Array.isArray(field) && field.every(isText);
    case "numbers":
      return Array.isArray(field) && field.every((n) => typeof n === "number" && Number.isFinite(n));
    case "items":
      return Array.isArray(field) && field.every((i) => isRecord(i) && isText(i.id) && isText(i.title) && ["subtitle", "icon", "trailing"].every((k) => i[k] === undefined || isText(i[k])));
    default:
      return true;
  }
}
function lintView(view, where, out) {
  const err = (text) => out.push({ level: "error", text: `${where}: ${text}` });
  const warn = (text) => out.push({ level: "warn", text: `${where}: ${text}` });
  if (!fits(view))
    err(`deeper than ${MAX_DEPTH} levels or more than ${MAX_NODES} objects`);
  const ids = new Set;
  const walk = (node, path) => {
    if (!isRecord(node) || !isText(node.type))
      return err(`${path} is not a node (an object with a text "type")`);
    const schema = SCHEMA[node.type];
    if (!schema)
      return err(`${path}: unknown node type "${node.type}" (draws nothing)`);
    const fields = { id: "string", tooltip: "string", ...schema.fields };
    for (const [key, value] of Object.entries(node)) {
      if (key === "type")
        continue;
      if (!(key in fields))
        warn(`${path}: "${key}" is not a field of ${node.type} (ignored)`);
      else if (value !== null && fields[key] !== "nodes" && !kindOk(fields[key], value))
        err(`${path}: field "${key}" has the wrong type or value (drops the node)`);
    }
    for (const key of schema.required ?? [])
      if (node[key] === undefined || node[key] === null)
        err(`${path}: ${node.type} needs "${key}" (drops the node)`);
    if (node.type === "image") {
      if (!node.base64 && !node.path)
        err(`${path}: image needs base64 or path`);
      if (isText(node.base64) && node.base64.length > MAX_IMAGE_BASE64)
        err(`${path}: image over 512 KiB`);
    }
    if (isText(node.id)) {
      if (ids.has(node.id))
        warn(`${path}: id "${node.id}" is used twice`);
      ids.add(node.id);
    } else if (CONTROLS.includes(node.type))
      warn(`${path}: a ${node.type} without an id sends no events`);
    if (fields.children === "nodes" && node.children !== undefined) {
      if (!Array.isArray(node.children))
        err(`${path}: children must be a list`);
      else
        node.children.forEach((child, i) => walk(child, `${path}.children[${i}]`));
    }
  };
  walk(view, "view");
}

class Lint {
  manifest;
  findings = [];
  sent = new Set;
  stored = new Map;
  secrets = new Map;
  pressable = null;
  count = 0;
  results = new Map;
  times = [];
  fetches = [];
  rated = false;
  constructor(manifest) {
    this.manifest = manifest;
  }
  add(level, text) {
    this.findings.push({ level, text });
  }
  line(text, now) {
    const err = (m) => this.add("error", m);
    if (Buffer.byteLength(text) > MAX_LINE)
      return void err("a line is longer than 1 MiB (the host skips it)") ?? null;
    this.times = this.times.filter((t) => now - t < 1000).concat(now);
    if (this.times.length > MAX_RATE && !this.rated) {
      this.rated = true;
      err(`more than ${MAX_RATE} messages in one second (the host drops the excess)`);
    }
    if (!text.trim())
      return null;
    let message;
    try {
      message = JSON.parse(text);
    } catch (e) {
      return void err(`not JSON: ${text.slice(0, 80)}`) ?? null;
    }
    if (!isRecord(message) || !isText(message.type))
      return void err('a line must be a JSON object with a text "type"') ?? null;
    const type = message.type;
    if (!(type in FIELDS))
      return void this.add("warn", `unknown message type "${type}" (the host ignores it)`) ?? null;
    this.sent.add(type);
    this.count++;
    for (const key of Object.keys(message))
      if (key !== "type" && !FIELDS[type].includes(key))
        err(`${type}: unknown field "${key}" (the host rejects the line)`);
    if (type === "tile" || type === "page")
      lintView(message.view, type, this.findings);
    if (type === "page" && message.title !== undefined && !isText(message.title))
      err("page: title must be text");
    if (type === "active" && typeof message.on !== "boolean")
      err("active: on must be true or false");
    if (type === "log" && (!isText(message.text) || [...message.text].length > 2000))
      err("log: text of at most 2000 characters");
    if (type === "badge")
      this.badge(message.badge);
    const contributes = this.manifest.contributes ?? {};
    if (type === "pin") {
      if (!(contributes.pin ?? []).some((p) => p.id === message.id))
        err(`pin: ${JSON.stringify(message.id)} is not a [[contributes.pin]] id (the host ignores it)`);
      if (message.value !== null && (!isText(message.value) || [...message.value].length > 16))
        err("pin: value is null or text of at most 16 characters");
    }
    if (type === "settings") {
      if (!contributes.settings)
        err("settings: declare [contributes.settings] (the host ignores it)");
      lintView(message.view, "settings", this.findings);
    }
    if (type === "results") {
      if (!(contributes.search ?? []).length)
        err("results: declare [[contributes.search]] (the host ignores it)");
      const items = message.items;
      const item = (i) => isRecord(i) && isText(i.id) && isText(i.title) && (i.subtitle === undefined || isText(i.subtitle)) && Object.keys(i).every((k) => ["id", "title", "subtitle"].includes(k));
      if (!isText(message.id) || !Array.isArray(items) || items.length > 20 || !items.every(item))
        err("results: an id and at most 20 items of {id, title, subtitle?}");
      else
        this.results.set(message.id, items);
    }
    return type === "request" ? this.request(message, now) : null;
  }
  badge(badge) {
    if (badge === null)
      return;
    const b = isRecord(badge) ? badge : {};
    const kinds = ["text", "ring", "icon"].filter((k) => b[k] !== undefined).length;
    const short = (v) => v === undefined || isText(v) && [...v].length <= 16;
    if (!isRecord(badge) || kinds !== 1 || b.ring !== undefined && (typeof b.ring !== "number" || b.ring < 0 || b.ring > 1) || b.label !== undefined && b.ring === undefined || !short(b.text) || !short(b.label) || !short(b.icon) || Object.keys(b).some((k) => !["text", "ring", "label", "icon"].includes(k))) {
      this.add("error", "badge: null, or one of text, ring (0..1, with optional label) or icon, each at most 16 characters");
    }
  }
  request(message, now) {
    const err = (m) => this.add("error", `request ${JSON.stringify(message.call)}: ${m}`);
    const { id, call } = message;
    if (!isText(id) || !id.length || id.length > 128 || !isText(call)) {
      this.add("error", "request: id must be 1-128 characters and call must be text");
      return null;
    }
    const args = isRecord(message.args) ? message.args : {};
    const perms = this.manifest.permissions ?? {};
    const refuse = (error) => ({ type: "response", id, ok: false, error });
    const denied = (what) => (err(`not permitted: add ${what} to [permissions] (the host answers "denied")`), refuse("denied"));
    const ok = (result = null) => ({ type: "response", id, ok: true, result });
    const poll = this.manifest.mode === "poll";
    switch (call) {
      case "notify":
        if (!perms.notify)
          return denied("notify = true");
        if (!isText(args.title) || [...args.title].length > 120 || args.body !== undefined && (!isText(args.body) || [...args.body].length > 500))
          err("title is text up to 120, body text up to 500 characters");
        if (args.id !== undefined && (!isText(args.id) || [...args.id].length > 64))
          err("id is text of at most 64 characters");
        if (args.actions !== undefined) {
          const size = (v, max) => isText(v) && v.length > 0 && [...v].length <= max;
          const good = Array.isArray(args.actions) && args.actions.length <= 2 && args.actions.every((a) => isRecord(a) && Object.keys(a).length === 2 && size(a.id, 64) && size(a.label, 30));
          if (!good)
            err("actions are at most 2 of {id, label}, a label at most 30 characters");
          else if (args.actions.length)
            this.pressable = { id: isText(args.id) ? args.id : "", action: args.actions[0].id };
        }
        return ok();
      case "clipboard.write":
        if (!perms.clipboard_write)
          return denied("clipboard_write = true");
        if ((isText(args.text) ? 1 : 0) + (isText(args.png_base64) ? 1 : 0) !== 1)
          err("exactly one of text or png_base64");
        return ok();
      case "open": {
        const url = isText(args.url) ? httpsUrl(args.url) : null;
        if (!url)
          err("url must be an https:// address");
        else if (!(perms.open ?? []).some((p) => {
          const pre = httpsUrl(p);
          return pre && pre.origin === url.origin && (url.pathname === pre.pathname || url.pathname.startsWith(pre.pathname.endsWith("/") ? pre.pathname : pre.pathname + "/"));
        }))
          return denied(`a prefix of ${args.url} to open`);
        return ok();
      }
      case "http.fetch": {
        const url = isText(args.url) ? httpsUrl(args.url) : null;
        if (!url)
          err("url must be an https:// address");
        else if (!(perms.net ?? []).includes(url.hostname))
          return denied(`net = ["${url.hostname}"]`);
        if (poll)
          err("a poll extension gets no responses, so the host refuses http.fetch there");
        this.fetches = this.fetches.filter((t) => now - t < 60000).concat(now);
        if (this.fetches.length > 10)
          err("more than 10 fetches in a minute (the host refuses the excess)");
        return refuse("offline");
      }
      case "storage.get":
      case "storage.set":
      case "secret.get":
      case "secret.set": {
        const secret = call.startsWith("secret");
        const store = secret ? this.secrets : this.stored;
        const { value = null } = args;
        if (!isText(args.key) || !args.key || [...args.key].length > 256)
          err("key must be 1-256 characters");
        if (call.endsWith(".get")) {
          if (poll)
            err(`a poll extension gets no responses, so the host refuses ${call} there`);
          return ok(store.get(String(args.key)) ?? null);
        }
        if (secret && value !== null && (!isText(value) || value.length > 1280))
          err("value is text of at most 1280 characters, or null");
        if (!secret && isText(value) && /token|password|secret/i.test(String(args.key)))
          this.add("warn", `storage.set ${JSON.stringify(args.key)}: storage is a plain file; secret.set keeps a token or password in the system's credential store`);
        if (value === null)
          store.delete(String(args.key));
        else
          store.set(String(args.key), value);
        return ok();
      }
      default:
        if (apiCalls().has(call))
          return (perms.api ?? []).includes(call) ? ok() : denied(`api = ["${call}"]`);
        err("unknown call");
        return refuse(`unknown call ${JSON.stringify(call)}`);
    }
  }
}
function resolveProgram(program, dir, windows = process.platform === "win32") {
  if (windows && /\.(bat|cmd)$/i.test(program))
    throw new Error(`${program} would run through cmd.exe; name a program`);
  if (isAbsolute(program))
    return program;
  const parts = program.split(windows ? /[\\/]/ : "/");
  if (parts.some((part) => part === ".." || part === ""))
    throw new Error(`${program} leaves the extension's folder`);
  const found = (folder) => (windows ? [".exe", ".com", ""] : [""]).map((suffix) => join(folder, program + suffix)).find((path) => existsSync(path) && statSync(path).isFile());
  const path = found(dir) ?? (parts.length === 1 ? (process.env.PATH ?? "").split(delimiter).filter(Boolean).map(found).find(Boolean) : undefined);
  if (!path)
    throw new Error(`${program} was found neither in the extension's folder nor on PATH`);
  return path;
}
var PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
async function main() {
  const args = process.argv.slice(2);
  const secondsAt = args.indexOf("--seconds");
  const seconds = secondsAt >= 0 ? Number(args.splice(secondsAt, 2)[1]) : 4;
  const dir = resolve(args[0] ?? "");
  if (!args[0] || !existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(`usage: bun ${relative(process.cwd(), process.argv[1])} <extension folder> [--seconds N]`);
    process.exit(2);
  }
  const file = join(dir, "extension.toml");
  if (!existsSync(file))
    return finish([{ level: "error", text: "extension.toml is missing" }]);
  if (statSync(file).size > 64 * 1024)
    return finish([{ level: "error", text: "extension.toml is larger than 64 KiB" }]);
  const { manifest, errors } = checkManifest(readFileSync(file, "utf8"));
  if (!manifest)
    return finish(errors.map((text) => ({ level: "error", text })));
  const lint = new Lint(manifest);
  const data = mkdtempSync(join(tmpdir(), "haversack-ext-check-"));
  const poll = manifest.mode === "poll";
  const env = {
    ...process.env,
    HAVERSACK_EXT_ID: manifest.id,
    HAVERSACK_EXT_DIR: dir,
    HAVERSACK_DATA_DIR: data,
    HAVERSACK_PROTOCOL: "1",
    HAVERSACK_VERSION: "checker",
    HAVERSACK_THEME: "dark",
    HAVERSACK_LANG: "en",
    HAVERSACK_MODE: poll ? "poll" : "live"
  };
  delete env.HAVERSACK_EVENT;
  let program;
  try {
    program = resolveProgram(manifest.run[0], dir);
  } catch (e) {
    return finish([{ level: "error", text: e.message }]);
  }
  const child = spawn(program, manifest.run.slice(1), { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const stderr = [];
  const write = (m) => child.stdin.write(JSON.stringify(m) + `
`);
  child.stdin.on("error", () => {});
  child.stderr.on("data", (d) => stderr.push(...String(d).split(`
`).filter(Boolean)));
  let buffer = "";
  let exit = null;
  let exited = false;
  child.on("error", (e) => {
    lint.findings.push({ level: "error", text: `could not start ${manifest.run[0]}: ${e.message}` });
    exit = "spawn";
    exited = true;
  });
  child.on("exit", (code) => {
    exit = code;
    exited = true;
  });
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf(`
`)) >= 0) {
      const reply = lint.line(buffer.slice(0, at).replace(/\r$/, ""), Date.now());
      buffer = buffer.slice(at + 1);
      if (reply && !poll)
        write(reply);
    }
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (done, ms) => {
    for (const limit = Date.now() + ms;!done() && !exited && Date.now() < limit; )
      await sleep(20);
    return done();
  };
  const reacts = async (message, what) => {
    const before = lint.count;
    write(message);
    if (!await until(() => lint.count > before, 2000))
      lint.findings.push({ level: "warn", text: `${what}: nothing followed within 2 s; does it handle "${message.type}"?` });
  };
  if (poll) {
    const limit = Date.now() + 30000;
    while (!exited && Date.now() < limit)
      await sleep(50);
    if (!exited)
      lint.findings.push({ level: "error", text: "a poll run takes longer than 30 s (the host kills it)" });
    else if (exit !== 0 && exit !== "spawn")
      lint.findings.push({ level: "error", text: `the poll run exited with code ${exit}` });
  } else {
    write({ type: "hello", protocol: 1, version: "checker", theme: "dark", lang: "en", data_dir: data });
    await sleep(Math.min(1000, seconds * 1000 / 4));
    for (const type of ["tile_click", "page_open", "page_close"])
      write({ type });
    await sleep(seconds * 1000);
    const contributes = manifest.contributes ?? {};
    for (const { id: source } of contributes.search ?? []) {
      const id = `check-${source}`;
      write({ type: "search", id, source, query: "a" });
      if (!await until(() => lint.results.has(id), 2000))
        lint.findings.push({ level: "warn", text: `search ${source}: no "results" with its id within 2 s` });
      const first = lint.results.get(id)?.[0];
      if (first)
        await reacts({ type: "pick", source, id: first.id }, `picking a result of search ${source}`);
      else
        console.log(`search ${source}: no result for "a", so no pick was tried`);
    }
    for (const { id: action, kinds } of contributes.clipboard_action ?? []) {
      await reacts({ type: "clipboard", action, ...kinds?.includes("text") ? { text: "Sample text" } : { png_base64: PIXEL } }, `clipboard action ${action}`);
    }
    for (const name of manifest.permissions?.events ?? []) {
      await reacts({ type: "app_event", name, ...name === "timer.finished" ? { data: { kind: "countdown", label: "Tea" } } : {} }, `event ${name}`);
    }
    if (lint.pressable)
      await reacts({ type: "notify_action", ...lint.pressable }, `button ${lint.pressable.action} of a notification`);
    if (contributes.settings && !lint.sent.has("settings"))
      lint.findings.push({ level: "warn", text: 'the manifest has [contributes.settings] but no "settings" message was sent' });
    if (exited)
      lint.findings.push({ level: "error", text: `a live extension exited early (code ${exit}); the host restarts it twice, then stops it` });
    write({ type: "shutdown" });
    const limit = Date.now() + 1000;
    while (!exited && Date.now() < limit)
      await sleep(25);
    if (!exited)
      lint.findings.push({ level: "warn", text: "it did not exit within 1 s of shutdown (the host kills it)" });
  }
  child.kill();
  if (buffer.trim())
    lint.line(buffer, Date.now());
  if (manifest.tile && !lint.sent.has("tile"))
    lint.findings.push({ level: "warn", text: 'the manifest has a tile but no "tile" message was sent' });
  if (!lint.sent.size)
    lint.findings.push({ level: "warn", text: "it sent no messages" });
  if (stderr.length)
    console.log(`stderr (${stderr.length} lines), last: ${stderr.slice(-3).join(" | ").slice(0, 300)}`);
  rmSync(data, { recursive: true, force: true });
  finish(lint.findings, [...lint.sent].sort().join(", "));
}
function finish(findings, sent = "") {
  for (const f of findings)
    console.log(`${f.level}: ${f.text}`);
  const errors = findings.filter((f) => f.level === "error").length;
  console.log(`${errors} error(s), ${findings.length - errors} warning(s)${sent ? `; message types sent: ${sent}` : ""}`);
  process.exit(errors ? 1 : 0);
}
if (import.meta.main)
  await main();
export {
  EVENTS,
  Lint,
  apiCalls,
  checkManifest,
  lintView,
  resolveProgram
};
