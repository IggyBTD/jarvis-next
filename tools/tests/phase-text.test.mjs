import test from 'node:test';
import assert from 'node:assert/strict';
import { phaseText } from '../../shared/steps.js';

test('the waiting line says what is happening', () => {
  assert.equal(phaseText('processing'), 'Waiting for the model...');
  assert.equal(phaseText('cut'), 'Thought too long, writing the answer...');
  assert.equal(phaseText('queued'), 'Waiting for the model to finish another request...');
  assert.equal(phaseText('loading', { model: 'unsloth/qwen3.8-27b' }), 'Loading qwen3.8-27b...');
  assert.equal(phaseText('writing', { tool: 'run_command' }), 'Writing commands...');
  assert.equal(phaseText('writing', { tool: 'edit_file' }), 'Writing a file...');
  assert.equal(phaseText('writing', { tool: 'web_search' }), 'Preparing a search...');
  assert.equal(phaseText('writing', { tool: 'set_volume' }), 'Preparing set volume...');
});
