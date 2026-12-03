import test from 'node:test';
import assert from 'node:assert/strict';
import { platformKeys } from '../src/web/key-text.js';

test('a key chip or a tooltip shows the one key this computer has', () => {
  assert.equal(platformKeys('Save (Ctrl/Cmd+S)', false), 'Save (Ctrl+S)');
  assert.equal(platformKeys('Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y', true), 'Cmd+Shift+Z / Cmd+Y');
  assert.equal(platformKeys('Shift+R', true), 'Shift+R');
});
