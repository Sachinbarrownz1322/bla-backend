import { Router } from 'express';
import mongoose from 'mongoose';
import { Assessment } from '../models/Assessment.js';
import { Question } from '../models/Question.js';
import { PublicAssessmentAttempt } from '../models/PublicAssessmentAttempt.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';

const router = Router();

async function findAssessmentByCode(code) {
  const clean = String(code || '').trim();
  if (!clean) return null;
  const query = mongoose.Types.ObjectId.isValid(clean)
    ? { $or: [{ _id: clean }, { code: clean.toUpperCase() }, { accessCode: clean.toUpperCase() }] }
    : { $or: [{ code: clean.toUpperCase() }, { accessCode: clean.toUpperCase() }] };
  return Assessment.findOne(query).lean();
}

router.get('/:code', async (req, res, next) => {
  try {
    const assessment = await findAssessmentByCode(req.params.code);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found for this code.' });
    }
    if (assessment.isEnabled === false || assessment.isActive === false || assessment.status === 'DISABLED' || assessment.status === 'ARCHIVED') {
      return res.status(403).json({ success: false, message: 'This assessment is currently disabled.' });
    }
    const rawQuestions = await Question.find({ assessment: assessment._id })
      .select('questionText options marks')
      .sort({ order: 1, createdAt: 1 })
      .lean();
    const safeQuestions = rawQuestions.map((q, idx) => ({
      index: idx,
      _id: q._id,
      questionText: q.questionText || q.question || q.prompt || '',
      options: q.options || [],
      marks: Number(q.marks || 1),
    }));
    return res.status(200).json({
      success: true,
      assessment: {
        _id: assessment._id,
        title: assessment.title,
        description: assessment.description || '',
        durationMinutes: assessment.durationMinutes || 30,
        totalMarks: assessment.totalMarks || safeQuestions.reduce((s, q) => s + q.marks, 0),
        certificateTheme: assessment.certificateTheme || 'original-bla-blue-gold',
        questions: safeQuestions,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/:code/submit', async (req, res, next) => {
  try {
    const assessment = await findAssessmentByCode(req.params.code);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found.' });
    }
    if (assessment.isEnabled === false || assessment.isActive === false || assessment.status === 'DISABLED' || assessment.status === 'ARCHIVED') {
      return res.status(403).json({ success: false, message: 'This assessment is currently disabled.' });
    }

    const { name, phone, email, college = '', currentYear = '', course = '', answers = {}, proctorFlags = [], restartCount = 0 } = req.body || {};
    if (!name || !phone || !email) {
      return res.status(400).json({ success: false, message: 'Name, phone, and email are required.' });
    }

    const questions = await Question.find({ assessment: assessment._id })
      .select('+correctOption')
      .sort({ order: 1, createdAt: 1 })
      .lean();
    const optionKeys = ['A', 'B', 'C', 'D'];
    let score = 0;
    let totalMarks = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    const review = questions.map((q, idx) => {
      const marks = Number(q.marks || 1);
      totalMarks += marks;
      const rawGiven = answers[idx] ?? answers[String(q._id)];
      let selectedOption = null;
      if (rawGiven !== undefined && rawGiven !== null && rawGiven !== '') {
        const num = Number(rawGiven);
        if (Number.isInteger(num) && num >= 0 && num < optionKeys.length) {
          selectedOption = optionKeys[num];
        } else {
          selectedOption = String(rawGiven).trim().toUpperCase();
        }
      }
      const correctOption = String(q.correctOption ?? q.correctAnswer ?? q.answer ?? 'A').trim().toUpperCase();
      const isCorrect = selectedOption !== null && selectedOption === correctOption;
      if (selectedOption === null) {
        unansweredCount += 1;
      } else if (isCorrect) {
        correctCount += 1;
        score += marks;
      } else {
        wrongCount += 1;
      }
      return {
        questionText: q.questionText,
        options: (q.options || []).map((opt, oIdx) => ({
          optionKey: opt?.optionKey || optionKeys[oIdx],
          optionText: typeof opt === 'string' ? opt : opt?.optionText || opt?.text || opt?.label || '',
        })),
        selectedOption,
        correctOption,
        isCorrect,
        marks,
        earnedMarks: isCorrect ? marks : 0,
      };
    });

    const percentage = totalMarks > 0 ? Math.round((score / totalMarks) * 100) : 0;
    const passed = percentage >= Number(assessment.passingPercentage || 40);

    const attempt = await PublicAssessmentAttempt.create({
      assessment: assessment._id,
      accessCode: String(req.params.code).trim().toUpperCase(),
      name: String(name).trim(),
      phone: String(phone).trim(),
      email: String(email).trim().toLowerCase(),
      college: String(college).trim(),
      currentYear: String(currentYear).trim(),
      course: String(course).trim(),
      answers,
      score,
      totalMarks,
      percentage,
      passed,
      proctorFlags: Array.isArray(proctorFlags) ? proctorFlags : [],
      restartCount: Number(restartCount || 0),
    });

    const allAttempts = await PublicAssessmentAttempt.find({ assessment: assessment._id })
      .sort({ score: -1, createdAt: 1 })
      .select('_id')
      .lean();
    const rank = allAttempts.findIndex((a) => String(a._id) === String(attempt._id)) + 1;

    return res.status(201).json({
      success: true,
      result: {
        attemptId: attempt._id,
        score,
        totalMarks,
        percentage,
        passed,
        rank: rank || 1,
        totalParticipants: allAttempts.length,
        correctCount,
        wrongCount,
        unansweredCount,
        review,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/admin/:assessmentId/attempts', authenticate, authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'), async (req, res, next) => {
  try {
    const attempts = await PublicAssessmentAttempt.find({ assessment: req.params.assessmentId })
      .sort({ score: -1, createdAt: 1 })
      .lean();
    const ranked = attempts.map((a, idx) => ({ ...a, rank: idx + 1 }));
    return res.status(200).json({ success: true, attempts: ranked });
  } catch (err) {
    return next(err);
  }
});

router.post('/admin/:assessmentId/generate-ai', authenticate, authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER'), async (req, res, next) => {
  try {
    const apiKey = (process.env.OPENAI_API_KEY || '').trim();
    const assessment = await Assessment.findById(req.params.assessmentId);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found.' });
    }
    const topic = String(req.body?.topic || assessment.title || 'Full Stack Web Development').trim();
    const count = Math.min(50, Math.max(1, Number(req.body?.count || 20)));

    let generated = [];
    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (geminiKey) {
      try {
        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: `Generate ${count} multiple-choice questions on the topic: "${topic}". Return ONLY valid JSON with a "questions" array. Each item must have: "questionText" (string), "options" (array of 4 strings), "correctOption" (integer 0-3), "marks" (1).`,
                    },
                  ],
                },
              ],
              generationConfig: { responseMimeType: 'application/json' },
            }),
          }
        );
        const gData = await gRes.json();
        if (gRes.ok) {
          const text = gData?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed.questions)) generated = parsed.questions;
        }
      } catch {
        // fallback to OpenAI or built-in bank
      }
    }
    if (generated.length === 0 && apiKey && !apiKey.includes('aapki-key')) {
      try {
        const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content: 'You are an expert technical assessment creator. Return ONLY valid JSON with a "questions" array. Each item must have: "questionText" (string), "options" (array of 4 strings), "correctOption" (integer 0-3), "marks" (1).',
              },
              {
                role: 'user',
                content: `Generate ${count} multiple-choice questions on the topic: "${topic}".`,
              },
            ],
          }),
        });
        const aiData = await aiRes.json();
        if (aiRes.ok) {
          const parsed = JSON.parse(aiData.choices?.[0]?.message?.content || '{}');
          if (Array.isArray(parsed.questions)) generated = parsed.questions;
        }
      } catch {
        // fallback below
      }
    }

    if (generated.length === 0) {
      const bank = [
        { questionText: `In ${topic}, what does HTML stand for?`, options: ['HyperText Markup Language', 'HighText Machine Language', 'Hyperlink Text Management', 'Home Tool Markup Language'], correctOption: 0, marks: 1 },
        { questionText: `Which CSS property is used to change the text color of an element?`, options: ['font-color', 'text-color', 'color', 'fgcolor'], correctOption: 2, marks: 1 },
        { questionText: `Which HTML tag is used to create a hyperlink?`, options: ['<link>', '<a>', '<href>', '<url>'], correctOption: 1, marks: 1 },
        { questionText: `In CSS Flexbox, which property aligns items along the main axis?`, options: ['align-items', 'justify-content', 'flex-wrap', 'place-items'], correctOption: 1, marks: 1 },
        { questionText: `Which JavaScript keyword declares a block-scoped variable that cannot be reassigned?`, options: ['var', 'let', 'const', 'static'], correctOption: 2, marks: 1 },
        { questionText: `What is the output of typeof [] in JavaScript?`, options: ['array', 'object', 'list', 'undefined'], correctOption: 1, marks: 1 },
        { questionText: `In React, which hook is used to manage component state?`, options: ['useEffect', 'useState', 'useRef', 'useMemo'], correctOption: 1, marks: 1 },
        { questionText: `Which HTTP method is typically used to update an existing resource?`, options: ['GET', 'POST', 'PUT/PATCH', 'HEAD'], correctOption: 2, marks: 1 },
        { questionText: `In MongoDB, what format are documents stored in?`, options: ['XML', 'BSON', 'CSV', 'YAML'], correctOption: 1, marks: 1 },
        { questionText: `In Python, which keyword is used to define a function?`, options: ['func', 'function', 'def', 'lambda'], correctOption: 2, marks: 1 },
      ];
      for (let i = 0; i < count; i++) {
        generated.push(bank[i % bank.length]);
      }
    }

    const optionKeys = ['A', 'B', 'C', 'D'];
    const existingCount = await Question.countDocuments({ assessment: assessment._id });
    const formatted = generated.map((q, idx) => {
      const rawOptions = Array.isArray(q.options) && q.options.length >= 2
        ? q.options.slice(0, 4)
        : ['Option A', 'Option B', 'Option C', 'Option D'];
      const options = rawOptions.map((opt, optIdx) => ({
        optionKey: optionKeys[optIdx],
        optionText: String(opt?.optionText ?? opt ?? '').trim() || `Option ${optionKeys[optIdx]}`,
      }));
      let correctOption = 'A';
      if (typeof q.correctOption === 'string' && optionKeys.includes(q.correctOption.toUpperCase())) {
        correctOption = q.correctOption.toUpperCase();
      } else if (Number.isInteger(q.correctOption) && q.correctOption >= 0 && q.correctOption < options.length) {
        correctOption = optionKeys[q.correctOption];
      }
      return {
        assessment: assessment._id,
        questionText: String(q.questionText || '').trim(),
        options,
        correctOption,
        marks: Number(q.marks || 1),
        order: existingCount + idx + 1,
      };
    });

    await Question.insertMany(formatted);
    const allQuestions = await Question.find({ assessment: assessment._id }).select('marks').lean();
    assessment.totalMarks = allQuestions.reduce((sum, q) => sum + Number(q.marks || 0), 0);
    await assessment.save();

    return res.status(200).json({
      success: true,
      message: `${formatted.length} AI questions added successfully!`,
      addedCount: formatted.length,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
