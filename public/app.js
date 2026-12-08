import { mountFlashcardArcade } from './arcade.js';

const $ = selector => document.querySelector(selector);

const state = {
  mode: 'topic',
  studyDepth: 'cram',
  sessionMode: 'solo', // 'solo' | 'shared'
  files: [],
  pack: null,
  activeCard: 0,
  activeQuiz: 0,
  quizRound: 1,
  score: 0,
  answered: false,
  quizActive: false,
  quizCompleted: false,
  scoreSubmitted: false,
  quizAnswers: {},
  roomCode: null,
  participantName: '',
  timerSeconds: 300,
  timeRemaining: null,
  quizStartedAt: null,
  scores: [],
  chatMessages: []
};

let timerIntervalId = null;
let chatSocket = null;

const form = $('#pack-form');
const fileInput = $('#files');
const cameraInput = $('#camera');
const statusEl = $('#status');
const STORAGE_KEY = 'exam-sprint-study-pack';
const NAME_STORAGE_KEY = 'exam-sprint-participant-name';
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const MAX_FILES = 30;
const REQUEST_TIMEOUT_MS = 25000;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/rtf'
]);
const ALLOWED_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
  '.doc',
  '.docx',
  '.txt',
  '.md',
  '.csv',
  '.rtf'
]);

function setStatus(message, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.classList.toggle('status-error', Boolean(message && isError));
}

function setScoreStatus(message, isError = false) {
  const el = $('#score-status');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('status-error', Boolean(message && isError));
}

function setJoinStatus(message, isError = false) {
  const el = $('#join-room-status');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('status-error', Boolean(message && isError));
}

