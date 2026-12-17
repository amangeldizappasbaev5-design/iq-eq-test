const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {
  HttpError,
  getSupabaseConfig,
  getLeaderboardSnapshot,
  startAttempt,
  submitIqAttempt,
  registerSseClient
} = require("./lib/backend");

const ROOT_DIR = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY_BYTES = 1024 * 256; // 256 KB

const PUBLIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/style.css", "style.css"],
  ["/script.js", "script.js"],
  ["/config.js", "config.js"],
  ["/questions.js", "questions.js"]
]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, "So‘rov hajmi juda katta."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, "JSON ma’lumot formati noto‘g‘ri."));
      }
    });
    req.on("error", () => reject(new HttpError(400, "So‘rovni o‘qishda xatolik.")));
  });
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function handleError(res, error) {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { error: error.message, ...(error.extra || {}) });
    return;
  }
  console.error("Server error:", error);
  sendJson(res, 500, { error: "Ichki server xatoligi yuz berdi." });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;

  if (req.method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    if (req.method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        storageMode: getSupabaseConfig() ? "supabase" : "local-server",
        timestamp: new Date().toISOString()
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/leaderboard") {
      const snapshot = await getLeaderboardSnapshot();
      sendJson(res, 200, snapshot);
      return;
    }

    if (req.method === "GET" && pathname === "/api/leaderboard/stream") {
      setCorsHeaders(res);
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive"
      });
      res.write(": connected\n\n");
      registerSseClient(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
          clearInterval(keepAlive);
        }
      }, 25000);
      res.on("close", () => clearInterval(keepAlive));
      return;
    }

    if (req.method === "POST" && pathname === "/api/attempt/start") {
      const body = await readJsonBody(req);
      const result = await startAttempt(body);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && pathname === "/api/submit-iq") {
      const body = await readJsonBody(req);
      const result = await submitIqAttempt(body, getClientIp(req));
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "GET" && PUBLIC_FILES.has(pathname)) {
      const fileName = PUBLIC_FILES.get(pathname);
      const filePath = path.join(ROOT_DIR, fileName);
      const ext = path.extname(fileName);
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const content = fs.readFileSync(filePath);
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=60"
      });
      res.end(content);
      return;
    }

    sendJson(res, 404, { error: "Sahifa yoki endpoint topilmadi." });
  } catch (error) {
    handleError(res, error);
  }
});

server.listen(PORT, () => {
  const mode = getSupabaseConfig() ? "Supabase Cloud DB" : "Local Server DB (data/leaderboard.json)";
  console.log(`IQ & EQ Test server running at http://localhost:${PORT} [${mode}]`);
});
