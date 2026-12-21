import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import pg from "pg";
import crypto from "node:crypto";
import http from "node:http";
import { WebSocketServer } from "ws";
import { GoogleGenAI } from "@google/genai";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { studyPackSchema, SYSTEM_INSTRUCTION, buildUserPrompt } from "./prompts.mjs";

const { Pool } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));
const envResult = dotenv.config({ path: path.join(here, ".env") });
if (envResult.error && envResult.error.code !== "ENOENT") console.warn("Could not load .env:", envResult.error.message);

const app = express();
const port = Number(process.env.PORT || 3000);
const maxFiles = 30;
const maxFileBytes = 25 * 1024 * 1024;
const maxPastedNotesChars = 50000;
const rateLimitWindowMs = Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000);
const rateLimitMax = Number(process.env.RATE_LIMIT_MAX || 8);
const allowedMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/rtf"
]);
const allowedExtensions = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".pdf",
  ".doc",
  ".docx",
  ".txt",
  ".md",
  ".csv",
  ".rtf"
]);
const textExtensions = new Set([".txt", ".md", ".csv", ".rtf"]);
const allowedOrigins = process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map(value => value.trim()).filter(Boolean) : true;

if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);

app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "250kb" }));
app.use(express.static(path.join(here, "public")));

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    })
  : null;

const memoryChatRooms = new Map();

