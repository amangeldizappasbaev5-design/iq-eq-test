const config = window.TEST_APP_CONFIG;
const questionBank = window.QUESTION_BANK;

if (!config || !Array.isArray(questionBank)) {
  throw new Error("config.js yoki questions.js yuklanmadi.");
}

const STORAGE_KEY = config.storageKey;
const PROFILE_STORAGE_KEY = config.profileStorageKey || "iq-eq-profile-v2";
const THEME_STORAGE_KEY = config.themeStorageKey || "iq-eq-theme-v1";
const CLIENT_STORAGE_KEY = config.clientStorageKey || "iq-eq-client-v1";
const PARTICIPANT_MAP_KEY = config.participantMapStorageKey || "iq-eq-participants-v1";
const LEADERBOARD_REFRESH_MS = Number(config.leaderboardRefreshMs) || 15000;

const screens = document.querySelectorAll(".screen");
const testOptions = document.querySelectorAll(".test-option");
const ageGroupSelect = document.getElementById("ageGroup");
const leaderboardAgeFilter = document.getElementById("leaderboardAgeFilter");
const profileError = document.getElementById("profileError");
const welcomeError = document.getElementById("welcomeError");

const navTestButton = document.getElementById("navTestButton");
const navLeaderboardButton = document.getElementById("navLeaderboardButton");
const leaderboardCountBadge = document.getElementById("leaderboardCountBadge");

let profile = null;
let testType = "iq";
let testQuestions = [];
let answers = [];
let current = 0;
let secondsRemaining = 0;
let timerId = null;
let deadlineAt = null;
let timedOut = false;

let activeScreenId = "profileScreen";
let lastNonLeaderboardScreen = "profileScreen";
let profileEditReturnScreen = "welcomeScreen";

let currentAttempt = null;
let resultSubmitted = false;
let lastSyncInfo = null;

let resolvedApiBase = null;
let leaderboardPollId = null;
let leaderboardEventSource = null;
let leaderboardState = {
  storageMode: "local-server",
  totalParticipants: 0,
  updatedAt: null,
  entries: []
};

// Populate age group selects
config.groupOrder.forEach(value => {
  const group = config.groups[value];
  if (!group) throw new Error(`“${value}” yosh guruhi sozlamalarda topilmadi.`);

  const option = document.createElement("option");
  option.value = value;
  option.textContent = group.label;
  ageGroupSelect.appendChild(option);

  if (leaderboardAgeFilter) {
    const filterOpt = document.createElement("option");
    filterOpt.value = value;
    filterOpt.textContent = group.label;
    leaderboardAgeFilter.appendChild(filterOpt);
  }
});

// Theme initialization (dark + neon green default)
function initTheme() {
  let savedTheme = null;
  try {
    savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {}
  const useDark = savedTheme ? savedTheme === "dark" : true;
  document.body.classList.toggle("dark", useDark);
}

function generateUuid() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
    const rand = (Math.random() * 16) | 0;
    const val = char === "x" ? rand : (rand & 0x3) | 0x8;
    return val.toString(16);
  });
}

function getOrCreateClientId() {
  try {
    let id = localStorage.getItem(CLIENT_STORAGE_KEY);
    if (id && /^[a-zA-Z0-9._-]{8,80}$/.test(id)) return id;
    id = generateUuid();
    localStorage.setItem(CLIENT_STORAGE_KEY, id);
    return id;
  } catch {
    return generateUuid();
  }
}

function getParticipantMap() {
  try {
    const raw = localStorage.getItem(PARTICIPANT_MAP_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveParticipantMap(map) {
  try {
    localStorage.setItem(PARTICIPANT_MAP_KEY, JSON.stringify(map));
  } catch {}
}

function getDisplayName(prof = profile) {
  if (!prof) return "";
  const nick = typeof prof.nickname === "string" ? prof.nickname.trim() : "";
  if (nick.length >= 2) return nick;
  return `${prof.firstName} ${prof.lastName}`.trim();
}

function getParticipantKey(prof = profile) {
  if (!prof) return "";
  return `${getDisplayName(prof).toLowerCase()}::${prof.group}`;
}

function getParticipantIdForProfile(prof = profile) {
  if (!prof) return "";
  const map = getParticipantMap();
  const key = getParticipantKey(prof);
  if (map[key]) return map[key];
  const id = `p_${generateUuid()}`;
  map[key] = id;
  saveParticipantMap(map);
  return id;
}

function getMyParticipantIds() {
  return new Set(Object.values(getParticipantMap()));
}

function saveStoredProfile(prof) {
  if (!prof) return;
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(prof));
  } catch {}
}

function loadStoredProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.firstName === "string" &&
      typeof parsed.lastName === "string" &&
      config.groups[parsed.group] &&
      ["Ayol", "Erkak"].includes(parsed.gender)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveApiBase() {
  if (resolvedApiBase !== null) return resolvedApiBase;
  const configured = typeof config.apiBaseUrl === "string" ? config.apiBaseUrl.trim().replace(/\/+$/, "") : "";
  if (configured) {
    resolvedApiBase = configured;
    return resolvedApiBase;
  }

  const isLocalHost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (window.location.protocol !== "file:") {
    try {
      const probe = await fetch("/api/health", { cache: "no-store" });
      if (probe.ok) {
        resolvedApiBase = "";
        return resolvedApiBase;
      }
    } catch {}
  }

  if (isLocalHost || window.location.protocol === "file:") {
    try {
      const localProbe = await fetch("http://localhost:3000/api/health", { cache: "no-store" });
      if (localProbe.ok) {
        resolvedApiBase = "http://localhost:3000";
        return resolvedApiBase;
      }
    } catch {}
  }

  resolvedApiBase = "";
  return resolvedApiBase;
}

async function apiRequest(path, options = {}) {
  const base = await resolveApiBase();
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.error || `Server xatosi (${response.status})`);
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return data;
}

