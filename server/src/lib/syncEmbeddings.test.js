import assert from "node:assert/strict";
import { test } from "node:test";
import { syncBoardEmbeddings } from "./syncEmbeddings.js";
import { extractNodeSearchText } from "./embeddings.js";

// An in-memory stand-in for the NodeEmbedding model, covering only the calls the sync makes.
function fakeModel(initial = []) {
  const docs = new Map(initial.map((d) => [d.nodeId, { ...d }]));
  return {
    docs,
    find: () => ({ lean: async () => [...docs.values()].map(({ nodeId, text }) => ({ nodeId, text })) }),
    updateOne: async (filter, { $set }) => {
      docs.set(filter.nodeId, { ...$set });
      return { acknowledged: true };
    },
    deleteMany: async ({ nodeId }) => {
      let deletedCount = 0;
      for (const id of nodeId.$in) if (docs.delete(id)) deletedCount += 1;
      return { deletedCount };
    },
  };
}

const embed = async (text) => [text.length, 1];
const BOARD = "board-1";

test("creates embeddings for nodes that have none", async () => {
  const Model = fakeModel();
  const nodes = [
    { id: "a", title: "Docker basics" },
    { id: "b", text: "Kubernetes" },
  ];
  const counts = await syncBoardEmbeddings(BOARD, nodes, { embed, Model });
  assert.deepEqual(counts, { created: 2, updated: 0, unchanged: 0, removed: 0, failed: 0 });
  assert.equal(Model.docs.get("a").text, "Docker basics");
  assert.deepEqual(Model.docs.get("a").embedding, ["Docker basics".length, 1]);
});

test("skips unchanged nodes and re-embeds changed ones", async () => {
  const same = { id: "a", title: "Same" };
  const Model = fakeModel([
    { nodeId: "a", text: extractNodeSearchText(same), embedding: [1] },
    { nodeId: "b", text: "old text", embedding: [1] },
  ]);
  let calls = 0;
  const counting = async (text) => {
    calls += 1;
    return embed(text);
  };
  const counts = await syncBoardEmbeddings(BOARD, [same, { id: "b", text: "new text" }], { embed: counting, Model });
  assert.deepEqual(counts, { created: 0, updated: 1, unchanged: 1, removed: 0, failed: 0 });
  assert.equal(calls, 1);
  assert.equal(Model.docs.get("b").text, "new text");
});

test("removes embeddings of deleted nodes and nodes whose text became empty", async () => {
  const Model = fakeModel([
    { nodeId: "gone", text: "deleted node", embedding: [1] },
    { nodeId: "empty", text: "had text", embedding: [1] },
  ]);
  const counts = await syncBoardEmbeddings(BOARD, [{ id: "empty", title: "  " }], { embed, Model });
  assert.equal(counts.removed, 2);
  assert.equal(Model.docs.size, 0);
});

test("one failing node is counted and does not stop the rest", async () => {
  const Model = fakeModel();
  const flaky = async (text) => {
    if (text === "boom") throw new Error("model failed");
    return embed(text);
  };
  const counts = await syncBoardEmbeddings(BOARD, [{ id: "x", text: "boom" }, { id: "y", text: "fine" }], {
    embed: flaky,
    Model,
  });
  assert.equal(counts.failed, 1);
  assert.equal(counts.created, 1);
  assert.ok(Model.docs.has("y"));
  assert.ok(!Model.docs.has("x"));
});

test("dry run counts changes without embedding or writing", async () => {
  const Model = fakeModel([{ nodeId: "gone", text: "x", embedding: [1] }]);
  const never = async () => assert.fail("embed must not be called in a dry run");
  const counts = await syncBoardEmbeddings(BOARD, [{ id: "a", text: "new" }], { embed: never, Model, dryRun: true });
  assert.deepEqual(counts, { created: 1, updated: 0, unchanged: 0, removed: 1, failed: 0 });
  assert.ok(Model.docs.has("gone"));
});