async function initDb() {
  if (!pool) {
    console.warn("DATABASE_URL not set; shared rooms and scores will not persist across restarts.");
    return;
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shared_packs (
      code TEXT PRIMARY KEY,
      pack_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS quiz_scores (
      id BIGSERIAL PRIMARY KEY,
      pack_code TEXT NOT NULL REFERENCES shared_packs(code) ON DELETE CASCADE,
      participant_name TEXT NOT NULL,
      score INTEGER NOT NULL,
      total_questions INTEGER NOT NULL,
      timer_seconds INTEGER,
      elapsed_seconds INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS room_messages (
      id BIGSERIAL PRIMARY KEY,
      pack_code TEXT NOT NULL REFERENCES shared_packs(code) ON DELETE CASCADE,
      sender_name TEXT NOT NULL,
      message_text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS room_quiz_sets (
      pack_code TEXT NOT NULL REFERENCES shared_packs(code) ON DELETE CASCADE,
      round_number INTEGER NOT NULL,
      quiz_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (pack_code, round_number)
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_scores_code ON quiz_scores(pack_code);
    CREATE INDEX IF NOT EXISTS idx_room_messages_code ON room_messages(pack_code, id);
  `);
}

function requireDb(req, res, next) {
  if (!pool) {
    return res.status(503).json({ error: "Database is not configured yet. Add DATABASE_URL in Render Environment." });
  }
  return next();
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let part1 = "";
  let part2 = "";
  for (let i = 0; i < 3; i++) part1 += chars[crypto.randomInt(chars.length)];
  for (let i = 0; i < 3; i++) part2 += chars[crypto.randomInt(chars.length)];
  return `${part1}-${part2}`;
}

function getFileExtension(name) {
  if (typeof name !== "string" || !name.includes(".")) return "";
  return `.${name.split(".").pop().toLowerCase()}`;
}

function isAllowedUploadFile(file) {
  if (!file) return false;
  const ext = getFileExtension(file.originalname);
  const mime = (file.mimetype || "").toLowerCase();
  return allowedExtensions.has(ext) || allowedMimeTypes.has(mime) || mime.includes("pdf");
}

function apiError(status, message) { const error = new Error(message); error.status = status; return error; }

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: maxFiles, fileSize: maxFileBytes },
  fileFilter: (_req, file, callback) => {
    if (isAllowedUploadFile(file)) {
      return callback(null, true);
    }
    return callback(apiError(415, `Unsupported file "${file.originalname}". Allowed: PDF, DOC, DOCX, JPG, PNG, WEBP, TXT, MD, CSV, RTF.`));
  }
});

const rateBuckets = new Map();
let lastCleanup = Date.now();

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (app.get("trust proxy") && typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function rateLimitStudyPack(req, res, next) {
  const now = Date.now();
  if (now - lastCleanup > rateLimitWindowMs) {
    for (const [ip, entry] of rateBuckets.entries()) {
      if (entry.resetAt <= now) rateBuckets.delete(ip);
    }
    lastCleanup = now;
  }

  const key = getClientIp(req);
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + rateLimitWindowMs };
    rateBuckets.set(key, bucket);
  }

  bucket.count += 1;
  const remaining = Math.max(0, rateLimitMax - bucket.count);
  const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

  res.setHeader("X-RateLimit-Limit", String(rateLimitMax));
  res.setHeader("X-RateLimit-Remaining", String(remaining));

  if (bucket.count > rateLimitMax) {
    res.setHeader("Retry-After", String(retryAfterSec));
    return res.status(429).json({
      error: `Too many study packs generated from this network. Wait ${Math.ceil(retryAfterSec / 60)} minute(s) and try again.`
    });
  }

  return next();
}

function hasOnly(value, keys) { return value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)); }
function nonEmptyString(value) { return typeof value === "string" && value.trim().length > 0; }
function configuredGeminiKey() {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key && key !== "replace_with_your_key" ? key : null;
}

function isNetworkOrConnectError(error) {
  const code = String(error?.code || error?.cause?.code || "");
  const msg = String(error?.message || error?.cause?.message || "");
  return /UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|ECONNREFUSED/i.test(`${code} ${msg}`) ||
    /fetch failed|connect timeout|network error/i.test(msg);
}

function validateQuizArray(quiz) {
  return Array.isArray(quiz) &&
    quiz.length > 0 &&
    quiz.every(item =>
      hasOnly(item, ["question", "options", "correctIndex", "explanation"]) &&
      nonEmptyString(item.question) &&
      Array.isArray(item.options) &&
      item.options.length >= 2 &&
      item.options.every(nonEmptyString) &&
      Number.isInteger(item.correctIndex) &&
      item.correctIndex >= 0 &&
      item.correctIndex < item.options.length &&
      nonEmptyString(item.explanation)
    );
}

function validateStudyPack(pack) {
  const validTerms = Array.isArray(pack?.keyTerms) &&
    pack.keyTerms.length > 0 &&
    pack.keyTerms.every(item => hasOnly(item, ["term", "definition"]) && nonEmptyString(item.term) && nonEmptyString(item.definition));

  const validSections = Array.isArray(pack?.sections) &&
    pack.sections.every(sec =>
      hasOnly(sec, ["subheading", "items"]) &&
      nonEmptyString(sec.subheading) &&
      Array.isArray(sec.items) &&
      sec.items.every(item => hasOnly(item, ["label", "detail"]) && nonEmptyString(item.label) && nonEmptyString(item.detail))
    );

  const validEndNotes = Array.isArray(pack?.endNotes) &&
    pack.endNotes.every(note => hasOnly(note, ["label", "detail"]) && nonEmptyString(note.label) && nonEmptyString(note.detail));

  const validCards = Array.isArray(pack?.flashcards) &&
    pack.flashcards.every(item => hasOnly(item, ["question", "answer"]) && nonEmptyString(item.question) && nonEmptyString(item.answer));

  const validQuiz = validateQuizArray(pack?.quiz);

  if (
    !hasOnly(pack, ["title", "summary", "keyTerms", "sections", "endNotes", "flashcards", "quiz"]) ||
    !nonEmptyString(pack.title) ||
    !nonEmptyString(pack.summary) ||
    !validTerms ||
    !validSections ||
    !validEndNotes ||
    !validCards ||
    !validQuiz
  ) {
    throw apiError(502, "The server returned an invalid study-pack format. Please try again.");
  }

  return pack;
}

function isQuotaOrTransientError(error) {
  const status = Number(error?.status || error?.statusCode || error?.response?.status || error?.cause?.status);
  return status === 429 || status === 503 || /(^|\D)(429|503)(\D|$)|resource[_ ]exhausted|quota|rate limit|high demand|unavailable/i.test(String(error?.message || ""));
}

function computeMaxOutputTokens({ studyDepth, sessionMode, questionCount }) {
  const depthBonus = studyDepth === "indepth" ? 4096 : 1536;
  const sharedBonus = sessionMode === "shared" ? 3072 : 0;
  const quizTokens = Math.max(10, Number(questionCount) || 10) * 140;
  return Math.max(4096, Math.min(16384, depthBonus + sharedBonus + quizTokens));
}

async function generateWithModel(ai, model, contents, maxOutputTokens) {
  return ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseSchema: studyPackSchema,
      maxOutputTokens,
      temperature: 0.25
    }
  });
}

async function generateStudyPack(fields, files) {
  const apiKey = configuredGeminiKey();
  if (!apiKey) throw apiError(400, "Missing GEMINI_API_KEY in .env");

  const mode = fields?.mode === "notes" ? "notes" : "topic";
  const studyDepth = fields?.studyDepth === "indepth" ? "indepth" : "cram";
  const sessionMode = fields?.sessionMode === "shared" ? "shared" : "solo";
  const rawCount = Number(fields?.questionCount);
  const questionCount = Number.isFinite(rawCount) && rawCount > 0
    ? Math.max(5, Math.min(45, Math.round(rawCount)))
    : (sessionMode === "shared" ? 35 : 10);

  const parts = [{ text: buildUserPrompt({ ...fields, files, mode, studyDepth, sessionMode, questionCount }) }];
  if (mode === "notes") {
    for (const file of files) {
      const ext = getFileExtension(file.originalname);
      const mime = (file.mimetype || "").toLowerCase();
      if (mime.startsWith("text/") || textExtensions.has(ext)) {
        parts.push({ text: `\n\nFile: ${file.originalname}\n${file.buffer.toString("utf8")}` });
      } else {
        const inlineMime = ext === ".pdf" || mime.includes("pdf")
          ? "application/pdf"
          : (file.mimetype || "application/octet-stream");
        parts.push({ inlineData: { data: file.buffer.toString("base64"), mimeType: inlineMime } });
      }
    }
  }

  const ai = new GoogleGenAI({ apiKey });
  const primaryModel = process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || "gemini-3.5-flash-lite";
  const maxOutputTokens = computeMaxOutputTokens({ studyDepth, sessionMode, questionCount });

  let response;
  try {
    response = await generateWithModel(ai, primaryModel, [{ role: "user", parts }], maxOutputTokens);
  } catch (error) {
    if (isNetworkOrConnectError(error)) {
      throw apiError(503, "Unable to reach the Exam Sprint server or your connection timed out. Check your network and try again.");
    }
    if (!isQuotaOrTransientError(error) || fallbackModel === primaryModel) throw error;
    try {
      response = await generateWithModel(ai, fallbackModel, [{ role: "user", parts }], maxOutputTokens);
    } catch (fallbackError) {
      if (isNetworkOrConnectError(fallbackError)) {
        throw apiError(503, "Unable to reach the Exam Sprint server or your connection timed out. Check your network and try again.");
      }
      if (isQuotaOrTransientError(fallbackError)) throw apiError(429, "Exam Sprint server is temporarily busy. Please try again shortly.");
      throw fallbackError;
    }
  }

  const rawText = String(response?.text || "").trim();
  if (!rawText) throw apiError(502, "Exam Sprint could not build the study pack right now. Please try again.");
  const text = rawText.startsWith("```")
    ? rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim()
    : rawText;
  try { return validateStudyPack(JSON.parse(text)); }
  catch (error) { if (error.status) throw error; throw apiError(502, "Exam Sprint received unreadable study-pack data. Please try again."); }
}

function validateFields(body, files) {
  if (!body?.consent) throw apiError(400, "Confirm to generate this study pack.");
  const courseOrTopic = body?.course?.trim() || body?.topic?.trim() || "";
  const mode = body?.mode === "notes" ? "notes" : "topic";
  if (courseOrTopic.length < 2) {
    throw apiError(400, mode === "topic" ? "Enter a topic to study (at least 2 characters)." : "Enter your course name.");
  }
  if (!nonEmptyString(body.examType)) throw apiError(400, "Choose an exam type.");
  if (typeof body?.pastedNotes === "string" && body.pastedNotes.length > maxPastedNotesChars) {
    throw apiError(413, `Pasted notes are too long. Keep them under ${maxPastedNotesChars.toLocaleString()} characters.`);
  }
  if (mode === "notes" && !files?.length && !nonEmptyString(body.pastedNotes)) {
    throw apiError(400, "Add a note file or paste your notes.");
  }
}

async function getRecentRoomMessages(code, limit = 50) {
  if (pool) {
    const result = await pool.query(
      `SELECT id, pack_code, sender_name, message_text, created_at
       FROM room_messages
       WHERE pack_code = $1
       ORDER BY id DESC
       LIMIT $2`,
      [code, limit]
    );
    return result.rows.reverse();
  }
  const list = memoryChatRooms.get(code) || [];
  return list.slice(-limit);
}

async function saveRoomMessage(code, senderName, messageText) {
  if (pool) {
    const inserted = await pool.query(
      `INSERT INTO room_messages (pack_code, sender_name, message_text)
       VALUES ($1, $2, $3)
       RETURNING id, pack_code, sender_name, message_text, created_at`,
      [code, senderName, messageText]
    );
    return inserted.rows[0];
  }
  const entry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    pack_code: code,
    sender_name: senderName,
    message_text: messageText,
    created_at: new Date().toISOString()
  };
  const list = memoryChatRooms.get(code) || [];
  list.push(entry);
  if (list.length > 100) list.splice(0, list.length - 100);
  memoryChatRooms.set(code, list);
  return entry;
}

app.post("/api/study-pack", rateLimitStudyPack, upload.array("files", maxFiles), async (req, res, next) => {
  const files = req.files || [];
  try {
    validateFields(req.body, files);
    res.json(await generateStudyPack(req.body, files));
  } catch (error) {
    next(error);
  } finally {
    for (const file of files) file.buffer = Buffer.alloc(0);
  }
});

app.post("/api/shared-packs", requireDb, async (req, res, next) => {
  try {
    const pack = validateStudyPack(req.body?.pack);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateRoomCode();
      try {
        await pool.query(
          "INSERT INTO shared_packs (code, pack_json) VALUES ($1, $2::jsonb)",
          [code, JSON.stringify(pack)]
        );
        return res.status(201).json({ code });
      } catch (err) {
        if (err?.code === "23505") continue;
        throw err;
      }
    }
    throw apiError(500, "Could not generate a unique room code. Try again.");
  } catch (error) {
    next(error);
  }
});

app.get("/api/shared-packs/:code", requireDb, async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code)) {
      throw apiError(400, "Invalid room code format (e.g. ABC-123).");
    }
    const packResult = await pool.query("SELECT code, pack_json, created_at FROM shared_packs WHERE code = $1", [code]);
    if (!packResult.rows.length) {
      throw apiError(404, "Shared room not found.");
    }
    const scoresResult = await pool.query(
      `SELECT id, participant_name, score, total_questions, timer_seconds, elapsed_seconds, created_at
       FROM quiz_scores
       WHERE pack_code = $1
       ORDER BY score DESC, elapsed_seconds ASC NULLS LAST, created_at ASC`,
      [code]
    );
    res.json({
      code: packResult.rows[0].code,
      pack: packResult.rows[0].pack_json,
      scores: scoresResult.rows
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/shared-packs/:code/quiz-sets/:round", requireDb, async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    const round = Number(req.params.round);
    if (!/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code)) {
      throw apiError(400, "Invalid room code format.");
    }
    if (!Number.isInteger(round) || round < 2 || round > 50) {
      throw apiError(400, "Invalid round number.");
    }
    const result = await pool.query(
      "SELECT quiz_json FROM room_quiz_sets WHERE pack_code = $1 AND round_number = $2",
      [code, round]
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: "Quiz set not generated for this round yet." });
    }
    res.json({ roundNumber: round, quiz: result.rows[0].quiz_json });
  } catch (error) {
    next(error);
  }
});