testOptions.forEach(option => {
  option.addEventListener("click", () => {
    testOptions.forEach(item => {
      item.classList.remove("selected");
      item.setAttribute("aria-checked", "false");
    });
    option.classList.add("selected");
    option.setAttribute("aria-checked", "true");
    testType = option.dataset.type;
    updateTestInstructions();
    saveSession("welcome");
  });
});

function showScreen(id) {
  screens.forEach(screen => screen.classList.remove("active"));
  document.getElementById(id).classList.add("active");
  activeScreenId = id;

  if (id !== "leaderboardScreen") {
    lastNonLeaderboardScreen = id;
    stopLeaderboardAutoRefresh();
  } else {
    startLeaderboardAutoRefresh();
  }

  if (navTestButton && navLeaderboardButton) {
    const onLeaderboard = id === "leaderboardScreen";
    navLeaderboardButton.classList.toggle("active", onLeaderboard);
    navTestButton.classList.toggle("active", !onLeaderboard);
  }
}

function shuffle(items) {
  const shuffled = items.slice();
  for (let index = shuffled.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function saveSession(screen) {
  const session = {
    profile,
    testType,
    testQuestions,
    answers,
    current,
    secondsRemaining,
    deadlineAt,
    timedOut,
    currentAttempt,
    resultSubmitted,
    lastSyncInfo,
    screen
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch (error) {
    console.error("Test holatini localStorage-ga saqlab bo‘lmadi.", error);
    profileError.textContent = "Brauzer test javoblarini saqlay olmadi.";
  }
}

function clearSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.error("Saqlangan test holatini o‘chirib bo‘lmadi.", error);
  }
}

function updateActiveProfileBanner() {
  const banner = document.getElementById("activeProfileBanner");
  if (!banner) return;
  if (!profile || !config.groups[profile.group]) {
    banner.hidden = true;
    return;
  }
  const displayName = getDisplayName(profile);
  const fullName = `${profile.firstName} ${profile.lastName}`;
  document.getElementById("activeProfileName").textContent =
    displayName !== fullName ? `${displayName} (${fullName})` : fullName;
  document.getElementById("activeProfileMeta").textContent =
    `${config.groups[profile.group].label} • ${profile.gender}`;
  banner.hidden = false;
}

function fillProfileForm(prof) {
  const formEl = document.getElementById("profileForm");
  formEl.reset();
  if (!prof) return;
  document.getElementById("firstName").value = prof.firstName || "";
  document.getElementById("lastName").value = prof.lastName || "";
  document.getElementById("nickname").value = prof.nickname || "";
  if (prof.group && config.groups[prof.group]) {
    ageGroupSelect.value = prof.group;
  }
  if (prof.gender) {
    const radio = formEl.querySelector(`input[name="gender"][value="${prof.gender}"]`);
    if (radio) radio.checked = true;
  }
}

function openProfileEditor(returnScreen = "welcomeScreen") {
  profileEditReturnScreen = returnScreen;
  fillProfileForm(profile);
  profileError.textContent = "";
  const hasProfile = Boolean(profile && config.groups[profile.group]);
  document.getElementById("cancelProfileEditButton").hidden = !hasProfile;
  document.getElementById("profileHeadingTitle").textContent = hasProfile
    ? "Ma’lumotlarni tahrirlash"
    : "Sizni tanishtiring";
  document.getElementById("profileHeadingDesc").textContent = hasProfile
    ? "Ism, taxallus, yosh guruhi yoki jinsingizni o‘zgartirishingiz mumkin."
    : "Ma’lumotlaringizga mos IQ va EQ savollari tayyorlanadi.";
  showScreen("profileScreen");
}

function restoreSession() {
  let saved = null;
  try {
    const serialized = localStorage.getItem(STORAGE_KEY);
    if (serialized) saved = JSON.parse(serialized);
  } catch (error) {
    console.error("Saqlangan test holatini o‘qib bo‘lmadi.", error);
    profileError.textContent = "Saqlangan test holatini o‘qib bo‘lmadi. Yangi test boshlang.";
    clearSession();
  }

  const fallbackProfile = loadStoredProfile();

  if (!saved || typeof saved !== "object") {
    if (fallbackProfile) {
      profile = fallbackProfile;
      updateActiveProfileBanner();
      updateTestMetadata();
      showScreen("welcomeScreen");
      saveSession("welcome");
    } else {
      openProfileEditor("welcomeScreen");
    }
    return;
  }

  profile = saved.profile || fallbackProfile || null;
  if (profile) saveStoredProfile(profile);

  testType = saved.testType === "eq" ? "eq" : "iq";
  testQuestions = Array.isArray(saved.testQuestions) ? saved.testQuestions : [];
  const savedAnswers = Array.isArray(saved.answers) ? saved.answers : [];
  answers = testQuestions.map((question, index) => {
    const answer = savedAnswers[index];
    return Number.isInteger(answer) && answer >= 0 && answer < question.choices.length
      ? answer
      : null;
  });
  current = Number.isInteger(saved.current) ? saved.current : 0;
  deadlineAt = Number.isFinite(saved.deadlineAt) ? saved.deadlineAt : null;
  timedOut = saved.timedOut === true;
  currentAttempt = saved.currentAttempt || null;
  resultSubmitted = saved.resultSubmitted === true;
  lastSyncInfo = saved.lastSyncInfo || null;
  selectTestType(testType);
  updateActiveProfileBanner();

  if (saved.screen === "quiz" && profile && testQuestions.length > 0) {
    current = Math.min(Math.max(current, 0), testQuestions.length - 1);
    if (getTimerConfig().enabled && deadlineAt === null && Number.isFinite(saved.secondsRemaining)) {
      deadlineAt = Date.now() + Math.max(0, saved.secondsRemaining) * 1000;
    }
    if (getTimerConfig().enabled) {
      secondsRemaining = getSecondsRemaining();
      if (secondsRemaining <= 0) {
        finishTest(true);
        return;
      }
    } else {
      deadlineAt = null;
      secondsRemaining = 0;
    }
    document.getElementById("quizLabel").textContent =
      `${testType.toUpperCase()} TEST • ${profile.firstName}`;
    showScreen("quizScreen");
    updateQuizTimerVisibility();
    renderQuestion();
    startTimer();
  } else if (saved.screen === "result" && profile && testQuestions.length > 0) {
    showResult(timedOut, { fromRestore: true });
  } else if (profile) {
    updateTestMetadata();
    showScreen("welcomeScreen");
  } else {
    openProfileEditor("welcomeScreen");
  }
}

function selectTestType(type) {
  testOptions.forEach(option => {
    const selected = option.dataset.type === type;
    option.classList.toggle("selected", selected);
    option.setAttribute("aria-checked", String(selected));
  });
}

function getTimerConfig(type = testType) {
  const timer = config.timers[type];
  if (!timer || typeof timer.enabled !== "boolean" || !Number.isFinite(timer.minutes) || timer.minutes < 0) {
    throw new Error(`${type.toUpperCase()} taymer sozlamasi noto‘g‘ri.`);
  }
  return timer;
}

function getSecondsRemaining() {
  if (deadlineAt === null) return 0;
  return Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000));
}