function clearAllWarnings() {
  setStatus('', false);
  setScoreStatus('', false);
  setJoinStatus('', false);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('The request took too long and timed out. Check your connection and try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function isPermittedFile(file) {
  if (!file || typeof file.name !== 'string') return false;
  if (file.size > MAX_FILE_SIZE) return false;
  const ext = file.name.includes('.') ? `.${file.name.split('.').pop().toLowerCase()}` : '';
  const mime = (file.type || '').toLowerCase();
  if (ALLOWED_EXTENSIONS.has(ext)) return true;
  return ALLOWED_MIME_TYPES.has(mime) || mime.includes('pdf');
}

function balanceQuizOptions(quizList) {
  if (!Array.isArray(quizList)) return [];
  let prevIndex = -1;
  let streak = 0;

  return quizList.map(q => {
    if (!Array.isArray(q?.options) || q.options.length < 2) return q;
    const entries = q.options.map((opt, idx) => ({
      text: opt,
      isCorrect: idx === q.correctIndex
    }));

    for (let i = entries.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [entries[i], entries[j]] = [entries[j], entries[i]];
    }

    let nextCorrect = entries.findIndex(e => e.isCorrect);
    if (nextCorrect === prevIndex && streak >= 1) {
      const altIdx = entries.findIndex((_, idx) => idx !== prevIndex);
      if (altIdx >= 0 && nextCorrect >= 0) {
        [entries[nextCorrect], entries[altIdx]] = [entries[altIdx], entries[nextCorrect]];
        nextCorrect = altIdx;
      }
    }

    if (nextCorrect === prevIndex) {
      streak += 1;
    } else {
      prevIndex = nextCorrect;
      streak = 0;
    }

    return {
      ...q,
      options: entries.map(e => e.text),
      correctIndex: nextCorrect >= 0 ? nextCorrect : q.correctIndex
    };
  });
}

function updateHeader() {
  const course = $('#course')?.value?.trim() || '';
  const date = $('#exam-date')?.value || '';
  const type = $('#exam-type')?.value || '';
  const depthLabel = state.studyDepth === 'indepth' ? 'In-Depth Study' : 'Fast Cram';

  if ($('#header-course')) {
    $('#header-course').textContent = course || (state.pack ? state.pack.title : 'Your study space');
  }
  if ($('#badge-date')) {
    $('#badge-date').textContent = date
      ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T12:00:00`))
      : 'Set your exam date';
  }
  if ($('#badge-type')) $('#badge-type').textContent = type;
  const depthBadge = $('#badge-depth');
  if (depthBadge) depthBadge.textContent = depthLabel;
}

function setStudyDepth(depth) {
  state.studyDepth = depth === 'indepth' ? 'indepth' : 'cram';
  const isIndepth = state.studyDepth === 'indepth';

  const cramBtn = $('#depth-cram-btn');
  const indepthBtn = $('#depth-indepth-btn');

  if (cramBtn) {
    cramBtn.classList.toggle('active', !isIndepth);
    cramBtn.setAttribute('aria-pressed', String(!isIndepth));
  }
  if (indepthBtn) {
    indepthBtn.classList.toggle('active', isIndepth);
    indepthBtn.setAttribute('aria-pressed', String(isIndepth));
  }

  updateHeader();
}

function setMode(mode) {
  state.mode = mode;
  const isTopic = mode === 'topic';
  const topicBtn = $('#mode-topic-btn');
  const notesBtn = $('#mode-notes-btn');

  if (topicBtn) {
    topicBtn.classList.toggle('active', isTopic);
    topicBtn.setAttribute('aria-selected', String(isTopic));
  }
  if (notesBtn) {
    notesBtn.classList.toggle('active', !isTopic);
    notesBtn.setAttribute('aria-selected', String(!isTopic));
  }

  const packForm = $('#pack-form');
  if (packForm) {
    packForm.classList.toggle('mode-topic', isTopic);
    packForm.classList.toggle('mode-notes', !isTopic);
  }

  const labelText = $('#course-label-text');
  const courseInput = $('#course');
  if (isTopic) {
    if (labelText) labelText.textContent = 'Topic to study';
    if (courseInput) courseInput.placeholder = 'e.g. Computer Science or Operating Systems';
    const consent = $('#consent');
    if (consent) consent.checked = true;
  } else {
    if (labelText) labelText.textContent = 'Course name';
    if (courseInput) courseInput.placeholder = 'e.g. Introduction to Computer Science';
  }
  updateHeader();
}

function setSessionMode(mode) {
  state.sessionMode = mode === 'shared' ? 'shared' : 'solo';
  const isShared = state.sessionMode === 'shared';

  $('#session-solo-btn')?.classList.toggle('active', !isShared);
  $('#session-shared-btn')?.classList.toggle('active', isShared);

  const countSelect = $('#question-count-select');
  if (countSelect) {
    if (isShared && Number(countSelect.value) < 30) {
      countSelect.value = '35';
    } else if (!isShared && Number(countSelect.value) >= 30) {
      countSelect.value = '10';
    }
  }

  const sharedBox = $('#shared-room-controls');
  if (sharedBox) sharedBox.hidden = !isShared;
}

function makeChip(file, index) {
  const chip = document.createElement('div');
  chip.className = 'file-chip';
  const name = document.createElement('span');
  name.textContent = file.name;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Remove ${file.name}`);
  remove.textContent = '×';
  remove.addEventListener('click', () => {
    state.files.splice(index, 1);
    renderFiles();
    setStatus(state.files.length ? `${state.files.length} file${state.files.length === 1 ? '' : 's'} ready.` : '', false);
  });
  chip.append(name, remove);
  return chip;
}

function renderFiles() {
  if ($('#file-chips')) $('#file-chips').replaceChildren(...state.files.map(makeChip));
}

function addFiles(files) {
  const incoming = [...files];
  if (!incoming.length) return;
  const permitted = incoming.filter(isPermittedFile);
  const remaining = Math.max(0, MAX_FILES - state.files.length);
  const toAdd = permitted.slice(0, remaining);
  state.files.push(...toAdd);
  renderFiles();

  if (permitted.length !== incoming.length) {
    const oversized = incoming.some(f => f && f.size > MAX_FILE_SIZE);
    setStatus(
      oversized
        ? 'One or more files exceeded 25 MB. Supported formats: PDF, DOC, DOCX, JPG, PNG, WEBP, TXT, MD, CSV, or RTF (up to 25 MB each).'
        : 'Some files were skipped. Supported formats: PDF, DOC, DOCX, JPG, PNG, WEBP, TXT, MD, CSV, or RTF (up to 25 MB each).',
      true
    );
  } else if (incoming.length > remaining) {
    setStatus(`Added ${toAdd.length} file(s). Maximum is ${MAX_FILES} files.`, false);
  } else {
    setStatus(`${state.files.length} file${state.files.length === 1 ? '' : 's'} ready.`, false);
  }
}

function createSubheadingCard(section) {
  const card = document.createElement('article');
  card.className = 'content-card subheading-card';

  const heading = document.createElement('h3');
  heading.textContent = section.subheading;

  const list = document.createElement('ul');
  list.className = 'sub-items-list';

  const validItems = Array.isArray(section.items)
    ? section.items.filter(item => item && item.label && item.detail)
    : [];

  validItems.forEach(item => {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = item.label;
    const text = document.createElement('span');
    text.textContent = item.detail;
    li.append(strong, text);
    list.append(li);
  });

  card.append(heading, list);
  return card;
}

function renderSubheadingSections(sections) {
  const wrap = $('#indepth-sections');
  if (!wrap) return;

  const validSections = Array.isArray(sections)
    ? sections.filter(sec => sec && sec.subheading && Array.isArray(sec.items) && sec.items.some(i => i && i.label && i.detail))
    : [];

  if (!validSections.length) {
    wrap.replaceChildren();
    wrap.hidden = true;
    return;
  }

  wrap.replaceChildren(...validSections.map(createSubheadingCard));
  wrap.hidden = false;
}

function renderEndNotes(endNotes) {
  const card = $('#end-notes-card');
  const list = $('#end-notes-list');
  if (!card || !list) return;

  const validNotes = Array.isArray(endNotes)
    ? endNotes.filter(note => note && note.label && note.detail)
    : [];

  if (!validNotes.length) {
    list.replaceChildren();
    card.hidden = true;
    return;
  }

  list.replaceChildren(
    ...validNotes.map(note => {
      const li = document.createElement('li');
      const strong = document.createElement('strong');
      strong.textContent = note.label;
      const text = document.createElement('span');
      text.textContent = note.detail;
      li.append(strong, text);
      return li;
    })
  );
  card.hidden = false;
}

function syncChatVisibility() {
  const chatBtn = $('#open-chat-room-btn');
  const drawer = $('#chat-drawer');
  const hasRoom = Boolean(state.roomCode);
  const quizRunning = state.quizActive && !state.quizCompleted;

  if (chatBtn) {
    chatBtn.hidden = !hasRoom || quizRunning;
  }
  if (drawer && (!hasRoom || quizRunning)) {
    drawer.hidden = true;
    drawer.classList.remove('fullscreen');
  }
}

function syncSharedQuizLockUI() {
  const isShared = Boolean(state.roomCode);
  const untimedOpt = $('.solo-timer-option');
  const timerSelect = $('#timer-select');
  const lockBanner = $('#shared-quiz-lock');
  const quizStage = $('#quiz-stage');
  const footerActions = $('.quiz-footer-actions');
  const startBtn = $('#start-timed-quiz-btn');

  if (untimedOpt) {
    untimedOpt.hidden = isShared;
    untimedOpt.disabled = isShared;
  }
  if (isShared && timerSelect && !timerSelect.value) {
    timerSelect.value = '300';
  }

  const runningQuiz = state.quizActive && !state.quizCompleted;
  const lockedByShared = isShared && state.quizCompleted;

  if (timerSelect) {
    timerSelect.hidden = runningQuiz || lockedByShared;
    timerSelect.disabled = runningQuiz || lockedByShared;
  }

  const locked = !state.quizActive && !state.quizCompleted;
  if (lockBanner) lockBanner.hidden = !locked;
  if (quizStage) quizStage.hidden = locked;
  if (footerActions) footerActions.hidden = locked;

  if (startBtn) {
    startBtn.hidden = runningQuiz || lockedByShared;
    startBtn.textContent = 'Start quiz';
  }

  syncChatVisibility();
}

function renderChatMessages() {
  const container = $('#chat-messages');
  if (!container) return;

  if (!state.chatMessages.length) {
    const empty = document.createElement('p');
    empty.className = 'source-note';
    empty.textContent = 'No messages yet. Say hello to your study group!';
    container.replaceChildren(empty);
    return;
  }

  container.replaceChildren(
    ...state.chatMessages.map(msg => {
      const box = document.createElement('div');
      box.className = 'chat-msg';
      const sender = document.createElement('strong');
      sender.textContent = msg.sender_name || 'Student';
      const text = document.createElement('span');
      text.textContent = msg.message_text || '';
      box.append(sender, text);
      return box;
    })
  );
  container.scrollTop = container.scrollHeight;
}

function disconnectChatSocket() {
  if (chatSocket) {
    try { chatSocket.close(); } catch (_) {}
    chatSocket = null;
  }
}

function connectChatSocket() {
  disconnectChatSocket();
  if (!state.roomCode) return;

  const label = $('#chat-room-label');
  if (label) label.textContent = `· ${state.roomCode}`;

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const name = ($('#participant-name')?.value || state.participantName || 'Student').trim();
  const wsUrl = `${proto}//${window.location.host}/ws?room=${encodeURIComponent(state.roomCode)}&name=${encodeURIComponent(name)}`;

  try {
    chatSocket = new WebSocket(wsUrl);
    chatSocket.addEventListener('message', event => {
      try {
        const data = JSON.parse(event.data);
        if (data?.type === 'history' && Array.isArray(data.messages)) {
          state.chatMessages = data.messages;
          renderChatMessages();
        } else if (data?.type === 'chat_message' && data.message) {
          state.chatMessages.push(data.message);
          renderChatMessages();
        }
      } catch (_) {}
    });
  } catch (_) {}
}

function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
  document.querySelectorAll('.panel').forEach(panel => panel.classList.toggle('active', panel.dataset.panel === tab));

  if (tab === 'quiz') {
    syncSharedQuizLockUI();
  }
}

