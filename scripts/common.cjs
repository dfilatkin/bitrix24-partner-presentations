'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const reference = path.join(root, 'assets/reference.html');

function section(html, id) {
  const expression = /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi;
  for (const match of html.matchAll(expression)) {
    if (match[1].includes('id="' + id + '"')) return match;
  }
  throw new Error('Missing JSON section: ' + id);
}
const read = (html, id) => JSON.parse(section(html, id)[2]);
function replace(html, id, data) {
  const match = section(html, id);
  const start = match.index + match[1].length;
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return html.slice(0, start) + json + html.slice(start + match[2].length);
}
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

function args(argv, allowed, flags = []) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const option = argv[i];
    const key = option.slice(2);
    if (!option.startsWith('--') || !allowed.includes(key) || Object.hasOwn(result, key)) {
      throw new Error('Invalid option: ' + option);
    }
    const value = flags.includes(key) ? true : argv[++i];
    if (!value || (typeof value === 'string' && value.startsWith('--'))) throw new Error('Missing value: ' + option);
    result[key] = value;
  }
  return result;
}

function outsideSkill(file) {
  let parent = path.resolve(file);
  const tail = [];
  while (!fs.existsSync(parent)) {
    tail.unshift(path.basename(parent));
    parent = path.dirname(parent);
  }
  const absolute = path.join(fs.realpathSync(parent), ...tail);
  const relative = path.relative(fs.realpathSync(root), absolute);
  if (!relative || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error('Keep working files outside the installed skill.');
  }
  return absolute;
}

function write(file, data) {
  const output = outsideSkill(file);
  fs.mkdirSync(path.dirname(output), {recursive: true});
  fs.writeFileSync(output, data, {flag: 'wx'});
}
module.exports = {root, reference, read, replace, sha, args, outsideSkill, write};