function getActiveQuestionBank() {
  if (!profile || !config.groups[profile.group]) {
    throw new Error("Yosh guruhi tanlanmagan yoki sozlanmagan.");
  }
  const bank = questionBank.filter(question =>
    question.group === profile.group && question.type === testType
  );
  if (bank.length === 0) {
    throw new Error(`${config.groups[profile.group].label} uchun ${testType.toUpperCase()} savollari topilmadi.`);
  }
  bank.forEach(question => {
    if (!Array.isArray(question.options) || question.options.length < 2) {
      throw new Error(`“${question.question}” savolining javob variantlari noto‘g‘ri.`);
    }
    if (testType === "iq" && (
      !Number.isInteger(question.correctIndex) ||
      question.correctIndex < 0 ||
      question.correctIndex >= question.options.length ||
      !config.iqDifficultyPoints[question.difficulty] ||
      !config.iqCategories[question.category]
    )) {
      throw new Error(`“${question.question}” IQ savolining kategoriyasi, qiyinligi yoki javobi noto‘g‘ri.`);
    }
    if (testType === "eq" && (
      !config.eqDimensions[question.category] ||
      !Array.isArray(question.scores) ||
      question.scores.length !== question.options.length ||
      question.scores.some(score => !Number.isInteger(score) || score < 1 || score > 4)
    )) {
      throw new Error(`“${question.question}” EQ savolining yo‘nalishi yoki ballari noto‘g‘ri.`);
    }
  });
  return bank;
}

function prepareQuestions() {
  return shuffle(getActiveQuestionBank()).map(question => {
    const choices = question.options.map((text, index) => ({
      text,
      correct: question.type === "iq" && question.correctIndex === index,
      score: question.type === "eq" ? question.scores[index] : null
    }));
    return { ...question, choices: shuffle(choices) };
  });
}

function updateQuizTimerVisibility() {
  document.querySelector(".timer").hidden = !getTimerConfig().enabled;
}

function updateTestMetadata() {
  ["iq", "eq"].forEach(type => {
    const count = profile
      ? questionBank.filter(question => question.group === profile.group && question.type === type).length
      : 0;
    document.getElementById(`${type}TestMeta`).textContent =
      `${count} savol • ${getTimerConfig(type).enabled ? `${getTimerConfig(type).minutes} daqiqa` : "vaqt cheklovisiz"}`;
  });
  updateTestInstructions();
}

function updateTestInstructions() {
  const timer = getTimerConfig();
  const count = profile
    ? questionBank.filter(question => question.group === profile.group && question.type === testType).length
    : 0;
  document.getElementById("testInstructions").hidden = !profile;
  document.getElementById("testInstructions").textContent = timer.enabled
    ? `Sizda ${count} ta savol va ${timer.minutes} daqiqa vaqt bor.`
    : `Sizda ${count} ta savol bor. Vaqt cheklovi yo‘q.`;
}

async function issueServerAttemptToken() {
  if (testType !== "iq" || !profile) return;
  try {
    const attempt = await apiRequest("/api/attempt/start", {
      method: "POST",
      body: JSON.stringify({
        clientId: getOrCreateClientId(),
        participantId: getParticipantIdForProfile(profile),
        ageGroup: profile.group
      })
    });
    currentAttempt = attempt;
    saveSession(activeScreenId === "quizScreen" ? "quiz" : "result");
  } catch (error) {
    console.warn("Reyting urinish tokenini olishda xatolik:", error.message);
    currentAttempt = null;
  }
}

function startTest() {
  if (!profile) {
    openProfileEditor("welcomeScreen");
    profileError.textContent = "Avval shaxsiy ma’lumotlarni to‘ldiring.";
    return;
  }

  try {
    testQuestions = prepareQuestions();
  } catch (error) {
    console.error("Test savollarini tayyorlashda xatolik.", error);
    welcomeError.textContent = error.message;
    return;
  }

  welcomeError.textContent = "";
  current = 0;
  answers = [];
  timedOut = false;
  currentAttempt = null;
  resultSubmitted = false;
  lastSyncInfo = null;

  const timer = getTimerConfig();
  deadlineAt = timer.enabled ? Date.now() + timer.minutes * 60 * 1000 : null;
  secondsRemaining = timer.enabled ? timer.minutes * 60 : 0;
  document.getElementById("quizLabel").textContent =
    `${testType.toUpperCase()} TEST • ${profile.firstName}`;
  updateQuizTimerVisibility();
  showScreen("quizScreen");
  renderQuestion();
  startTimer();
  saveSession("quiz");

  if (testType === "iq") {
    issueServerAttemptToken();
  }
}

