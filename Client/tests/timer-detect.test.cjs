const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  frameHasContent,
  hasTimerText,
  SpikeTimerDetector,
  TIMER_TEXT_REGION,
} = require('../dist/timer-detect.js');

const WIDTH = 1920;
const HEIGHT = 1080;

function frame(withText, width = WIDTH, height = HEIGHT) {
  const data = new Uint8Array(width * height * 4);
  if (withText) {
    const scale = height / HEIGHT;
    const center = width / 2;
    const x0 = Math.floor(center + (TIMER_TEXT_REGION.x - 960) * scale);
    const x1 = Math.ceil(center + (TIMER_TEXT_REGION.x + TIMER_TEXT_REGION.width - 960) * scale);
    const y0 = Math.floor(TIMER_TEXT_REGION.y * scale);
    const y1 = Math.ceil((TIMER_TEXT_REGION.y + TIMER_TEXT_REGION.height) * scale);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const index = (y * width + x) * 4;
        data[index] = 255;
        data[index + 1] = 255;
        data[index + 2] = 255;
        data[index + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

test('finds white timer text inside the timer region', () => {
  assert.equal(hasTimerText(frame(true)), true);
  assert.equal(hasTimerText(frame(false)), false);
});

test('scales to 1440p, 4K, and ultrawide game frames', () => {
  assert.equal(hasTimerText(frame(true, 2560, 1440)), true);
  assert.equal(hasTimerText(frame(true, 3840, 2160)), true);
  assert.equal(hasTimerText(frame(true, 3440, 1440)), true);
  assert.equal(hasTimerText(frame(false, 3440, 1440)), false);
});

test('detects an unusable all-black capture', () => {
  assert.equal(frameHasContent(frame(false)), false);
  const content = frame(false);
  content.data[0] = 30;
  assert.equal(frameHasContent(content), true);
});

test('latches one planted signal after the timer text disappears', () => {
  const detector = new SpikeTimerDetector(4);
  assert.equal(detector.observe(true, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), true);
  assert.equal(detector.observe(false, 'combat'), false, 'only one signal per round');
});

test('does not infer a plant from a blank capture before seeing text', () => {
  const detector = new SpikeTimerDetector(2);
  assert.equal(detector.observe(false, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), false);
});

test('resets at the next shopping phase', () => {
  const detector = new SpikeTimerDetector(2);
  detector.observe(true, 'combat');
  assert.equal(detector.observe(false, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), true);

  detector.observe(false, 'shopping');
  detector.observe(true, 'combat');
  assert.equal(detector.observe(false, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), true);
});

test('a GEP plant suppresses the manual signal', () => {
  const detector = new SpikeTimerDetector(1);
  assert.equal(detector.observe(false, 'combat', true), false);
  assert.equal(detector.observe(false, 'combat'), false);
});

test('a manual spike sends only one signal', () => {
  const detector = new SpikeTimerDetector(1);
  detector.observe(true, 'combat');
  detector.markPlanted();
  assert.equal(detector.observe(false, 'combat'), false);
  assert.equal(detector.observe(false, 'combat'), false);
});
