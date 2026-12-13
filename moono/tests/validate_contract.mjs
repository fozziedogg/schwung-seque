// Run Schwung's own param-pages validator on build/contract.json (written by host_sim).
//   node tests/validate_contract.mjs [path to a schwung checkout]
import fs from 'node:fs';
import path from 'node:path';

const schwung = process.argv[2] || path.resolve('../ref/schwung');
const validator = path.join(schwung, 'src/shared/param_pages/validate_contract.mjs');
if (!fs.existsSync(validator)) {   // no Schwung checkout (e.g. GitHub's CI): skip, don't fail
  console.log(`skipped: no Schwung checkout at ${schwung}`);
  process.exit(0);
}
const { validateContract } = await import(validator);
const contract = JSON.parse(fs.readFileSync('build/contract.json', 'utf8'));
const module = JSON.parse(fs.readFileSync('module.json', 'utf8'));
const { findings } = validateContract({
  id: module.id, hierarchy: contract.ui_pages, chainParams: contract.chain_params, capabilities: module.capabilities,
});
for (const f of findings) console.log(`${f.level.padEnd(5)} ${f.rule}: ${f.message}`);
const errors = findings.filter((f) => f.level === 'error').length;
console.log(`${findings.length} findings, ${errors} errors`);
process.exit(errors ? 1 : 0);