function stopQuizTimer() {
  if (timerIntervalId) {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
  }
}

function formatClock(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function renderTimerDisplay() {
  const el = $('#quiz-timer');
  if (!el) return;
  if (!state.timerSeconds || state.timeRemaining === null) {
    el.textContent = 'Untimed';
    el.classList.remove('urgent');
    return;
  }
  el.textContent = `⏱ ${formatClock(state.timeRemaining)}`;
  el.classList.toggle('urgent', state.timeRemaining <= 30);
}

async function autoSubmitOnTimeout() {
  stopQuizTimer();
  state.timeRemaining = 0;
  renderTimerDisplay();
  finishQuiz('Time is up! Your quiz has been submitted.');
}

function startQuizTimer(seconds) {
  stopQuizTimer();
  const parsed = Number(seconds);
  if (!parsed || parsed <= 0) {
    state.timerSeconds = null;
    state.timeRemaining = null;
    renderTimerDisplay();
    return;
  }
  state.timerSeconds = parsed;
  if (state.timeRemaining === null || state.timeRemaining <= 0) {
    state.timeRemaining = parsed;
  }
  if (!state.quizStartedAt) state.quizStartedAt = Date.now();
  renderTimerDisplay();

  timerIntervalId = setInterval(() => {
    state.timeRemaining -= 1;
    renderTimerDisplay();
    if (state.timeRemaining <= 0) {
      autoSubmitOnTimeout();
    }
  }, 1000);
}

function startFreshQuiz(seconds = null) {
  if (state.quizActive && !state.quizCompleted) return;
  if (state.roomCode && state.quizCompleted) return;

  stopQuizTimer();
  const chosenSeconds = seconds !== null ? Number(seconds) : Number($('#timer-select')?.value || 0);
  if (state.roomCode && (!chosenSeconds || chosenSeconds <= 0)) {
    setScoreStatus('Select a timer before starting a shared-room quiz.', true);
    return;
  }

  state.activeQuiz = 0;
  state.score = 0;
  state.answered = false;
  state.quizActive = true;
  state.quizCompleted = false;
  state.scoreSubmitted = false;
  state.quizAnswers = {};
  state.quizStartedAt = Date.now();

  if (chosenSeconds > 0) {
    state.timerSeconds = chosenSeconds;
    state.timeRemaining = chosenSeconds;
    startQuizTimer(chosenSeconds);
  } else {
    state.timerSeconds = null;
    state.timeRemaining = null;
    renderTimerDisplay();
  }

  setScoreStatus('', false);
  syncSharedQuizLockUI();
  renderQuiz();
}

async function finishQuiz(reasonMessage = 'Quiz completed!') {
  stopQuizTimer();
  state.quizActive = false;
  state.quizCompleted = true;
  syncSharedQuizLockUI();

  const quiz = state.pack?.quiz || [];
  const total = quiz.length;

  $('#quiz-count').textContent = `Completed (${total} questions)`;
  $('#quiz-score').textContent = `${state.score} / ${total} correct`;
  $('#quiz-question').textContent = `${reasonMessage} You scored ${state.score} out of ${total}.`;
  $('#quiz-options').replaceChildren();
  $('#toggle-explanation').hidden = true;
  $('#quiz-explanation').hidden = true;

  const prevBtn = $('#prev-question');
  if (prevBtn) prevBtn.disabled = true;

  const nextBtn = $('#next-question');
  if (nextBtn) {
    nextBtn.textContent = 'New set of questions';
    nextBtn.disabled = false;
  }

  if (state.roomCode && !state.scoreSubmitted) {
    const name = ($('#participant-name')?.value || state.participantName || '').trim();
    if (name) {
      try {
        await submitQuizScore(name);
        $('#quiz-feedback').textContent = `Score automatically posted to room ${state.roomCode} as ${name}.`;
        return;
      } catch (err) {
        $('#quiz-feedback').textContent = `Finished! Enter your name and tap "Post score to room" (${err.message}).`;
        return;
      }
    }
  }

  $('#quiz-feedback').textContent = state.roomCode
    ? 'Enter your name and tap "Post score to room" to add your result to the room leaderboard.'
    : 'Create or join a shared room under "Save & share" to post your score to a group leaderboard.';
}

function renderLeaderboard() {
  const list = $('#leaderboard-list');
  if (!list) return;
  if (!state.scores.length) {
    const empty = document.createElement('li');
    empty.textContent = 'No scores posted yet.';
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(
    ...state.scores.map((row, idx) => {
      const li = document.createElement('li');
      const timeText = row.elapsed_seconds != null ? ` · ${formatClock(row.elapsed_seconds)}` : '';
      li.textContent = `#${idx + 1} ${row.participant_name} — ${row.score}/${row.total_questions}${timeText}`;
      return li;
    })
  );
}

function getShareUrl(code) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', code);
  return url.toString();
}

async function openShareOptions(code) {
  const shareUrl = getShareUrl(code);
  const shareText = `Join my Exam Sprint study room (${state.pack?.title || 'Quiz'}) with code ${code}: ${shareUrl}`;

  if (navigator.share) {
    try {
      await navigator.share({
        title: `Exam Sprint Room ${code}`,
        text: shareText,
        url: shareUrl
      });
      return 'Shared via your device share menu.';
    } catch (err) {
      if (err?.name === 'AbortError') return `Room code ${code} ready (share sheet closed).`;
    }
  }

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(shareText);
      return `Room code ${code} and invite link copied to clipboard!`;
    } catch (_) {}
  }

  return `Room code: ${code} — Link: ${shareUrl}`;
}

