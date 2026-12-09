import { fileURLToPath } from "node:url";

const MODEL = "Xenova/all-MiniLM-L6-v2";
// Kept outside node_modules so `npm ci` does not throw the downloaded model away.
const MODEL_CACHE_DIR = fileURLToPath(new URL("../../.cache/models/", import.meta.url));

async function loadDefaultModel() {
  const { pipeline, env } = await import("@xenova/transformers");
  env.cacheDir = MODEL_CACHE_DIR;
  return pipeline("feature-extraction", MODEL);
}

let loadModel = loadDefaultModel;
let extractorPromise = null;
let ready = false;

/**
 * Initializes and returns the feature-extraction pipeline singleton.
 * A failed load is forgotten, so the next call tries again.
 */
async function getExtractor() {
  if (!extractorPromise) {
    extractorPromise = loadModel().catch((err) => {
      extractorPromise = null;
      throw err;
    });
  }
  return extractorPromise;
}

/**
 * True once the model has loaded and produced one embedding. Search uses this to avoid waiting
 * for a cold model: until then it answers with keyword matches only.
 * @returns {boolean}
 */
export function isEmbeddingModelReady() {
  return ready;
}

/**
 * Loads the model and runs it once, so the first real search does not pay for either.
 * @returns {Promise<number>} milliseconds it took
 */
export async function warmUpEmbeddings() {
  const started = Date.now();
  const extractor = await getExtractor();
  await extractor("warm up", { pooling: "mean", normalize: true });
  ready = true;
  return Date.now() - started;
}

/**
 * Tests only: replace the model loader and forget any loaded model.
 * @param {Function} [loader] - async () => extractor; omit to restore the real model
 */
export function setModelLoaderForTests(loader) {
  loadModel = loader || loadDefaultModel;
  extractorPromise = null;
  ready = false;
}

/**
 * Clean and normalize text for embedding and search.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  if (typeof text !== "string") return "";
  return text.trim().replace(/\s+/g, " ");
}

/**
 * Extracts searchable text representation from node fields.
 * @param {object} node
 * @returns {string}
 */
export function extractNodeSearchText(node) {
  if (!node || typeof node !== "object") return "";
  const parts = [];
  if (node.title && typeof node.title === "string") parts.push(node.title.trim());
  if (node.section && typeof node.section === "string") parts.push(node.section.trim());
  if (node.text && typeof node.text === "string") parts.push(node.text.trim());
  if (node.notes && typeof node.notes === "string") parts.push(node.notes.trim());
  if (node.url && typeof node.url === "string") parts.push(node.url.trim());
  return normalizeText(parts.join(" "));
}

/**
 * Computes cosine similarity between two numeric vectors.
 * @param {number[]} vecA
 * @param {number[]} vecB
 * @returns {number}
 */
export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecB.length === 0) {
    return 0;
  }
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(vecA.length, vecB.length);
  for (let i = 0; i < len; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Generates a normalized vector embedding for given text string.
 * @param {string} text
 * @param {object} [options]
 * @param {Function} [options.customExtractor]
 * @returns {Promise<number[]>}
 */
export async function generateEmbedding(text, options = {}) {
  const cleaned = normalizeText(text);
  if (!cleaned) return [];

  const extractor = options.customExtractor || (await getExtractor());
  const output = await extractor(cleaned, { pooling: "mean", normalize: true });
  if (!options.customExtractor) ready = true;
  return Array.from(output.data);
}