function startTimer() {
  clearInterval(timerId);
  if (!getTimerConfig().enabled) return;
  updateTimerText();
  timerId = setInterval(() => {
    secondsRemaining = getSecondsRemaining();
    updateTimerText();
    saveSession("quiz");
    if (secondsRemaining <= 0) finishTest(true);
  }, 1000);
}

function updateTimerText() {
  const timer = document.querySelector(".timer");
  secondsRemaining = getTimerConfig().enabled ? getSecondsRemaining() : 0;
  document.getElementById("timer").textContent = formatTime(secondsRemaining);
  timer.classList.toggle("urgent", getTimerConfig().enabled && secondsRemaining <= 60);
}

function renderQuestion() {
  const question = testQuestions[current];
  if (!question) return;

  const answeredCount = answers.filter(answer => Number.isInteger(answer)).length;
  document.getElementById("questionNumber").textContent =
    `Savol ${current + 1}/${testQuestions.length} • ${answeredCount}/${testQuestions.length} javob`;
  document.getElementById("questionText").textContent = question.question;
  document.getElementById("progressFill").style.width =
    `${((current + 1) / testQuestions.length) * 100}%`;
  document.getElementById("backButton").disabled = current === 0;
  document.getElementById("backButton").style.visibility = current === 0 ? "hidden" : "visible";

  const answersWrap = document.getElementById("answers");
  answersWrap.replaceChildren();
  question.choices.forEach((choice, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "answer";
    button.textContent = choice.text;
    button.setAttribute("aria-pressed", String(answers[current] === index));
    if (answers[current] === index) button.classList.add("selected");
    button.addEventListener("click", () => {
      answers[current] = index;
      answersWrap.querySelectorAll(".answer").forEach(answer => {
        answer.classList.remove("selected");
        answer.setAttribute("aria-pressed", "false");
      });
      button.classList.add("selected");
      button.setAttribute("aria-pressed", "true");
      updateProgress();
      document.getElementById("nextButton").disabled = false;
      saveSession("quiz");
    });
    answersWrap.appendChild(button);
  });

  const nextButton = document.getElementById("nextButton");
  nextButton.disabled = !Number.isInteger(answers[current]);
  nextButton.firstChild.textContent =
    current === testQuestions.length - 1 ? "Natijani ko‘rish " : "Keyingi savol ";
  updateTimerText();
}

function updateProgress() {
  const answeredCount = answers.filter(answer => Number.isInteger(answer)).length;
  document.getElementById("questionNumber").textContent =
    `Savol ${current + 1}/${testQuestions.length} • ${answeredCount}/${testQuestions.length} javob`;
}

function difficultyPoints(question) {
  return config.iqDifficultyPoints[question.difficulty] || 0;
}

function getIqResult() {
  const correctCount = testQuestions.reduce((total, question, index) => {
    const choice = question.choices[answers[index]];
    return total + (choice && choice.correct ? 1 : 0);
  }, 0);
  const raw = testQuestions.reduce((total, question, index) => {
    const choice = question.choices[answers[index]];
    return total + (choice && choice.correct ? difficultyPoints(question) : 0);
  }, 0);
  const maxRaw = testQuestions.reduce((total, question) => total + difficultyPoints(question), 0);
  const norm = config.groups[profile.group];
  const mean = maxRaw * norm.mean;
  const sd = maxRaw * norm.sd;
  const z = sd > 0 ? (raw - mean) / sd : 0;
  const iq = Math.max(55, Math.min(145, Math.round(100 + 15 * z)));
  const percentile = Math.round(normalCdf(z) * 100);
  let level;
  if (iq >= 130) level = "Juda yuqori";
  else if (iq >= 115) level = "Yuqori";
  else if (iq >= 85) level = "O‘rtacha";
  else if (iq >= 70) level = "O‘rtadan past";
  else level = "Past";
  return { score: iq, percentile, correctCount, raw, maxRaw, level };
}

function normalCdf(z) {
  const absolute = Math.abs(z);
  const t = 1 / (1 + 0.2316419 * absolute);
  const density = 0.3989422804014327 * Math.exp(-absolute * absolute / 2);
  const tail = density * t * (
    0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))
  );
  return z >= 0 ? 1 - tail : tail;
}

function getEqResult() {
  const raw = testQuestions.reduce((total, question, index) => {
    const choice = question.choices[answers[index]];
    return total + (choice ? choice.score : 0);
  }, 0);
  const score = Math.max(0, Math.round(
    (raw - testQuestions.length) / (testQuestions.length * 3) * 100
  ));
  let level;
  if (score < 20) level = "Past";
  else if (score < 40) level = "O‘rtadan past";
  else if (score < 60) level = "O‘rta";
  else if (score < 80) level = "Yuqori";
  else level = "A’lo";

  const dimensions = Object.entries(config.eqDimensions).map(([id, dimension]) => {
    const dimensionData = testQuestions.reduce((data, question, index) => {
      if (question.category !== id || !Number.isInteger(answers[index])) return data;
      data.raw += question.choices[answers[index]].score;
      return data;
    }, { raw: 0 });
    const dimensionQuestionCount = testQuestions.filter(question => question.category === id).length;
    const percent = dimensionQuestionCount > 0
      ? Math.max(0, Math.round(
        (dimensionData.raw - dimensionQuestionCount) / (dimensionQuestionCount * 3) * 100
      ))
      : null;
    return { ...dimension, percent };
  });
  return { score, raw, level, dimensions };
}

