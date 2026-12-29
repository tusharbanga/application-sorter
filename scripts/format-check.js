import { readFile } from 'node:fs/promises';

const files = [
  'client/src/main.jsx', 'client/src/matcher.js', 'client/src/styles.css',
  'server/index.js', 'server/sorter.js', 'scripts/dev-lan.js', 'README.md'
];
const problems = [];
for (const file of files) {
  const content = await readFile(file, 'utf8');
  if (!content.endsWith('\n')) problems.push(`${file}: missing final newline`);
  if (/[\t ]+$/m.test(content)) problems.push(`${file}: trailing whitespace`);
  content.split('\n').forEach((line, index) => {
    if (line.length > 500) problems.push(`${file}:${index + 1}: line exceeds 500 characters`);
  });
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Formatting checks passed for ${files.length} files.`);
}
