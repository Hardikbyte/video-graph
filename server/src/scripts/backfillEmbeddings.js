import "dotenv/config";
import mongoose from "mongoose";
import Board from "../models/Board.js";
import { findOwner } from "./lib/findOwner.js";
import { syncBoardEmbeddings } from "../lib/syncEmbeddings.js";

// Brings the search embeddings of existing boards in step with their nodes. Safe to run again:
// nodes whose text has not changed are skipped.
// Run: npm run backfill:embeddings [-- --email=you@example.com | --all | --board=<id>] [--dry-run]
// Without --all or --board it uses --email, or SEED_EMAIL from .env.

async function boardFilter(argv) {
  const boardArg = argv.find((a) => a.startsWith("--board="));
  if (boardArg) {
    const id = boardArg.slice("--board=".length);
    if (!mongoose.isValidObjectId(id)) throw new Error(`Not a board id: ${id}`);
    return { _id: id };
  }
  if (argv.includes("--all")) return {};
  const owner = await findOwner(argv);
  return { owner: owner._id };
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--dry-run");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const boards = await Board.find(await boardFilter(argv)).select("name nodes").lean();
    console.log(`${boards.length} board(s)${dryRun ? " (dry run, nothing written)" : ""}`);
    if (!dryRun && boards.length) console.log("The first run downloads the embedding model, which takes a moment.");

    const totals = { created: 0, updated: 0, unchanged: 0, removed: 0, failed: 0 };
    for (const board of boards) {
      const counts = await syncBoardEmbeddings(board._id, board.nodes, { dryRun });
      for (const key of Object.keys(totals)) totals[key] += counts[key];
      console.log(`  ${board.name} (${board._id}): ${JSON.stringify(counts)}`);
    }
    console.log(`Total: ${JSON.stringify(totals)}`);
    if (totals.failed) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("Backfill failed:", err.message);
  process.exit(1);
});