function renderIqChart() {
  const chart = document.getElementById("iqCategoryChart");
  chart.replaceChildren();
  Object.entries(config.iqCategories).forEach(([category, label]) => {
    const items = testQuestions.filter(question => question.category === category);
    const max = items.reduce((total, question) => total + difficultyPoints(question), 0);
    const earned = items.reduce((total, question) => {
      const index = testQuestions.indexOf(question);
      const choice = question.choices[answers[index]];
      return total + (choice && choice.correct ? difficultyPoints(question) : 0);
    }, 0);
    const percent = max ? Math.round(earned / max * 100) : 0;
    const row = document.createElement("div");
    row.className = "chart-row";
    const title = document.createElement("span");
    title.className = "chart-label";
    title.textContent = label;
    const track = document.createElement("div");
    track.className = "chart-track";
    const fill = document.createElement("span");
    fill.className = "chart-fill";
    fill.style.width = `${percent}%`;
    track.appendChild(fill);
    const value = document.createElement("strong");
    value.textContent = max ? `${earned}/${max}` : "—";
    row.append(title, track, value);
    chart.appendChild(row);
  });
}

function renderEqBreakdown(dimensions) {
  const list = document.getElementById("eqCategoryBreakdown");
  list.replaceChildren();
  dimensions.forEach(dimension => {
    const row = document.createElement("div");
    row.className = "eq-dimension";
    const title = document.createElement("strong");
    title.textContent = dimension.label;
    const value = document.createElement("span");
    value.textContent = dimension.percent === null ? "Hali baholanmagan" : `${dimension.percent}%`;
    const advice = document.createElement("p");
    advice.textContent = dimension.percent === null
      ? "Bu vaqtinchalik savollar to‘plamida ushbu yo‘nalish hali baholanmagan."
      : dimension.advice;
    row.append(title, value, advice);
    list.appendChild(row);
  });
}

function setSyncStatus(text, tone = "info") {
  const el = document.getElementById("leaderboardSyncStatus");
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = "";
    el.className = "leaderboard-sync-status";
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.className = `leaderboard-sync-status is-${tone}`;
}

async function submitIqResultToLeaderboard() {
  if (testType !== "iq" || !profile) return;

  if (resultSubmitted && lastSyncInfo) {
    setSyncStatus(lastSyncInfo.text, lastSyncInfo.tone);
    return;
  }

  if (!currentAttempt || !currentAttempt.attemptId || !currentAttempt.token) {
    const msg = "Onlayn reyting serveriga ulanib bo‘lmadi (lokal natija ko‘rsatildi). Serverni ishga tushiring: node server.js";
    lastSyncInfo = { text: msg, tone: "error" };
    setSyncStatus(msg, "error");
    saveSession("result");
    return;
  }

  setSyncStatus("⏳ Natijangiz umumiy IQ reytingiga yozilmoqda...", "info");

  const responses = testQuestions.map((question, index) => {
    const choiceIdx = answers[index];
    const selectedOption =
      Number.isInteger(choiceIdx) && question.choices[choiceIdx]
        ? question.choices[choiceIdx].text
        : null;
    return {
      question: question.question,
      selectedOption
    };
  });

  try {
    const res = await apiRequest("/api/submit-iq", {
      method: "POST",
      body: JSON.stringify({
        attemptId: currentAttempt.attemptId,
        token: currentAttempt.token,
        clientId: getOrCreateClientId(),
        participantId: getParticipantIdForProfile(profile),
        displayName: getDisplayName(profile),
        ageGroup: profile.group,
        timedOut,
        responses
      })
    });

    resultSubmitted = true;
    let text;
    let tone = "success";
    if (res.status === "created") {
      text = `✅ Natijangiz umumiy IQ reytingiga qo‘shildi! Joriy o‘rningiz: #${res.entry.rank} (${res.totalParticipants} ishtirokchi ichida).`;
    } else if (res.status === "updated_best") {
      text = `🚀 Yangi shaxsiy rekord! Umumiy IQ reytingidagi o‘rningiz: #${res.entry.rank} (${res.entry.iqScore} IQ).`;
    } else {
      tone = "info";
      text = `ℹ️ Oldingi eng yuqori natijangiz (${res.entry.iqScore} IQ) umumiy reytingda saqlab qolindi — #${res.entry.rank} o‘rin.`;
    }
    lastSyncInfo = { text, tone };
    setSyncStatus(text, tone);
    saveSession("result");
    loadLeaderboard(false);
  } catch (error) {
    if (error.data && error.data.duplicate) {
      resultSubmitted = true;
      const text = "ℹ️ Bu urinish natijasi allaqachon umumiy reytingga yozilgan.";
      lastSyncInfo = { text, tone: "info" };
      setSyncStatus(text, "info");
      saveSession("result");
      return;
    }
    const errMsg = `⚠️ Umumiy reytingga saqlab bo‘lmadi: ${error.message}`;
    lastSyncInfo = { text: errMsg, tone: "error" };
    setSyncStatus(errMsg, "error");
    saveSession("result");
  }
}

