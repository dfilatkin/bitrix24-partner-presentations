#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {pathToFileURL} = require('node:url');
const fitChecks = require('./fit_checks.js');
const svgChecks = require('./svg_fit_checks.js');
const {outsideSkill} = require('./common.cjs');
const {launchBrowser} = require('./chrome_cdp.cjs');

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function press(session, key) {
  const codes = {Home: 36, ArrowRight: 39, ArrowLeft: 37};
  await session.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key, code: key, windowsVirtualKeyCode: codes[key] || 0,
  });
  await session.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code: key, windowsVirtualKeyCode: codes[key] || 0,
  });
}

async function auditDeck({html, report: reportPath, renders, browser: browserPath}) {
  outsideSkill(reportPath); outsideSkill(renders);
  const inputSha256 = hash(html);
  const session = await launchBrowser({browser: browserPath});
  const errors = [];
  const external = [];
  const rows = [];
  session.on('pageError', error => errors.push(error.message));
  session.on('request', url => {
    if (/^https?:/.test(url)) external.push(url);
  });
  try {
    await session.navigate(pathToFileURL(path.resolve(html)).href);
    await session.setReducedMotion();
    await session.setDeviceMetrics(1950,1160);
    await session.evaluate(() => {
      const style=document.createElement('style');
      style.textContent='main{max-width:none!important;width:1920px!important;padding:0!important} #stage:not(:fullscreen){width:1920px!important;height:1080px!important}';
      document.head.append(style);
    });
    await session.evaluate(() => document.fonts.ready);
    const count = await session.evaluate(() => slides.length);
    fs.mkdirSync(renders, {recursive: true});
    const settle = async () => {
      await session.evaluate(async () => {
        await Promise.all([...document.querySelectorAll('#canvas img')].map(image => image.decode()));
      });
      await session.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    const snap = () => session.evaluate(() => {
      const rect = $('canvas').getBoundingClientRect();
      const scale = rect.width / 1280;
      return [...$('canvas').querySelectorAll('.object,.object img,.object p,svg [data-b24-text],svg [data-card-id],svg [data-3d-slot],svg image,svg video')].filter(element => !element.closest('defs')).map(element => {
        const box = element.getBoundingClientRect();
        return [(box.x - rect.x) / scale, (box.y - rect.y) / scale, box.width / scale, box.height / scale];
      });
    });

    for (let slideIndex = 0; slideIndex < count; slideIndex++) {
      await session.evaluate(index => show(index), slideIndex);
      await settle();
      const row = await session.evaluate(() => {
        const root = $('canvas');
        const base = root.getBoundingClientRect();
        const scale = base.width / 1280;
        const fail = [];
        if (root.dataset.mosaicErrors) {
          for (const error of JSON.parse(root.dataset.mosaicErrors)) fail.push(`mosaic: ${error}`);
        }
        const norm = rect => ({
          x: (rect.x - base.x) / scale,
          y: (rect.y - base.y) / scale,
          w: rect.width / scale,
          h: rect.height / scale,
        });
        if (root.dataset.mosaicBounds) {
          const expected = JSON.parse(root.dataset.mosaicBounds);
          const cards = [...root.querySelectorAll('[data-component="mosaic-card"]')].map(element => norm(element.getBoundingClientRect()));
          if (cards.length !== 7) {
            fail.push('mosaic card count');
          } else {
            const x = Math.min(...cards.map(card => card.x));
            const y = Math.min(...cards.map(card => card.y));
            const right = Math.max(...cards.map(card => card.x + card.w));
            const bottom = Math.max(...cards.map(card => card.y + card.h));
            if (Math.max(
              Math.abs(x - expected.x), Math.abs(y - expected.y),
              Math.abs(right - expected.x - expected.width),
              Math.abs(bottom - expected.y - expected.height),
            ) > 1) fail.push('mosaic outer contour');
            const xs = [...new Set(cards.map(card => Math.round(card.x * 100) / 100))].sort((a, b) => a - b);
            if (xs.length !== 3) fail.push('mosaic columns');
            xs.forEach(centerX => {
              const column = cards.filter(card => Math.abs(card.x - centerX) < 0.1).sort((a, b) => a.y - b.y);
              if (Math.abs(column[0].y - expected.y) > 1
                || Math.abs(column.at(-1).y + column.at(-1).h - expected.y - expected.height) > 1) {
                fail.push('mosaic column edge');
              }
              for (let index = 1; index < column.length; index++) {
                if (Math.abs(column[index].y - column[index - 1].y - column[index - 1].h - 12) > 1) {
                  fail.push('mosaic vertical gap');
                }
              }
            });
          }
        }
        const fragments = [];
        root.querySelectorAll('.textbox').forEach(element => {
          if (element.dataset.slotResolved !== 'true') fail.push(`unresolved slot ${element.dataset.object}`);
          if (element.classList.contains('slide-label')) {
            const variant = typeof LABEL_COMPONENTS !== 'undefined'
              ? LABEL_COMPONENTS.variants[element.dataset.labelVariant]
              : null;
            if (!variant) {
              fail.push(`label variant missing ${element.dataset.object}`);
            } else {
              const style = getComputedStyle(element);
              const paragraph = element.querySelector('p');
              const text = element.querySelector('span');
              const textStyle = getComputedStyle(text || paragraph);
              if (Math.abs(parseFloat(textStyle.fontSize) - variant.fontSize) > 0.01 || textStyle.fontWeight !== '400') {
                fail.push(`label typography ${element.dataset.object}`);
              }
              for (const key of ['paddingTop', 'paddingBottom']) {
                if (Math.abs(parseFloat(style[key]) - variant.paddingBlock) > 0.01) {
                  fail.push(`label vertical padding ${element.dataset.object}`);
                }
              }
              for (const key of ['paddingLeft', 'paddingRight']) {
                if (Math.abs(parseFloat(style[key]) - LABEL_COMPONENTS.shared.paddingInline) > 0.01) {
                  fail.push(`label horizontal padding ${element.dataset.object}`);
                }
              }
              const size = norm(element.getBoundingClientRect());
              if (Math.abs(size.h - variant.fontSize - 2 * variant.paddingBlock) > 1) {
                fail.push(`label height ${element.dataset.object}`);
              }
              if (style.alignItems !== 'center' || style.justifyContent !== 'center'
                || getComputedStyle(paragraph).textAlign !== 'center') {
                fail.push(`label alignment ${element.dataset.object}`);
              }
            }
          }
          const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walk.nextNode())) {
            if (!node.textContent.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) {
              const normalized = norm(rect);
              if (normalized.w < 0.1 || normalized.h < 0.1) continue;
              fragments.push({id: element.dataset.object, ...normalized});
              if (normalized.x < -1 || normalized.y < -1 || normalized.x + normalized.w > 1281
                || normalized.y + normalized.h > 721) {
                fail.push(`text out of slide ${element.dataset.object}`);
              }
            }
          }
        });
        for (let first = 0; first < fragments.length; first++) {
          for (let second = first + 1; second < fragments.length; second++) {
            const a = fragments[first];
            const b = fragments[second];
            if (a.id === b.id) continue;
            const width = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
            const height = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            if (width > 1 && height > 1) fail.push(`text overlap ${a.id} / ${b.id}`);
          }
        }
        const thumbnail = $('thumbs').children[index]?.querySelector('.slide-canvas');
        if (!thumbnail || thumbnail.textContent !== root.textContent) fail.push('thumbnail differs');
        if (root.querySelector('section.slide')) fail.push('source wrapper in layout');
        if ([...root.querySelectorAll('img')].some(image => !image.complete || !image.naturalWidth)) {
          fail.push('broken media');
        }
        return {slide: index + 1, layout: slides[index].templateLayout, errors: [...new Set(fail)]};
      });
      const videoErrors = await session.evaluate(() => {
        const fail = [];
        for (const video of document.querySelectorAll('video')) {
          const active = $('canvas').contains(video);
          if (video.controls || video.hasAttribute('controls')) fail.push('video controls enabled');
          if (!video.playsInline || !video.disablePictureInPicture || !video.disableRemotePlayback) {
            fail.push('video inline flags missing');
          }
          if (getComputedStyle(video).pointerEvents !== 'none' || video.tabIndex !== -1) {
            fail.push('video interaction enabled');
          }
          if (!active && (!video.paused || !video.muted || video.autoplay)) fail.push('video playing in preview');
          if (active && video.dataset.videoSound !== 'on' && !video.muted) fail.push('unexpected video sound');
          if (video.error) fail.push(`video load error: ${video.error.code}`);
        }
        return [...new Set(fail)];
      });
      row.errors.push(...videoErrors);
      const hasSvg = await session.evaluate(() => Boolean(document.querySelector("#canvas > svg")));
      const fit = await session.evaluate(hasSvg ? svgChecks : fitChecks);
      row.errors.push(...fit.errors);
      row.cardFit = fit.cards;
      const before = await snap();
      await session.click('#full');
      await session.waitFor(() => Boolean(document.fullscreenElement));
      await settle();
      const after = await snap();
      let max = 0;
      if (before.length !== after.length) {
        row.errors.push('fullscreen element count changed');
      } else {
        before.forEach((values, index) => values.forEach((value, component) => {
          max = Math.max(max, Math.abs(value - after[index][component]));
        }));
      }
      if (max > 0.1) row.errors.push(`fullscreen geometry changed: ${max}`);
      row.fullscreenMaxDelta = max;
      await session.evaluate(() => document.exitFullscreen());
      await settle();
      const renderPath = path.resolve(path.join(renders, `slide-${slideIndex + 1}.png`));
      await session.screenshot('#stage', renderPath);
      row.renderPath = renderPath;
      row.renderSha256 = hash(renderPath);
      rows.push(row);
    }

    await press(session, 'Home');
    await press(session, 'ArrowRight');
    const keyboard = await session.evaluate(() => index === Math.min(1, slides.length - 1));
    const target = await session.evaluate(() => index);
    await session.reload();
    await settle();
    const restored = await session.evaluate(expected => index === expected, target);
    if (!keyboard) errors.push('keyboard navigation');
    if (!restored) errors.push('position restore');
    if (external.length) errors.push('external dependencies');
    if (hash(html) !== inputSha256) errors.push('HTML changed during audit; rerun against a stable file');
    const report = {
      file: path.resolve(html),
      slides: rows,
      errors,
      externalRequests: external,
      technicalPassed: !errors.length && rows.every(row => !row.errors.length),
      readyToDeliver: false,
      artifactSha256: inputSha256,
      visualReview: 'not completed by this script; each full-size slide requires separate inspection',
      autoSave: 'must separately verify actual writes and reopening, not covered by this audit',
    };
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({
      technicalPassed: report.technicalPassed,
      slides: count,
      errors,
      slideErrors: rows.filter(row => row.errors.length),
    }));
    if (!report.technicalPassed) process.exitCode = 1;
  } finally {
    await session.close();
  }
}

function main() {
  const args = {};
  for (let index = 2; index < process.argv.length; index += 2) {
    args[process.argv[index].replace(/^--/, '')] = process.argv[index + 1];
  }
  if (!args.html || !args.report || !args.renders) {
    throw new Error('Usage: audit_deck.cjs --html FILE --report FILE --renders DIR [--browser EXECUTABLE]');
  }
  return auditDeck(args);
}

if (require.main === module) {
  Promise.resolve().then(main).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {auditDeck};