async function shareCurrentPack() {
  if (!state.pack) throw new Error('Generate or open a study pack first.');
  const res = await fetchWithTimeout('/api/shared-packs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pack: state.pack })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not create share code.');

  state.roomCode = data.code;
  state.sessionMode = 'shared';
  if ($('#room-code-display')) $('#room-code-display').textContent = data.code;
  connectChatSocket();
  syncSharedQuizLockUI();
  await refreshLeaderboard();
  return openShareOptions(data.code);
}

async function joinSharedRoom(codeInput, nameInput) {
  clearAllWarnings();
  const code = String(codeInput || '').trim().toUpperCase();
  const name = String(nameInput || '').trim();
  if (!code) throw new Error('Enter a room code (e.g. ABC-123).');
  if (!name) throw new Error('Enter your name so the group knows who is playing.');

  const res = await fetchWithTimeout(`/api/shared-packs/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not join shared room.');

  state.roomCode = data.code;
  state.sessionMode = 'shared';
  state.participantName = name;
  state.scores = Array.isArray(data.scores) ? data.scores : [];
  try { localStorage.setItem(NAME_STORAGE_KEY, name); } catch (_) {}

  if ($('#room-code-display')) $('#room-code-display').textContent = data.code;
  if ($('#join-room-code')) $('#join-room-code').value = data.code;
  connectChatSocket();
  renderLeaderboard();
  showPack(data.pack, { silent: false });
}

async function submitQuizScore(explicitName = '') {
  if (!state.pack) throw new Error('No study pack loaded.');
  if (!state.roomCode) {
    throw new Error('Create a share code under "Save & share" or join a room first.');
  }
  const name = (explicitName || $('#participant-name')?.value || state.participantName || '').trim();
  if (!name) {
    throw new Error('Enter your name before posting your score.');
  }
  state.participantName = name;
  try { localStorage.setItem(NAME_STORAGE_KEY, name); } catch (_) {}

  const totalQuestions = (state.pack.quiz || []).length;
  if (totalQuestions <= 0) throw new Error('No quiz questions to score.');

  const elapsedSeconds = state.quizStartedAt
    ? Math.max(1, Math.round((Date.now() - state.quizStartedAt) / 1000))
    : null;

  const res = await fetchWithTimeout(`/api/shared-packs/${encodeURIComponent(state.roomCode)}/scores`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      participantName: name,
      score: state.score,
      totalQuestions,
      timerSeconds: state.timerSeconds,
      elapsedSeconds
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not post score.');

  state.scoreSubmitted = true;
  await refreshLeaderboard();
  return data.entry;
}

async function refreshLeaderboard() {
  if (!state.roomCode) return;
  const res = await fetchWithTimeout(`/api/shared-packs/${encodeURIComponent(state.roomCode)}`);
  if (!res.ok) return;
  const data = await res.json();
  state.scores = Array.isArray(data.scores) ? data.scores : [];
  renderLeaderboard();
}

function showPack(pack, options = {}) {
  stopQuizTimer();
  const balancedPack = {
    ...pack,
    quiz: balanceQuizOptions(pack.quiz)
  };
  state.pack = balancedPack;
  state.activeCard = 0;
  state.activeQuiz = 0;
  state.quizRound = 1;
  state.score = 0;
  state.answered = false;
  state.quizActive = false;
  state.quizCompleted = false;
  state.scoreSubmitted = false;
  state.quizAnswers = {};
  state.timerSeconds = null;
  state.timeRemaining = null;
  state.quizStartedAt = null;
  clearAllWarnings();

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(balancedPack));
  } catch (_) {}

  if ($('#workspace-course')) $('#workspace-course').textContent = balancedPack.title;
  if ($('#course-summary')) $('#course-summary').textContent = balancedPack.summary;
  if ($('#source-note')) {
    $('#source-note').textContent = options.restored
      ? 'Restored from local storage. Ready for calm offline review.'
      : 'Structured for clear reading and steady recall.';
  }

  const terms = $('#key-terms');
  if (terms) {
    terms.replaceChildren(
      ...(balancedPack.keyTerms || []).map(item => {
        const term = document.createElement('dt');
        const definition = document.createElement('dd');
        term.textContent = item.term;
        definition.textContent = item.definition;
        return [term, definition];
      }).flat()
    );
  }

  renderSubheadingSections(balancedPack.sections);
  renderEndNotes(balancedPack.endNotes);
  renderTimerDisplay();
  syncSharedQuizLockUI();

  if ($('#workspace')) $('#workspace').hidden = false;
  if ($('#setup-card')) $('#setup-card').hidden = true;
  renderFlashcard();
  renderQuiz();
  switchTab('summary');
  if (!options.silent && $('#workspace')) $('#workspace').scrollIntoView({ behavior: 'smooth' });
}

function hasSavedPack() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const pack = JSON.parse(raw);
    return Boolean(pack && pack.title && pack.summary && Array.isArray(pack.keyTerms));
  } catch (_) {
    return false;
  }
}

function restoreSavedPack() {
  try {
    const savedName = localStorage.getItem(NAME_STORAGE_KEY);
    if (savedName) {
      state.participantName = savedName;
      if ($('#participant-name')) $('#participant-name').value = savedName;
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const pack = JSON.parse(raw);
    if (pack && pack.title && pack.summary && Array.isArray(pack.keyTerms)) {
      showPack(pack, { restored: true, silent: true });
      return true;
    }
  } catch (_) {}
  return false;
}

function renderFlashcard() {
  const cards = state.pack?.flashcards || [];
  if (!cards.length) {
    $('#card-counter').textContent = 'No flashcards available';
    $('#card-progress').textContent = '0 / 0';
    $('#card-question').textContent = 'The material did not contain enough concepts for flashcards.';
    $('#card-answer').textContent = 'Try another topic or clearer notes.';
    $('#flashcard').disabled = true;
    $('#review-card').disabled = true;
    $('#got-card').disabled = true;
    return;
  }
  const card = cards[state.activeCard];
  $('#card-counter').textContent = `Card ${state.activeCard + 1}`;
  $('#card-progress').textContent = `${state.activeCard + 1} / ${cards.length}`;
  $('#card-question').textContent = card.question;
  $('#card-answer').textContent = card.answer;
  $('#flashcard').disabled = false;
  $('#review-card').disabled = false;
  $('#got-card').disabled = false;
  $('#flashcard').classList.remove('flipped');
}

function advanceCard() {
  if (!state.pack?.flashcards?.length) return;
  state.activeCard = (state.activeCard + 1) % state.pack.flashcards.length;
  renderFlashcard();
}

function renderQuiz() {
  const quiz = state.pack?.quiz || [];
  if (!quiz.length) {
    $('#quiz-count').textContent = 'No practice questions available';
    $('#quiz-score').textContent = '0 correct';
    $('#quiz-question').textContent = 'The material did not contain enough content to build a quiz.';
    $('#quiz-options').replaceChildren();
    $('#quiz-feedback').textContent = 'Try another topic and generate a new study pack.';
    $('#toggle-explanation').hidden = true;
    $('#quiz-explanation').hidden = true;
    $('#next-question').disabled = true;
    if ($('#prev-question')) $('#prev-question').disabled = true;
    return;
  }

  if (state.quizCompleted) {
    finishQuiz('Quiz completed!');
    return;
  }

  const item = quiz[state.activeQuiz];
  const isLast = state.activeQuiz === quiz.length - 1;
  state.answered = false;

  const prevBtn = $('#prev-question');
  if (prevBtn) prevBtn.disabled = state.activeQuiz === 0;

  const nextBtn = $('#next-question');
  if (nextBtn) {
    nextBtn.disabled = false;
    nextBtn.textContent = isLast ? 'Finish quiz ✓' : 'Next question →';
  }

  $('#quiz-count').textContent = `Question ${state.activeQuiz + 1} of ${quiz.length}`;
  $('#quiz-score').textContent = `${state.score} correct`;
  $('#quiz-question').textContent = item.question;
  $('#quiz-feedback').textContent = '';
  $('#toggle-explanation').hidden = true;
  $('#toggle-explanation').textContent = 'Show explanation';
  $('#quiz-explanation').hidden = true;
  $('#quiz-explanation').textContent = item.explanation;

  const options = $('#quiz-options');
  options.replaceChildren(
    ...item.options.map((option, index) => {
      const label = document.createElement('label');
      label.className = 'option';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'quiz-option';
      radio.value = String(index);
      const text = document.createElement('span');
      text.textContent = option;
      radio.addEventListener('change', () => gradeQuiz(index));
      label.append(radio, text);
      return label;
    })
  );

  const savedChoice = state.quizAnswers[state.activeQuiz];
  if (savedChoice !== undefined) {
    state.answered = true;
    const labels = [...options.querySelectorAll('.option')];
    labels.forEach((label, optionIndex) => {
      const radio = label.querySelector('input');
      radio.disabled = true;
      if (optionIndex === savedChoice) radio.checked = true;
      if (optionIndex === item.correctIndex) label.classList.add('correct');
      if (optionIndex === savedChoice && savedChoice !== item.correctIndex) label.classList.add('incorrect');
    });
    $('#quiz-feedback').textContent = savedChoice === item.correctIndex
      ? 'Correct — steady progress.'
      : 'Not quite. Read the note below and continue.';
    $('#toggle-explanation').hidden = false;
  }
}

function gradeQuiz(index) {
  if (state.answered || state.quizCompleted) return;
  state.answered = true;
  state.quizAnswers[state.activeQuiz] = index;
  const item = state.pack.quiz[state.activeQuiz];
  const labels = [...$('#quiz-options').querySelectorAll('.option')];
  labels.forEach((label, optionIndex) => {
    const radio = label.querySelector('input');
    radio.disabled = true;
    if (optionIndex === item.correctIndex) label.classList.add('correct');
    if (optionIndex === index && index !== item.correctIndex) label.classList.add('incorrect');
  });
  const correct = index === item.correctIndex;
  if (correct) state.score += 1;
  $('#quiz-score').textContent = `${state.score} correct`;
  $('#quiz-feedback').textContent = correct ? 'Correct — steady progress.' : 'Not quite. Read the note below and continue.';
  $('#toggle-explanation').hidden = false;
}

function showOfflineMessage() {
  clearAllWarnings();
  const savedHint = hasSavedPack()
    ? ' Your previously saved pack is still stored on this device if you want to review it.'
    : '';
  setStatus(`Your internet connection is off. Check your network and try again.${savedHint}`, true);
}

async function fetchNewQuizSet() {
  const courseOrTopic = ($('#course')?.value || '').trim() || state.pack?.title || '';
  if (!courseOrTopic) {
    throw new Error('Missing topic or course name to generate new questions.');
  }

  const effectiveSessionMode = state.roomCode ? 'shared' : state.sessionMode;
  const existingQuizCount = Array.isArray(state.pack?.quiz) ? state.pack.quiz.length : 0;
  const requestedCount = existingQuizCount > 0
    ? existingQuizCount
    : Number($('#question-count-select')?.value || (effectiveSessionMode === 'shared' ? 35 : 10));

  const data = new FormData();
  data.set('mode', state.mode);
  data.set('studyDepth', state.studyDepth);
  data.set('sessionMode', effectiveSessionMode);
  data.set('questionCount', String(requestedCount));
  data.set('course', courseOrTopic);
  const context = $('#topic-context')?.value?.trim();
  if (context) data.set('topicContext', context);
  data.set('examDate', $('#exam-date')?.value || '');
  data.set('examType', $('#exam-type')?.value || '');
  data.set('pastedNotes', state.mode === 'notes' ? ($('#pasted-notes')?.value?.trim() || '') : '');
  data.set('consent', 'true');
  if (state.mode === 'notes' && state.files.length) {
    state.files.forEach(file => data.append('files', file, file.name));
  }

  const response = await fetchWithTimeout('/api/study-pack', { method: 'POST', body: data });
  const rawText = await response.text();
  let body = {};
  if (rawText) {
    try {
      body = JSON.parse(rawText);
    } catch (_) {
      throw new Error('Could not reach the Exam Sprint server or your connection is unstable. Check your network and try again.');
    }
  }
  if (!response.ok) {
    throw new Error(body.error || 'Could not generate a new set of questions.');
  }
  if (!Array.isArray(body.quiz) || !body.quiz.length) {
    throw new Error('No new questions were returned for this topic or notes.');
  }

  return balanceQuizOptions(body.quiz);
}

async function getOrCreateSharedRoundQuiz(nextRound) {
  const code = encodeURIComponent(state.roomCode);
  const existingRes = await fetchWithTimeout(`/api/shared-packs/${code}/quiz-sets/${nextRound}`);
  if (existingRes.ok) {
    const existingData = await existingRes.json();
    if (Array.isArray(existingData.quiz) && existingData.quiz.length) {
      return balanceQuizOptions(existingData.quiz);
    }
  }

  const generatedQuiz = await fetchNewQuizSet();
  const saveRes = await fetchWithTimeout(`/api/shared-packs/${code}/quiz-sets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roundNumber: nextRound, quiz: generatedQuiz })
  });
  const savedData = await saveRes.json();
  if (!saveRes.ok) {
    throw new Error(savedData.error || 'Could not save the new question set for this room.');
  }
  return balanceQuizOptions(savedData.quiz);
}