function showResult(wasTimedOut = timedOut, options = {}) {
  clearInterval(timerId);
  deadlineAt = null;
  timedOut = wasTimedOut;
  document.getElementById("timeUpMessage").hidden = !timedOut;
  const result = testType === "iq" ? getIqResult() : getEqResult();
  const groupLabel = config.groups[profile.group].label;
  document.getElementById("scoreValue").textContent = result.score;
  document.getElementById("scoreUnit").textContent = testType === "iq" ? "IQ" : "/100";
  document.getElementById("resultMetricLabel").textContent =
    testType === "iq" ? `Xom ball • ${result.raw}/${result.maxRaw}` : "EQ foiz balli";
  document.getElementById("correctCount").textContent =
    testType === "iq" ? `${result.correctCount}/${testQuestions.length}` : `${result.score}%`;
  document.getElementById("resultLevel").textContent = testType === "iq"
    ? `${result.level} • ${result.percentile}-percentil`
    : result.level;
  document.getElementById("resultType").textContent = `${testType.toUpperCase()} natijasi`;
  document.getElementById("resultDescription").textContent =
    `${profile.firstName} ${profile.lastName}, testni yakunladingiz.`;
  document.getElementById("resultIcon").textContent = testType === "iq"
    ? (result.score >= 115 ? "🏆" : "🧠")
    : (result.score >= 60 ? "🌟" : "💪");
  const circleValue = testType === "iq" ? ((result.score - 55) / 90) * 100 : result.score;
  document.querySelector(".score-circle").style.setProperty("--score", `${circleValue}%`);

  const resultProfile = document.getElementById("resultProfile");
  resultProfile.replaceChildren();
  [
    ["Ism-familiya", `${profile.firstName} ${profile.lastName}`],
    ["Yosh guruhi", groupLabel],
    ["Jins", profile.gender]
  ].forEach(([label, value]) => {
    const item = document.createElement("div");
    const caption = document.createElement("span");
    const detail = document.createElement("strong");
    caption.textContent = label;
    detail.textContent = value;
    item.append(caption, detail);
    resultProfile.appendChild(item);
  });

  const iqBreakdown = document.getElementById("iqBreakdown");
  const eqBreakdown = document.getElementById("eqBreakdown");
  iqBreakdown.hidden = testType !== "iq";
  eqBreakdown.hidden = testType !== "eq";
  if (testType === "iq") {
    renderIqChart();
    document.getElementById("resultAdvice").textContent =
      `Taxminiy IQ ko‘rsatkichi: ${result.score}. IQ bahosi standart shkala formulasi va sozlamadagi vaqtinchalik normaga asoslangan.`;
  } else {
    renderEqBreakdown(result.dimensions);
    document.getElementById("resultAdvice").textContent =
      `EQ darajasi: ${result.level}. Bu natija kundalik hissiy xatti-harakatlarni taxminiy baholaydi va o‘zini anglashga yordam beradi. Yo‘nalishlar bo‘yicha tavsiyalar yuqorida keltirilgan.`;
  }

  if (testType === "iq") {
    if (options.fromRestore && resultSubmitted && lastSyncInfo) {
      setSyncStatus(lastSyncInfo.text, lastSyncInfo.tone);
    } else if (!options.fromRestore) {
      submitIqResultToLeaderboard();
    } else if (lastSyncInfo) {
      setSyncStatus(lastSyncInfo.text, lastSyncInfo.tone);
    } else {
      setSyncStatus("");
    }
  } else {
    setSyncStatus("");
  }

  showScreen("resultScreen");
  saveSession("result");
}

function finishTest(wasTimedOut = false) {
  showResult(wasTimedOut);
}

function formatTime(total) {
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const secs = String(total % 60).padStart(2, "0");
  return `${minutes}:${secs}`;
}

// Leaderboard rendering & real-time updates
function getRankMedal(rank) {
  if (rank === 1) return "🥇";
  if (rank === 2) return "🥈";
  if (rank === 3) return "🥉";
  return `#${rank}`;
}

function getRankTierClass(rank) {
  if (rank === 1) return "gold";
  if (rank === 2) return "silver";
  if (rank === 3) return "bronze";
  return "";
}

function getAgeGroupLabel(groupKey) {
  return (config.groups[groupKey] && config.groups[groupKey].label) || groupKey;
}

function renderPodium(entries, myIds) {
  const podium = document.getElementById("leaderboardPodium");
  podium.replaceChildren();
  const topEntries = entries.slice(0, 3);
  if (topEntries.length === 0) {
    podium.hidden = true;
    return;
  }
  podium.hidden = false;

  topEntries.forEach(entry => {
    const tier = getRankTierClass(entry.rank);
    const tierClass = tier ? `tier-${tier}` : "tier-bronze";
    const card = document.createElement("article");
    card.className = `podium-card ${tierClass}${myIds.has(entry.participantId) ? " is-me" : ""}`;

    const medal = document.createElement("div");
    medal.className = "podium-medal";
    medal.textContent = getRankMedal(entry.rank);

    const tag = document.createElement("span");
    tag.className = "podium-rank-tag";
    tag.textContent = `${entry.rank}-o‘rin`;

    const name = document.createElement("strong");
    name.className = "podium-name";
    name.textContent = entry.displayName;

    const meta = document.createElement("small");
    meta.className = "podium-meta";
    meta.textContent = `${getAgeGroupLabel(entry.ageGroup)} • ${entry.levelLabel}`;

    const score = document.createElement("div");
    score.className = "podium-score";
    score.textContent = String(entry.iqScore);
    const unit = document.createElement("small");
    unit.textContent = "IQ";
    score.appendChild(unit);

    card.append(medal, tag, name, meta, score);
    podium.appendChild(card);
  });
}

function renderMyRankBanner(entries, myIds) {
  const banner = document.getElementById("myRankCard");
  const currentPid = profile ? getParticipantIdForProfile(profile) : "";
  const myEntry =
    entries.find(e => e.participantId === currentPid) ||
    entries.find(e => myIds.has(e.participantId));

  if (!myEntry) {
    banner.hidden = true;
    return;
  }

  banner.hidden = false;
  document.getElementById("myRankNumber").textContent = `#${myEntry.rank}`;
  document.getElementById("myRankName").textContent = myEntry.displayName;
  document.getElementById("myRankMeta").textContent =
    `${myEntry.iqScore} IQ • ${myEntry.levelLabel} • ${entries.length} ishtirokchi ichida`;
  banner.dataset.targetParticipantId = myEntry.participantId;
}

