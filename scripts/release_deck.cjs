#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function releaseDeck({html, audit: auditFile, review: reviewFile, output}) {
  const audit = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
  const review = JSON.parse(fs.readFileSync(reviewFile, 'utf8'));
  const sha = digest(html);
  if (audit.technicalPassed !== true) throw new Error('Technical audit has not passed.');
  if (audit.artifactSha256 !== sha || review.artifactSha256 !== sha) {
    throw new Error('Audit/review is stale or belongs to another HTML file.');
  }
  const expected = new Map(audit.slides.map(slide => [slide.slide, slide]));
  const seen = new Map();
  for (const item of review.slides || []) {
    const number = item.slide;
    if (seen.has(number) || !expected.has(number)) throw new Error('Duplicate or unknown visual-review slide.');
    const row = expected.get(number);
    if (item.reviewedIndividually !== true) throw new Error('Each full-size slide must be reviewed individually.');
    if (item.renderSha256 !== row.renderSha256 || digest(row.renderPath) !== row.renderSha256) {
      throw new Error('Reviewed render has changed.');
    }
    const requiredChecks = ['template', 'fit', 'spacing', 'typography', 'content'];
    if (!requiredChecks.every(key => item.checks?.[key] === true)) {
      throw new Error('Visual review has unresolved checks.');
    }
    if (typeof item.notes !== 'string' || !item.notes.trim()) {
      throw new Error('Record concrete observations from each slide, not just an overview approval.');
    }
    seen.set(number, item);
  }
  if (seen.size !== expected.size || [...expected.keys()].some(number => !seen.has(number))) {
    throw new Error('Visual review does not cover every slide. A contact sheet is insufficient.');
  }
  if (path.resolve(html) === path.resolve(output)) {
    throw new Error('Use a separate final destination; keep work-in-progress internal.');
  }
  fs.mkdirSync(path.dirname(output), {recursive: true});
  fs.copyFileSync(html, output);
  if (digest(output) !== sha) throw new Error('HTML changed during release; rerun the checks.');
  return {readyToDeliver: true, artifactSha256: sha, slides: expected.size, output};
}

function main() {
  const args = {};
  for (let index = 2; index < process.argv.length; index += 2) {
    args[process.argv[index].replace(/^--/, '')] = process.argv[index + 1];
  }
  for (const key of ['html', 'audit', 'review', 'output']) {
    if (!args[key]) throw new Error(`Missing --${key}`);
  }
  console.log(JSON.stringify(releaseDeck(args)));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {releaseDeck};
