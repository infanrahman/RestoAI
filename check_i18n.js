import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const enPath = path.join(root, 'src', 'locales', 'en.json');
const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));

function getNestedValue(obj, pathParts) {
  let current = obj;
  for (const part of pathParts) {
    if (current === undefined || current === null) return undefined;
    current = current[part];
  }
  return current;
}

function scanDir(dir) {
  let results = [];
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      results = results.concat(scanDir(fullPath));
    } else if (fullPath.endsWith('.ts') || fullPath.endsWith('.tsx')) {
      const content = fs.readFileSync(fullPath, 'utf8');
      const regex = /\bt\(\s*['"]([^'"]+)['"]\s*\)/g;
      let match;
      while ((match = regex.exec(content)) !== null) {
        const key = match[1];
        const parts = key.split('.');
        if (getNestedValue(en, parts) === undefined) {
          results.push({ file: fullPath, key });
        }
      }
    }
  }
  return results;
}

const missing = scanDir(path.join(root, 'src'));
const uniqueMissing = {};
missing.forEach(m => {
  if (!uniqueMissing[m.key]) uniqueMissing[m.key] = new Set();
  uniqueMissing[m.key].add(m.file);
});

for (const key in uniqueMissing) {
  console.log(`${key} (in ${Array.from(uniqueMissing[key]).length} files)`);
}
console.log(`\nTotal missing keys: ${Object.keys(uniqueMissing).length}`);