function renderLeaderboard() {
  const entries = Array.isArray(leaderboardState.entries) ? leaderboardState.entries : [];
  const myIds = getMyParticipantIds();

  if (leaderboardCountBadge) {
    leaderboardCountBadge.textContent = String(entries.length);
    leaderboardCountBadge.hidden = entries.length === 0;
  }

  renderMyRankBanner(entries, myIds);
  renderPodium(entries, myIds);

  const searchInput = document.getElementById("leaderboardSearch");
  const query = (searchInput ? searchInput.value : "").trim().toLowerCase();
  const ageFilter = leaderboardAgeFilter ? leaderboardAgeFilter.value : "all";

  const filtered = entries.filter(entry => {
    if (ageFilter !== "all" && entry.ageGroup !== ageFilter) return false;
    if (query && !entry.displayName.toLowerCase().includes(query)) return false;
    return true;
  });

  const listEl = document.getElementById("leaderboardList");
  listEl.replaceChildren();

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "leaderboard-empty";
    const p = document.createElement("p");
    p.textContent = entries.length === 0
      ? "Hozircha reytingda natijalar yo‘q. Birinchi bo‘lib IQ testini topshiring!"
      : "Qidiruv bo‘yicha mos natija topilmadi.";
    empty.appendChild(p);
    if (entries.length === 0) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary-button";
      btn.textContent = "IQ testini boshlash";
      btn.addEventListener("click", () => {
        testType = "iq";
        selectTestType("iq");
        if (profile) startTest();
        else openProfileEditor("welcomeScreen");
      });
      empty.appendChild(btn);
    }
    listEl.appendChild(empty);
    return;
  }

  filtered.forEach(entry => {
    const isMe = myIds.has(entry.participantId);
    const tier = getRankTierClass(entry.rank);
    const row = document.createElement("div");
    row.className = `leaderboard-row${entry.rank <= 3 ? ` is-top-${entry.rank}` : ""}${isMe ? " is-me" : ""}`;
    row.setAttribute("role", "listitem");
    row.dataset.participantId = entry.participantId;

    const rankCell = document.createElement("div");
    const rankPill = document.createElement("span");
    rankPill.className = `rank-pill${tier ? ` ${tier}` : ""}`;
    rankPill.textContent = entry.rank <= 3 ? `${getRankMedal(entry.rank)} ${entry.rank}` : `#${entry.rank}`;
    rankCell.appendChild(rankPill);

    const userCell = document.createElement("div");
    userCell.className = "user-cell";
    const nameLine = document.createElement("div");
    nameLine.className = "user-name-line";
    const nameStrong = document.createElement("strong");
    nameStrong.textContent = entry.displayName;
    nameLine.appendChild(nameStrong);
    if (isMe) {
      const meTag = document.createElement("span");
      meTag.className = "me-tag";
      meTag.textContent = "Siz";
      nameLine.appendChild(meTag);
    }
    const subline = document.createElement("span");
    subline.className = "user-subline";
    subline.textContent = `${getAgeGroupLabel(entry.ageGroup)} • ${entry.correctCount}/${entry.totalQuestions} to‘g‘ri`;
    userCell.append(nameLine, subline);

    const scoreCell = document.createElement("div");
    scoreCell.className = "score-cell";
    const scoreStrong = document.createElement("strong");
    scoreStrong.textContent = `${entry.iqScore} IQ`;
    const levelSpan = document.createElement("span");
    levelSpan.textContent = entry.levelLabel;
    scoreCell.append(scoreStrong, levelSpan);

    row.append(rankCell, userCell, scoreCell);
    listEl.appendChild(row);
  });
}

function updateLiveStatusPill(online, text) {
  const pill = document.getElementById("leaderboardLiveStatus");
  const label = document.getElementById("leaderboardLiveText");
  if (!pill || !label) return;
  pill.classList.toggle("is-offline", !online);
  label.textContent = text;
}

async function loadLeaderboard(showSpinner = false) {
  const refreshBtn = document.getElementById("refreshLeaderboardBtn");
  const errorBox = document.getElementById("leaderboardErrorBox");
  if (showSpinner && refreshBtn) refreshBtn.classList.add("is-spinning");

  try {
    const data = await apiRequest("/api/leaderboard", { cache: "no-store" });
    leaderboardState = data;
    if (errorBox) errorBox.hidden = true;
    const nowTime = new Date().toLocaleTimeString("uz-UZ", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    const modeLabel = data.storageMode === "supabase" ? "Supabase • Jonli" : "Jonli";
    updateLiveStatusPill(true, `${modeLabel} • ${nowTime}`);
    renderLeaderboard();
  } catch (error) {
    updateLiveStatusPill(false, "Serverga ulanib bo‘lmadi");
    if (errorBox) {
      errorBox.hidden = false;
      errorBox.textContent =
        "Umumiy reyting bazasiga ulanib bo‘lmadi. Saytni server orqali ishga tushiring (node server.js) va sahifani yangilang.";
    }
    renderLeaderboard();
  } finally {
    if (refreshBtn) refreshBtn.classList.remove("is-spinning");
  }
}

async function connectLeaderboardStream() {
  if (leaderboardEventSource || typeof window.EventSource !== "function") return;
  try {
    const base = await resolveApiBase();
    const es = new EventSource(`${base}/api/leaderboard/stream`);
    es.addEventListener("leaderboard", event => {
      try {
        const snapshot = JSON.parse(event.data);
        leaderboardState = snapshot;
        const nowTime = new Date().toLocaleTimeString("uz-UZ", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        });
        updateLiveStatusPill(true, `Jonli • ${nowTime}`);
        renderLeaderboard();
      } catch {}
    });
    es.onerror = () => {
      // Silent fallback to polling interval
    };
    leaderboardEventSource = es;
  } catch {}
}

function startLeaderboardAutoRefresh() {
  stopLeaderboardAutoRefresh();
  loadLeaderboard(true);
  connectLeaderboardStream();
  leaderboardPollId = setInterval(() => {
    if (!document.hidden && activeScreenId === "leaderboardScreen") {
      loadLeaderboard(false);
    }
  }, LEADERBOARD_REFRESH_MS);
}

function stopLeaderboardAutoRefresh() {
  if (leaderboardPollId) {
    clearInterval(leaderboardPollId);
    leaderboardPollId = null;
  }
  if (leaderboardEventSource) {
    leaderboardEventSource.close();
    leaderboardEventSource = null;
  }
}

function openLeaderboardScreen() {
  if (activeScreenId === "quizScreen") {
    saveSession("quiz");
  }
  showScreen("leaderboardScreen");
}

