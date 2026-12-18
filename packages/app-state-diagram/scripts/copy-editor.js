// Copies the ALPS editor (docs/) that `asd --edit` serves into dist/editor.
const fs = require('fs');
const path = require('path');

const docs = path.resolve(__dirname, '../../../docs');
const editor = path.resolve(__dirname, '../dist/editor');

fs.rmSync(editor, { recursive: true, force: true });
for (const file of ['index.html', 'js', 'schemas/alps.json']) {
  fs.cpSync(path.join(docs, file), path.join(editor, file), { recursive: true });
}
