import NodeEmbedding from "../models/NodeEmbedding.js";
import { extractNodeSearchText, generateEmbedding } from "./embeddings.js";

/**
 * Creates or updates the vector embedding for a single node.
 * Silently catches and logs errors so node operations do not fail if embedding generation fails.
 * @param {string|mongoose.Types.ObjectId} boardId
 * @param {object} node
 */
export async function syncNodeEmbedding(boardId, node) {
  if (!boardId || !node || !node.id) return;
  try {
    const text = extractNodeSearchText(node);
    if (!text) {
      await NodeEmbedding.deleteOne({ boardId, nodeId: node.id });
      return;
    }
    const embedding = await generateEmbedding(text);
    await NodeEmbedding.findOneAndUpdate(
      { boardId, nodeId: node.id },
      { boardId, nodeId: node.id, text, embedding },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    console.error(`Failed to sync embedding for node ${node?.id}:`, err?.message || err);
  }
}

/**
 * Removes the embedding record for a deleted node.
 * @param {string|mongoose.Types.ObjectId} boardId
 * @param {string} nodeId
 */
export async function removeNodeEmbedding(boardId, nodeId) {
  if (!boardId || !nodeId) return;
  try {
    await NodeEmbedding.deleteOne({ boardId, nodeId });
  } catch (err) {
    console.error(`Failed to delete embedding for node ${nodeId}:`, err?.message || err);
  }
}

/**
 * Removes all embedding records for an entire board.
 * @param {string|mongoose.Types.ObjectId} boardId
 */
export async function removeBoardEmbeddings(boardId) {
  if (!boardId) return;
  try {
    await NodeEmbedding.deleteMany({ boardId });
  } catch (err) {
    console.error(`Failed to delete embeddings for board ${boardId}:`, err?.message || err);
  }
}

/**
 * Brings every embedding of a board in step with its nodes: embeds nodes that are new or whose
 * text changed, skips unchanged ones, and removes embeddings of deleted or now-empty nodes.
 * Nodes are embedded one at a time so a big board does not monopolize the CPU.
 * Errors are logged and counted, never thrown.
 * @param {string|mongoose.Types.ObjectId} boardId
 * @param {Array<object>} nodes
 * @param {object} [options]
 * @param {boolean} [options.dryRun] - only count what would change
 * @param {Function} [options.embed] - text => Promise<number[]>
 * @param {object} [options.Model] - the NodeEmbedding model (replaceable in tests)
 * @returns {Promise<{created:number, updated:number, unchanged:number, removed:number, failed:number}>}
 */
export async function syncBoardEmbeddings(
  boardId,
  nodes,
  { dryRun = false, embed = generateEmbedding, Model = NodeEmbedding } = {}
) {
  const counts = { created: 0, updated: 0, unchanged: 0, removed: 0, failed: 0 };
  if (!boardId || !Array.isArray(nodes)) return counts;

  let existing;
  try {
    existing = await Model.find({ boardId }, { nodeId: 1, text: 1 }).lean();
  } catch (err) {
    console.error(`Failed to read embeddings for board ${boardId}:`, err?.message || err);
    counts.failed = nodes.length;
    return counts;
  }
  const storedText = new Map(existing.map((e) => [e.nodeId, e.text]));

  const keep = new Set();
  for (const node of nodes) {
    if (!node || !node.id) continue;
    const text = extractNodeSearchText(node);
    if (!text) continue; // its embedding, if any, is removed below
    keep.add(node.id);

    const isNew = !storedText.has(node.id);
    if (!isNew && storedText.get(node.id) === text) {
      counts.unchanged += 1;
      continue;
    }
    if (dryRun) {
      counts[isNew ? "created" : "updated"] += 1;
      continue;
    }
    try {
      const embedding = await embed(text);
      if (!Array.isArray(embedding) || embedding.length === 0) throw new Error("empty embedding");
      await Model.updateOne(
        { boardId, nodeId: node.id },
        { $set: { boardId, nodeId: node.id, text, embedding } },
        { upsert: true }
      );
      counts[isNew ? "created" : "updated"] += 1;
    } catch (err) {
      counts.failed += 1;
      console.error(`Failed to sync embedding for node ${node.id}:`, err?.message || err);
    }
  }

  const stale = existing.map((e) => e.nodeId).filter((id) => !keep.has(id));
  if (stale.length) {
    if (dryRun) {
      counts.removed = stale.length;
    } else {
      try {
        const result = await Model.deleteMany({ boardId, nodeId: { $in: stale } });
        counts.removed = result?.deletedCount ?? stale.length;
      } catch (err) {
        console.error(`Failed to remove stale embeddings for board ${boardId}:`, err?.message || err);
      }
    }
  }
  return counts;
}
