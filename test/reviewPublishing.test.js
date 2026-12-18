import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

test('Public reviews are created with published approval state', () => {
  const source = fs.readFileSync(
    path.resolve('src/controllers/reviewController.js'),
    'utf8'
  );
  assert.match(source, /moderationStatus:\s*'APPROVED'/);
  assert.match(source, /status:\s*'PUBLISHED'/);
  assert.match(source, /publishedAt:\s*new Date\(\)/);
  assert.doesNotMatch(source, /message:\s*[\s\S]*submitted for Admin approval/i);
});

