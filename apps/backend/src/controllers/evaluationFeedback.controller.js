const { PrismaClient } = require('@prisma/client');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();
const REASONS = new Set(['incorrect', 'incomplete', 'unsupported', 'citation', 'other']);
const CATEGORIES = new Set(['answerable', 'unanswerable', 'conflicting']);

function boundedText(value, maxLength) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function slugList(value) {
  return Array.isArray(value) && value.length <= 12 && value.every(
    (item) => typeof item === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(item)
  );
}

async function rate(req, res) {
  const rating = req.body?.rating;
  if (rating !== 'up' && rating !== 'down') {
    return res.status(400).json({ error: 'Rating must be up or down' });
  }
  try {
    const result = await prisma.aiAnswerHistory.updateMany({
      where: {
        id: req.params.historyId,
        user_id: req.user.user_id,
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
        sql: null,
      },
      data: { rating },
    });
    return result.count ? res.json({ rating }) : res.status(404).json({ error: 'Answer not found' });
  } catch (err) {
    logInternalError('[evaluation feedback] rating failed', err);
    return res.status(500).json({ error: 'Could not save answer rating' });
  }
}

async function submit(req, res) {
  const { reason, correction, consent } = req.body;
  const validCorrection = correction == null || (typeof correction === 'string' && correction.length <= 2000);
  if (!REASONS.has(reason) || !validCorrection || consent !== true) {
    return res.status(400).json({ error: 'Choose a reason, provide a valid optional correction, and consent to workspace review' });
  }
  try {
    const history = await prisma.aiAnswerHistory.findFirst({
      where: {
        id: req.params.historyId,
        user_id: req.user.user_id,
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
        sql: null,
      },
      select: { id: true },
    });
    if (!history) return res.status(404).json({ error: 'Answer not found' });

    const candidate = await prisma.aiEvaluationFeedback.create({
      data: {
        answer_history_id: history.id,
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
        reason,
        correction: correction?.trim() || null,
      },
      select: { id: true, status: true, created_at: true },
    });
    return res.status(201).json({ candidate });
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'Feedback was already submitted for this answer' });
    logInternalError('[evaluation feedback] submission failed', err);
    return res.status(500).json({ error: 'Could not submit feedback' });
  }
}

async function list(req, res) {
  try {
    const candidates = await prisma.aiEvaluationFeedback.findMany({
      where: { org_id: req.user.org_id, workspace_id: req.user.workspace_id, status: 'pending' },
      orderBy: { created_at: 'asc' },
      select: { id: true, reason: true, correction: true, status: true, created_at: true },
    });
    return res.json({ candidates });
  } catch (err) {
    logInternalError('[evaluation feedback] candidate list failed', err);
    return res.status(500).json({ error: 'Could not load evaluation candidates' });
  }
}

async function review(req, res) {
  const { decision, question, category, expected_answer: expectedAnswer,
    expected_behavior: expectedBehavior, gold, evidence } = req.body;
  if (decision === 'reject') {
    try {
      const result = await prisma.aiEvaluationFeedback.updateMany({
        where: { id: req.params.id, org_id: req.user.org_id, workspace_id: req.user.workspace_id, status: 'pending' },
        data: { status: 'rejected', reviewed_by: req.user.user_id, reviewed_at: new Date() },
      });
      return result.count ? res.json({ status: 'rejected' }) : res.status(404).json({ error: 'Pending candidate not found' });
    } catch (err) {
      logInternalError('[evaluation feedback] rejection failed', err);
      return res.status(500).json({ error: 'Could not reject candidate' });
    }
  }

  const answerable = category === 'answerable';
  if (decision !== 'approve' || !CATEGORIES.has(category) || !boundedText(question, 500) ||
      (answerable ? !boundedText(expectedAnswer, 1000) || expectedBehavior != null
        : !boundedText(expectedBehavior, 500) || expectedAnswer != null) ||
      !slugList(gold) || (evidence != null && !slugList(evidence))) {
    return res.status(400).json({ error: 'Approval needs a sanitized synthetic question, expected result, category, and fixture document slugs' });
  }
  try {
    const result = await prisma.aiEvaluationFeedback.updateMany({
      where: { id: req.params.id, org_id: req.user.org_id, workspace_id: req.user.workspace_id, status: 'pending' },
      data: {
        status: 'approved', reviewed_by: req.user.user_id, reviewed_at: new Date(),
        fixture_question: question.trim(), category,
        expected_answer: expectedAnswer?.trim() || null,
        expected_behavior: expectedBehavior?.trim() || null,
        gold, evidence: evidence || [],
      },
    });
    return result.count ? res.json({ status: 'approved' }) : res.status(404).json({ error: 'Pending candidate not found' });
  } catch (err) {
    logInternalError('[evaluation feedback] approval failed', err);
    return res.status(500).json({ error: 'Could not approve candidate' });
  }
}

async function exportApproved(req, res) {
  try {
    const approved = await prisma.aiEvaluationFeedback.findMany({
      where: { org_id: req.user.org_id, workspace_id: req.user.workspace_id, status: 'approved' },
      orderBy: { reviewed_at: 'asc' },
      select: {
        id: true, fixture_question: true, category: true, expected_answer: true,
        expected_behavior: true, gold: true, evidence: true,
      },
    });
    const questions = approved.map((candidate) => ({
      id: `feedback-${candidate.id}`,
      question: candidate.fixture_question,
      category: candidate.category,
      ...(candidate.expected_answer ? { expected_answer: candidate.expected_answer } : {}),
      ...(candidate.expected_behavior ? { expected_behavior: candidate.expected_behavior } : {}),
      gold: candidate.gold || [],
      ...(candidate.evidence?.length ? { evidence: candidate.evidence } : {}),
    }));
    return res.json({ questions });
  } catch (err) {
    logInternalError('[evaluation feedback] export failed', err);
    return res.status(500).json({ error: 'Could not export approved evaluation cases' });
  }
}

module.exports = { submit, rate, list, review, exportApproved };
