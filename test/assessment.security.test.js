/**
 * Assessment Security Regression Tests
 *
 * Verifies that correctOption is never returned to student-facing or public
 * assessment question responses. These tests exercise the model and query
 * layer directly (no live MongoDB required) using mock objects.
 *
 * Key guarantee: Question.correctOption has { select: false } in the schema,
 * which means any find() without an explicit .select('+correctOption') omits it.
 * We test the Question schema definition and each controller path's select string.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

// ---------------------------------------------------------------------------
// 1. Verify Question schema marks correctOption as select:false
// ---------------------------------------------------------------------------
test('Question schema: correctOption field has select:false', async () => {
  const { Question } = await import('../src/models/Question.js');
  const schemaPaths = Question.schema.paths;
  assert.ok(schemaPaths.correctOption, 'correctOption field must exist on Question schema');
  assert.strictEqual(
    schemaPaths.correctOption.options.select,
    false,
    'correctOption must have select:false so it is excluded by default'
  );
});

// ---------------------------------------------------------------------------
// 2. Verify explanation field also has select:false (defence in depth)
// ---------------------------------------------------------------------------
test('Question schema: explanation field has select:false', async () => {
  const { Question } = await import('../src/models/Question.js');
  const schemaPaths = Question.schema.paths;
  assert.ok(schemaPaths.explanation, 'explanation field must exist on Question schema');
  assert.strictEqual(
    schemaPaths.explanation.options.select,
    false,
    'explanation must have select:false so it is excluded by default'
  );
});

// ---------------------------------------------------------------------------
// 3. startAssessment controller: verify .select() string does NOT include
//    '+correctOption' or 'correctOption'
//    The select call is on the line immediately following Question.find(...)
// ---------------------------------------------------------------------------
test('startAssessment controller: question select string excludes correctOption', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const lines = fs.default.readFileSync(
    path.default.resolve('src/controllers/assessmentController.js'),
    'utf8'
  ).split('\n');

  // Find startAssessment function start
  const fnLine = lines.findIndex((l) => l.includes('export async function startAssessment('));
  assert.ok(fnLine !== -1, 'startAssessment function must exist');

  // Within the function, find every Question.find line and check the following .select() line
  let foundAndSafe = false;
  for (let i = fnLine; i < Math.min(fnLine + 200, lines.length - 1); i++) {
    if (lines[i].includes('Question.find(') && !lines[i].includes('+correctOption')) {
      // The .select() call must be on the very next non-empty line
      const nextLine = lines[i + 1] || '';
      if (nextLine.includes('.select(')) {
        assert.ok(
          !nextLine.includes('+correctOption') && !nextLine.includes('correctOption'),
          `startAssessment Question.find .select must NOT include correctOption. Got: "${nextLine.trim()}"`
        );
        foundAndSafe = true;
      }
    }
  }
  assert.ok(
    foundAndSafe,
    'startAssessment must have a Question.find(...).select(...) block for student questions'
  );
});

// ---------------------------------------------------------------------------
// 4. getAssessmentByShareToken controller: verify .select() string excludes correctOption
// ---------------------------------------------------------------------------
test('getAssessmentByShareToken controller: question select string excludes correctOption', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const src = fs.default.readFileSync(
    path.default.resolve('src/controllers/assessmentController.js'),
    'utf8'
  ).replace(/\r\n/g, '\n');

  const fnIdx = src.indexOf('export async function getAssessmentByShareToken(');
  assert.ok(fnIdx !== -1, 'getAssessmentByShareToken function must exist');

  const region = src.slice(fnIdx, fnIdx + 1500);
  const selectMatch = region.match(/Question\.find\([^)]+\)\s*\.select\((['"`])([^'"`]+)\1\)/);
  assert.ok(selectMatch, 'getAssessmentByShareToken must call Question.find(...).select(...)');

  const selectStr = selectMatch[2];
  assert.ok(
    !selectStr.includes('+correctOption') && !selectStr.includes('correctOption'),
    `getAssessmentByShareToken question select must NOT include correctOption. Got: "${selectStr}"`
  );
});

// ---------------------------------------------------------------------------
// 5. publicAssessmentRoutes GET /:code: verify the safeQuestions map
//    does NOT spread the full question object (which could include correctOption
//    if it were accidentally selected)
// ---------------------------------------------------------------------------
test('publicAssessmentRoutes GET /:code: safeQuestions mapping excludes correctOption', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const src = fs.default.readFileSync(
    path.default.resolve('src/routes/publicAssessmentRoutes.js'),
    'utf8'
  );

  // The public route should build safeQuestions by explicit field selection (not spread)
  assert.ok(
    src.includes('safeQuestions'),
    'publicAssessmentRoutes must use a safeQuestions mapping to filter fields'
  );

  // Find the safeQuestions mapping block
  const mapIdx = src.indexOf('safeQuestions');
  const mapRegion = src.slice(mapIdx, mapIdx + 400);

  // It should NOT spread the full question object (which risks including correctOption)
  assert.ok(
    !mapRegion.includes('...q,') && !mapRegion.includes('...q }'),
    'safeQuestions map must NOT spread the full question object — use explicit field picks only'
  );

  // It should include safe fields but not correctOption
  assert.ok(!mapRegion.includes('correctOption'), 'safeQuestions must not include correctOption');
  assert.ok(mapRegion.includes('questionText') || mapRegion.includes('options'), 'safeQuestions must include question display fields');
});

// ---------------------------------------------------------------------------
// 6. finalizeAndGradeSubmission: MUST use +correctOption for scoring
//    (verify the grading path explicitly fetches it)
// ---------------------------------------------------------------------------
test('finalizeAndGradeSubmission: explicitly selects +correctOption for scoring', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const src = fs.default.readFileSync(
    path.default.resolve('src/controllers/assessmentController.js'),
    'utf8'
  ).replace(/\r\n/g, '\n');

  const fnIdx = src.indexOf('async function finalizeAndGradeSubmission(');
  assert.ok(fnIdx !== -1, 'finalizeAndGradeSubmission function must exist');

  const region = src.slice(fnIdx, fnIdx + 400);
  assert.ok(
    region.includes('+correctOption'),
    'finalizeAndGradeSubmission must explicitly select +correctOption for grading'
  );
});

// ---------------------------------------------------------------------------
// 7. getAssessmentDetails for STUDENT role: verify questions are NOT returned
//    The STUDENT branch on line ~618 calls Question.countDocuments and returns
//    early. The Question.find with +correctOption is only reached for ADMIN/TRAINER.
// ---------------------------------------------------------------------------
test('getAssessmentDetails: STUDENT branch uses countDocuments and returns questionCount, not questions array', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const src = fs.default.readFileSync(
    path.default.resolve('src/controllers/assessmentController.js'),
    'utf8'
  ).replace(/\r\n/g, '\n');

  const fnIdx = src.indexOf('export async function getAssessmentDetails(');
  assert.ok(fnIdx !== -1, 'getAssessmentDetails function must exist');

  const region = src.slice(fnIdx, fnIdx + 3000);

  // Find the second STUDENT check (the response-path branch, not the studentSubmission lookup)
  // Pattern: if (req.user.roleName === 'STUDENT') { const questionCount = await Question.countDocuments
  const studentResponseMatch = region.match(
    /if\s*\(req\.user\.roleName\s*===\s*'STUDENT'\)\s*\{([\s\S]*?)Question\.countDocuments/
  );
  assert.ok(
    studentResponseMatch,
    'getAssessmentDetails STUDENT branch must use Question.countDocuments (not Question.find)'
  );

  // Verify the STUDENT early-return branch does NOT use Question.find (which could expose correctOption)
  // The countDocuments call should come before the Question.find(+correctOption) block
  const countDocIdx = region.indexOf('Question.countDocuments');
  const findWithCorrectIdx = region.indexOf("Question.find({ assessment: assessment._id })\n      .select('+correctOption");
  assert.ok(countDocIdx !== -1, 'Must have Question.countDocuments for STUDENT branch');
  assert.ok(findWithCorrectIdx !== -1, 'Must have Question.find with +correctOption for admin/trainer branch');
  assert.ok(
    countDocIdx < findWithCorrectIdx,
    'STUDENT countDocuments branch must come before the +correctOption find (STUDENT returns early)'
  );
});
