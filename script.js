const config = window.TEST_APP_CONFIG;
const questionBank = window.QUESTION_BANK;

if (!config || !Array.isArray(questionBank)) {
  throw new Error("config.js yoki questions.js yuklanmadi.");
}

const STORAGE_KEY = config.storageKey;
const screens = document.querySelectorAll(".screen");
const testOptions = document.querySelectorAll(".test-option");
const ageGroupSelect = document.getElementById("ageGroup");
const profileError = document.getElementById("profileError");
const welcomeError = document.getElementById("welcomeError");

let profile = null;
let testType = "iq";
let testQuestions = [];
let answers = [];
let current = 0;
let secondsRemaining = 0;
let timerId = null;
let deadlineAt = null;
let timedOut = false;

config.groupOrder.forEach(value => {
  const group = config.groups[value];
  if (!group) throw new Error(`“${value}” yosh guruhi sozlamalarda topilmadi.`);
  const option = document.createElement("option");
  option.value = value;
  option.textContent = group.label;
  ageGroupSelect.appendChild(option);
});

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

function restoreSession() {
  let saved;
  try {
    const serialized = localStorage.getItem(STORAGE_KEY);
    if (!serialized) return;
    saved = JSON.parse(serialized);
  } catch (error) {
    console.error("Saqlangan test holatini o‘qib bo‘lmadi.", error);
    profileError.textContent = "Saqlangan test holatini o‘qib bo‘lmadi. Yangi test boshlang.";
    clearSession();
    return;
  }

  if (!saved || typeof saved !== "object") return;
  profile = saved.profile || null;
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
  selectTestType(testType);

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
    showScreen("quizScreen");
    updateQuizTimerVisibility();
    renderQuestion();
    startTimer();
  } else if (saved.screen === "result" && profile && testQuestions.length > 0) {
    showResult();
  } else if (saved.screen === "welcome" && profile) {
    updateTestMetadata();
    showScreen("welcomeScreen");
  } else {
    showScreen("profileScreen");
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

function startTest() {
  if (!profile) {
    showScreen("profileScreen");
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

function showResult(wasTimedOut = timedOut) {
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
      `EQ darajasi: ${result.level}. Yo‘nalishlar bo‘yicha tavsiyalar yuqorida keltirilgan.`;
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

document.getElementById("profileForm").addEventListener("submit", event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const firstName = String(form.get("firstName") || "").trim();
  const lastName = String(form.get("lastName") || "").trim();
  const group = String(form.get("ageGroup") || "");
  const gender = String(form.get("gender") || "");
  const namePattern = /^[\p{L}]+(?:[ '\u2019-][\p{L}]+)*$/u;

  if (!namePattern.test(firstName) || !namePattern.test(lastName)) {
    profileError.textContent = "Ism va familiyani faqat harflar bilan kiriting.";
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

  profile = { firstName, lastName, group, gender };
  profileError.textContent = "";
  updateTestMetadata();
  showScreen("welcomeScreen");
  saveSession("welcome");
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
document.getElementById("restartButton").addEventListener("click", () => {
  clearInterval(timerId);
  clearSession();
  profile = null;
  testQuestions = [];
  answers = [];
  current = 0;
  secondsRemaining = 0;
  deadlineAt = null;
  timedOut = false;
  document.getElementById("profileForm").reset();
  profileError.textContent = "";
  welcomeError.textContent = "";
  showScreen("profileScreen");
});
document.getElementById("themeButton").addEventListener("click", () => document.body.classList.toggle("dark"));

updateQuizTimerVisibility();
restoreSession();