app.post("/api/shared-packs/:code/quiz-sets", requireDb, async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    const round = Number(req.body?.roundNumber);
    const quiz = req.body?.quiz;

    if (!/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code)) {
      throw apiError(400, "Invalid room code format.");
    }
    if (!Number.isInteger(round) || round < 2 || round > 50) {
      throw apiError(400, "Invalid round number.");
    }
    if (!validateQuizArray(quiz)) {
      throw apiError(400, "Invalid quiz questions.");
    }

    const exists = await pool.query("SELECT 1 FROM shared_packs WHERE code = $1", [code]);
    if (!exists.rows.length) {
      throw apiError(404, "Shared room not found.");
    }

    await pool.query(
      `INSERT INTO room_quiz_sets (pack_code, round_number, quiz_json)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (pack_code, round_number) DO NOTHING`,
      [code, round, JSON.stringify(quiz)]
    );

    const canonical = await pool.query(
      "SELECT quiz_json FROM room_quiz_sets WHERE pack_code = $1 AND round_number = $2",
      [code, round]
    );

    res.status(201).json({ roundNumber: round, quiz: canonical.rows[0].quiz_json });
  } catch (error) {
    next(error);
  }
});

app.get("/api/shared-packs/:code/messages", async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code)) {
      throw apiError(400, "Invalid room code format.");
    }
    if (pool) {
      const exists = await pool.query("SELECT 1 FROM shared_packs WHERE code = $1", [code]);
      if (!exists.rows.length) throw apiError(404, "Shared room not found.");
    }
    const messages = await getRecentRoomMessages(code, 50);
    res.json({ code, messages });
  } catch (error) {
    next(error);
  }
});