function findAndHighlightMyRank() {
  const banner = document.getElementById("myRankCard");
  const targetId = banner ? banner.dataset.targetParticipantId : "";
  if (!targetId) return;

  const searchInput = document.getElementById("leaderboardSearch");
  if (searchInput) searchInput.value = "";
  if (leaderboardAgeFilter) leaderboardAgeFilter.value = "all";
  renderLeaderboard();

  const row = document.querySelector(`.leaderboard-row[data-participant-id="${CSS.escape(targetId)}"]`);
  if (!row) return;
  row.scrollIntoView({ behavior: "smooth", block: "center" });
  row.classList.remove("flash-highlight");
  void row.offsetWidth;
  row.classList.add("flash-highlight");
}

// Form submission
document.getElementById("profileForm").addEventListener("submit", event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const firstName = String(form.get("firstName") || "").trim();
  const lastName = String(form.get("lastName") || "").trim();
  const nickname = String(form.get("nickname") || "").replace(/\s+/g, " ").trim();
  const group = String(form.get("ageGroup") || "");
  const gender = String(form.get("gender") || "");
  const namePattern = /^[\p{L}]+(?:[ '\u2019-][\p{L}]+)*$/u;
  const nicknamePattern = /^[\p{L}\p{N} ._\u2019'-]+$/u;

  if (!namePattern.test(firstName) || !namePattern.test(lastName)) {
    profileError.textContent = "Ism va familiyani faqat harflar bilan kiriting.";
    return;
  }
  if (nickname && (nickname.length < 2 || !nicknamePattern.test(nickname))) {
    profileError.textContent = "Taxallus kamida 2 ta harf/raqamdan iborat bo‘lishi kerak.";
    return;
  }
  if (!config.groups[group]) {
    profileError.textContent = "Davom etish uchun yosh guruhini tanlang.";
    ageGroupSelect.focus();
    return;
  }
  if (!["Ayol", "Erkak"].includes(gender)) {
    profileError.textContent = "Jinsni tanlang.";
    return;
  }

  profile = { firstName, lastName, nickname, group, gender };
  saveStoredProfile(profile);
  profileError.textContent = "";
  updateActiveProfileBanner();
  updateTestMetadata();
  showScreen("welcomeScreen");
  saveSession("welcome");
});

document.getElementById("cancelProfileEditButton").addEventListener("click", () => {
  profileError.textContent = "";
  const target = profileEditReturnScreen && profileEditReturnScreen !== "profileScreen"
    ? profileEditReturnScreen
    : "welcomeScreen";
  showScreen(target);
});

document.getElementById("startButton").addEventListener("click", startTest);

document.getElementById("nextButton").addEventListener("click", () => {
  if (!Number.isInteger(answers[current])) return;
  if (current < testQuestions.length - 1) {
    current++;
    renderQuestion();
    saveSession("quiz");
  } else {
    finishTest();
  }
});

document.getElementById("backButton").addEventListener("click", () => {
  if (current > 0) {
    current--;
    renderQuestion();
    saveSession("quiz");
  }
});

// Retake current test from Question 1 keeping saved name & age
document.getElementById("restartButton").addEventListener("click", () => {
  clearInterval(timerId);
  testQuestions = [];
  answers = [];
  current = 0;
  secondsRemaining = 0;
  deadlineAt = null;
  timedOut = false;
  currentAttempt = null;
  resultSubmitted = false;
  lastSyncInfo = null;
  welcomeError.textContent = "";
  startTest();
});

document.getElementById("switchTestButton").addEventListener("click", () => {
  clearInterval(timerId);
  testQuestions = [];
  answers = [];
  current = 0;
  secondsRemaining = 0;
  deadlineAt = null;
  timedOut = false;
  currentAttempt = null;
  resultSubmitted = false;
  lastSyncInfo = null;
  updateActiveProfileBanner();
  updateTestMetadata();
  showScreen("welcomeScreen");
  saveSession("welcome");
});

document.getElementById("editProfileFromWelcomeBtn").addEventListener("click", () => {
  openProfileEditor("welcomeScreen");
});

document.getElementById("editProfileFromResultBtn").addEventListener("click", () => {
  openProfileEditor("resultScreen");
});

document.getElementById("openLeaderboardFromWelcomeBtn").addEventListener("click", openLeaderboardScreen);
document.getElementById("viewLeaderboardFromResultBtn").addEventListener("click", openLeaderboardScreen);
navLeaderboardButton.addEventListener("click", openLeaderboardScreen);

function returnToTests() {
  if (lastNonLeaderboardScreen === "quizScreen" && testQuestions.length > 0 && profile) {
    showScreen("quizScreen");
    return;
  }
  if (lastNonLeaderboardScreen === "resultScreen" && testQuestions.length > 0 && profile) {
    showScreen("resultScreen");
    return;
  }
  if (profile) {
    updateActiveProfileBanner();
    updateTestMetadata();
    showScreen("welcomeScreen");
  } else {
    openProfileEditor("welcomeScreen");
  }
}

navTestButton.addEventListener("click", returnToTests);
document.getElementById("backFromLeaderboardBtn").addEventListener("click", returnToTests);
document.getElementById("brandLink").addEventListener("click", event => {
  event.preventDefault();
  returnToTests();
});

document.getElementById("refreshLeaderboardBtn").addEventListener("click", () => loadLeaderboard(true));
document.getElementById("findMyRankButton").addEventListener("click", findAndHighlightMyRank);
document.getElementById("leaderboardSearch").addEventListener("input", renderLeaderboard);
leaderboardAgeFilter.addEventListener("change", renderLeaderboard);

document.getElementById("themeButton").addEventListener("click", () => {
  const isDark = document.body.classList.toggle("dark");
  try {
    localStorage.setItem(THEME_STORAGE_KEY, isDark ? "dark" : "light");
  } catch {}
});

initTheme();
updateQuizTimerVisibility();
restoreSession();
loadLeaderboard(false);