async function submitPack(event) {
  event.preventDefault();
  clearAllWarnings();

  const courseOrTopic = $('#course').value.trim();
  if (courseOrTopic.length < 2) {
    return setStatus(
      state.mode === 'topic' ? 'Enter a topic to study (at least 2 characters).' : 'Enter your course name.',
      true
    );
  }
  if (state.mode === 'notes' && !state.files.length && !$('#pasted-notes').value.trim()) {
    return setStatus('Add a note, image, PDF, text file, or paste your notes.', true);
  }
  if (!$('#consent').checked) {
    return setStatus('Confirm that you have permission to upload these materials.', true);
  }

  if (!navigator.onLine) {
    return showOfflineMessage();
  }

  $('#loading').hidden = false;
  $('#submit').disabled = true;

  const requestedCount = Number($('#question-count-select')?.value || (state.sessionMode === 'shared' ? 35 : 10));

  const data = new FormData();
  data.set('mode', state.mode);
  data.set('studyDepth', state.studyDepth);
  data.set('sessionMode', state.sessionMode);
  data.set('questionCount', String(requestedCount));
  data.set('course', courseOrTopic);
  const context = $('#topic-context')?.value?.trim();
  if (context) data.set('topicContext', context);
  data.set('examDate', $('#exam-date').value);
  data.set('examType', $('#exam-type').value);
  data.set('pastedNotes', state.mode === 'notes' ? $('#pasted-notes').value.trim() : '');
  data.set('consent', 'true');
  if (state.mode === 'notes') {
    state.files.forEach(file => data.append('files', file, file.name));
  }

  try {
    const response = await fetchWithTimeout('/api/study-pack', { method: 'POST', body: data });
    const rawText = await response.text();
    let body = {};
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch (_) {
        if (!response.ok) {
          throw new Error('Could not reach the Exam Sprint server or your connection is unstable. Check your network and try again.');
        }
        throw new Error('Received an invalid response from the server. Please try again.');
      }
    }
    if (!response.ok) {
      const serverMsg = body.error || 'Could not create this study pack.';
      if (/timeout|connect|network|offline|etimedout|econnreset|enotfound/i.test(serverMsg)) {
        throw new Error('Could not reach the Exam Sprint server or your connection timed out. Check your network and try again.');
      }
      throw new Error(serverMsg);
    }
    showPack(body);
  } catch (error) {
    const msg = error?.message || '';
    const isNetworkError =
      !navigator.onLine ||
      error?.name === 'TypeError' ||
      /network|failed to fetch|load failed|offline|internet connection|timed out|connect|server/i.test(msg);

    if (isNetworkError && !navigator.onLine) {
      showOfflineMessage();
    } else {
      setStatus(msg || 'Could not create this study pack. Your inputs are still here—try again.', true);
    }
  } finally {
    $('#loading').hidden = true;
    $('#submit').disabled = false;
  }
}

