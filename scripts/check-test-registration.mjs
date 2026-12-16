import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function discover(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) return discover(path);
      return entry.isFile() && entry.name.endsWith(".test.ts")
        ? [relative(root, path).split(sep).join("/")]
        : [];
    })
    .sort();
}

function readPackage(path) {
  return JSON.parse(readFileSync(resolve(root, path), "utf8"));
}

function registrations(command, prefix, directory) {
  assert.ok(command.startsWith(prefix), `Unsupported test command: ${command}`);

  const files = command.slice(prefix.length).trim().split(/\s+/);

  assert.ok(
    files.every((file) => file.endsWith(".test.ts")),
    "Expected explicit TypeScript test paths",
  );

  return files.map((file) =>
    relative(root, resolve(root, directory, file))
      .split(sep)
      .join("/"),
  );
}

function verify(name, expected, registered) {
  const expectedSet = new Set(expected);
  const actualSet = new Set(registered);

  const missing = expected.filter((file) => !actualSet.has(file));
  const unexpected = [...actualSet].filter((file) => !expectedSet.has(file));
  const duplicate = [...actualSet].filter(
    (file) => registered.filter((item) => item === file).length > 1,
  );

  if (missing.length || unexpected.length || duplicate.length) {
    throw new Error(
      `${name}: missing: ${JSON.stringify(missing)}; ` +
        `unexpected: ${JSON.stringify(unexpected)}; ` +
        `duplicate: ${JSON.stringify(duplicate)}`,
    );
  }
}

const workspace = readPackage("package.json");
const api = readPackage("apps/api-server/package.json");

const apiTests = discover(resolve(root, "apps/api-server/src"));
const dbTests = discover(resolve(root, "packages/db/src"));

const postgres = apiTests.filter((file) => file.endsWith(".postgres.test.ts"));

const unit = apiTests.filter((file) => !file.endsWith(".postgres.test.ts"));

const dbPrefix = "pnpm --dir apps/api-server exec tsx --test ";
const commands = workspace.scripts.test.split(" && ");

assert.equal(commands.length, 3);
assert.equal(commands[0], "pnpm run check:test-registration");
assert.equal(commands[1], "pnpm --filter @ump/api-server run test");
assert.equal(
  workspace.scripts["check:test-registration"],
  "node scripts/check-test-registration.mjs",
);

const suites = [
  {
    name: "API unit",
    expected: unit,
    registered: registrations(
      api.scripts.test,
      "tsx --test ",
      "apps/api-server",
    ),
  },
  {
    name: "PostgreSQL integration",
    expected: postgres,
    registered: registrations(
      api.scripts["test:postgres"],
      "tsx --test ",
      "apps/api-server",
    ),
  },
  {
    name: "Database package",
    expected: dbTests,
    registered: registrations(commands[2], dbPrefix, "apps/api-server"),
  },
];

for (const { name, expected, registered } of suites) {
  verify(name, expected, registered);
  console.log(`${name}: ${registered.length} test files registered`);
}

if (process.argv.includes("--self-test")) {
  for (const { name, expected, registered } of suites) {
    assert.ok(registered.length > 0);

    assert.throws(() => verify(name, expected, registered.slice(1)));

    assert.throws(() => verify(name, expected, [...registered, registered[0]]));

    assert.throws(() =>
      verify(name, expected, [...registered, "unexpected.test.ts"]),
    );
  }

  console.log("Guard negative checks: 9/9 passed");
}

console.log("Test registration guard: PASS");
