// Call one route locally the way the node does: node test/call.mjs <route> "<question>" [name=value ...]
// No keys needed: every route computes its answer in code from public sources.
import { ROUTES } from "../lib/routes.mjs";

const [route, question, ...rest] = process.argv.slice(2);
if (!ROUTES[route]) {
  console.error(`routes: ${Object.keys(ROUTES).join(", ")}`);
  process.exit(2);
}
const params = { question };
for (const kv of rest) {
  const i = kv.indexOf("=");
  if (i > 0) params[kv.slice(0, i)] = kv.slice(i + 1);
}
const t = Date.now();
const mod = await ROUTES[route].load();
const out = await mod.handle(params);
console.log(JSON.stringify(out, null, 1));
console.error(`${((Date.now() - t) / 1000).toFixed(1)} s`);