function updateOnlineStatus() {
  const dot = document.querySelector('.status-dot');
  if (!dot) return;
  if (navigator.onLine) {
    dot.innerHTML = '<i></i> Ready';
    dot.style.color = '';
  } else {
    dot.innerHTML = '<i style="background:#d97706"></i> Offline';
    dot.style.color = 'var(--muted)';
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);
updateOnlineStatus();

$('#depth-cram-btn')?.addEventListener('click', () => setStudyDepth('cram'));
$('#depth-indepth-btn')?.addEventListener('click', () => setStudyDepth('indepth'));
$('#mode-topic-btn')?.addEventListener('click', () => setMode('topic'));
$('#mode-notes-btn')?.addEventListener('click', () => setMode('notes'));
$('#session-solo-btn')?.addEventListener('click', () => setSessionMode('solo'));
$('#session-shared-btn')?.addEventListener('click', () => setSessionMode('shared'));

['#course', '#exam-date', '#exam-type', '#pasted-notes'].forEach(selector => {
  $(selector)?.addEventListener('input', () => {
    updateHeader();
    if (statusEl?.classList.contains('status-error')) setStatus('', false);
  });
});

['#participant-name', '#join-room-code'].forEach(selector => {
  $(selector)?.addEventListener('input', () => {
    setJoinStatus('', false);
    setScoreStatus('', false);
  });
});

$('#choose-files')?.addEventListener('click', () => fileInput.click());
$('#snap-notes')?.addEventListener('click', () => cameraInput.click());
fileInput?.addEventListener('change', () => {
  addFiles(fileInput.files);
  fileInput.value = '';
});
cameraInput?.addEventListener('change', () => {
  addFiles(cameraInput.files);
  cameraInput.value = '';
});

const dropzone = $('#dropzone');
if (dropzone) {
  ['dragenter', 'dragover'].forEach(type =>
    dropzone.addEventListener(type, event => {
      event.preventDefault();
      dropzone.classList.add('dragging');
    })
  );
  ['dragleave', 'drop'].forEach(type =>
    dropzone.addEventListener(type, event => {
      event.preventDefault();
      dropzone.classList.remove('dragging');
    })
  );
  dropzone.addEventListener('drop', event => addFiles(event.dataTransfer.files));
  dropzone.addEventListener('click', event => {
    if (event.target.closest('button')) return;
    fileInput.click();
  });
  dropzone.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
}

form?.addEventListener('submit', submitPack);
document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => switchTab(button.dataset.tab)));
$('#flashcard')?.addEventListener('click', () => $('#flashcard').classList.toggle('flipped'));
$('#review-card')?.addEventListener('click', advanceCard);
$('#got-card')?.addEventListener('click', advanceCard);

