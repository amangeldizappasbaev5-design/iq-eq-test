window.TEST_APP_CONFIG = {
  groupOrder: ["15-18", "19", "20-25"],
  iqDifficultyPoints: { easy: 1, medium: 2, hard: 3 },
  iqCategories: {
    logic: "Mantiq",
    numbers: "Raqam",
    shape: "Shakl",
    word: "So‘z",
    space: "Fazo",
    math: "Matematika"
  },
  eqDimensions: {
    "self-awareness": {
      label: "O‘zini anglash",
      advice: "Hislaringizni aniqlash va ularning sababini tushunishga vaqt ajrating."
    },
    "self-management": {
      label: "O‘zini boshqarish",
      advice: "Keskin vaziyatda tanaffus olib, javob berishdan oldin tinchlanishni mashq qiling."
    },
    motivation: {
      label: "Motivatsiya",
      advice: "Maqsadlarni kichik bosqichlarga bo‘lib, erishilgan yutuqlarni qayd eting."
    },
    empathy: {
      label: "Empatiya",
      advice: "Boshqalarni diqqat bilan tinglab, ularga qanday yordam kerakligini so‘rang."
    },
    "social-skills": {
      label: "Ijtimoiy ko‘nikmalar",
      advice: "Fikrni hurmat bilan ifodalab, suhbatdoshni faol tinglashga harakat qiling."
    }
  },
  groups: {
    // mean and sd are proportions of the maximum available IQ raw score.
    "15-18": { label: "15–18 yosh", mean: 0.5, sd: 0.15 },
    "19": { label: "19 yosh", mean: 0.5, sd: 0.15 },
    "20-25": { label: "20–25 yosh", mean: 0.5, sd: 0.15 }
  },
  timers: {
    iq: { enabled: true, minutes: 15 },
    eq: { enabled: true, minutes: 20 }
  },
  storageKey: "iq-eq-test-session-v2",
  profileStorageKey: "iq-eq-profile-v2",
  themeStorageKey: "iq-eq-theme-v1",
  clientStorageKey: "iq-eq-client-v1",
  participantMapStorageKey: "iq-eq-participants-v1",
  apiBaseUrl: "",
  leaderboardRefreshMs: 15000
};
