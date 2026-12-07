import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Module from "node:module";
import test from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const routePath = resolve(root, "app/api/admin/items/[id]/route.ts");
const confirmationPath = resolve(root, "app/admin/items/deletion.ts");
const itemId = "00000000-0000-4000-8000-000000000022";

function loadTypeScript(filePath, mocks = {}) {
  const source = readFileSync(filePath, "utf8");
  const compiled = ts.transpile(source, {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  });
  const loaded = new Module(filePath);
  loaded.filename = filePath;
  loaded.paths = Module._nodeModulePaths(dirname(filePath));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (specifier) =>
    Object.hasOwn(mocks, specifier) ? mocks[specifier] : originalRequire(specifier);
  loaded._compile(compiled, filePath);
  return loaded.exports;
}

function createApi({
  item,
  authorized = true,
  deletionEnabled = true,
  dependencyError = null,
  returnedId = item?.id,
} = {}) {
  const revalidatedPaths = [];
  let deleted = false;
  let tableAccesses = 0;
  const client = {
    from(table) {
      assert.equal(table, "items");
      tableAccesses += 1;
      const filters = {};
      let operation = "select";
      const query = {
        select() {
          return query;
        },
        delete() {
          operation = "delete";
          return query;
        },
        eq(column, value) {
          filters[column] = value;
          return query;
        },
        in(column, values) {
          filters[column] = values;
          return query;
        },
        async maybeSingle() {
          if (operation === "select") {
            return {
              data: item?.id === filters.id ? item : null,
              error: null,
            };
          }
          if (dependencyError) return { data: null, error: dependencyError };
          if (
            !item ||
            item.id !== filters.id ||
            !filters.status.includes(item.status)
          ) {
            return { data: null, error: null };
          }
          deleted = true;
          return { data: returnedId ? { id: returnedId } : null, error: null };
        },
      };
      return query;
    },
  };
  const shared = {
    authorizeApprovedAdmin: async () =>
      authorized
        ? { ok: true, client }
        : {
            ok: false,
            response: Response.json({ message: "Not an approved admin." }, { status: 403 }),
          },
    isAdminItemDeletionEnabled: () => deletionEnabled,
    jsonResponse: (body, status) =>
      Response.json(body, { status, headers: { "Cache-Control": "no-store" } }),
    parseItemInput: () => ({ ok: false, message: "unused" }),
  };
  const { DELETE } = loadTypeScript(routePath, {
    "../shared": shared,
    "@/item-photos": { isItemPhotoPathForId: () => true },
    "next/cache": {
      revalidatePath: (path, type) => revalidatedPaths.push([path, type]),
    },
  });

  return {
    run: () =>
      DELETE(new Request("http://localhost/api/admin/items/item-id", {
        method: "DELETE",
      }), { params: Promise.resolve({ id: itemId }) }),
    wasDeleted: () => deleted,
    getTableAccesses: () => tableAccesses,
    revalidatedPaths,
  };
}

test("API deletes an eligible published item and refreshes both routes", async () => {
  const api = createApi({
    item: { id: itemId, status: "published" },
  });

  const response = await api.run();

  assert.equal(response.status, 200);
  assert.equal((await response.json()).id, itemId);
  assert.equal(api.wasDeleted(), true);
  assert.deepEqual(api.revalidatedPaths, [
    ["/", "page"],
    ["/admin/items", "page"],
  ]);
});

test("API still deletes an eligible draft", async () => {
  const api = createApi({
    item: { id: itemId, status: "draft" },
  });

  const response = await api.run();

  assert.equal(response.status, 200);
  assert.equal(api.wasDeleted(), true);
});

test("draft deletion confirmation names the item", () => {
  const { confirmItemDeletion, getItemDeletionConfirmation } =
    loadTypeScript(confirmationPath);
  const item = { title: "Test Draft Item", status: "draft" };
  const prompt = "Are you sure you want to delete Test Draft Item?";
  let confirmedPrompt = "";

  assert.equal(getItemDeletionConfirmation(item), prompt);
  assert.equal(
    confirmItemDeletion(item, (message) => {
      confirmedPrompt = message;
      return true;
    }),
    true,
  );
  assert.equal(confirmedPrompt, prompt);
});

test("Delete controls render only when deletion is enabled for a supported status", () => {
  const componentSource = readFileSync(
    resolve(root, "app/admin/items/page.tsx"),
    "utf8",
  );

  assert.doesNotMatch(componentSource, /Deletion unavailable/);
  assert.match(
    componentSource,
    /deletionEnabled\s*&&\s*\(item\.status === "draft" \|\| item\.status === "published"\)/,
  );
});

test("API rejects statuses other than draft and published", async () => {
  const api = createApi({
    item: { id: itemId, status: "paused" },
  });

  const response = await api.run();

  assert.equal(response.status, 409);
  assert.equal(api.wasDeleted(), false);
});

test("API preserves a published item with related history", async () => {
  const api = createApi({
    item: { id: itemId, status: "published" },
    dependencyError: { code: "23503" },
  });

  const response = await api.run();

  assert.equal(response.status, 409);
  assert.equal(
    (await response.json()).message,
    "Cannot delete an item with bidding or result history",
  );
  assert.equal(api.wasDeleted(), false);
  assert.deepEqual(api.revalidatedPaths, []);
});

test("API denies non-admins before accessing item data", async () => {
  const api = createApi({
    item: { id: itemId, status: "published" },
    authorized: false,
  });

  const response = await api.run();

  assert.equal(response.status, 403);
  assert.equal(api.getTableAccesses(), 0);
});

test("API keeps the existing deletion feature gate", async () => {
  const api = createApi({
    item: { id: itemId, status: "published" },
    deletionEnabled: false,
  });

  const response = await api.run();

  assert.equal(response.status, 503);
  assert.equal(api.getTableAccesses(), 0);
});

test("API does not report success unless the matching row was returned", async () => {
  const api = createApi({
    item: { id: itemId, status: "published" },
    returnedId: "00000000-0000-4000-8000-000000000023",
  });

  const response = await api.run();

  assert.equal(response.status, 409);
  assert.equal(api.wasDeleted(), true);
  assert.deepEqual(api.revalidatedPaths, []);
});

test("canceling published-item confirmation sends no deletion request", () => {
  const { confirmItemDeletion, getItemDeletionConfirmation } =
    loadTypeScript(confirmationPath);
  const componentSource = readFileSync(
    resolve(root, "app/admin/items/page.tsx"),
    "utf8",
  );
  const item = { title: "Silent Auction Painting", status: "published" };
  let requests = 0;
  let prompt = "";
  const confirmed = confirmItemDeletion(item, (message) => {
    prompt = message;
    return false;
  });

  if (confirmed) requests += 1;

  assert.equal(confirmed, false);
  assert.equal(requests, 0);
  assert.equal(
    prompt,
    "Are you sure you want to delete Silent Auction Painting? This published item will disappear from the public catalog.",
  );
  assert.equal(getItemDeletionConfirmation(item), prompt);
  const confirmationGuard = componentSource.indexOf(
    "if (!confirmItemDeletion(item",
  );
  const sessionRequest = componentSource.indexOf(
    "await supabase.auth.getSession()",
    confirmationGuard,
  );
  const deletionRequest = componentSource.indexOf(
    'method: "DELETE"',
    sessionRequest,
  );
  assert.ok(confirmationGuard >= 0);
  assert.ok(sessionRequest > confirmationGuard);
  assert.ok(deletionRequest > sessionRequest);
});
