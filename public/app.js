const $ = selector => document.querySelector(selector);

const state = {
  mode: 'topic',
  studyDepth: 'cram',
  sessionMode: 'solo', // 'solo' | 'shared'
  files: [],
  pack: null,
  activeCard: 0,
  activeQuiz: 0,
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

  const locked = isShared && !state.quizActive && !state.quizCompleted;
  if (lockBanner) lockBanner.hidden = !locked;
  if (quizStage) quizStage.hidden = locked;
  if (footerActions) footerActions.hidden = locked;

  if (startBtn) {
    startBtn.hidden = isShared && state.quizActive && !state.quizCompleted;
    startBtn.textContent = state.quizActive ? 'Restart / start timer' : 'Start quiz';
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
    nextBtn.textContent = 'Restart quiz';
    nextBtn.disabled = Boolean(state.roomCode);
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
  const res = await fetch('/api/shared-packs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pack: state.pack })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not create share code.');

  state.roomCode = data.code;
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

  const res = await fetch(`/api/shared-packs/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not join shared room.');

  state.roomCode = data.code;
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

  const res = await fetch(`/api/shared-packs/${encodeURIComponent(state.roomCode)}/scores`, {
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
  const res = await fetch(`/api/shared-packs/${encodeURIComponent(state.roomCode)}`);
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
