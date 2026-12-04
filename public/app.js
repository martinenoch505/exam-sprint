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
  timerSeconds: 300, // default 5 mins when timed, or null for untimed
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
