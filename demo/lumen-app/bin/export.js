import { mkdir, writeFile } from "node:fs/promises";
import { Database } from "../src/db.js";
import { exportWorkspace } from "../src/export.js";

const id = process.argv[2];
const db = new Database();
const workspace = id && (await db.workspace(id));
if (!workspace) {
  console.error("Usage: npm run export -- <studio-nine|brightpath>");
  process.exit(1);
}

console.log(`Exporting ${workspace.name}...`);
const start = Date.now();
try {
  const { csv, rows } = await exportWorkspace(db, id);
  await mkdir("exports", { recursive: true });
  await writeFile(`exports/${id}.csv`, csv);
  console.log(`Wrote ${rows} rows to exports/${id}.csv in ${((Date.now() - start) / 1000).toFixed(1)}s`);
} catch (err) {
  console.error(`${err.name}: ${err.message}`);
  process.exit(1);
}