$('#prev-question')?.addEventListener('click', () => {
  if (!state.pack?.quiz?.length || state.quizCompleted) return;
  if (state.activeQuiz > 0) {
    state.activeQuiz -= 1;
    renderQuiz();
  }
});

$('#next-question')?.addEventListener('click', async () => {
  if (!state.pack?.quiz?.length) return;
  if (state.quizCompleted) {
    const nextBtn = $('#next-question');
    if (nextBtn) {
      nextBtn.disabled = true;
      nextBtn.textContent = 'Generating questions...';
    }
    try {
      const nextRound = state.quizRound + 1;
      state.pack.quiz = state.roomCode
        ? await getOrCreateSharedRoundQuiz(nextRound)
        : await fetchNewQuizSet();
      state.quizRound = nextRound;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state.pack));
      } catch (_) {}
      state.quizCompleted = false;
      state.quizActive = false;
      startFreshQuiz(state.timerSeconds);
    } catch (err) {
      if ($('#quiz-feedback')) {
        $('#quiz-feedback').textContent = err.message || 'Could not load a new set of questions.';
      }
    } finally {
      if (state.quizCompleted && nextBtn) {
        nextBtn.disabled = false;
        nextBtn.textContent = 'New set of questions';
      }
    }
    return;
  }
  if (state.activeQuiz < state.pack.quiz.length - 1) {
    state.activeQuiz += 1;
    renderQuiz();
  } else {
    finishQuiz('Quiz completed!');
  }
});