app.post("/api/shared-packs/:code/scores", requireDb, async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code)) {
      throw apiError(400, "Invalid room code format.");
    }
    const exists = await pool.query("SELECT 1 FROM shared_packs WHERE code = $1", [code]);
    if (!exists.rows.length) {
      throw apiError(404, "Shared room not found.");
    }

    const participantName = typeof req.body?.participantName === "string" ? req.body.participantName.trim().slice(0, 40) : "";
    if (!participantName) {
      throw apiError(400, "Enter your name before submitting your score.");
    }

    const score = Number(req.body?.score);
    const totalQuestions = Number(req.body?.totalQuestions);
    if (!Number.isInteger(score) || !Number.isInteger(totalQuestions) || totalQuestions <= 0 || score < 0 || score > totalQuestions) {
      throw apiError(400, "Invalid score values.");
    }

    const timerSeconds = req.body?.timerSeconds == null ? null : Number(req.body.timerSeconds);
    const elapsedSeconds = req.body?.elapsedSeconds == null ? null : Number(req.body.elapsedSeconds);
    const validTimer = timerSeconds === null || (Number.isInteger(timerSeconds) && timerSeconds > 0 && timerSeconds <= 7200);
    const validElapsed = elapsedSeconds === null || (Number.isInteger(elapsedSeconds) && elapsedSeconds >= 0 && elapsedSeconds <= 7200);
    if (!validTimer || !validElapsed) {
      throw apiError(400, "Invalid timer values.");
    }

    const inserted = await pool.query(
      `INSERT INTO quiz_scores (pack_code, participant_name, score, total_questions, timer_seconds, elapsed_seconds)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, participant_name, score, total_questions, timer_seconds, elapsed_seconds, created_at`,
      [code, participantName, score, totalQuestions, timerSeconds, elapsedSeconds]
    );

    res.status(201).json({ entry: inserted.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Each file must be 25 MB or smaller." });
  if (error instanceof multer.MulterError) return res.status(400).json({ error: "Upload limit reached. Add up to 30 supported files." });
  if (error?.status) return res.status(error.status).json({ error: error.message });
  console.error(error); return res.status(500).json({ error: "Something unexpected happened on the Exam Sprint server. Please try again." });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
const roomSockets = new Map();

function broadcastToRoom(code, payload) {
  const sockets = roomSockets.get(code);
  if (!sockets || !sockets.size) return;
  const serialized = JSON.stringify(payload);
  for (const client of sockets) {
    if (client.readyState === 1) {
      client.send(serialized);
    }
  }
}

wss.on("connection", async (ws, req) => {
  try {
    const reqUrl = new URL(req.url || "/ws", `http://${req.headers.host || "localhost"}`);
    const code = String(reqUrl.searchParams.get("room") || "").trim().toUpperCase();
    const initialName = String(reqUrl.searchParams.get("name") || "Student").trim().slice(0, 40) || "Student";

    if (!/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code)) {
      ws.close(1008, "Invalid room code");
      return;
    }

    if (pool) {
      const exists = await pool.query("SELECT 1 FROM shared_packs WHERE code = $1", [code]);
      if (!exists.rows.length) {
        ws.close(1008, "Room not found");
        return;
      }
    }

    ws.roomCode = code;
    ws.senderName = initialName;

    if (!roomSockets.has(code)) roomSockets.set(code, new Set());
    roomSockets.get(code).add(ws);

    const history = await getRecentRoomMessages(code, 50);
    ws.send(JSON.stringify({ type: "history", messages: history }));

    ws.on("message", async raw => {
      try {
        const parsed = JSON.parse(String(raw || ""));
        if (parsed?.type === "set_name" && typeof parsed.name === "string") {
          const cleanName = parsed.name.trim().slice(0, 40);
          if (cleanName) ws.senderName = cleanName;
          return;
        }
        if (parsed?.type === "chat_message") {
          const text = typeof parsed.text === "string" ? parsed.text.trim().slice(0, 600) : "";
          const sender = typeof parsed.sender === "string" && parsed.sender.trim()
            ? parsed.sender.trim().slice(0, 40)
            : ws.senderName;
          if (!text) return;
          ws.senderName = sender;
          const saved = await saveRoomMessage(code, sender, text);
          broadcastToRoom(code, { type: "chat_message", message: saved });
        }
      } catch (_) {}
    });

    ws.on("close", () => {
      const set = roomSockets.get(code);
      if (set) {
        set.delete(ws);
        if (!set.size) roomSockets.delete(code);
      }
    });
  } catch (_) {
    ws.close(1011, "Chat connection error");
  }
});

initDb()
  .then(() => {
    server.listen(port, () => console.log(`Exam Sprint is running at http://localhost:${port}`));
  })
  .catch(err => {
    console.error("Failed to initialize database:", err);
    server.listen(port, () => console.log(`Exam Sprint is running (DB init pending) at http://localhost:${port}`));
  });