$('#toggle-explanation')?.addEventListener('click', () => {
  const explanation = $('#quiz-explanation');
  explanation.hidden = !explanation.hidden;
  $('#toggle-explanation').textContent = explanation.hidden ? 'Show explanation' : 'Hide explanation';
});

$('#save-local')?.addEventListener('click', () => {
  if (!state.pack) return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.pack));
  $('#save-status').textContent = 'Saved on this device.';
});

$('#share-pack-btn')?.addEventListener('click', async () => {
  const btn = $('#share-pack-btn');
  if (btn) btn.disabled = true;
  try {
    const msg = await shareCurrentPack();
    $('#save-status').textContent = msg;
  } catch (err) {
    $('#save-status').textContent = err.message || 'Could not create share code.';
  } finally {
    if (btn) btn.disabled = false;
  }
});

$('#join-room-btn')?.addEventListener('click', async () => {
  try {
    setJoinStatus('Joining room...', false);
    await joinSharedRoom($('#join-room-code')?.value, $('#participant-name')?.value);
    setJoinStatus(`Joined room ${state.roomCode}.`, false);
  } catch (err) {
    setJoinStatus(err.message || 'Could not join room.', true);
  }
});

$('#start-timed-quiz-btn')?.addEventListener('click', () => {
  const raw = $('#timer-select')?.value;
  startFreshQuiz(raw ? Number(raw) : null);
});

$('#timer-select')?.addEventListener('change', () => {
  if (state.quizActive || state.quizCompleted) return;
  const raw = $('#timer-select')?.value;
  startFreshQuiz(raw ? Number(raw) : null);
});

$('#submit-score-btn')?.addEventListener('click', async () => {
  try {
    await submitQuizScore();
    setScoreStatus(`Score posted to room ${state.roomCode}!`, false);
  } catch (err) {
    setScoreStatus(err.message || 'Could not post score.', true);
  }
});

$('#refresh-leaderboard-btn')?.addEventListener('click', async () => {
  await refreshLeaderboard();
});

$('#open-chat-room-btn')?.addEventListener('click', () => {
  const drawer = $('#chat-drawer');
  if (!drawer || !state.roomCode) return;
  if (state.quizActive && !state.quizCompleted) return;
  drawer.hidden = false;
  renderChatMessages();
  $('#chat-input')?.focus();
});

$('#close-chat-btn')?.addEventListener('click', () => {
  const drawer = $('#chat-drawer');
  if (!drawer) return;
  drawer.hidden = true;
  drawer.classList.remove('fullscreen');
});

$('#chat-fullscreen-btn')?.addEventListener('click', () => {
  const drawer = $('#chat-drawer');
  const btn = $('#chat-fullscreen-btn');
  if (!drawer) return;
  const isFull = drawer.classList.toggle('fullscreen');
  if (btn) btn.textContent = isFull ? 'Exit full screen' : 'Full screen';
});

$('#chat-form')?.addEventListener('submit', event => {
  event.preventDefault();
  const input = $('#chat-input');
  const text = input?.value?.trim();
  if (!text || !chatSocket || chatSocket.readyState !== 1) return;
  const sender = ($('#participant-name')?.value || state.participantName || 'Student').trim();
  chatSocket.send(JSON.stringify({ type: 'chat_message', sender, text }));
  input.value = '';
});

$('#print-pack')?.addEventListener('click', () => window.print());

$('#new-pack')?.addEventListener('click', () => {
  stopQuizTimer();
  disconnectChatSocket();
  clearAllWarnings();
  state.roomCode = null;
  state.quizActive = false;
  state.chatMessages = [];
  syncChatVisibility();
  $('#workspace').hidden = true;
  $('#setup-card').hidden = false;
  state.files = [];
  renderFiles();
  setStudyDepth(state.studyDepth);
  setMode(state.mode);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

setStudyDepth('cram');
setMode('topic');
setSessionMode('solo');
updateHeader();
restoreSavedPack();
mountFlashcardArcade('#flashcard-arcade', () => state.pack);
