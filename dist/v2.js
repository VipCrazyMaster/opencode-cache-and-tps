// src/v2/index.tsx
import { createComponent as _$createComponent3 } from "@opentui/solid";
import { createEffect as createEffect3, onMount as onMount3, onCleanup as onCleanup3, untrack as untrack2, Show as Show3 } from "solid-js";

// src/v2/panel-api.ts
import { createMemo, createRoot, createSignal } from "solid-js";

// src/turns.ts
function usesIdleTurns(messages) {
  return messages.some((message) => (message.role ?? message.type) === "idle");
}
function isTurnBoundary(role, idleTurns) {
  return role === "idle" || !idleTurns && (role === "user" || role === "synthetic");
}

// src/v2/panel-api.ts
function contentText(content) {
  if (!Array.isArray(content)) return "";
  return content.map(
    (c) => c?.type === "text" ? String(c.text ?? "") : c?.type === "file" ? String(c.uri ?? c.name ?? "") : ""
  ).filter((s) => s.length > 0).join("\n");
}
function buildParts(rec, textStart) {
  const out = [];
  const content = Array.isArray(rec.content) ? rec.content : [];
  for (const p of content) {
    if (p?.type === "text") {
      out.push({
        type: "text",
        text: String(p.text ?? ""),
        time: textStart !== void 0 ? { start: textStart } : void 0
      });
    } else if (p?.type === "reasoning") {
      out.push({
        type: "reasoning",
        text: String(p.text ?? ""),
        time: { start: p.time?.created, end: p.time?.completed }
      });
    } else if (p?.type === "tool") {
      const st = p.state ?? {};
      const status = st.status === "streaming" ? "pending" : st.status;
      const output = status === "completed" ? contentText(st.content) : status === "error" ? st.error?.message ?? "" : "";
      out.push({
        type: "tool",
        id: p.id,
        tool: p.name ?? p.tool,
        subagent_type: st.input?.subagent_type ?? st.input?.category,
        state: {
          status,
          input: st.input,
          raw: typeof st.input === "string" ? st.input : void 0,
          output,
          error: st.error?.message,
          metadata: st.metadata,
          // v2 工具时间在 part.time（{ created, ran?, completed? }），无 state.time
          time: { start: p.time?.ran ?? p.time?.created, end: p.time?.completed }
        }
      });
    }
  }
  if (rec.type === "assistant" && typeof rec.cost === "number" && Number.isFinite(rec.cost)) {
    out.push({ type: "step-finish", cost: rec.cost });
  }
  if (rec.type === "skill") {
    out.push({
      type: "tool",
      tool: "skill",
      state: { status: "completed", metadata: { name: rec.name }, output: String(rec.text ?? "") }
    });
  }
  if (rec.type === "user" && typeof rec.text === "string" && rec.text.length > 0) {
    out.push({ type: "text", text: rec.text });
  }
  return out;
}
function normalizeMessages(raw, firstOutput) {
  const parts = /* @__PURE__ */ new Map();
  let turnId;
  const idleTurns = usesIdleTurns(raw);
  const messages = raw.map((m) => {
    const rec = m;
    const id = String(rec.id);
    parts.set(id, buildParts(rec, firstOutput?.(id)));
    if (isTurnBoundary(rec.type, idleTurns)) turnId = void 0;
    let parentID;
    if (rec.type === "assistant") {
      if (!turnId) turnId = id;
      parentID = turnId;
      const terminal = typeof rec.finish === "string" && !["tool-calls", "unknown"].includes(rec.finish) || Boolean(rec.error);
      if (!idleTurns && terminal) turnId = void 0;
    }
    const model = rec.model;
    return {
      ...rec,
      id,
      role: rec.type === "assistant" ? "assistant" : rec.type === "user" ? "user" : rec.type,
      parentID,
      providerID: model?.providerID,
      modelID: model?.id,
      cost: typeof rec.cost === "number" ? rec.cost : 0,
      summary: rec.type === "compaction" ? rec.summary : void 0
    };
  });
  return { messages, parts };
}
function createPanelApi(context) {
  const stores = /* @__PURE__ */ new Map();
  const entry = (key, initial) => {
    let e = stores.get(key);
    if (!e) {
      e = context.storage.store(key, {
        initial: { value: initial }
      });
      stores.set(key, e);
    }
    return e;
  };
  const kvGet = (key, fallback) => {
    const v = entry(key, fallback)[0].value;
    return v === void 0 ? fallback : v;
  };
  const writes = /* @__PURE__ */ new Map();
  const kvSet = (key, value) => {
    const previous = writes.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {
    }).then(
      () => entry(key, void 0)[1]((draft) => {
        draft.value = value;
      })
    );
    writes.set(key, next);
    void next.finally(() => {
      if (writes.get(key) === next) writes.delete(key);
    }).catch(() => {
    });
    return next;
  };
  const sessions = /* @__PURE__ */ new Map();
  const parts = /* @__PURE__ */ new Map();
  const firstOutput = /* @__PURE__ */ new Map();
  const started = /* @__PURE__ */ new Set([
    "session.text.started",
    "session.reasoning.started",
    "session.tool.input.started"
  ]);
  const canonical = /* @__PURE__ */ new Map();
  const removers = [];
  const removeSession = (id) => {
    const cached = sessions.get(id);
    if (!cached) return;
    for (const mid of cached.ids) parts.delete(mid);
    cached.dispose();
    sessions.delete(id);
  };
  const cachedSession = (id) => {
    let cached = sessions.get(id);
    if (cached) return cached;
    if (sessions.size >= 64) removeSession(sessions.keys().next().value);
    cached = createRoot((dispose) => {
      const [revision, setRevision] = createSignal(0);
      const value = createMemo(() => {
        revision();
        return normalizeMessages(
          context.data.session.message.list(id) ?? [],
          (mid) => firstOutput.get(mid)
        );
      });
      return { value, bump: () => setRevision((v) => v + 1), dispose, ids: /* @__PURE__ */ new Set() };
    });
    sessions.set(id, cached);
    return cached;
  };
  removers.push(
    context.data.listen((wrapper) => {
      const event = wrapper?.details ?? wrapper;
      if (typeof event?.type !== "string" || !event.type.startsWith("session.")) return;
      const mid = event.data?.assistantMessageID;
      if (started.has(event.type) && typeof mid === "string" && Number.isFinite(event.created)) {
        const previous = firstOutput.get(mid);
        if (previous === void 0 || event.created < previous) {
          if (!firstOutput.has(mid) && firstOutput.size >= 1024)
            firstOutput.delete(firstOutput.keys().next().value);
          firstOutput.set(mid, event.created);
        }
      }
      const sid = event.data?.sessionID;
      if (typeof sid === "string") sessions.get(sid)?.bump();
      else for (const cached of sessions.values()) cached.bump();
      const type = /^session\.(text|reasoning|tool)\./.test(event.type) ? "message.part.updated" : /^session\.(step|compaction)\./.test(event.type) ? "message.updated" : "session.updated";
      for (const handler of canonical.get(type) ?? []) handler(event);
    })
  );
  return {
    dispose() {
      for (const remove of removers) remove();
      for (const cached of sessions.values()) cached.dispose();
      sessions.clear();
      parts.clear();
      firstOutput.clear();
      canonical.clear();
    },
    kv: { ready: true, get: kvGet, set: kvSet },
    state: {
      session: {
        get(id) {
          const s = context.data.session.get(id);
          if (!s) return void 0;
          return {
            id: s.id,
            title: s.title,
            agent: s.agent,
            model: s.model,
            tokens: s.tokens,
            cost: s.cost
          };
        },
        messages(id) {
          const cached = cachedSession(id);
          const normalized = cached.value();
          for (const mid of cached.ids) if (!normalized.parts.has(mid)) parts.delete(mid);
          for (const [mid, value] of normalized.parts) parts.set(mid, value);
          cached.ids = new Set(normalized.parts.keys());
          return normalized.messages;
        },
        status: (id) => context.data.session.status(id)
      },
      get provider() {
        const models = context.data.location.model.list(context.location) ?? [];
        const providers = /* @__PURE__ */ new Map();
        for (const model of models) {
          const pid = String(model.providerID ?? "");
          const cost = Array.isArray(model.cost) ? model.cost[0] : void 0;
          if (!pid || !cost) continue;
          const provider = providers.get(pid) ?? { id: pid, models: {} };
          const fullID = String(model.id ?? "");
          const keys = /* @__PURE__ */ new Set([String(model.modelID ?? ""), fullID, fullID.split("/").pop() ?? ""]);
          for (const key of keys) if (key) provider.models[key] = { cost, limit: model.limit };
          providers.set(pid, provider);
        }
        return [...providers.values()];
      },
      get config() {
        const agent = {};
        for (const item of context.data.location.agent.list(context.location) ?? [])
          if (item.id) agent[item.id] = { prompt: item.system };
        return { agent };
      },
      // 调用方先读取 messages() 再取片段；v2 无独立片段 API。
      part: (id) => parts.get(String(id)) ?? []
    },
    event: {
      on(type, handler) {
        if (!["message.part.updated", "message.updated", "session.updated"].includes(type)) {
          const remove = context.data.on(type, handler);
          removers.push(remove);
          return remove;
        }
        const handlers = canonical.get(type) ?? /* @__PURE__ */ new Set();
        handlers.add(handler);
        canonical.set(type, handlers);
        return () => {
          handlers.delete(handler);
        };
      }
    }
  };
}

// src/panel/TokenCachePanel.tsx
import { createComponent as _$createComponent } from "@opentui/solid";
import { createTextNode as _$createTextNode } from "@opentui/solid";
import { use as _$use } from "@opentui/solid";
import { spread as _$spread } from "@opentui/solid";
import { mergeProps as _$mergeProps } from "@opentui/solid";
import { memo as _$memo } from "@opentui/solid";
import { effect as _$effect } from "@opentui/solid";
import { insertNode as _$insertNode } from "@opentui/solid";
import { insert as _$insert } from "@opentui/solid";
import { setProp as _$setProp } from "@opentui/solid";
import { createElement as _$createElement } from "@opentui/solid";
import { createMemo as createMemo2, createSignal as createSignal3, createEffect as createEffect2, onMount as onMount2, onCleanup as onCleanup2, Show, For, untrack } from "solid-js";

// src/_version.ts
var PLUGIN_VERSION = "1.7.4";

// src/balance-providers.ts
var BalanceError = class extends Error {
};
var siliconflowProvider = {
  id: "siliconflow",
  name: "SiliconFlow",
  keyPlaceholder: "sk-...",
  async fetchBalance(apiKey, signal) {
    const res = await fetch("https://api.siliconflow.cn/v1/user/info", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal
    });
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401");
      if (res.status === 403) throw new BalanceError("403");
      throw new BalanceError(String(res.status));
    }
    const json = await res.json();
    const total = json.data?.totalBalance ?? json.data?.balance;
    if (typeof total === "undefined" || total === null) throw new BalanceError("EMPTY");
    return [{ currency: "CNY", total: String(total) }];
  }
};
var deepseekProvider = {
  id: "deepseek",
  name: "DeepSeek",
  keyPlaceholder: "sk-...",
  async fetchBalance(apiKey, signal) {
    const res = await fetch("https://api.deepseek.com/user/balance", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal
    });
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401");
      if (res.status === 402 || res.status === 403) throw new BalanceError("403");
      throw new BalanceError(String(res.status));
    }
    const json = await res.json();
    const infos = json.balance_infos ?? [];
    if (infos.length === 0) throw new BalanceError("EMPTY");
    return infos.map((info) => ({
      currency: info.currency ?? "CNY",
      total: info.total_balance ?? "0"
    }));
  }
};
var openrouterProvider = {
  id: "openrouter",
  name: "OpenRouter",
  keyPlaceholder: "sk-or-...",
  async fetchBalance(apiKey, signal) {
    const res = await fetch("https://openrouter.ai/api/v1/credits", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) throw new BalanceError("403");
      throw new BalanceError(String(res.status));
    }
    const json = await res.json();
    const credits = json.data?.total_credits;
    const usage = json.data?.total_usage;
    if (typeof credits !== "number" || typeof usage !== "number") throw new BalanceError("EMPTY");
    return [{ currency: "USD", total: (credits - usage).toFixed(2) }];
  }
};
var moonshotProvider = {
  id: "moonshot",
  name: "Moonshot",
  keyPlaceholder: "sk-...",
  async fetchBalance(apiKey, signal) {
    const res = await fetch("https://api.moonshot.cn/v1/users/me/balance", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal
    });
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401");
      if (res.status === 403) throw new BalanceError("403");
      throw new BalanceError(String(res.status));
    }
    const json = await res.json();
    const balance = json.data?.available_balance;
    if (typeof balance === "undefined" || balance === null) throw new BalanceError("EMPTY");
    return [{ currency: "CNY", total: String(balance) }];
  }
};
var hyperProvider = {
  id: "hyper",
  name: "Charm Hyper",
  keyPlaceholder: "sk-hyper-...",
  async fetchBalance(apiKey, signal) {
    const res = await fetch("https://hyper.charm.land/v1/credits", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal
    });
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401");
      if (res.status === 403) throw new BalanceError("403");
      throw new BalanceError(String(res.status));
    }
    const json = await res.json();
    const balance = json.balance;
    if (typeof balance === "undefined" || balance === null) throw new BalanceError("EMPTY");
    const usd = (Number(balance) * 0.05).toFixed(2);
    return [{ currency: "USD", total: usd }];
  }
};
function decodeJwtPayload(token) {
  try {
    const encoded = token.split(".")[1];
    if (!encoded || typeof atob !== "function") return void 0;
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return void 0;
  }
}
function getChatGPTAccountId(token) {
  const payload = decodeJwtPayload(token);
  const auth = payload?.["https://api.openai.com/auth"];
  if (auth && typeof auth === "object") {
    const accountId2 = auth.chatgpt_account_id;
    if (typeof accountId2 === "string" && accountId2) return accountId2;
  }
  const accountId = payload?.chatgpt_account_id;
  return typeof accountId === "string" && accountId ? accountId : void 0;
}
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : void 0;
}
function asFiniteNumber(value) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : void 0;
}
function clampPercent(value) {
  return Math.max(0, Math.min(100, value));
}
function formatPercent(value) {
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1);
}
function formatCreditAmount(value) {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2).replace(/\.?0+$/, "");
}
function getPercentages(snapshot) {
  const explicitUsed = asFiniteNumber(snapshot.used_percent);
  const explicitRemaining = asFiniteNumber(snapshot.remaining_percent);
  if (explicitUsed !== void 0 || explicitRemaining !== void 0) {
    const used = clampPercent(explicitUsed ?? 100 - explicitRemaining);
    const remaining = clampPercent(explicitRemaining ?? 100 - used);
    return { used, remaining };
  }
  const limit = asFiniteNumber(snapshot.limit);
  const usedAmount = asFiniteNumber(snapshot.used);
  const remainingAmount = asFiniteNumber(snapshot.remaining);
  if (limit !== void 0 && limit > 0 && (usedAmount !== void 0 || remainingAmount !== void 0)) {
    const used = usedAmount !== void 0 ? usedAmount / limit * 100 : 100 - remainingAmount / limit * 100;
    const remaining = remainingAmount !== void 0 ? remainingAmount / limit * 100 : 100 - used;
    return { used: clampPercent(used), remaining: clampPercent(remaining) };
  }
  const amountTotal = (usedAmount ?? 0) + (remainingAmount ?? 0);
  if (amountTotal > 0 && (usedAmount !== void 0 || remainingAmount !== void 0)) {
    const used = usedAmount !== void 0 ? usedAmount / amountTotal * 100 : 0;
    return { used: clampPercent(used), remaining: clampPercent(100 - used) };
  }
  return void 0;
}
function getRateWindows(rateLimit) {
  const record = asRecord(rateLimit);
  if (!record) return [];
  return Object.entries(record).map(([name, value], order) => {
    const data = asRecord(value);
    if (!data) return void 0;
    const normalizedName = name.toLowerCase();
    if (normalizedName.includes("individual")) return void 0;
    const windowSeconds = asFiniteNumber(data.limit_window_seconds);
    const looksLikeWindow = normalizedName.includes("window") || windowSeconds !== void 0 || "used_percent" in data || "remaining_percent" in data;
    if (!looksLikeWindow) return void 0;
    return { data, windowSeconds, order };
  }).filter((window) => window !== void 0).sort(
    (a, b) => (a.windowSeconds ?? Number.MAX_SAFE_INTEGER) - (b.windowSeconds ?? Number.MAX_SAFE_INTEGER) || a.order - b.order
  );
}
function getResetAfterSeconds(snapshot, nowMs) {
  const relative = asFiniteNumber(snapshot.reset_after_seconds);
  if (relative !== void 0) return Math.max(0, Math.round(relative));
  for (const key of ["reset_at", "resets_at", "resetAt", "resetsAt"]) {
    const timestamp = asFiniteNumber(snapshot[key]);
    if (timestamp === void 0) continue;
    const timestampSeconds = timestamp > 1e12 ? timestamp / 1e3 : timestamp;
    return Math.max(0, Math.round(timestampSeconds - nowMs / 1e3));
  }
  return void 0;
}
function appendQuotaDetails(details, percentages, windowSeconds) {
  const scope = windowSeconds === void 0 ? {} : { windowSeconds };
  details.push({ key: "used", value: `${formatPercent(percentages.used)}%`, ...scope });
  details.push({ key: "remaining", value: `${formatPercent(percentages.remaining)}%`, ...scope });
}
function parseOpenAIUsage(raw, nowMs = Date.now()) {
  const json = asRecord(raw);
  if (!json) throw new BalanceError("EMPTY");
  const details = [];
  if (typeof json.plan_type === "string" && json.plan_type) {
    details.push({ key: "plan", value: json.plan_type.toUpperCase() });
  }
  const rateLimit = asRecord(json.rate_limit);
  const remainingValues = [];
  let hasRateQuota = false;
  for (const window of getRateWindows(rateLimit)) {
    const percentages = getPercentages(window.data);
    if (percentages) {
      appendQuotaDetails(details, percentages, window.windowSeconds);
      remainingValues.push(percentages.remaining);
      hasRateQuota = true;
    }
    const resetAfter = getResetAfterSeconds(window.data, nowMs);
    if (resetAfter !== void 0) {
      details.push({
        key: "reset",
        value: String(resetAfter),
        ...window.windowSeconds === void 0 ? {} : { windowSeconds: window.windowSeconds }
      });
    }
  }
  const spendControl = asRecord(asRecord(json.spend_control)?.individual_limit);
  const individualLimit = asRecord(json.individual_limit) ?? asRecord(rateLimit?.individual_limit) ?? spendControl;
  const individualPercentages = individualLimit ? getPercentages(individualLimit) : void 0;
  if (individualPercentages) {
    remainingValues.push(individualPercentages.remaining);
    if (!hasRateQuota) appendQuotaDetails(details, individualPercentages);
  }
  if (individualLimit) {
    const resetAfter = getResetAfterSeconds(individualLimit, nowMs);
    if (resetAfter !== void 0) details.push({ key: "reset", value: String(resetAfter) });
  }
  const codeReviewWindow = asRecord(asRecord(json.code_review_rate_limit)?.primary_window);
  const codeReviewUsed = asFiniteNumber(codeReviewWindow?.used_percent);
  if (codeReviewUsed !== void 0) {
    details.push({
      key: "codeReview",
      value: `${formatPercent(clampPercent(100 - codeReviewUsed))}%`
    });
  }
  const credits = asRecord(json.credits);
  let hasCreditDetail = false;
  if (credits?.unlimited === true) {
    details.push({ key: "credits", value: "unlimited" });
    hasCreditDetail = true;
  } else {
    const creditBalance = asFiniteNumber(credits?.balance);
    if (creditBalance !== void 0) {
      details.push({ key: "credits", value: `$${creditBalance.toFixed(2)}` });
      hasCreditDetail = true;
    } else if (individualLimit) {
      const remaining = asFiniteNumber(individualLimit.remaining);
      const limit = asFiniteNumber(individualLimit.limit);
      const amounts = [remaining, limit].filter((value) => value !== void 0);
      if (amounts.length > 0) {
        details.push({ key: "credits", value: amounts.map(formatCreditAmount).join(" / ") });
        hasCreditDetail = true;
      }
    }
  }
  const resetCredits = asFiniteNumber(asRecord(json.rate_limit_reset_credits)?.available_count);
  if (resetCredits !== void 0) details.push({ key: "resetCredits", value: String(resetCredits) });
  if (details.length === 0 || !hasRateQuota && !individualPercentages && !hasCreditDetail && resetCredits === void 0) {
    throw new BalanceError("EMPTY");
  }
  const summaryRemaining = remainingValues.length > 0 ? Math.min(...remainingValues) : void 0;
  const summary = summaryRemaining === void 0 ? void 0 : formatPercent(summaryRemaining);
  return [
    {
      currency: "CODEX",
      total: summary === void 0 ? "0" : `${summary}%`,
      display: summary === void 0 ? "Codex" : `Codex ${summary}%`,
      details
    }
  ];
}
var openaiProvider = {
  id: "openai",
  name: "OpenAI Codex",
  keyPlaceholder: "OAuth access token (eyJ...)",
  async fetchBalance(accessToken, signal) {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      Referer: "https://chatgpt.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/147.0.0.0 Safari/537.36",
      "OpenAI-Beta": "codex-1",
      "oai-language": "zh-CN",
      originator: "Codex Desktop"
    };
    const accountId = getChatGPTAccountId(accessToken);
    if (accountId) headers["ChatGPT-Account-Id"] = accountId;
    const res = await fetch("https://chatgpt.com/backend-api/wham/usage", { headers, signal });
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401");
      if (res.status === 403) throw new BalanceError("403");
      throw new BalanceError(String(res.status));
    }
    const json = await res.json();
    return parseOpenAIUsage(json);
  }
};
var balanceProviders = [
  deepseekProvider,
  siliconflowProvider,
  openrouterProvider,
  moonshotProvider,
  hyperProvider,
  openaiProvider
];
function getBalanceProvider(id) {
  return balanceProviders.find((p) => p.id === id) ?? balanceProviders[0] ?? deepseekProvider;
}
function matchBalanceProvider(providerId) {
  const id = providerId.toLowerCase();
  const exact = balanceProviders.find((p) => p.id.toLowerCase() === id);
  if (exact) return exact;
  return balanceProviders.find((p) => id.startsWith(p.id.toLowerCase()));
}
function maskKey(k) {
  if (!k) return "";
  if (k.length <= 10) return k.slice(0, 5) + "*".repeat(Math.max(3, k.length - 5));
  return k.slice(0, 5) + "*".repeat(Math.max(3, k.length - 10)) + k.slice(-5);
}

// src/i18n.ts
var ZH_T = {
  saveFailed: "\u65E0\u6CD5\u4FDD\u5B58\u8BBE\u7F6E\uFF0C\u8BF7\u68C0\u67E5\u914D\u7F6E\u76EE\u5F55\u6743\u9650\u3002",
  commandFailed: "\u547D\u4EE4\u6267\u884C\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u914D\u7F6E\u3002",
  title: "\u7F13\u5B58\u7EDF\u8BA1",
  hit: "\u547D\u4E2D\u7387",
  totalHit: "\u603B\u547D\u4E2D:",
  read: "\u7F13\u5B58\u8BFB:",
  write: "\u7F13\u5B58\u5199:",
  miss: "\u672A\u547D\u4E2D:",
  out: "\u8F93\u51FA:",
  cost: "\u8D39\u7528:",
  saved: "\u7D2F\u8BA1\u8282\u7701:",
  model: "\u6A21\u578B:",
  provider: "\u63D0\u4F9B\u5546:",
  rate: "\u5355\u4EF7:",
  hitFolded: "\u547D\u4E2D",
  inputRate: "\u8F93\u5165",
  cacheRate: "\u7F13\u5B58",
  writeRate: "\u5199\u5165",
  noData: "\u7B49\u5F85\u7F13\u5B58\u6570\u636E...",
  tok: "tok",
  distTitle: "\u4F30\u7B97 Token \u5206\u5E03",
  distSys: "\u7CFB\u7EDF\u63D0\u793A:",
  distUser: "\u7528\u6237:",
  distAgent: "\u5B50\u4EE3\u7406\u6307\u4EE4:",
  distTool: "Tool \u8C03\u7528:",
  distRes: "Tool \u7ED3\u679C:",
  distReason: "\u63A8\u7406:",
  stepsCount: "\u672C\u56DE\u5408 {n} \u6B21\u8C03\u7528:",
  secDetail: "\u660E\u7EC6",
  secModel: "\u6A21\u578B",
  secSkills: "\u5DF2\u52A0\u8F7D\u6280\u80FD",
  secPerf: "\u6027\u80FD",
  perfTTFT: "\u9996\u5B57:",
  perfTPS: "\u901F\u5EA6:",
  perfLat: "\u5EF6\u8FDF:",
  perfAvg: "\u4E2D\u4F4D {v}",
  perfFilterOn: "\u6027\u80FD\u5DF2\u6309\u5F53\u524D\u6A21\u578B\u8FC7\u6EE4",
  perfFilterOff: "\u6027\u80FD\u7EDF\u8BA1\u8303\u56F4\u4E3A\u5168\u4F1A\u8BDD",
  tokS: "tok/s",
  balTotal: "\u603B\u4F59\u989D:",
  balNoKey: "\u672A\u914D\u7F6E {p} API Key",
  balLoading: "\u67E5\u8BE2\u4E2D...",
  balError: "\u67E5\u8BE2\u5931\u8D25",
  balErr401: "API Key \u65E0\u6548",
  balErr403: "\u4F59\u989D\u67E5\u8BE2\u88AB\u62D2\u7EDD",
  balErrEmpty: "\u672A\u83B7\u53D6\u5230\u4F59\u989D\u6570\u636E",
  balErrTimeout: "\u67E5\u8BE2\u8D85\u65F6",
  balUnsupported: "\u5F53\u524D\u63D0\u4F9B\u5546\u4E0D\u652F\u6301\u4F59\u989D\u67E5\u8BE2",
  balDetailPlan: "\u5957\u9910",
  balDetailUsed: "\u5DF2\u7528",
  balDetailRemaining: "\u5269\u4F59",
  balDetailWindow: "\u5468\u671F",
  balDetailReset: "\u91CD\u7F6E",
  balDetailCodeReview: "Code Review",
  balDetailCredits: "Credits",
  balDetailResetCredits: "\u91CD\u7F6E\u6B21\u6570",
  balUnlimited: "\u65E0\u9650",
  balDay: "\u5929",
  balHour: "\u5C0F\u65F6",
  balMinute: "\u5206\u949F",
  balResetSoon: "\u5373\u5C06\u91CD\u7F6E",
  barHit: "\u547D\u4E2D\u7387",
  barTok: "Tokens",
  barBal: "\u4F59\u989D",
  barTPS: "\u901F\u5EA6",
  barTTFT: "\u9996\u5B57",
  barLat: "\u5EF6\u8FDF",
  barTool: "\u5DE5\u5177",
  barFirstToken: "\u9996 Token",
  styleDefault: "\u9ED8\u8BA4",
  styleDsh: "DSH",
  styleMin: "\u6781\u7B80",
  styleTitle: "\u663E\u793A\u6837\u5F0F",
  styleSet: "\u663E\u793A\u6837\u5F0F\uFF1A{s}",
  barItemsTitle: "\u663E\u793A\u9879\u76EE",
  tpsOutput: "\u8F93\u51FA\u901F\u5EA6",
  tpsPerceived: "\u4F53\u611F\u901F\u5EA6",
  tpsModeTitle: "\u901F\u5EA6\u8BA1\u7B97\u65B9\u5F0F",
  tpsModeSet: "\u901F\u5EA6\u8BA1\u7B97\uFF1A{s}",
  // ── /cache-section 面板 ──
  secToggle: "\u5207\u6362\u533A\u5757",
  secBalance: "\u4F59\u989D",
  secBottom: "\u5E95\u90E8\u72B6\u6001\u680F",
  secSidebar: "\u4FA7\u8FB9\u680F",
  secRealtimeV1: "\u5B9E\u65F6\u4FE1\u606F",
  secBorder: "\u9762\u677F\u8FB9\u6846",
  // ── 提示消息 ──
  keySaved: "API Key \u5DF2\u4FDD\u5B58\uFF0C\u6B63\u5728\u67E5\u8BE2\u4F59\u989D...",
  keyCleared: "API Key \u5DF2\u6E05\u9664",
  currencySet: "\u5E01\u79CD: {v} ({s}), \u6C47\u7387: {r}",
  rateSet: "\u6C47\u7387\u5DF2\u8BBE\u4E3A {r}",
  panelConfigTitle: "\u7F13\u5B58\u9762\u677F\u914D\u7F6E",
  panelConfigMsg: "\u5E01\u79CD: {c} | \u6C47\u7387: {r} | \u4FA7\u8FB9\u680F: {s} | \u660E\u7EC6: {d} | \u6A21\u578B: {m} | \u5206\u5E03: {t} | \u6280\u80FD: {k} | \u6027\u80FD: {p} | \u4F59\u989D: {b} | \u5E95\u90E8: {f}",
  borderShown: "\u9762\u677F\u8FB9\u6846 \u5DF2\u663E\u793A",
  borderHidden: "\u9762\u677F\u8FB9\u6846 \u5DF2\u9690\u85CF",
  sectionShown: "{s} \u5DF2\u663E\u793A",
  sectionHidden: "{s} \u5DF2\u9690\u85CF",
  langSwitched: "\u8BED\u8A00\u5DF2\u5207\u6362\u4E3A\u4E2D\u6587",
  autoSwitchOn: "\u81EA\u52A8\u5207\u6362\u4F59\u989D\u63D0\u4F9B\u5546: \u5F00",
  autoSwitchOff: "\u81EA\u52A8\u5207\u6362\u4F59\u989D\u63D0\u4F9B\u5546: \u5173",
  providerManual: "\u4F59\u989D\u63D0\u4F9B\u5546: {p}\uFF08\u81EA\u52A8\u5207\u6362\u5DF2\u5173\u95ED\uFF09",
  runInSession: "\u8BF7\u5728\u4F1A\u8BDD\u5185\u8FD0\u884C\u6B64\u547D\u4EE4",
  backToMain: "\u5DF2\u5207\u56DE\u4E3B\u4F1A\u8BDD",
  subAgentSwitched: "\u5DF2\u5207\u6362\u81F3\u5B50\u4EE3\u7406: {s}",
  // ── 对话框 / 菜单 ──
  langTitle: "\u663E\u793A\u8BED\u8A00",
  subPrefix: "\u5B50\u4EE3\u7406: ",
  keyUser: "\uFF08\u7528\u6237 key\uFF09",
  keyOpenCode: "\uFF08OpenCode\uFF09",
  keyNotSet: "\uFF08\u672A\u914D\u7F6E\uFF09",
  balKeyPrompt: "\u8F93\u5165 {p} API Key \u4EE5\u663E\u793A\u8D26\u6237\u4F59\u989D\uFF08\u7559\u7A7A\u6E05\u9664\uFF09",
  balProvTitle: "\u4F59\u989D\u63D0\u4F9B\u5546 / \u81EA\u52A8\u5207\u6362",
  autoSwitchOpt: "\u81EA\u52A8\u5207\u6362\u63D0\u4F9B\u5546",
  balSelectTitle: "\u9009\u62E9\u4F59\u989D\u63D0\u4F9B\u5546",
  backToMainTitle: "\u56DE\u5230\u4E3B\u4F1A\u8BDD",
  subSelectTitle: "\u9009\u62E9\u5B50\u4EE3\u7406",
  subSwitchTitle: "\u5207\u6362\u5B50\u4EE3\u7406",
  subViewTitle: "\u67E5\u770B\u5B50\u4EE3\u7406\u7F13\u5B58",
  subNoFound: "\u672A\u627E\u5230\u5B50\u4EE3\u7406\uFF0C\u8BF7\u624B\u52A8\u7C98\u8D34 Session ID"
};
var EN_T = {
  saveFailed: "Could not save settings. Check configuration directory permissions.",
  commandFailed: "Command failed. Please check your configuration.",
  title: "Token Cache",
  hit: "Hit",
  totalHit: "Total Hit:",
  read: "Read:",
  write: "Write:",
  miss: "Miss:",
  out: "Out:",
  cost: "Cost:",
  saved: "Total Saved:",
  model: "Model:",
  provider: "Provider:",
  rate: "Rate:",
  hitFolded: "hit",
  inputRate: "in",
  cacheRate: "cache",
  writeRate: "write",
  noData: "Waiting for cache data...",
  tok: "tok",
  distTitle: "Estimated Token Dist.",
  distSys: "System:",
  distUser: "User:",
  distAgent: "Sub-Agent Instr:",
  distTool: "Tool Call:",
  distRes: "Tool Result:",
  distReason: "Reasoning:",
  stepsCount: "Turn #{n} calls:",
  secDetail: "Detail",
  secModel: "Model",
  secSkills: "Loaded Skills",
  secPerf: "Performance",
  perfTTFT: "TTFT:",
  perfTPS: "TPS:",
  perfLat: "Latency:",
  perfAvg: "med {v}",
  perfFilterOn: "Performance stats filtered to current model",
  perfFilterOff: "Performance stats now cover the whole session",
  tokS: "tok/s",
  balTotal: "Total:",
  balNoKey: "{p} API Key not set",
  balLoading: "Fetching...",
  balError: "Fetch failed",
  balErr401: "Invalid API Key",
  balErr403: "Balance request rejected",
  balErrEmpty: "No balance data",
  balErrTimeout: "Request timed out",
  balUnsupported: "Balance query unsupported",
  balDetailPlan: "Plan",
  balDetailUsed: "Used",
  balDetailRemaining: "Remaining",
  balDetailWindow: "Window",
  balDetailReset: "Reset",
  balDetailCodeReview: "Code Review",
  balDetailCredits: "Credits",
  balDetailResetCredits: "Reset credits",
  balUnlimited: "Unlimited",
  balDay: "d",
  balHour: "h",
  balMinute: "m",
  balResetSoon: "soon",
  barHit: "Hit",
  barTok: "Tok",
  barBal: "Bal",
  barTPS: "TPS",
  barTTFT: "TTFT",
  barLat: "Lat",
  barTool: "Tool",
  barFirstToken: "TTFT",
  styleDefault: "Default",
  styleDsh: "DSH",
  styleMin: "Minimal",
  styleTitle: "Display Style",
  styleSet: "Display style: {s}",
  barItemsTitle: "Display Items",
  tpsOutput: "Output Speed",
  tpsPerceived: "Perceived Speed",
  tpsModeTitle: "Speed Calculation",
  tpsModeSet: "Speed calc: {s}",
  // ── /cache-section 面板 ──
  secToggle: "Toggle Section",
  secBalance: "Balance",
  secBottom: "Bottom Bar",
  secSidebar: "Sidebar",
  secRealtimeV1: "Real-time Info",
  secBorder: "Panel Border",
  // ── 提示消息 ──
  keySaved: "API Key saved, fetching balance...",
  keyCleared: "API Key cleared",
  currencySet: "Currency: {v} ({s}), rate: {r}",
  rateSet: "Exchange rate set to {r}",
  panelConfigTitle: "Cache Panel Config",
  panelConfigMsg: "Currency: {c} | Rate: {r} | Sidebar: {s} | Detail: {d} | Model: {m} | Dist: {t} | Skills: {k} | Perf: {p} | Balance: {b} | Bottom: {f}",
  borderShown: "Panel border shown",
  borderHidden: "Panel border hidden",
  sectionShown: "{s} section shown",
  sectionHidden: "{s} section hidden",
  langSwitched: "Switched to English",
  autoSwitchOn: "Auto-switch balance provider: ON",
  autoSwitchOff: "Auto-switch balance provider: OFF",
  providerManual: "Balance provider: {p} (auto-switch off)",
  runInSession: "Please run this command inside a session",
  backToMain: "Switched to main session",
  subAgentSwitched: "Showing sub-agent: {s}",
  // ── 对话框与菜单 ──
  langTitle: "Display Language",
  subPrefix: "Sub: ",
  keyUser: " (user key)",
  keyOpenCode: " (OpenCode)",
  keyNotSet: " (not set)",
  balKeyPrompt: "Enter your {p} API key to show account balance (leave empty to clear)",
  balProvTitle: "Balance Provider / Auto-switch",
  autoSwitchOpt: "Auto-switch provider",
  balSelectTitle: "Select Balance Provider",
  backToMainTitle: "Back to Main",
  subSelectTitle: "Select Sub-Agent",
  subSwitchTitle: "Switch Sub",
  subViewTitle: "View Sub Cache",
  subNoFound: "No sub-agents found. Paste a Session ID manually"
};
var JA_T = {
  saveFailed: "\u8A2D\u5B9A\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3002\u8A2D\u5B9A\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u306E\u6A29\u9650\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
  commandFailed: "\u30B3\u30DE\u30F3\u30C9\u3092\u5B9F\u884C\u3067\u304D\u307E\u305B\u3093\u3002\u8A2D\u5B9A\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
  title: "\u30AD\u30E3\u30C3\u30B7\u30E5\u7D71\u8A08",
  hit: "\u30D2\u30C3\u30C8\u7387",
  totalHit: "\u7DCF\u30D2\u30C3\u30C8:",
  read: "\u30AD\u30E3\u30C3\u30B7\u30E5\u8AAD\u8FBC:",
  write: "\u30AD\u30E3\u30C3\u30B7\u30E5\u66F8\u8FBC:",
  miss: "\u672A\u30D2\u30C3\u30C8:",
  out: "\u51FA\u529B:",
  cost: "\u8CBB\u7528:",
  saved: "\u7D2F\u8A08\u7BC0\u7D04:",
  model: "\u30E2\u30C7\u30EB:",
  provider: "\u30D7\u30ED\u30D0\u30A4\u30C0:",
  rate: "\u5358\u4FA1:",
  hitFolded: "\u30D2\u30C3\u30C8",
  inputRate: "\u5165\u529B",
  cacheRate: "\u30AD\u30E3\u30C3\u30B7\u30E5",
  writeRate: "\u66F8\u8FBC",
  noData: "\u30AD\u30E3\u30C3\u30B7\u30E5\u30C7\u30FC\u30BF\u5F85\u6A5F\u4E2D...",
  tok: "tok",
  distTitle: "Token \u5206\u5E03\uFF08\u63A8\u5B9A\uFF09",
  distSys: "\u30B7\u30B9\u30C6\u30E0:",
  distUser: "\u30E6\u30FC\u30B6\u30FC:",
  distAgent: "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u6307\u793A:",
  distTool: "Tool \u547C\u3073\u51FA\u3057:",
  distRes: "Tool \u7D50\u679C:",
  distReason: "\u63A8\u8AD6:",
  stepsCount: "\u4ECA\u56DE {n} \u56DE\u547C\u51FA:",
  secDetail: "\u660E\u7D30",
  secModel: "\u30E2\u30C7\u30EB",
  secSkills: "\u8AAD\u307F\u8FBC\u307F\u6E08\u307F\u30B9\u30AD\u30EB",
  secPerf: "\u30D1\u30D5\u30A9\u30FC\u30DE\u30F3\u30B9",
  perfTTFT: "TTFT:",
  perfTPS: "\u901F\u5EA6:",
  perfLat: "\u9045\u5EF6:",
  perfAvg: "\u4E2D\u592E\u5024 {v}",
  perfFilterOn: "\u6027\u80FD\u3092\u73FE\u5728\u306E\u30E2\u30C7\u30EB\u306B\u7D5E\u308A\u8FBC\u307F\u307E\u3057\u305F",
  perfFilterOff: "\u6027\u80FD\u7D71\u8A08\u306F\u30BB\u30C3\u30B7\u30E7\u30F3\u5168\u4F53\u306B\u623B\u3057\u307E\u3057\u305F",
  tokS: "tok/s",
  balTotal: "\u7DCF\u6B8B\u9AD8:",
  balNoKey: "{p} \u306E API Key \u672A\u8A2D\u5B9A",
  balLoading: "\u53D6\u5F97\u4E2D...",
  balError: "\u53D6\u5F97\u5931\u6557",
  balErr401: "API Key \u7121\u52B9",
  balErr403: "\u6B8B\u9AD8\u7167\u4F1A\u304C\u62D2\u5426\u3055\u308C\u307E\u3057\u305F",
  balErrEmpty: "\u6B8B\u9AD8\u30C7\u30FC\u30BF\u306A\u3057",
  balErrTimeout: "\u30BF\u30A4\u30E0\u30A2\u30A6\u30C8",
  balUnsupported: "\u3053\u306E\u30D7\u30ED\u30D0\u30A4\u30C0\u306F\u6B8B\u9AD8\u7167\u4F1A\u975E\u5BFE\u5FDC",
  balDetailPlan: "\u30D7\u30E9\u30F3",
  balDetailUsed: "\u4F7F\u7528\u6E08\u307F",
  balDetailRemaining: "\u6B8B\u308A",
  balDetailWindow: "\u671F\u9593",
  balDetailReset: "\u30EA\u30BB\u30C3\u30C8",
  balDetailCodeReview: "Code Review",
  balDetailCredits: "Credits",
  balDetailResetCredits: "\u30EA\u30BB\u30C3\u30C8\u56DE\u6570",
  balUnlimited: "\u7121\u5236\u9650",
  balDay: "\u65E5",
  balHour: "\u6642\u9593",
  balMinute: "\u5206",
  balResetSoon: "\u307E\u3082\u306A\u304F",
  barHit: "\u30D2\u30C3\u30C8\u7387",
  barTok: "\u30C8\u30FC\u30AF\u30F3",
  barBal: "\u6B8B\u9AD8",
  barTPS: "\u901F\u5EA6",
  barTTFT: "TTFT",
  barLat: "\u9045\u5EF6",
  barTool: "\u30C4\u30FC\u30EB",
  barFirstToken: "TTFT",
  styleDefault: "\u30C7\u30D5\u30A9\u30EB\u30C8",
  styleDsh: "DSH",
  styleMin: "\u30DF\u30CB\u30DE\u30EB",
  styleTitle: "\u8868\u793A\u30B9\u30BF\u30A4\u30EB",
  styleSet: "\u8868\u793A\u30B9\u30BF\u30A4\u30EB: {s}",
  barItemsTitle: "\u8868\u793A\u9805\u76EE",
  tpsOutput: "\u51FA\u529B\u901F\u5EA6",
  tpsPerceived: "\u4F53\u611F\u901F\u5EA6",
  tpsModeTitle: "\u901F\u5EA6\u8A08\u7B97\u65B9\u5F0F",
  tpsModeSet: "\u901F\u5EA6\u8A08\u7B97: {s}",
  // ── /cache-section 面板 ──
  secToggle: "\u30BB\u30AF\u30B7\u30E7\u30F3\u5207\u66FF",
  secBalance: "\u6B8B\u9AD8",
  secBottom: "\u4E0B\u90E8\u30B9\u30C6\u30FC\u30BF\u30B9\u30D0\u30FC",
  secSidebar: "\u30B5\u30A4\u30C9\u30D0\u30FC",
  secRealtimeV1: "\u30EA\u30A2\u30EB\u30BF\u30A4\u30E0\u60C5\u5831",
  secBorder: "\u30D1\u30CD\u30EB\u67A0\u7DDA",
  // ── 提示消息 ──
  keySaved: "API Key \u4FDD\u5B58\u6E08\u307F\u3001\u6B8B\u9AD8\u3092\u53D6\u5F97\u4E2D...",
  keyCleared: "API Key \u3092\u30AF\u30EA\u30A2\u3057\u307E\u3057\u305F",
  currencySet: "\u901A\u8CA8: {v} ({s}), \u30EC\u30FC\u30C8: {r}",
  rateSet: "\u30EC\u30FC\u30C8\u3092 {r} \u306B\u8A2D\u5B9A\u3057\u307E\u3057\u305F",
  panelConfigTitle: "\u30D1\u30CD\u30EB\u8A2D\u5B9A",
  panelConfigMsg: "\u901A\u8CA8: {c} | \u30EC\u30FC\u30C8: {r} | \u30B5\u30A4\u30C9\u30D0\u30FC: {s} | \u660E\u7D30: {d} | \u30E2\u30C7\u30EB: {m} | \u5206\u5E03: {t} | \u30B9\u30AD\u30EB: {k} | \u6027\u80FD: {p} | \u6B8B\u9AD8: {b} | \u4E0B\u90E8: {f}",
  borderShown: "\u30D1\u30CD\u30EB\u67A0\u7DDA \u8868\u793A",
  borderHidden: "\u30D1\u30CD\u30EB\u67A0\u7DDA \u975E\u8868\u793A",
  sectionShown: "{s} \u8868\u793A",
  sectionHidden: "{s} \u975E\u8868\u793A",
  langSwitched: "\u65E5\u672C\u8A9E\u306B\u5207\u308A\u66FF\u3048\u307E\u3057\u305F",
  autoSwitchOn: "\u6B8B\u9AD8\u30D7\u30ED\u30D0\u30A4\u30C0\u81EA\u52D5\u5207\u66FF: \u30AA\u30F3",
  autoSwitchOff: "\u6B8B\u9AD8\u30D7\u30ED\u30D0\u30A4\u30C0\u81EA\u52D5\u5207\u66FF: \u30AA\u30D5",
  providerManual: "\u6B8B\u9AD8\u30D7\u30ED\u30D0\u30A4\u30C0: {p}\uFF08\u81EA\u52D5\u5207\u66FF\u30AA\u30D5\uFF09",
  runInSession: "\u30BB\u30C3\u30B7\u30E7\u30F3\u5185\u3067\u5B9F\u884C\u3057\u3066\u304F\u3060\u3055\u3044",
  backToMain: "\u30E1\u30A4\u30F3\u30BB\u30C3\u30B7\u30E7\u30F3\u306B\u623B\u308A\u307E\u3057\u305F",
  subAgentSwitched: "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u3078\u5207\u66FF: {s}",
  // ── 对话框与菜单 ──
  langTitle: "\u8868\u793A\u8A00\u8A9E",
  subPrefix: "\u30B5\u30D6: ",
  keyUser: "\uFF08\u30E6\u30FC\u30B6\u30FC key\uFF09",
  keyOpenCode: "\uFF08OpenCode\uFF09",
  keyNotSet: "\uFF08\u672A\u8A2D\u5B9A\uFF09",
  balKeyPrompt: "{p} \u306E API Key \u3092\u5165\u529B\u3057\u3066\u6B8B\u9AD8\u3092\u8868\u793A\uFF08\u7A7A\u6B04\u3067\u30AF\u30EA\u30A2\uFF09",
  balProvTitle: "\u6B8B\u9AD8\u30D7\u30ED\u30D0\u30A4\u30C0 / \u81EA\u52D5\u5207\u66FF",
  autoSwitchOpt: "\u81EA\u52D5\u5207\u66FF\u30D7\u30ED\u30D0\u30A4\u30C0",
  balSelectTitle: "\u6B8B\u9AD8\u30D7\u30ED\u30D0\u30A4\u30C0\u9078\u629E",
  backToMainTitle: "\u30E1\u30A4\u30F3\u306B\u623B\u308B",
  subSelectTitle: "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u9078\u629E",
  subSwitchTitle: "\u30B5\u30D6\u5207\u66FF",
  subViewTitle: "\u30B5\u30D6\u30AD\u30E3\u30C3\u30B7\u30E5\u8868\u793A",
  subNoFound: "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3002Session ID \u3092\u624B\u52D5\u3067\u8CBC\u308A\u4ED8\u3051\u3066\u304F\u3060\u3055\u3044"
};
var KO_T = {
  saveFailed: "\uC124\uC815\uC744 \uC800\uC7A5\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \uC124\uC815 \uB514\uB809\uD130\uB9AC \uAD8C\uD55C\uC744 \uD655\uC778\uD558\uC138\uC694.",
  commandFailed: "\uBA85\uB839 \uC2E4\uD589\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4. \uC124\uC815\uC744 \uD655\uC778\uD558\uC138\uC694.",
  title: "\uCE90\uC2DC \uD1B5\uACC4",
  hit: "\uD788\uD2B8\uC728",
  totalHit: "\uCD1D \uD788\uD2B8:",
  read: "\uCE90\uC2DC \uC77D\uAE30:",
  write: "\uCE90\uC2DC \uC4F0\uAE30:",
  miss: "\uBBF8\uD788\uD2B8:",
  out: "\uCD9C\uB825:",
  cost: "\uBE44\uC6A9:",
  saved: "\uB204\uC801 \uC808\uC57D:",
  model: "\uBAA8\uB378:",
  provider: "\uD504\uB85C\uBC14\uC774\uB354:",
  rate: "\uB2E8\uAC00:",
  hitFolded: "\uD788\uD2B8",
  inputRate: "\uC785\uB825",
  cacheRate: "\uCE90\uC2DC",
  writeRate: "\uC4F0\uAE30",
  noData: "\uCE90\uC2DC \uB370\uC774\uD130 \uB300\uAE30 \uC911...",
  tok: "tok",
  distTitle: "Token \uBD84\uD3EC(\uCD94\uC815)",
  distSys: "\uC2DC\uC2A4\uD15C:",
  distUser: "\uC0AC\uC6A9\uC790:",
  distAgent: "\uC11C\uBE0C \uC5D0\uC774\uC804\uD2B8 \uC9C0\uC2DC:",
  distTool: "Tool \uD638\uCD9C:",
  distRes: "Tool \uACB0\uACFC:",
  distReason: "\uCD94\uB860:",
  stepsCount: "\uC774\uBC88 \uD134 {n}\uD68C \uD638\uCD9C:",
  secDetail: "\uC0C1\uC138",
  secModel: "\uBAA8\uB378",
  secSkills: "\uB85C\uB4DC\uB41C \uC2A4\uD0AC",
  secPerf: "\uC131\uB2A5",
  perfTTFT: "TTFT:",
  perfTPS: "\uC18D\uB3C4:",
  perfLat: "\uC9C0\uC5F0:",
  perfAvg: "\uC911\uC559\uAC12 {v}",
  perfFilterOn: "\uC131\uB2A5\uC774 \uD604\uC7AC \uBAA8\uB378\uB85C \uD544\uD130\uB9C1\uB418\uC5C8\uC2B5\uB2C8\uB2E4",
  perfFilterOff: "\uC131\uB2A5 \uD1B5\uACC4\uAC00 \uC804\uCCB4 \uC138\uC158\uC73C\uB85C \uC804\uD658\uB418\uC5C8\uC2B5\uB2C8\uB2E4",
  tokS: "tok/s",
  balTotal: "\uCD1D \uC794\uC561:",
  balNoKey: "{p} API Key \uBBF8\uC124\uC815",
  balLoading: "\uC870\uD68C \uC911...",
  balError: "\uC870\uD68C \uC2E4\uD328",
  balErr401: "API Key \uBB34\uD6A8",
  balErr403: "\uC794\uC561 \uC870\uD68C\uAC00 \uAC70\uBD80\uB418\uC5C8\uC2B5\uB2C8\uB2E4",
  balErrEmpty: "\uC794\uC561 \uB370\uC774\uD130 \uC5C6\uC74C",
  balErrTimeout: "\uC2DC\uAC04 \uCD08\uACFC",
  balUnsupported: "\uC774 \uD504\uB85C\uBC14\uC774\uB354\uB294 \uC794\uC561 \uC870\uD68C \uBBF8\uC9C0\uC6D0",
  balDetailPlan: "\uD50C\uB79C",
  balDetailUsed: "\uC0AC\uC6A9",
  balDetailRemaining: "\uC794\uC5EC",
  balDetailWindow: "\uC8FC\uAE30",
  balDetailReset: "\uC7AC\uC124\uC815",
  balDetailCodeReview: "Code Review",
  balDetailCredits: "Credits",
  balDetailResetCredits: "\uC7AC\uC124\uC815 \uD69F\uC218",
  balUnlimited: "\uBB34\uC81C\uD55C",
  balDay: "\uC77C",
  balHour: "\uC2DC\uAC04",
  balMinute: "\uBD84",
  balResetSoon: "\uACE7 \uC7AC\uC124\uC815",
  barHit: "\uD788\uD2B8\uC728",
  barTok: "\uD1A0\uD070",
  barBal: "\uC794\uC561",
  barTPS: "\uC18D\uB3C4",
  barTTFT: "TTFT",
  barLat: "\uC9C0\uC5F0",
  barTool: "\uB3C4\uAD6C",
  barFirstToken: "TTFT",
  styleDefault: "\uAE30\uBCF8",
  styleDsh: "DSH",
  styleMin: "\uBBF8\uB2C8\uBA40",
  styleTitle: "\uD45C\uC2DC \uC2A4\uD0C0\uC77C",
  styleSet: "\uD45C\uC2DC \uC2A4\uD0C0\uC77C: {s}",
  barItemsTitle: "\uD45C\uC2DC \uD56D\uBAA9",
  tpsOutput: "\uCD9C\uB825 \uC18D\uB3C4",
  tpsPerceived: "\uCCB4\uAC10 \uC18D\uB3C4",
  tpsModeTitle: "\uC18D\uB3C4 \uACC4\uC0B0 \uBC29\uC2DD",
  tpsModeSet: "\uC18D\uB3C4 \uACC4\uC0B0: {s}",
  // ── /cache-section 面板 ──
  secToggle: "\uC139\uC158 \uC804\uD658",
  secBalance: "\uC794\uC561",
  secBottom: "\uD558\uB2E8 \uC0C1\uD0DC\uBC14",
  secSidebar: "\uC0AC\uC774\uB4DC\uBC14",
  secRealtimeV1: "\uC2E4\uC2DC\uAC04 \uC815\uBCF4",
  secBorder: "\uD328\uB110 \uD14C\uB450\uB9AC",
  // ── 提示消息 ──
  keySaved: "API Key \uC800\uC7A5\uB428, \uC794\uC561 \uC870\uD68C \uC911...",
  keyCleared: "API Key \uC0AD\uC81C\uB428",
  currencySet: "\uD1B5\uD654: {v} ({s}), \uD658\uC728: {r}",
  rateSet: "\uD658\uC728\uC744 {r}(\uC73C)\uB85C \uC124\uC815\uD588\uC2B5\uB2C8\uB2E4",
  panelConfigTitle: "\uD328\uB110 \uC124\uC815",
  panelConfigMsg: "\uD1B5\uD654: {c} | \uD658\uC728: {r} | \uC0AC\uC774\uB4DC\uBC14: {s} | \uC0C1\uC138: {d} | \uBAA8\uB378: {m} | \uBD84\uD3EC: {t} | \uC2A4\uD0AC: {k} | \uC131\uB2A5: {p} | \uC794\uC561: {b} | \uD558\uB2E8: {f}",
  borderShown: "\uD328\uB110 \uD14C\uB450\uB9AC \uD45C\uC2DC",
  borderHidden: "\uD328\uB110 \uD14C\uB450\uB9AC \uC228\uAE40",
  sectionShown: "{s} \uD45C\uC2DC",
  sectionHidden: "{s} \uC228\uAE40",
  langSwitched: "\uD55C\uAD6D\uC5B4\uB85C \uC804\uD658\uD588\uC2B5\uB2C8\uB2E4",
  autoSwitchOn: "\uC794\uC561 \uD504\uB85C\uBC14\uC774\uB354 \uC790\uB3D9 \uC804\uD658: \uCF1C\uC9D0",
  autoSwitchOff: "\uC794\uC561 \uD504\uB85C\uBC14\uC774\uB354 \uC790\uB3D9 \uC804\uD658: \uAEBC\uC9D0",
  providerManual: "\uC794\uC561 \uD504\uB85C\uBC14\uC774\uB354: {p}(\uC790\uB3D9 \uC804\uD658 \uAEBC\uC9D0)",
  runInSession: "\uC138\uC158 \uB0B4\uC5D0\uC11C \uC2E4\uD589\uD574 \uC8FC\uC138\uC694",
  backToMain: "\uBA54\uC778 \uC138\uC158\uC73C\uB85C \uB3CC\uC544\uAC14\uC2B5\uB2C8\uB2E4",
  subAgentSwitched: "\uC11C\uBE0C \uC5D0\uC774\uC804\uD2B8\uB85C \uC804\uD658: {s}",
  // ── 对话框与菜单 ──
  langTitle: "\uD45C\uC2DC \uC5B8\uC5B4",
  subPrefix: "\uC11C\uBE0C: ",
  keyUser: "(\uC0AC\uC6A9\uC790 key)",
  keyOpenCode: "(OpenCode)",
  keyNotSet: "(\uBBF8\uC124\uC815)",
  balKeyPrompt: "{p} API Key\uB97C \uC785\uB825\uD558\uC5EC \uC794\uC561 \uD45C\uC2DC(\uBE44\uC6B0\uBA74 \uC0AD\uC81C)",
  balProvTitle: "\uC794\uC561 \uD504\uB85C\uBC14\uC774\uB354 / \uC790\uB3D9 \uC804\uD658",
  autoSwitchOpt: "\uC790\uB3D9 \uC804\uD658 \uD504\uB85C\uBC14\uC774\uB354",
  balSelectTitle: "\uC794\uC561 \uD504\uB85C\uBC14\uC774\uB354 \uC120\uD0DD",
  backToMainTitle: "\uBA54\uC778\uC73C\uB85C \uB3CC\uC544\uAC00\uAE30",
  subSelectTitle: "\uC11C\uBE0C \uC5D0\uC774\uC804\uD2B8 \uC120\uD0DD",
  subSwitchTitle: "\uC11C\uBE0C \uC804\uD658",
  subViewTitle: "\uC11C\uBE0C \uCE90\uC2DC \uBCF4\uAE30",
  subNoFound: "\uC11C\uBE0C \uC5D0\uC774\uC804\uD2B8\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. Session ID\uB97C \uC9C1\uC811 \uBD99\uC5EC\uB123\uC73C\uC138\uC694"
};
var LANGS = { zh: ZH_T, en: EN_T, ja: JA_T, ko: KO_T };
var LANG_META = [
  { code: "zh", label: "\u4E2D\u6587" },
  { code: "en", label: "English" },
  { code: "ja", label: "\u65E5\u672C\u8A9E" },
  { code: "ko", label: "\uD55C\uAD6D\uC5B4" }
];
function applyParams(tpl, params) {
  if (!params) return tpl;
  return tpl.replace(/\{(\w+)\}/g, (m, k) => k in params ? String(params[k]) : m);
}
function createT(getCode) {
  return (key, params) => applyParams(LANGS[getCode()][key], params);
}
function detectLang() {
  try {
    const loc = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase();
    if (loc.startsWith("zh")) return "zh";
    if (loc.startsWith("ja")) return "ja";
    if (loc.startsWith("ko")) return "ko";
    return "en";
  } catch {
    return "en";
  }
}

// src/tokens.ts
function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
var ASCII_PER_TOKEN = {
  thinking: 4,
  // reasoning part：~95% ascii 思考流（实测密度 4.04）
  answer: 2.9,
  // text part：符号/代码片段密集的答案（实测 2.97，含全角/符号稀释）
  code: 3.7
  // tool raw/output：纯代码/命令输出（实测密度 3.71）
};
function estimateTokens(text, profile) {
  if (!text || text.length === 0) return 0;
  let ascii = 0;
  let cjk = 0;
  let han = 0;
  for (const c of text) {
    const code = c.codePointAt(0) ?? 0;
    if (code >= 19968 && code <= 40959)
      han++;
    else if (code >= 12352 && code <= 12543)
      cjk++;
    else if (code >= 12288 && code <= 12351)
      cjk++;
    else if (code >= 65280 && code <= 65519)
      cjk++;
    else if (code >= 44032 && code <= 55203)
      cjk++;
    else if (code >= 4352 && code <= 4607)
      cjk++;
    else if (code >= 11904 && code <= 12031)
      cjk++;
    else ascii++;
  }
  let asciiPerToken;
  if (profile) {
    asciiPerToken = ASCII_PER_TOKEN[profile];
  } else {
    const trimmed = text.trimStart();
    const strippedFence = trimmed.replace(/^\x60{3}\w*\s*\n?/, "");
    const jsonLike = (strippedFence.startsWith("{") || strippedFence.startsWith("[")) && /"[^"]+"\s*:/.test(strippedFence);
    const codeLike = !jsonLike && /```|^import |^export |^function |^const |^let |^var |^class |^interface |^type |^def |^fn |^pub |^use |^mod |^package /m.test(
      text
    );
    asciiPerToken = jsonLike || codeLike ? ASCII_PER_TOKEN.code : 3.3;
  }
  return Math.max(1, Math.ceil(ascii / asciiPerToken + cjk / 1 + han / 1.5));
}

// src/perf.ts
var MIN_GEN_MS = 300;
var BUFFER_MS_PER_TOKEN = 1;
var LIVE_MIN_GEN_MS = 500;
var LIVE_MIN_TOK = 8;
var BUFFERED_GAP_MS = 150;
var BUFFERED_MIN_PARAM_TOK = 30;
var BUFFERED_SPEED_RATIO = 5;
function mergedIntervalMs(intervals, lo, hi) {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let ms = 0;
  let ws = -1;
  let we = -1;
  for (const [s, e] of sorted) {
    const a = Math.max(s, lo);
    const b = hi === void 0 ? e : Math.min(e, hi);
    if (b <= a) continue;
    if (ws < 0) {
      ws = a;
      we = b;
    } else if (a <= we) {
      if (b > we) we = b;
    } else {
      ms += we - ws;
      ws = a;
      we = b;
    }
  }
  if (ws >= 0) ms += we - ws;
  return ms;
}
function passesTpsGate(genTok, genMs, minGenMs = MIN_GEN_MS, minMsPerToken = BUFFER_MS_PER_TOKEN) {
  return genTok > 0 && genMs >= Math.max(minGenMs, genTok * minMsPerToken);
}
function toolParamText(p) {
  const st = p.state;
  try {
    if (typeof st?.raw === "string" && st.raw) return st.raw;
    return st?.input != null ? JSON.stringify(st.input) : "";
  } catch {
    return "";
  }
}
function bufferedParamTok(toolRefs, contentRefs, fs) {
  const fts = Math.min(...toolRefs.map((t) => t.start));
  const pre = contentRefs.filter((c) => c.end <= fts);
  if (pre.length === 0) return 0;
  const anchor = Math.max(...pre.map((c) => c.end));
  const gap = fts - anchor;
  if (gap > BUFFERED_GAP_MS) return 0;
  let visTok = 0;
  for (const c of pre)
    visTok += Math.ceil(c.len / (c.reasoning ? ASCII_PER_TOKEN.thinking : ASCII_PER_TOKEN.answer));
  const visMs = anchor - fs;
  const visTps = visMs > 0 ? visTok / visMs * 1e3 : 0;
  if (visTps <= 0) return 0;
  const paramTok = toolRefs.reduce(
    (n, t) => n + Math.ceil(toolParamText(t.part).length / ASCII_PER_TOKEN.code),
    0
  );
  if (paramTok < BUFFERED_MIN_PARAM_TOK) return 0;
  if (paramTok / Math.max(gap, 1) * 1e3 < visTps * BUFFERED_SPEED_RATIO) return 0;
  return paramTok;
}
function computePerfSample(am, parts, gateInputs) {
  const created = am.time?.created;
  const completed = am.time?.completed;
  if (!created || !completed || am.error || am.summary) return null;
  const outputTok = num(am.tokens?.output);
  const reasoningTok = num(am.tokens?.reasoning);
  if (outputTok + reasoningTok <= 0) return null;
  let firstStart;
  let toolIvs = null;
  let hasReasoning = false;
  const toolRefs = [];
  const contentRefs = [];
  for (const p of parts) {
    if (p.type === "tool") {
      const tw = p.state?.time;
      if (typeof tw?.start === "number" && tw.start > 0) {
        toolRefs.push({ start: tw.start, part: p });
        if (typeof tw.end === "number" && tw.end > tw.start) {
          toolIvs ??= [];
          toolIvs.push([tw.start, tw.end]);
        }
      }
      continue;
    }
    if (p.type !== "text" && p.type !== "reasoning") continue;
    if (p.type === "reasoning") hasReasoning = true;
    const tm = p.time;
    const st = tm?.start;
    if (typeof st !== "number" || st <= 0) continue;
    const text = p.text;
    contentRefs.push({
      end: typeof tm?.end === "number" && tm.end > st ? tm.end : st,
      len: typeof text === "string" ? text.length : 0,
      reasoning: p.type === "reasoning"
    });
    if (firstStart === void 0 || st < firstStart) firstStart = st;
  }
  if (firstStart === void 0 || firstStart <= created) return null;
  let genTok = reasoningTok > 0 && !hasReasoning ? outputTok : outputTok + reasoningTok;
  const fs = firstStart;
  const toolMs = toolIvs ? mergedIntervalMs(toolIvs, fs, completed) : 0;
  if (toolRefs.length) genTok = Math.max(0, genTok - bufferedParamTok(toolRefs, contentRefs, fs));
  const ttft = fs - created;
  const genMs = Math.max(0, completed - fs - toolMs);
  const latency = Math.max(0, completed - created - toolMs);
  if (gateInputs) {
    gateInputs.genTok = genTok;
    gateInputs.genMs = genMs;
  }
  const tps = passesTpsGate(genTok, genMs) ? genTok / genMs * 1e3 : null;
  return { ttft, tps, latency };
}
var EMPTY_PERF = {
  ttftLast: null,
  tpsLast: null,
  latLast: null,
  ttftMed: null,
  tpsMed: null,
  latMed: null,
  ttftN: 0,
  tpsN: 0,
  hasPerf: false
};
function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function modelKeyOf(am) {
  const p = am.providerID;
  const m = am.modelID;
  return p && m ? `${p}/${m}` : null;
}
function currentModelKey(api, sid) {
  try {
    const session = typeof api.state.session.get === "function" ? api.state.session.get(sid) : void 0;
    const p = session?.model?.providerID;
    const m = session?.model?.id;
    if (p && m) return `${p}/${m}`;
  } catch {
  }
  try {
    const msgs = api.state.session.messages(sid);
    for (let i = msgs.length - 1; i >= 0; i--) {
      const msg = msgs[i];
      if (msg.role !== "assistant") continue;
      const k = modelKeyOf(msg);
      if (k) return k;
    }
  } catch {
  }
  return null;
}
function aggregatePerf(api, msgs, opts) {
  const filterKey = opts?.modelKey || void 0;
  const ttfts = [];
  const tpss = [];
  const lats = [];
  for (const msg of msgs) {
    if (msg.role !== "assistant") continue;
    const am = msg;
    if (filterKey !== void 0 && modelKeyOf(am) !== filterKey) continue;
    let parts = [];
    try {
      parts = api.state.part(am.id);
    } catch {
    }
    const sample = computePerfSample(am, parts);
    if (!sample) continue;
    ttfts.push(sample.ttft);
    lats.push(sample.latency);
    if (sample.tps !== null) tpss.push(sample.tps);
  }
  return {
    ttftLast: ttfts.length ? ttfts[ttfts.length - 1] : null,
    tpsLast: tpss.length ? tpss[tpss.length - 1] : null,
    latLast: lats.length ? lats[lats.length - 1] : null,
    ttftMed: ttfts.length ? median(ttfts) : null,
    tpsMed: tpss.length ? median(tpss) : null,
    latMed: lats.length ? median(lats) : null,
    ttftN: ttfts.length,
    tpsN: tpss.length,
    hasPerf: ttfts.length > 0
  };
}
function lastPerfValues(api, sid, filterKey) {
  const msgs = api.state.session.messages(sid);
  let sample = null;
  let tps = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== "assistant") continue;
    const am = m;
    if (filterKey && modelKeyOf(am) !== filterKey) continue;
    let parts = [];
    try {
      parts = api.state.part(am.id);
    } catch {
    }
    const current = computePerfSample(am, parts);
    if (!current) continue;
    sample ??= current;
    if (current.tps !== null) tps = current.tps;
    if (sample && tps !== null) break;
  }
  return { sample, tps };
}
function splitTurns(msgs) {
  const turns = [];
  let cur = null;
  const idleTurns = usesIdleTurns(msgs);
  for (const m of msgs) {
    const role = String(m.role);
    if (isTurnBoundary(role, idleTurns)) {
      if (cur) {
        turns.push(cur);
        cur = null;
      }
      continue;
    }
    if (role !== "assistant") continue;
    cur ??= [];
    cur.push(m);
  }
  if (cur) turns.push(cur);
  return turns;
}
function turnTps(steps) {
  if (steps.length === 0) return null;
  let tokens = 0;
  let duration = 0;
  for (const am of steps) {
    if (am.error || am.summary) return null;
    const created = num(am.time?.created);
    const streamed = num(am.time?.streamed);
    const completed = num(am.time?.completed);
    if (!created || !streamed || !completed || streamed < created) return null;
    tokens += num(am.tokens?.output) + num(am.tokens?.reasoning);
    duration += streamed - created;
  }
  if (tokens <= 0 || duration <= 0) return null;
  return tokens / duration * 1e3;
}
function turnModelKey(steps) {
  for (let i = steps.length - 1; i >= 0; i--) {
    const k = modelKeyOf(steps[i]);
    if (k) return k;
  }
  return null;
}
var EMPTY_HOST_TPS = { last: null, med: null, n: 0 };
function aggregateHostTps(msgs, filterKey) {
  const vals = [];
  for (const steps of splitTurns(msgs)) {
    if (filterKey && turnModelKey(steps) !== filterKey) continue;
    const v = turnTps(steps);
    if (v !== null) vals.push(v);
  }
  return {
    last: vals.length ? vals[vals.length - 1] : null,
    med: vals.length ? median(vals) : null,
    n: vals.length
  };
}
function hostTurnTps(api, sid, filterKey) {
  try {
    const msgs = api.state.session.messages(sid);
    return aggregateHostTps(msgs, filterKey).last;
  } catch {
    return null;
  }
}
function scanLiveAnchors(api, am) {
  let firstStart;
  let estTok = 0;
  let toolActive = false;
  let toolStart;
  let lastToolStart;
  let toolIvs;
  let parts = [];
  try {
    parts = api.state.part(am.id);
  } catch {
  }
  for (const p of parts) {
    if (p.type === "tool") {
      const ps = p.state;
      const ts = ps?.time?.start;
      if (typeof ts === "number" && (lastToolStart === void 0 || ts > lastToolStart))
        lastToolStart = ts;
      if (ps?.status === "pending" || ps?.status === "running") {
        toolActive = true;
        if (typeof ts === "number" && (toolStart === void 0 || ts < toolStart)) toolStart = ts;
      } else {
        const t1 = ps?.time?.end;
        if (typeof ts === "number" && ts > 0 && typeof t1 === "number" && t1 > ts) {
          toolIvs ??= [];
          toolIvs.push([ts, t1]);
        }
        const rawText = toolParamText(p);
        if (rawText) estTok += estimateTokens(rawText, "code");
      }
      continue;
    }
    if (p.type !== "text" && p.type !== "reasoning") continue;
    const tm = p.time;
    const st = tm?.start;
    if (typeof st === "number" && st > 0 && (firstStart === void 0 || st < firstStart))
      firstStart = st;
    const txt = p.text;
    if (typeof txt === "string" && txt)
      estTok += estimateTokens(txt, p.type === "reasoning" ? "thinking" : "answer");
  }
  return {
    created: am.time?.created,
    firstStart,
    estTok,
    toolActive,
    toolStart,
    lastToolStart,
    toolIvs
  };
}
function frozenFrom(a, end, now) {
  if (a.firstStart === void 0) return { ttft: null, tps: null, elapsed: null };
  const genEnd = Math.max(a.firstStart, Math.min(end, now));
  const paused = a.toolIvs ? mergedIntervalMs(a.toolIvs, a.firstStart, genEnd) : 0;
  const genMs = Math.max(0, genEnd - a.firstStart - paused);
  const tps = genMs >= LIVE_MIN_GEN_MS && a.estTok >= LIVE_MIN_TOK ? a.estTok / genMs * 1e3 : null;
  return {
    ttft: Math.max(0, a.firstStart - (a.created ?? a.firstStart)),
    tps,
    elapsed: genMs + Math.max(0, a.firstStart - (a.created ?? a.firstStart))
  };
}
function computeLivePerf(api, sid) {
  try {
    try {
      const st = api.state.session.status?.(sid);
      const mode = typeof st === "string" ? st : st?.type;
      if (mode && mode !== "busy" && mode !== "running") return null;
    } catch {
    }
    const msgs = api.state.session.messages(sid);
    const idleTurns = usesIdleTurns(msgs);
    let li = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "assistant") {
        li = i;
        break;
      }
    }
    if (li < 0) return null;
    const am = msgs[li];
    if (am.error || am.summary) return null;
    const cur = scanLiveAnchors(api, am);
    const created = cur.created;
    if (!created) return null;
    const now = Date.now();
    const frozen = (end) => frozenFrom(cur, end, now);
    const noPerf = () => ({
      ttft: null,
      tps: null,
      elapsed: null
    });
    let prev;
    const prevFrozen = () => {
      if (prev !== void 0) return prev ?? noPerf();
      prev = null;
      for (let i = li - 1; i >= 0; i--) {
        const role = String(msgs[i].role);
        if (isTurnBoundary(role, idleTurns)) break;
        if (role !== "assistant") continue;
        const pm = msgs[i];
        if (pm.error || pm.summary) break;
        const a = scanLiveAnchors(api, pm);
        if (a.firstStart === void 0) continue;
        prev = frozenFrom(a, a.lastToolStart ?? pm.time?.completed ?? a.firstStart, now);
        break;
      }
      return prev ?? noPerf();
    };
    const withCarry = (p) => {
      if (p.ttft !== null && p.tps !== null && p.elapsed !== null) return p;
      const f = prevFrozen();
      return { ttft: p.ttft ?? f.ttft, tps: p.tps ?? f.tps, elapsed: p.elapsed ?? f.elapsed };
    };
    if (cur.toolActive) {
      const end = cur.toolStart ?? cur.firstStart ?? created;
      return {
        phase: "tool",
        waitMs: null,
        toolMs: Math.max(0, now - (cur.toolStart ?? created)),
        ...withCarry(frozen(end))
      };
    }
    if (cur.firstStart === void 0 && cur.estTok > 0) return null;
    if (am.time?.completed) return null;
    if (cur.firstStart === void 0) {
      const f = prevFrozen();
      return {
        phase: "prefill",
        waitMs: Math.max(0, now - created),
        ttft: null,
        tps: f.tps,
        elapsed: f.elapsed,
        toolMs: null
      };
    }
    const pausedMs = cur.toolIvs ? mergedIntervalMs(cur.toolIvs, cur.firstStart) : 0;
    const genMs = Math.max(0, now - cur.firstStart - pausedMs);
    const tps = genMs >= LIVE_MIN_GEN_MS && cur.estTok >= LIVE_MIN_TOK ? cur.estTok / genMs * 1e3 : prevFrozen().tps;
    return {
      phase: "streaming",
      waitMs: null,
      toolMs: null,
      ttft: Math.max(0, cur.firstStart - created),
      tps,
      elapsed: genMs + Math.max(0, cur.firstStart - created)
    };
  } catch {
    return null;
  }
}

// src/dist.ts
function partsOf(api, id) {
  try {
    return api.state.part(id);
  } catch {
    return [];
  }
}
function skillNameFromOutput(output) {
  const m = output.match(/^#{1,2}\s*Skill:\s*(.+)/m);
  return m?.[1].trim();
}
function collectRoundUsage(api, msgs) {
  let lastAssMsg;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role !== "assistant") continue;
    const tok = msgs[i].tokens;
    if (tok && ((tok.input ?? 0) > 0 || (tok.cache?.read ?? 0) > 0 || (tok.cache?.write ?? 0) > 0)) {
      lastAssMsg = msgs[i];
      break;
    }
  }
  if (!lastAssMsg) return { apiInput: 0, apiOutput: 0, stepCount: 0, stepCost: 0 };
  const apiInput = num(lastAssMsg.tokens?.input) + num(lastAssMsg.tokens?.cache?.read) + num(lastAssMsg.tokens?.cache?.write);
  const apiOutput = num(lastAssMsg.tokens?.output);
  let stepCount = 0;
  let lastCost;
  const roundParent = lastAssMsg.parentID;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== "assistant") continue;
    if (m.parentID !== roundParent) break;
    for (const p of partsOf(api, m.id)) {
      if (p.type !== "step-finish") continue;
      stepCount++;
      const sc = p.cost;
      if (lastCost === void 0 && typeof sc === "number" && Number.isFinite(sc)) lastCost = sc;
    }
  }
  return { apiInput, apiOutput, stepCount, stepCost: lastCost ?? 0 };
}
var distCaches = /* @__PURE__ */ new WeakMap();
function toolInput(state) {
  try {
    return state?.raw ?? (state?.input != null ? JSON.stringify(state.input) : "");
  } catch {
    return "";
  }
}
function distFingerprint(msg, parts) {
  const role = String(msg.role);
  const fp = [role, parts.length];
  if (role === "user") {
    fp.push(msg.system);
    for (const part of parts)
      fp.push(part.type, part.text, part.synthetic, part.ignored, part.source?.text?.value);
  } else if (role === "assistant" || role === "skill") {
    for (const part of parts) {
      if (part.type === "tool") {
        const state = part.state;
        fp.push(
          part.tool,
          state?.status,
          toolInput(state),
          state?.output,
          state?.error,
          state?.metadata?.name,
          state?.input?.prompt,
          state?.input?.description
        );
      } else if (part.type === "subtask") fp.push(part.type, part.prompt, part.description);
      else fp.push(part.type);
    }
  }
  return fp;
}
var sameFingerprint = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
function scanMessageDist(msg, parts) {
  const sub = { system: 0, user: 0, agent: 0, toolCall: 0, toolResult: 0, skills: [] };
  if (msg.role === "user") {
    const um = msg;
    if (um.system) sub.system += estimateTokens(um.system);
    for (const p of parts) {
      if (p.type === "text" && !p.synthetic && !p.ignored)
        sub.user += estimateTokens(p.text);
      else if (p.type === "file") {
        const fp = p;
        if (fp.source?.text?.value) sub.user += estimateTokens(fp.source.text.value);
      }
    }
    return sub;
  }
  const role = msg.role;
  if (role !== "assistant" && role !== "skill") return sub;
  for (const p of parts) {
    if (p.type === "tool") {
      const tp = p;
      let rawInput = "";
      rawInput = toolInput(tp.state);
      if (rawInput) sub.toolCall += estimateTokens(rawInput, "code");
      if (tp.tool === "task" && tp.state?.input) {
        const ti = tp.state.input;
        const prompt = typeof ti.prompt === "string" ? ti.prompt : "";
        const desc = typeof ti.description === "string" ? ti.description : "";
        sub.agent += estimateTokens(prompt || desc);
      }
      if (tp.state.status === "completed") {
        if (tp.state.output) sub.toolResult += estimateTokens(tp.state.output, "code");
      } else if (tp.state.status === "error") {
        if (tp.state.error) sub.toolResult += estimateTokens(tp.state.error, "code");
      }
      if (tp.tool === "skill" && tp.state.status === "completed") {
        const output = typeof tp.state.output === "string" ? tp.state.output : "";
        const name = typeof tp.state.metadata?.name === "string" ? tp.state.metadata.name : skillNameFromOutput(output);
        if (name) {
          const tokens = output ? estimateTokens(output) : 0;
          sub.skills.push({ name, tokens });
        }
      }
    } else if (p.type === "subtask") {
      const sb = p;
      sub.agent += estimateTokens(sb.prompt || sb.description || "");
    }
  }
  return sub;
}
function collectTokenDist(api, msgs, session) {
  const dist = {
    system: 0,
    user: 0,
    agent: 0,
    toolCall: 0,
    toolResult: 0,
    output: 0,
    reasoning: 0,
    apiOutput: 0,
    apiInput: 0,
    stepCost: 0,
    stepCount: 0
  };
  const loadedSkills = /* @__PURE__ */ new Map();
  const cfg = api.state.config;
  const agentName = String(session?.agent ?? cfg?.default_agent ?? "build");
  const agents = cfg?.agent;
  const agentCfg = agents?.[agentName];
  const sysPrompt = typeof agentCfg?.prompt === "string" ? agentCfg.prompt : "";
  if (sysPrompt) dist.system = estimateTokens(sysPrompt);
  const previous = distCaches.get(api) ?? /* @__PURE__ */ new Map();
  const current = /* @__PURE__ */ new Map();
  for (const msg of msgs) {
    const parts = partsOf(api, msg.id);
    const fp = distFingerprint(msg, parts);
    let entry = previous.get(msg.id);
    if (!entry || !sameFingerprint(entry.fp, fp)) {
      entry = { fp, sub: scanMessageDist(msg, parts) };
    }
    current.set(msg.id, entry);
    dist.system += entry.sub.system;
    dist.user += entry.sub.user;
    dist.agent += entry.sub.agent;
    dist.toolCall += entry.sub.toolCall;
    dist.toolResult += entry.sub.toolResult;
    if (msg.role === "assistant") {
      const am = msg;
      dist.output += num(am.tokens?.output);
      dist.reasoning += num(am.tokens?.reasoning);
    }
    for (const sk of entry.sub.skills) {
      const existing = loadedSkills.get(sk.name);
      if (!existing || existing.tokens < sk.tokens) loadedSkills.set(sk.name, sk);
    }
  }
  distCaches.set(api, current);
  Object.assign(dist, collectRoundUsage(api, msgs));
  const hasDistData = dist.system + dist.user + dist.agent + dist.toolCall + dist.toolResult > 0 || dist.apiOutput > 0 || dist.apiInput > 0 || dist.reasoning > 0;
  return { dist, hasDistData, skills: [...loadedSkills.values()] };
}

// src/stats.ts
function collectUsage(msgs, session) {
  let input = num(session?.tokens?.input);
  let read = num(session?.tokens?.cache?.read);
  let write = num(session?.tokens?.cache?.write);
  let output = num(session?.tokens?.output);
  let cost = num(session?.cost);
  let pid = session?.model?.providerID ?? "";
  let mid = session?.model?.id ?? "";
  const fallbackTokens = session?.tokens == null;
  const fallbackCost = session?.cost == null;
  const fallbackModel = !pid || !mid;
  let prev = -1, last = -1;
  for (const msg of msgs) {
    if (msg.role !== "assistant") continue;
    const tk = msg.tokens;
    if (!tk) continue;
    const mit = num(tk.input) + num(tk.cache?.read) + num(tk.cache?.write);
    if (mit > 0) {
      prev = last;
      last = num(tk.cache?.read) / mit * 100;
    }
    if (fallbackTokens) {
      input += num(tk.input);
      read += num(tk.cache?.read);
      write += num(tk.cache?.write);
      output += num(tk.output);
    }
    if (fallbackCost) cost += num(msg.cost);
    if (fallbackModel && msg.providerID && msg.modelID) {
      pid = msg.providerID;
      mid = msg.modelID;
    }
  }
  return {
    hitRate: last,
    prevHitRate: prev,
    hasTrend: prev >= 0 && last >= 0,
    input,
    read,
    write,
    output,
    cost,
    providerID: pid,
    modelID: mid
  };
}
function collectUsageBySession(api, sessionId) {
  const session = typeof api.state.session.get === "function" ? api.state.session.get(sessionId) : void 0;
  return collectUsage(api.state.session.messages(sessionId), session);
}

// src/util.ts
function createThrottledBumper(bump, intervalMs, now = Date.now) {
  let last = -Infinity;
  let timer;
  const fire = () => {
    last = now();
    bump();
  };
  return {
    bump() {
      const t = now();
      if (t - last >= intervalMs) {
        fire();
        return;
      }
      if (timer === void 0) {
        timer = setTimeout(
          () => {
            timer = void 0;
            fire();
          },
          intervalMs - (t - last)
        );
      }
    },
    dispose() {
      if (timer !== void 0) {
        clearTimeout(timer);
        timer = void 0;
      }
    }
  };
}

// src/ui.ts
function charColumns(c) {
  const code = c.codePointAt(0) ?? 0;
  if (code < 32) return 0;
  if (code < 127) return 1;
  if (code < 160) return 0;
  if (code >= 4352 && code <= 4447 || // 韩文字母
  code >= 11904 && code <= 42191 || // 中日韩部首至彝文区段
  code >= 44032 && code <= 55203 || // 韩文音节
  code >= 63744 && code <= 64255 || // 中日韩兼容字符
  code >= 65040 && code <= 65135 || // 竖排与兼容形式
  code >= 65281 && code <= 65376 || // 全角形式
  code >= 65504 && code <= 65510 || // 全角符号
  code >= 127744 && code <= 128591 || // 杂项符号（表情）
  code >= 131072 && code <= 262141)
    return 2;
  return 1;
}
function visualWidth(s) {
  let w = 0;
  for (const c of s) w += charColumns(c);
  return w;
}
function visualPadEnd(s, cols) {
  const pad = cols - visualWidth(s);
  return pad > 0 ? s + " ".repeat(pad) : s;
}
function truncateVisual(s, maxCols) {
  if (visualWidth(s) <= maxCols) return s;
  let result = "", w = 0;
  for (const c of s) {
    const cw = charColumns(c);
    if (w + cw > maxCols - 1) {
      result += "\u2026";
      break;
    }
    result += c;
    w += cw;
  }
  return result;
}
function rgb(raw) {
  if (typeof raw === "string" && raw.startsWith("#")) {
    const h = raw.slice(1);
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    };
  }
  if (raw && typeof raw === "object") {
    const o = raw;
    if (typeof o.r === "number" && typeof o.g === "number" && typeof o.b === "number") {
      const scale = o.r > 1 || o.g > 1 || o.b > 1 ? 1 : 255;
      return {
        r: Math.round(o.r * scale),
        g: Math.round(o.g * scale),
        b: Math.round(o.b * scale)
      };
    }
  }
  return null;
}
function saturation(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const delta = max - min;
  if (delta === 0) return 0;
  const L = (max + min) / 2;
  return L <= 0.5 ? delta / (max + min) : delta / (2 - max - min);
}
function desaturateTo(raw, maxSat, fallback) {
  const c = rgb(raw);
  if (!c) return fallback;
  const sat = saturation(c.r, c.g, c.b);
  if (sat <= maxSat) {
    return "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  const luma = c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
  let lo = 0, hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    const nr2 = Math.round(c.r + (luma - c.r) * mid);
    const ng2 = Math.round(c.g + (luma - c.g) * mid);
    const nb2 = Math.round(c.b + (luma - c.b) * mid);
    if (saturation(nr2, ng2, nb2) > maxSat) lo = mid;
    else hi = mid;
  }
  const nr = Math.round(c.r + (luma - c.r) * hi);
  const ng = Math.round(c.g + (luma - c.g) * hi);
  const nb = Math.round(c.b + (luma - c.b) * hi);
  return "#" + [nr, ng, nb].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("");
}
function dimColor(hex, factor = 0.5) {
  const c = rgb(hex);
  if (!c) return hex;
  const r = Math.round(c.r * factor);
  const g = Math.round(c.g * factor);
  const b = Math.round(c.b * factor);
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("");
}
var FALLBACK = {
  primary: "#8B9DAF",
  text: "#C5C5BB",
  muted: "#7A7A72",
  success: "#9CAF8B",
  warning: "#C5B88D",
  error: "#B08A8A",
  border: "#6B6B63"
};
var MAX_SAT = 0.28;
function progressBar(percent, width) {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round(clamped / 100 * width);
  const empty = Math.max(0, width - filled);
  return "\u2588".repeat(filled) + "\u2591".repeat(empty);
}
function fmt(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return n.toLocaleString("en-US");
}
function fmtCost(n, symbol = "$", rate = 1) {
  const v = n * rate;
  if (v >= 1) return symbol + v.toFixed(2);
  if (v >= 0.01) return symbol + v.toFixed(3);
  return symbol + v.toFixed(4);
}
function fmtMs(ms) {
  if (ms < 1e3) return Math.round(ms) + "ms";
  return (ms / 1e3).toFixed(1) + "s";
}
function fmtSec(ms) {
  return (ms / 1e3).toFixed(2) + "s";
}

// src/currency.ts
var CURRENCIES = {
  USD: "$",
  CNY: "\xA5",
  EUR: "\u20AC",
  JPY: "JP\xA5",
  GBP: "\xA3",
  KRW: "\u20A9"
};
var DEFAULT_RATES = {
  USD: 1,
  CNY: 7.2,
  EUR: 0.92,
  JPY: 150,
  GBP: 0.79,
  KRW: 1350
};
function convertBalance(target, targetRate, amount, from) {
  if (from === target) return amount;
  const fromRate = DEFAULT_RATES[from] ?? 1;
  const usd = from === "USD" ? amount : amount / fromRate;
  return target === "USD" ? usd : usd * targetRate;
}
function balanceSymbol(currency) {
  const sym = CURRENCIES[currency];
  return sym ?? currency + " ";
}
function fmtCompact(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(Math.round(n));
}
function formatBalanceAmount(total) {
  const n = parseFloat(total);
  if (!Number.isFinite(n)) return total;
  if (n === 0 || n >= 1)
    return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
}
function formatBalanceText(list, pref, rate) {
  const custom = list.find((x) => x.display);
  if (custom?.display) return custom.display;
  const native = pref ? list.find((x) => x.currency === pref) : void 0;
  if (native) return balanceSymbol(native.currency) + formatBalanceAmount(native.total);
  const base = list[0];
  if (!base) return "";
  const baseAmt = parseFloat(base.total);
  const converted = Number.isFinite(baseAmt) ? convertBalance(pref || base.currency, rate, baseAmt, base.currency) : baseAmt;
  const shown = pref && base.currency !== pref ? converted.toLocaleString("en-US", { maximumFractionDigits: 2 }) : formatBalanceAmount(base.total);
  return balanceSymbol(pref || base.currency) + shown;
}

// src/live.ts
import { createSignal as createSignal2, createEffect, onMount, onCleanup } from "solid-js";

// src/panel/panel-api.ts
var KV_PREFIX = "cache_panel";

// src/live.ts
function createBusyTick(api, sid, enabled) {
  const [tick, setTick] = createSignal2(0);
  createEffect(() => {
    if (enabled && !enabled()) return;
    let active = false;
    try {
      const st = api.state.session.status?.(sid());
      const mode = typeof st === "string" ? st : st?.type;
      if (mode) active = mode === "busy" || mode === "running";
      else {
        const msgs = api.state.session.messages(sid());
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].role !== "assistant") continue;
          const am = msgs[i];
          active = !am.time?.completed && !am.error && !am.summary;
          break;
        }
      }
    } catch {
    }
    if (!active) return;
    const timer = setInterval(() => setTick((v) => v + 1), 250);
    onCleanup(() => clearInterval(timer));
  });
  return tick;
}
var PART_THROTTLE_MS = 100;
function createPerfRefreshTick(api) {
  const [tick, setTick] = createSignal2(0);
  onMount(() => {
    const bumper = createThrottledBumper(() => setTick((v) => v + 1), PART_THROTTLE_MS);
    const unsubPart = api.event.on("message.part.updated", bumper.bump);
    const unsubMsg = api.event.on("message.updated", bumper.bump);
    const unsubSession = api.event.on("session.updated", bumper.bump);
    bumper.bump();
    onCleanup(() => {
      bumper.dispose();
      unsubPart();
      unsubMsg();
      unsubSession();
    });
  });
  return tick;
}
var STYLES = [
  { id: "default", labelKey: "styleDefault" },
  { id: "dsh", labelKey: "styleDsh" },
  { id: "min", labelKey: "styleMin" }
];
var TPS_MODES = [
  { id: "output", labelKey: "tpsOutput" },
  { id: "perceived", labelKey: "tpsPerceived" }
];
var BAR_ITEMS = [
  { id: "hit", labelKey: "barHit", default: true },
  { id: "tokens", labelKey: "barTok", default: false },
  { id: "balance", labelKey: "barBal", default: false },
  { id: "ttft", labelKey: "barTTFT", default: false },
  { id: "speed", labelKey: "barTPS", default: true },
  { id: "lat", labelKey: "barLat", default: false },
  { id: "tool", labelKey: "barTool", default: true }
];
function readTpsMode(kv) {
  const saved = kv.get(`${KV_PREFIX}.tps_mode`);
  if (saved && TPS_MODES.some((m) => m.id === saved)) return saved;
  return kv.get(`${KV_PREFIX}.tps_host`, false) ? "perceived" : "output";
}
function readBarItem(kv, id) {
  const item = BAR_ITEMS.find((i) => i.id === id);
  return Boolean(kv.get(`${KV_PREFIX}.bar.${id}`, item?.default ?? true));
}
function readDisplayStyle(kv) {
  const legacyBarStyle = kv.get(`${KV_PREFIX}.style_bar`);
  const saved = kv.get(`${KV_PREFIX}.style`) ?? kv.get(`${KV_PREFIX}.style_live`) ?? (legacyBarStyle === "min" ? "min" : void 0) ?? kv.get(`${KV_PREFIX}.tps_style`);
  return saved && STYLES.some((s) => s.id === saved) ? saved : "default";
}
function perfLabel(style, t, key) {
  if (style === "min") return null;
  if (style === "dsh") return key === "ttft" ? t("barFirstToken") : null;
  return t(key === "ttft" ? "barTTFT" : key === "tps" ? "barTPS" : "barLat");
}
function liveEnabled(signals) {
  return {
    ttft: signals.barShowTtft(),
    tps: signals.barShowSpeed(),
    lat: signals.barShowLat(),
    tool: signals.barShowTool()
  };
}
function anyLiveSegment(signals) {
  const e = liveEnabled(signals);
  return e.ttft || e.tps || e.lat || e.tool;
}
function liveStatSegs(lv, t, muted, text, style = "default", enabled) {
  const segs = [];
  const dsh = style === "dsh";
  const min = style === "min";
  const label = dsh ? t("barFirstToken") : t("barTTFT");
  if (lv.phase === "tool" && enabled.tool) {
    if (!min) segs.push({ text: t("barTool") + " ", color: muted });
    segs.push({ text: fmtSec(lv.toolMs ?? 0) + "\u2026", color: text });
    return segs;
  }
  if (enabled.ttft) {
    const ms = lv.phase === "prefill" ? lv.waitMs : lv.ttft;
    if (ms !== null) {
      if (!min) segs.push({ text: label + " ", color: muted });
      segs.push({ text: fmtSec(ms) + (lv.phase === "prefill" ? "\u2026" : ""), color: text });
    }
  }
  if (enabled.tps && lv.tps !== null) {
    if (segs.length) segs.push({ text: " \xB7 ", color: muted });
    if (!dsh && !min) segs.push({ text: t("barTPS") + " ", color: muted });
    segs.push({ text: lv.tps.toFixed(1) + " " + t("tokS"), color: text });
  }
  if (enabled.lat && lv.elapsed !== null) {
    if (segs.length) segs.push({ text: " \xB7 ", color: muted });
    if (!dsh && !min) segs.push({ text: t("barLat") + " ", color: muted });
    segs.push({ text: fmtSec(lv.elapsed) + "\u2026", color: text });
  }
  return segs;
}
function pushPerfSegs(out, sep, opts) {
  const { style, t, sample, tps, muted, text } = opts;
  if (opts.ttft && sample) {
    sep();
    const label = perfLabel(style, t, "ttft");
    if (label !== null) out.push({ text: label + " ", color: muted });
    out.push({ text: fmtSec(sample.ttft), color: text });
  }
  if (opts.speed && tps !== null) {
    sep();
    const label = perfLabel(style, t, "tps");
    if (label !== null) out.push({ text: label + " ", color: muted });
    out.push({ text: tps.toFixed(1) + " " + t("tokS"), color: text });
  }
  if (opts.lat && sample) {
    sep();
    const label = perfLabel(style, t, "lat");
    if (label !== null) out.push({ text: label + " ", color: muted });
    out.push({ text: fmtSec(sample.latency), color: text });
  }
}

// src/preferences.ts
async function togglePreference(api, key, state) {
  const enabled = !state.get();
  state.set(enabled);
  await api.kv.set(key, enabled);
  return enabled;
}
function persistPreference(api, key, value) {
  try {
    Promise.resolve(api.kv.set(key, value)).catch(
      (error) => console.error(`[cache-panel] \u65E0\u6CD5\u4FDD\u5B58 ${key}`, error)
    );
  } catch (error) {
    console.error(`[cache-panel] \u65E0\u6CD5\u4FDD\u5B58 ${key}`, error);
  }
}

// src/panel/TokenCachePanel.tsx
var MIN_PANEL_WIDTH = 20;
var DEFAULT_PANEL_WIDTH = 26;
var LABEL_GAP = 1;
var BAR_BRACKETS = 2;
var BAR_GAP = 1;
var PCT_FIXED_WIDTH = 5;
var HEADER_PREFIX = 2;
var UNIT_GAP = 1;
var BALANCE_DETAIL_LABELS = {
  plan: "balDetailPlan",
  used: "balDetailUsed",
  remaining: "balDetailRemaining",
  window: "balDetailWindow",
  reset: "balDetailReset",
  codeReview: "balDetailCodeReview",
  credits: "balDetailCredits",
  resetCredits: "balDetailResetCredits"
};
function TokenCachePanel(props) {
  const [panelWidth, setPanelWidth] = createSignal3(DEFAULT_PANEL_WIDTH);
  const [open, setOpen] = createSignal3(true);
  const [detailOpen, setDetailOpen] = createSignal3(true);
  const [modelOpen, setModelOpen] = createSignal3(true);
  const [distOpen, setDistOpen] = createSignal3(false);
  const [skillsOpen, setSkillsOpen] = createSignal3(true);
  const [perfOpen, setPerfOpen] = createSignal3(true);
  const [balanceOpen, setBalanceOpen] = createSignal3(false);
  let boxEl;
  createEffect2(() => {
    props.signals.setSidebarVisible(true);
    onCleanup2(() => props.signals.setSidebarVisible(false));
  });
  const {
    currencySymbol,
    exchangeRate,
    langCode,
    sectionDetail,
    sectionModel,
    sectionDist,
    sectionSkills,
    sectionPerf,
    tpsMode,
    sectionBalance,
    balanceProviderId,
    balanceUnsupported,
    balanceState,
    balanceCurrency,
    borderVisible
  } = props.signals;
  const t = createT(() => langCode());
  const formatBalanceDuration = (seconds, fallback = "") => {
    if (!Number.isFinite(seconds)) return "";
    let remaining = Math.max(0, Math.round(seconds));
    const days = Math.floor(remaining / 86400);
    remaining %= 86400;
    const hours = Math.floor(remaining / 3600);
    remaining %= 3600;
    const minutes = Math.floor(remaining / 60);
    const parts = [];
    if (days > 0) parts.push(`${days}${t("balDay")}`);
    if (hours > 0 && parts.length < 2) parts.push(`${hours}${t("balHour")}`);
    if (minutes > 0 && parts.length < 2) parts.push(`${minutes}${t("balMinute")}`);
    return parts.join(langCode() === "en" ? " " : "") || fallback;
  };
  const formatBalanceDetailValue = (detail) => {
    if (detail.value === "unlimited") return t("balUnlimited");
    if (detail.key !== "reset") return detail.value;
    return formatBalanceDuration(Number(detail.value), t("balResetSoon")) || detail.value;
  };
  const formatBalanceDetailLabel = (detail) => {
    const label = t(BALANCE_DETAIL_LABELS[detail.key]);
    if (detail.windowSeconds === void 0) return label;
    const window = formatBalanceDuration(detail.windowSeconds);
    return window ? `${label} (${window})` : label;
  };
  const [dataSignal, setDataSignal] = createSignal3({
    hitRate: 0,
    read: 0,
    write: 0,
    freshInput: 0,
    output: 0,
    cost: 0,
    saved: 0,
    model: "",
    inputRate: 0,
    cacheReadRate: 0,
    cacheWriteRate: 0,
    hasPricing: false,
    hasData: false,
    trend: 0,
    hasTrendData: false,
    providerName: "",
    sessionHitRate: 0,
    dist: {
      system: 0,
      user: 0,
      agent: 0,
      toolCall: 0,
      toolResult: 0,
      output: 0,
      reasoning: 0,
      apiOutput: 0,
      apiInput: 0,
      stepCost: 0,
      stepCount: 0
    },
    hasDistData: false,
    perf: {
      ...EMPTY_PERF
    },
    hostTps: {
      ...EMPTY_HOST_TPS
    },
    skills: [],
    hasSkills: false
  });
  const [refreshTick, setRefreshTick] = createSignal3(0);
  const [partVersion, setPartVersion] = createSignal3(0);
  const providerName = createMemo2(() => getBalanceProvider(balanceProviderId()).name);
  createEffect2(() => {
    const sid = props.signals.overrideSessionId() ?? props.sessionId;
    void refreshTick();
    void partVersion();
    const msgs = props.api.state.session.messages(sid);
    const session = typeof props.api.state.session.get === "function" ? props.api.state.session.get(sid) : void 0;
    const perfFilterOn = props.signals.perfModelFilter();
    const perfCtxKey = perfFilterOn ? currentModelKey(props.api, sid) ?? "" : "";
    const usage = collectUsage(msgs, session);
    const {
      input,
      read,
      write,
      output,
      cost
    } = usage;
    const pid = usage.providerID, mid = usage.modelID;
    let saved = 0, inputRate = 0, cacheReadRate = 0, cacheWriteRate = 0;
    if (pid && mid && Array.isArray(props.api.state.provider)) for (const provider of props.api.state.provider) {
      if (provider.id !== pid) continue;
      const model2 = provider.models[mid];
      if (!model2?.cost) continue;
      inputRate = num(model2.cost.input);
      cacheReadRate = num(model2.cost.cache?.read);
      cacheWriteRate = num(model2.cost.cache?.write);
      if (inputRate > cacheReadRate) saved = read * (inputRate - cacheReadRate) / 1e6;
      break;
    }
    const hitRate = usage.hitRate >= 0 ? usage.hitRate : 0;
    const freshTotal = input + read + write, sessionHitRate = freshTotal > 0 ? read / freshTotal * 100 : 0;
    const model = mid.split("/").pop() ?? mid, hasPricing = inputRate > 0 || cacheReadRate > 0 || cacheWriteRate > 0;
    const hasTrendData = usage.hasTrend;
    const trend = hasTrendData ? usage.hitRate - usage.prevHitRate : 0, providerName2 = pid || "";
    const distData = untrack(() => {
      try {
        const {
          dist,
          hasDistData,
          skills
        } = collectTokenDist(props.api, msgs, session);
        const perf = aggregatePerf(props.api, msgs, {
          modelKey: perfCtxKey || void 0
        });
        const hostTps = aggregateHostTps(msgs, perfCtxKey || void 0);
        return {
          finalDist: dist,
          finalHasDist: hasDistData,
          finalPerf: perf,
          hostTps,
          skills
        };
      } catch {
        return {
          finalDist: {
            system: 0,
            user: 0,
            agent: 0,
            toolCall: 0,
            toolResult: 0,
            output: 0,
            reasoning: 0,
            apiOutput: 0,
            apiInput: 0,
            stepCost: 0,
            stepCount: 0
          },
          finalHasDist: false,
          finalPerf: EMPTY_PERF,
          hostTps: EMPTY_HOST_TPS,
          skills: []
        };
      }
    });
    setDataSignal({
      hitRate,
      read,
      write,
      freshInput: input,
      output,
      cost,
      saved,
      model,
      inputRate,
      cacheReadRate,
      cacheWriteRate,
      hasPricing,
      hasData: read > 0 || write > 0 || input > 0 || output > 0 || cost > 0,
      trend,
      hasTrendData,
      providerName: providerName2,
      sessionHitRate,
      dist: distData.finalDist,
      hasDistData: distData.finalHasDist,
      perf: distData.finalPerf,
      hostTps: distData.hostTps,
      skills: distData.skills,
      hasSkills: distData.skills.length > 0
    });
  });
  const data = createMemo2(() => {
    return dataSignal();
  });
  const balanceDetails = createMemo2(() => balanceState().data?.find((entry) => entry.details)?.details ?? []);
  const persistFold = (key, val) => {
    persistPreference(props.api, `${KV_PREFIX}.${key}`, val);
  };
  onMount2(() => {
    setPanelWidth(DEFAULT_PANEL_WIDTH);
    const restoreFolds = () => {
      try {
        setOpen(props.api.kv.get(KV_PREFIX + ".open", false) === true);
        setDetailOpen(props.api.kv.get(KV_PREFIX + ".detail", true) !== false);
        setModelOpen(props.api.kv.get(KV_PREFIX + ".model", true) !== false);
        setDistOpen(props.api.kv.get(KV_PREFIX + ".dist", false) === true);
        setSkillsOpen(props.api.kv.get(KV_PREFIX + ".skills", true) !== false);
        setPerfOpen(props.api.kv.get(KV_PREFIX + ".perf", true) !== false);
        setBalanceOpen(props.api.kv.get(KV_PREFIX + ".balance.open", false) === true);
      } catch {
      }
    };
    if (props.api.kv.ready) restoreFolds();
    else {
      const timer = setInterval(() => {
        if (props.api.kv.ready) {
          clearInterval(timer);
          restoreFolds();
        }
      }, 10);
      onCleanup2(() => clearInterval(timer));
    }
    const bumper = createThrottledBumper(() => setPartVersion((v) => v + 1), PART_THROTTLE_MS);
    const unsubPart = props.api.event.on("message.part.updated", bumper.bump);
    const unsubMsg = props.api.event.on("message.updated", bumper.bump);
    const unsubSession = props.api.event.on("session.updated", () => {
      setRefreshTick((v) => v + 1);
    });
    setRefreshTick((v) => v + 1);
    onCleanup2(() => {
      bumper.dispose();
      unsubPart();
      unsubMsg();
      unsubSession();
    });
  });
  const pal = createMemo2(() => {
    const t2 = props.theme;
    const sat = (k, fb) => desaturateTo(t2[k], MAX_SAT, fb);
    return {
      primary: sat("primary", FALLBACK.primary),
      text: sat("text", FALLBACK.text),
      muted: sat("textMuted", FALLBACK.muted),
      success: sat("success", FALLBACK.success),
      warning: sat("warning", FALLBACK.warning),
      error: sat("error", FALLBACK.error),
      border: sat("border", FALLBACK.border)
    };
  });
  const hitColor = createMemo2(() => {
    const r = data().hitRate;
    if (r >= 85) return pal().success;
    if (r >= 70) return pal().warning;
    return pal().error;
  });
  const gutter = createMemo2(() => borderVisible() ? 6 : 0);
  const sep = createMemo2(() => "\u2500".repeat(Math.max(1, panelWidth() - gutter())));
  function trendLabel(t2) {
    if (Math.abs(t2) < 0.05) return "-";
    return (t2 > 0 ? "\u2191" : "\u2193") + Math.abs(t2).toFixed(1) + "%";
  }
  const barW = createMemo2(() => {
    const trendSpace = data().hasTrendData ? LABEL_GAP + visualWidth(trendLabel(data().trend)) : 0;
    const overhead = visualWidth(t("hit")) + LABEL_GAP + BAR_BRACKETS + BAR_GAP + PCT_FIXED_WIDTH + trendSpace + gutter();
    return Math.max(3, panelWidth() - overhead);
  });
  const bar = createMemo2(() => progressBar(data().hitRate, barW()));
  const pct = createMemo2(() => (Math.floor(data().hitRate * 10) / 10).toFixed(1) + "%");
  createEffect2(() => {
    borderVisible();
    if (boxEl && typeof boxEl.width === "number" && boxEl.width > 0) {
      const w = Math.max(MIN_PANEL_WIDTH, boxEl.width);
      setPanelWidth((prev) => prev === w ? prev : w);
    }
  });
  const justify = (label, value, unit = "") => {
    const gauge = panelWidth() - gutter();
    const used = visualWidth(label) + visualWidth(value) + (unit ? visualWidth(unit) + UNIT_GAP : 0);
    const gap = Math.max(1, gauge - used);
    return label + " ".repeat(gap) + value + (unit ? " " + unit : "");
  };
  const perfRow = (label, lastStr, medStr) => {
    const gauge = panelWidth() - gutter();
    let value = lastStr;
    if (medStr) {
      const suffix = " (" + medStr + ")";
      if (visualWidth(label) + visualWidth(lastStr + suffix) + 1 <= gauge) {
        value = lastStr + suffix;
      }
    }
    return justify(label, value);
  };
  const latRow = createMemo2(() => {
    const p = data().perf;
    if (p.latLast === null) return null;
    return perfRow(t("perfLat"), fmtMs(p.latLast), p.latMed !== null ? t("perfAvg", {
      v: fmtMs(p.latMed)
    }) : null);
  });
  const useHostTps = createMemo2(() => tpsMode() === "perceived" && data().hostTps.n > 0);
  const perfVisible = createMemo2(() => data().perf.hasPerf || useHostTps());
  const perfRows = createMemo2(() => {
    const p = data().perf;
    if (!perfVisible()) return [];
    const rows = [];
    if (p.ttftLast !== null) {
      rows.push(perfRow(t("perfTTFT"), fmtMs(p.ttftLast), p.ttftMed !== null ? t("perfAvg", {
        v: fmtMs(p.ttftMed)
      }) : null));
    }
    const host = data().hostTps;
    const tpsLast = useHostTps() ? host.last : p.tpsLast;
    const tpsMed = useHostTps() ? host.med : p.tpsMed;
    if (tpsLast !== null) {
      rows.push(perfRow(t("perfTPS"), tpsLast.toFixed(1) + " " + t("tokS"), tpsMed !== null ? t("perfAvg", {
        v: tpsMed.toFixed(1)
      }) : null));
    }
    const lr = latRow();
    if (lr) rows.push(lr);
    return rows;
  });
  const balanceHeader = () => {
    const arrow = balanceDetails().length > 0 ? balanceOpen() ? "\u25BC " : "\u25B6 " : "";
    const title = t("secBalance");
    const summary = balanceState().data ? formatBalanceText(balanceState().data, balanceCurrency(), exchangeRate()) : "";
    const gauge = panelWidth() - gutter();
    const dividerLength = Math.max(1, gauge - visualWidth(arrow + title) - visualWidth(summary) - 1);
    return {
      arrow,
      title,
      summary,
      divider: sep().slice(0, dividerLength)
    };
  };
  const FoldHeader = (header) => {
    const arrow = () => header.expanded ? "\u25BC " : "\u25B6 ";
    return (() => {
      var _el$ = _$createElement("text"), _el$2 = _$createElement("span"), _el$3 = _$createElement("span"), _el$4 = _$createElement("b"), _el$5 = _$createElement("span");
      _$insertNode(_el$, _el$2);
      _$insertNode(_el$, _el$3);
      _$insertNode(_el$, _el$5);
      _$setProp(_el$, "onMouseUp", () => {
        const next = !header.expanded;
        header.toggle(next);
        persistFold(header.storageKey, next);
      });
      _$insert(_el$2, arrow);
      _$insertNode(_el$3, _el$4);
      _$insert(_el$4, () => header.title);
      _$insert(_el$5, () => sep().slice(visualWidth(arrow() + header.title)));
      _$effect((_p$) => {
        var _v$ = {
          fg: pal().muted
        }, _v$2 = {
          fg: pal().primary
        }, _v$3 = {
          fg: pal().muted
        };
        _v$ !== _p$.e && (_p$.e = _$setProp(_el$2, "style", _v$, _p$.e));
        _v$2 !== _p$.t && (_p$.t = _$setProp(_el$3, "style", _v$2, _p$.t));
        _v$3 !== _p$.a && (_p$.a = _$setProp(_el$5, "style", _v$3, _p$.a));
        return _p$;
      }, {
        e: void 0,
        t: void 0,
        a: void 0
      });
      return _el$;
    })();
  };
  return (() => {
    var _el$6 = _$createElement("box"), _el$7 = _$createElement("text"), _el$8 = _$createElement("span"), _el$9 = _$createElement("span"), _el$0 = _$createElement("b");
    _$insertNode(_el$6, _el$7);
    var _ref$ = boxEl;
    typeof _ref$ === "function" ? _$use(_ref$, _el$6) : boxEl = _el$6;
    _$spread(_el$6, _$mergeProps({
      get border() {
        return borderVisible();
      }
    }, () => borderVisible() ? {
      borderColor: pal().border
    } : {}, {
      "paddingTop": 0,
      "paddingBottom": 0,
      get paddingLeft() {
        return borderVisible() ? 2 : 0;
      },
      get paddingRight() {
        return borderVisible() ? 2 : 0;
      },
      "flexDirection": "column",
      "gap": 0,
      "onSizeChange": () => {
        const w = boxEl ? Math.max(MIN_PANEL_WIDTH, boxEl.width ?? 0) : DEFAULT_PANEL_WIDTH;
        setPanelWidth((prev) => prev === w ? prev : w);
      }
    }), true);
    _$insertNode(_el$7, _el$8);
    _$insertNode(_el$7, _el$9);
    _$setProp(_el$7, "onMouseUp", () => setOpen((o) => {
      const n = !o;
      persistFold("open", n);
      return n;
    }));
    _$insert(_el$8, () => open() ? "\u25BC " : "\u25B6 ");
    _$insertNode(_el$9, _el$0);
    _$insert(_el$0, () => t("title"));
    _$insert(_el$9, _$createComponent(Show, {
      get when() {
        return open();
      },
      get children() {
        var _el$1 = _$createElement("span"), _el$10 = _$createTextNode(` v`);
        _$insertNode(_el$1, _el$10);
        _$insert(_el$1, PLUGIN_VERSION, null);
        _$effect((_$p) => _$setProp(_el$1, "style", {
          fg: dimColor(pal().muted, 0.75)
        }, _$p));
        return _el$1;
      }
    }), null);
    _$insert(_el$7, _$createComponent(Show, {
      get when() {
        return _$memo(() => !!!open())() && data().hasData;
      },
      get children() {
        return [_$createComponent(Show, {
          get when() {
            return data().hasTrendData;
          },
          get children() {
            return [(() => {
              var _el$11 = _$createElement("span");
              _$insert(_el$11, () => " ".repeat(Math.max(1, panelWidth() - gutter() - HEADER_PREFIX - visualWidth(t("title")) - visualWidth(pct() + " " + t("hitFolded") + " " + trendLabel(data().trend)))));
              return _el$11;
            })(), (() => {
              var _el$12 = _$createElement("span"), _el$13 = _$createTextNode(` `);
              _$insertNode(_el$12, _el$13);
              _$insert(_el$12, pct, _el$13);
              _$insert(_el$12, () => t("hitFolded"), null);
              _$effect((_$p) => _$setProp(_el$12, "style", {
                fg: hitColor()
              }, _$p));
              return _el$12;
            })(), (() => {
              var _el$14 = _$createElement("span"), _el$15 = _$createTextNode(` `);
              _$insertNode(_el$14, _el$15);
              _$insert(_el$14, () => trendLabel(data().trend), null);
              _$effect((_$p) => _$setProp(_el$14, "style", {
                fg: Math.abs(data().trend) >= 0.05 ? data().trend > 0 ? pal().success : pal().error : pal().text
              }, _$p));
              return _el$14;
            })()];
          }
        }), _$createComponent(Show, {
          get when() {
            return !data().hasTrendData;
          },
          get children() {
            return [(() => {
              var _el$16 = _$createElement("span");
              _$insert(_el$16, () => " ".repeat(Math.max(1, panelWidth() - gutter() - HEADER_PREFIX - visualWidth(t("title")) - visualWidth(pct() + " " + t("hitFolded")))));
              return _el$16;
            })(), (() => {
              var _el$17 = _$createElement("span"), _el$18 = _$createTextNode(` `);
              _$insertNode(_el$17, _el$18);
              _$insert(_el$17, pct, _el$18);
              _$insert(_el$17, () => t("hitFolded"), null);
              _$effect((_$p) => _$setProp(_el$17, "style", {
                fg: hitColor()
              }, _$p));
              return _el$17;
            })()];
          }
        })];
      }
    }), null);
    _$insert(_el$6, _$createComponent(Show, {
      get when() {
        return open();
      },
      get children() {
        return [_$createComponent(Show, {
          get when() {
            return props.signals.overrideSessionId();
          },
          get children() {
            return (() => {
              const prefix = "  \u21B3 " + t("subPrefix");
              const maxSidW = Math.max(6, panelWidth() - visualWidth(prefix));
              return (() => {
                var _el$76 = _$createElement("text"), _el$77 = _$createElement("span"), _el$78 = _$createElement("span");
                _$insertNode(_el$76, _el$77);
                _$insertNode(_el$76, _el$78);
                _$insert(_el$77, prefix);
                _$insert(_el$78, () => truncateVisual(props.signals.overrideSessionId(), maxSidW));
                _$effect((_p$) => {
                  var _v$21 = {
                    fg: pal().muted
                  }, _v$22 = {
                    fg: pal().text
                  };
                  _v$21 !== _p$.e && (_p$.e = _$setProp(_el$77, "style", _v$21, _p$.e));
                  _v$22 !== _p$.t && (_p$.t = _$setProp(_el$78, "style", _v$22, _p$.t));
                  return _p$;
                }, {
                  e: void 0,
                  t: void 0
                });
                return _el$76;
              })();
            })();
          }
        }), _$createComponent(Show, {
          get when() {
            return data().hasData;
          },
          get fallback() {
            return [(() => {
              var _el$79 = _$createElement("text");
              _$insert(_el$79, sep);
              _$effect((_$p) => _$setProp(_el$79, "fg", pal().muted, _$p));
              return _el$79;
            })(), (() => {
              var _el$80 = _$createElement("text"), _el$81 = _$createElement("span"), _el$83 = _$createElement("span");
              _$insertNode(_el$80, _el$81);
              _$insertNode(_el$80, _el$83);
              _$insertNode(_el$81, _$createTextNode(`> `));
              _$insert(_el$83, () => t("noData"));
              _$effect((_p$) => {
                var _v$23 = {
                  fg: pal().muted
                }, _v$24 = {
                  fg: pal().muted
                };
                _v$23 !== _p$.e && (_p$.e = _$setProp(_el$81, "style", _v$23, _p$.e));
                _v$24 !== _p$.t && (_p$.t = _$setProp(_el$83, "style", _v$24, _p$.t));
                return _p$;
              }, {
                e: void 0,
                t: void 0
              });
              return _el$80;
            })()];
          },
          get children() {
            return [(() => {
              var _el$19 = _$createElement("text");
              _$insert(_el$19, sep);
              _$effect((_$p) => _$setProp(_el$19, "fg", pal().muted, _$p));
              return _el$19;
            })(), (() => {
              var _el$20 = _$createElement("text"), _el$21 = _$createElement("span"), _el$22 = _$createTextNode(` `), _el$23 = _$createElement("span"), _el$24 = _$createTextNode(`[`), _el$25 = _$createTextNode(`] `), _el$26 = _$createElement("span");
              _$insertNode(_el$20, _el$21);
              _$insertNode(_el$20, _el$23);
              _$insertNode(_el$20, _el$26);
              _$insertNode(_el$21, _el$22);
              _$insert(_el$21, () => t("hit"), _el$22);
              _$insertNode(_el$23, _el$24);
              _$insertNode(_el$23, _el$25);
              _$insert(_el$23, bar, _el$25);
              _$insert(_el$26, pct);
              _$insert(_el$20, _$createComponent(Show, {
                get when() {
                  return data().hasTrendData;
                },
                get children() {
                  var _el$27 = _$createElement("span"), _el$28 = _$createTextNode(` `);
                  _$insertNode(_el$27, _el$28);
                  _$insert(_el$27, () => trendLabel(data().trend), null);
                  _$effect((_$p) => _$setProp(_el$27, "style", {
                    fg: Math.abs(data().trend) >= 0.05 ? data().trend > 0 ? pal().success : pal().error : pal().text
                  }, _$p));
                  return _el$27;
                }
              }), null);
              _$effect((_p$) => {
                var _v$4 = {
                  fg: pal().text
                }, _v$5 = {
                  fg: hitColor()
                }, _v$6 = {
                  fg: pal().text
                };
                _v$4 !== _p$.e && (_p$.e = _$setProp(_el$21, "style", _v$4, _p$.e));
                _v$5 !== _p$.t && (_p$.t = _$setProp(_el$23, "style", _v$5, _p$.t));
                _v$6 !== _p$.a && (_p$.a = _$setProp(_el$26, "style", _v$6, _p$.a));
                return _p$;
              }, {
                e: void 0,
                t: void 0,
                a: void 0
              });
              return _el$20;
            })(), (() => {
              var _el$29 = _$createElement("text");
              _$insert(_el$29, () => justify(t("totalHit"), (Math.floor(data().sessionHitRate * 10) / 10).toFixed(1) + "%"));
              _$effect((_$p) => _$setProp(_el$29, "fg", pal().muted, _$p));
              return _el$29;
            })(), _$createComponent(Show, {
              get when() {
                return sectionDetail();
              },
              get children() {
                return [_$createComponent(FoldHeader, {
                  storageKey: "detail",
                  get expanded() {
                    return detailOpen();
                  },
                  toggle: setDetailOpen,
                  get title() {
                    return t("secDetail");
                  }
                }), _$createComponent(Show, {
                  get when() {
                    return detailOpen();
                  },
                  get children() {
                    return [_$createComponent(Show, {
                      get when() {
                        return data().read > 0;
                      },
                      get children() {
                        var _el$30 = _$createElement("text");
                        _$insert(_el$30, () => justify(t("read"), fmt(data().read), t("tok")));
                        _$effect((_$p) => _$setProp(_el$30, "fg", pal().muted, _$p));
                        return _el$30;
                      }
                    }), _$createComponent(Show, {
                      get when() {
                        return data().write > 0;
                      },
                      get children() {
                        var _el$31 = _$createElement("text");
                        _$insert(_el$31, () => justify(t("write"), fmt(data().write), t("tok")));
                        _$effect((_$p) => _$setProp(_el$31, "fg", pal().muted, _$p));
                        return _el$31;
                      }
                    }), (() => {
                      var _el$32 = _$createElement("text");
                      _$insert(_el$32, () => justify(t("miss"), fmt(data().freshInput + data().write), t("tok")));
                      _$effect((_$p) => _$setProp(_el$32, "fg", pal().muted, _$p));
                      return _el$32;
                    })(), (() => {
                      var _el$33 = _$createElement("text");
                      _$insert(_el$33, () => justify(t("out"), fmt(data().output), t("tok")));
                      _$effect((_$p) => _$setProp(_el$33, "fg", pal().muted, _$p));
                      return _el$33;
                    })(), _$createComponent(Show, {
                      get when() {
                        return data().dist.stepCount >= 2;
                      },
                      get children() {
                        var _el$34 = _$createElement("text");
                        _$insert(_el$34, () => justify(t("stepsCount", {
                          n: data().dist.stepCount
                        }), fmtCost(data().dist.stepCost, currencySymbol(), exchangeRate())));
                        _$effect((_$p) => _$setProp(_el$34, "fg", pal().muted, _$p));
                        return _el$34;
                      }
                    }), _$createComponent(Show, {
                      get when() {
                        return data().saved > 0;
                      },
                      get children() {
                        var _el$35 = _$createElement("text"), _el$36 = _$createElement("span"), _el$37 = _$createElement("span"), _el$38 = _$createElement("span"), _el$39 = _$createTextNode(`~`);
                        _$insertNode(_el$35, _el$36);
                        _$insertNode(_el$35, _el$37);
                        _$insertNode(_el$35, _el$38);
                        _$insert(_el$36, () => t("saved"));
                        _$insert(_el$37, () => " ".repeat(Math.max(1, panelWidth() - gutter() - visualWidth(t("saved")) - visualWidth("~" + fmtCost(data().saved, currencySymbol(), exchangeRate())))));
                        _$insertNode(_el$38, _el$39);
                        _$insert(_el$38, () => fmtCost(data().saved, currencySymbol(), exchangeRate()), null);
                        _$effect((_p$) => {
                          var _v$7 = {
                            fg: pal().muted
                          }, _v$8 = {
                            fg: pal().success
                          };
                          _v$7 !== _p$.e && (_p$.e = _$setProp(_el$36, "style", _v$7, _p$.e));
                          _v$8 !== _p$.t && (_p$.t = _$setProp(_el$38, "style", _v$8, _p$.t));
                          return _p$;
                        }, {
                          e: void 0,
                          t: void 0
                        });
                        return _el$35;
                      }
                    })];
                  }
                })];
              }
            }), _$createComponent(Show, {
              get when() {
                return sectionPerf();
              },
              get children() {
                return _$createComponent(Show, {
                  get when() {
                    return perfVisible();
                  },
                  get children() {
                    return [_$memo(() => _$createComponent(FoldHeader, {
                      storageKey: "perf",
                      get expanded() {
                        return perfOpen();
                      },
                      toggle: setPerfOpen,
                      get title() {
                        return t("secPerf");
                      }
                    })), _$createComponent(Show, {
                      get when() {
                        return perfOpen();
                      },
                      get children() {
                        return _$createComponent(For, {
                          get each() {
                            return perfRows();
                          },
                          children: (row) => (() => {
                            var _el$84 = _$createElement("text");
                            _$insert(_el$84, row);
                            _$effect((_$p) => _$setProp(_el$84, "fg", pal().muted, _$p));
                            return _el$84;
                          })()
                        });
                      }
                    })];
                  }
                });
              }
            }), _$createComponent(Show, {
              get when() {
                return sectionModel();
              },
              get children() {
                return [_$memo(() => _$createComponent(FoldHeader, {
                  storageKey: "model",
                  get expanded() {
                    return modelOpen();
                  },
                  toggle: setModelOpen,
                  get title() {
                    return t("secModel");
                  }
                })), _$createComponent(Show, {
                  get when() {
                    return modelOpen();
                  },
                  get children() {
                    return [(() => {
                      var _el$40 = _$createElement("text");
                      _$insert(_el$40, () => justify(t("cost"), fmtCost(data().cost, currencySymbol(), exchangeRate())));
                      _$effect((_$p) => _$setProp(_el$40, "fg", pal().text, _$p));
                      return _el$40;
                    })(), _$createComponent(Show, {
                      get when() {
                        return data().providerName;
                      },
                      get children() {
                        var _el$41 = _$createElement("text");
                        _$insert(_el$41, () => justify(t("provider"), data().providerName));
                        _$effect((_$p) => _$setProp(_el$41, "fg", pal().muted, _$p));
                        return _el$41;
                      }
                    }), (() => {
                      var _el$42 = _$createElement("text");
                      _$insert(_el$42, () => justify(t("model"), data().model));
                      _$effect((_$p) => _$setProp(_el$42, "fg", pal().muted, _$p));
                      return _el$42;
                    })(), _$createComponent(Show, {
                      get when() {
                        return data().hasPricing;
                      },
                      get children() {
                        return [(() => {
                          var _el$43 = _$createElement("text");
                          _$insert(_el$43, () => justify(t("rate"), currencySymbol() + (data().inputRate * exchangeRate()).toFixed(2) + "/M " + t("inputRate")));
                          _$effect((_$p) => _$setProp(_el$43, "fg", pal().muted, _$p));
                          return _el$43;
                        })(), _$createComponent(Show, {
                          get when() {
                            return data().cacheReadRate > 0;
                          },
                          get children() {
                            var _el$44 = _$createElement("text");
                            _$insert(_el$44, () => justify("", currencySymbol() + (data().cacheReadRate * exchangeRate()).toFixed(2) + "/M " + t("cacheRate")));
                            _$effect((_$p) => _$setProp(_el$44, "fg", pal().muted, _$p));
                            return _el$44;
                          }
                        }), _$createComponent(Show, {
                          get when() {
                            return data().cacheWriteRate > 0;
                          },
                          get children() {
                            var _el$45 = _$createElement("text");
                            _$insert(_el$45, () => justify("", currencySymbol() + (data().cacheWriteRate * exchangeRate()).toFixed(2) + "/M " + t("writeRate")));
                            _$effect((_$p) => _$setProp(_el$45, "fg", pal().muted, _$p));
                            return _el$45;
                          }
                        })];
                      }
                    })];
                  }
                })];
              }
            }), _$createComponent(Show, {
              get when() {
                return sectionDist();
              },
              get children() {
                return _$createComponent(Show, {
                  get when() {
                    return data().hasDistData;
                  },
                  get children() {
                    return [_$memo(() => _$createComponent(FoldHeader, {
                      storageKey: "dist",
                      get expanded() {
                        return distOpen();
                      },
                      toggle: setDistOpen,
                      get title() {
                        return t("distTitle");
                      }
                    })), _$createComponent(Show, {
                      get when() {
                        return distOpen();
                      },
                      get children() {
                        return [_$createComponent(Show, {
                          get when() {
                            return data().dist.system > 0;
                          },
                          get children() {
                            var _el$46 = _$createElement("text");
                            _$insert(_el$46, () => justify(t("distSys"), fmt(data().dist.system), t("tok")));
                            _$effect((_$p) => _$setProp(_el$46, "fg", pal().muted, _$p));
                            return _el$46;
                          }
                        }), _$createComponent(Show, {
                          get when() {
                            return data().dist.user > 0;
                          },
                          get children() {
                            var _el$47 = _$createElement("text");
                            _$insert(_el$47, () => justify(t("distUser"), fmt(data().dist.user), t("tok")));
                            _$effect((_$p) => _$setProp(_el$47, "fg", pal().muted, _$p));
                            return _el$47;
                          }
                        }), _$createComponent(Show, {
                          get when() {
                            return data().dist.agent > 0;
                          },
                          get children() {
                            var _el$48 = _$createElement("text");
                            _$insert(_el$48, () => justify(t("distAgent"), fmt(data().dist.agent), t("tok")));
                            _$effect((_$p) => _$setProp(_el$48, "fg", pal().muted, _$p));
                            return _el$48;
                          }
                        }), _$createComponent(Show, {
                          get when() {
                            return data().dist.toolCall > 0;
                          },
                          get children() {
                            var _el$49 = _$createElement("text");
                            _$insert(_el$49, () => justify(t("distTool"), fmt(data().dist.toolCall), t("tok")));
                            _$effect((_$p) => _$setProp(_el$49, "fg", pal().muted, _$p));
                            return _el$49;
                          }
                        }), _$createComponent(Show, {
                          get when() {
                            return data().dist.toolResult > 0;
                          },
                          get children() {
                            var _el$50 = _$createElement("text");
                            _$insert(_el$50, () => justify(t("distRes"), fmt(data().dist.toolResult), t("tok")));
                            _$effect((_$p) => _$setProp(_el$50, "fg", pal().muted, _$p));
                            return _el$50;
                          }
                        }), _$createComponent(Show, {
                          get when() {
                            return data().dist.reasoning > 0;
                          },
                          get children() {
                            var _el$51 = _$createElement("text");
                            _$insert(_el$51, () => justify(t("distReason"), fmt(data().dist.reasoning), t("tok")));
                            _$effect((_$p) => _$setProp(_el$51, "fg", pal().muted, _$p));
                            return _el$51;
                          }
                        })];
                      }
                    })];
                  }
                });
              }
            }), _$createComponent(Show, {
              get when() {
                return sectionSkills();
              },
              get children() {
                return _$createComponent(Show, {
                  get when() {
                    return data().hasSkills;
                  },
                  get children() {
                    return [_$memo(() => _$createComponent(FoldHeader, {
                      storageKey: "skills",
                      get expanded() {
                        return skillsOpen();
                      },
                      toggle: setSkillsOpen,
                      get title() {
                        return t("secSkills");
                      }
                    })), _$createComponent(Show, {
                      get when() {
                        return skillsOpen();
                      },
                      get children() {
                        return data().skills.map((sk) => {
                          const rightW = visualWidth(fmt(sk.tokens)) + UNIT_GAP + visualWidth(t("tok"));
                          const maxLabel = Math.max(4, panelWidth() - gutter() - rightW - 1);
                          const label = truncateVisual(sk.name, maxLabel);
                          return (() => {
                            var _el$85 = _$createElement("text");
                            _$insert(_el$85, () => justify(label, fmt(sk.tokens), t("tok")));
                            _$effect((_$p) => _$setProp(_el$85, "fg", pal().muted, _$p));
                            return _el$85;
                          })();
                        });
                      }
                    })];
                  }
                });
              }
            }), _$createComponent(Show, {
              get when() {
                return sectionBalance();
              },
              get children() {
                return [_$createComponent(Show, {
                  get when() {
                    return balanceUnsupported();
                  },
                  get children() {
                    var _el$52 = _$createElement("text"), _el$53 = _$createElement("span"), _el$55 = _$createElement("span");
                    _$insertNode(_el$52, _el$53);
                    _$insertNode(_el$52, _el$55);
                    _$insertNode(_el$53, _$createTextNode(`> `));
                    _$insert(_el$55, () => t("balUnsupported"));
                    _$effect((_p$) => {
                      var _v$9 = pal().muted, _v$0 = {
                        fg: pal().muted
                      };
                      _v$9 !== _p$.e && (_p$.e = _$setProp(_el$52, "fg", _v$9, _p$.e));
                      _v$0 !== _p$.t && (_p$.t = _$setProp(_el$53, "style", _v$0, _p$.t));
                      return _p$;
                    }, {
                      e: void 0,
                      t: void 0
                    });
                    return _el$52;
                  }
                }), _$createComponent(Show, {
                  get when() {
                    return !balanceUnsupported();
                  },
                  get children() {
                    return [_$createComponent(Show, {
                      get when() {
                        return balanceState().status === "idle";
                      },
                      get children() {
                        var _el$56 = _$createElement("text"), _el$57 = _$createElement("span"), _el$59 = _$createElement("span");
                        _$insertNode(_el$56, _el$57);
                        _$insertNode(_el$56, _el$59);
                        _$insertNode(_el$57, _$createTextNode(`> `));
                        _$insert(_el$59, () => t("balNoKey", {
                          p: providerName()
                        }));
                        _$effect((_p$) => {
                          var _v$1 = pal().muted, _v$10 = {
                            fg: pal().muted
                          };
                          _v$1 !== _p$.e && (_p$.e = _$setProp(_el$56, "fg", _v$1, _p$.e));
                          _v$10 !== _p$.t && (_p$.t = _$setProp(_el$57, "style", _v$10, _p$.t));
                          return _p$;
                        }, {
                          e: void 0,
                          t: void 0
                        });
                        return _el$56;
                      }
                    }), _$createComponent(Show, {
                      get when() {
                        return balanceState().status === "loading";
                      },
                      get children() {
                        var _el$60 = _$createElement("text"), _el$61 = _$createElement("span"), _el$63 = _$createElement("span");
                        _$insertNode(_el$60, _el$61);
                        _$insertNode(_el$60, _el$63);
                        _$insertNode(_el$61, _$createTextNode(`> `));
                        _$insert(_el$63, () => t("balLoading"));
                        _$effect((_p$) => {
                          var _v$11 = pal().muted, _v$12 = {
                            fg: pal().muted
                          };
                          _v$11 !== _p$.e && (_p$.e = _$setProp(_el$60, "fg", _v$11, _p$.e));
                          _v$12 !== _p$.t && (_p$.t = _$setProp(_el$61, "style", _v$12, _p$.t));
                          return _p$;
                        }, {
                          e: void 0,
                          t: void 0
                        });
                        return _el$60;
                      }
                    }), _$createComponent(Show, {
                      get when() {
                        return balanceState().status === "error";
                      },
                      get children() {
                        var _el$64 = _$createElement("text"), _el$65 = _$createElement("span"), _el$67 = _$createElement("span");
                        _$insertNode(_el$64, _el$65);
                        _$insertNode(_el$64, _el$67);
                        _$insertNode(_el$65, _$createTextNode(`> `));
                        _$insert(_el$67, () => {
                          const code = balanceState().error;
                          if (code === "401") return t("balErr401");
                          if (code === "403") return t("balErr403");
                          if (code === "EMPTY") return t("balErrEmpty");
                          if (code === "TIMEOUT") return t("balErrTimeout");
                          return t("balError") + (code ? ` (${code})` : "");
                        });
                        _$effect((_p$) => {
                          var _v$13 = pal().error, _v$14 = {
                            fg: pal().muted
                          };
                          _v$13 !== _p$.e && (_p$.e = _$setProp(_el$64, "fg", _v$13, _p$.e));
                          _v$14 !== _p$.t && (_p$.t = _$setProp(_el$65, "style", _v$14, _p$.t));
                          return _p$;
                        }, {
                          e: void 0,
                          t: void 0
                        });
                        return _el$64;
                      }
                    }), _$createComponent(Show, {
                      get when() {
                        return _$memo(() => balanceState().status === "ok")() && balanceState().data;
                      },
                      get children() {
                        return [_$createComponent(Show, {
                          get when() {
                            return balanceDetails().length > 0;
                          },
                          get children() {
                            return [(() => {
                              var _el$68 = _$createElement("text"), _el$69 = _$createElement("span"), _el$70 = _$createElement("span"), _el$71 = _$createElement("b"), _el$72 = _$createElement("span"), _el$73 = _$createElement("span");
                              _$insertNode(_el$68, _el$69);
                              _$insertNode(_el$68, _el$70);
                              _$insertNode(_el$68, _el$72);
                              _$insertNode(_el$68, _el$73);
                              _$setProp(_el$68, "onMouseUp", () => {
                                const next = !balanceOpen();
                                setBalanceOpen(next);
                                persistFold("balance.open", next);
                              });
                              _$insert(_el$69, () => balanceHeader().arrow);
                              _$insertNode(_el$70, _el$71);
                              _$insert(_el$71, () => balanceHeader().title);
                              _$insert(_el$72, () => balanceHeader().divider);
                              _$insert(_el$73, () => " " + balanceHeader().summary);
                              _$effect((_p$) => {
                                var _v$15 = pal().text, _v$16 = {
                                  fg: pal().muted
                                }, _v$17 = {
                                  fg: pal().primary
                                }, _v$18 = {
                                  fg: pal().muted
                                };
                                _v$15 !== _p$.e && (_p$.e = _$setProp(_el$68, "fg", _v$15, _p$.e));
                                _v$16 !== _p$.t && (_p$.t = _$setProp(_el$69, "style", _v$16, _p$.t));
                                _v$17 !== _p$.a && (_p$.a = _$setProp(_el$70, "style", _v$17, _p$.a));
                                _v$18 !== _p$.o && (_p$.o = _$setProp(_el$72, "style", _v$18, _p$.o));
                                return _p$;
                              }, {
                                e: void 0,
                                t: void 0,
                                a: void 0,
                                o: void 0
                              });
                              return _el$68;
                            })(), _$createComponent(Show, {
                              get when() {
                                return balanceOpen();
                              },
                              get children() {
                                return balanceDetails().map((detail) => (() => {
                                  var _el$86 = _$createElement("text");
                                  _$insert(_el$86, () => justify(formatBalanceDetailLabel(detail) + ":", formatBalanceDetailValue(detail)));
                                  _$effect((_$p) => _$setProp(_el$86, "fg", pal().muted, _$p));
                                  return _el$86;
                                })());
                              }
                            })];
                          }
                        }), _$createComponent(Show, {
                          get when() {
                            return balanceDetails().length === 0;
                          },
                          get children() {
                            return [(() => {
                              var _el$74 = _$createElement("text");
                              _$insert(_el$74, sep);
                              _$effect((_$p) => _$setProp(_el$74, "fg", pal().muted, _$p));
                              return _el$74;
                            })(), (() => {
                              var _el$75 = _$createElement("text");
                              _$insert(_el$75, () => justify(t("balTotal"), formatBalanceText(balanceState().data, balanceCurrency(), exchangeRate())));
                              _$effect((_$p) => _$setProp(_el$75, "fg", pal().text, _$p));
                              return _el$75;
                            })()];
                          }
                        })];
                      }
                    })];
                  }
                })];
              }
            })];
          }
        })];
      }
    }), null);
    _$effect((_p$) => {
      var _v$19 = {
        fg: pal().muted
      }, _v$20 = {
        fg: pal().primary
      };
      _v$19 !== _p$.e && (_p$.e = _$setProp(_el$8, "style", _v$19, _p$.e));
      _v$20 !== _p$.t && (_p$.t = _$setProp(_el$9, "style", _v$20, _p$.t));
      return _p$;
    }, {
      e: void 0,
      t: void 0
    });
    return _el$6;
  })();
}

// src/v2/status.tsx
import { setProp as _$setProp2 } from "@opentui/solid";
import { effect as _$effect2 } from "@opentui/solid";
import { insert as _$insert2 } from "@opentui/solid";
import { createComponent as _$createComponent2 } from "@opentui/solid";
import { createElement as _$createElement2 } from "@opentui/solid";
import { memo as _$memo2 } from "@opentui/solid";
import { createMemo as createMemo3, Show as Show2, For as For2 } from "solid-js";

// src/v2/theme.ts
function mapTheme(theme) {
  const hue = theme?.hue ?? {};
  const text = theme?.text ?? {};
  const feedback = text.feedback ?? {};
  const border = theme?.border ?? {};
  const fx = (kind) => feedback[kind]?.base ?? feedback[kind]?.default;
  return {
    primary: hue.interactive?.[300] ?? hue.accent?.[500] ?? hue.primary?.[300],
    text: text.base ?? text.default,
    textMuted: text.muted ?? text.subdued,
    success: fx("success"),
    warning: fx("warning"),
    error: fx("error"),
    border: border.base ?? text.muted ?? text.subdued
  };
}

// src/v2/status.tsx
function StatusView(props) {
  const t = createT(() => props.signals.langCode());
  const sid = () => props.sessionID;
  const perfVersion = createPerfRefreshTick(props.api);
  const pal = createMemo3(() => {
    const th = mapTheme(props.context.theme);
    const sat = (k, fb) => desaturateTo(th[k], MAX_SAT, fb);
    return {
      text: sat("text", FALLBACK.text),
      muted: sat("textMuted", FALLBACK.muted),
      success: sat("success", FALLBACK.success),
      warning: sat("warning", FALLBACK.warning),
      error: sat("error", FALLBACK.error)
    };
  });
  const stats = createMemo3(() => {
    const id = sid();
    if (!id) return null;
    return collectUsageBySession(props.api, id);
  });
  const hitColor = createMemo3(() => {
    const r = stats()?.hitRate ?? -1;
    if (r >= 85) return pal().success;
    if (r >= 70) return pal().warning;
    return pal().error;
  });
  const trend = createMemo3(() => {
    const s = stats();
    if (!s || s.prevHitRate < 0 || s.hitRate < 0) return null;
    const d = s.hitRate - s.prevHitRate;
    return Math.abs(d) < 0.05 ? null : d;
  });
  const modelKey = createMemo3(() => {
    const id = sid();
    if (!id || !props.signals.perfModelFilter()) return null;
    return currentModelKey(props.api, id);
  });
  const perfValues = createMemo3(() => {
    const id = sid();
    if (!id) return {
      sample: null,
      tps: null
    };
    void perfVersion();
    return lastPerfValues(props.api, id, modelKey());
  });
  const anyLiveOn = createMemo3(() => anyLiveSegment(props.signals));
  const liveTick = createBusyTick(props.api, sid, anyLiveOn);
  const liveSegs = createMemo3(() => {
    if (!anyLiveOn()) return [];
    liveTick();
    const lv = computeLivePerf(props.api, sid());
    if (!lv) return [];
    return liveStatSegs(lv, t, pal().muted, pal().text, props.signals.style(), liveEnabled(props.signals));
  });
  const balanceText = createMemo3(() => {
    const s = props.signals.balanceState();
    if (s.status === "ok" && s.data) return formatBalanceText(s.data, props.signals.balanceCurrency(), props.signals.exchangeRate());
    if (s.status === "loading") return "\u2026";
    if (s.status === "error") return "\u26A0";
    return "-";
  });
  const segs = createMemo3(() => {
    const s = stats();
    const plain = props.signals.style() === "min";
    const out = [];
    const sep = () => {
      if (out.length) out.push({
        text: " \xB7 ",
        color: pal().muted
      });
    };
    if (props.signals.barShowHit() && s && s.hitRate >= 0) {
      const hr = (Math.floor(s.hitRate * 10) / 10).toFixed(1) + "%";
      if (!plain) out.push({
        text: t("barHit") + " ",
        color: pal().muted
      });
      out.push({
        text: hr,
        color: hitColor()
      });
      const tr2 = trend();
      if (tr2 !== null) out.push({
        text: " " + (tr2 > 0 ? "\u2191" : "\u2193") + Math.abs(tr2).toFixed(1) + "%",
        color: tr2 > 0 ? pal().success : pal().error
      });
    }
    if (props.signals.barShowTokens() && s) {
      const total = s.input + s.read + s.write;
      if (total > 0) {
        sep();
        if (!plain) out.push({
          text: t("barTok") + " ",
          color: pal().muted
        });
        out.push({
          text: fmtCompact(total),
          color: pal().text
        });
      }
    }
    const lvBlock = liveSegs();
    if (lvBlock.length > 0) {
      sep();
      out.push(...lvBlock);
    } else {
      const {
        sample,
        tps: sampleTps
      } = perfValues();
      const hostTps = props.signals.tpsMode() === "perceived" ? hostTurnTps(props.api, sid(), modelKey()) : null;
      pushPerfSegs(out, sep, {
        style: props.signals.style(),
        t,
        sample,
        tps: hostTps ?? sampleTps,
        muted: pal().muted,
        text: pal().text,
        ttft: props.signals.barShowTtft(),
        speed: props.signals.barShowSpeed(),
        lat: props.signals.barShowLat()
      });
    }
    if (props.signals.barShowBalance() && !props.signals.balanceUnsupported()) {
      sep();
      if (!plain) out.push({
        text: t("barBal") + " ",
        color: pal().muted
      });
      out.push({
        text: balanceText(),
        color: pal().text
      });
    }
    return out;
  });
  return _$createComponent2(Show2, {
    get when() {
      return _$memo2(() => !!(sid() && props.signals.sectionBottom()))() && segs().length > 0;
    },
    get children() {
      var _el$ = _$createElement2("text");
      _$insert2(_el$, _$createComponent2(For2, {
        get each() {
          return segs();
        },
        children: (sg) => (() => {
          var _el$2 = _$createElement2("span");
          _$insert2(_el$2, () => sg.text);
          _$effect2((_$p) => _$setProp2(_el$2, "style", {
            fg: sg.color
          }, _$p));
          return _el$2;
        })()
      }));
      return _el$;
    }
  });
}

// src/child-sessions.ts
var SUBAGENT_TOOLS = /* @__PURE__ */ new Set(["task", "delegate", "call_omo_agent"]);
function childSessionChoices(api, sessionID) {
  const children = [];
  const seen = /* @__PURE__ */ new Set();
  if (!sessionID) return children;
  try {
    for (const message of api.state.session.messages(sessionID)) {
      if (message.role !== "assistant") continue;
      let parts = [];
      try {
        parts = api.state.part(message.id);
      } catch {
        continue;
      }
      for (const part of parts) {
        if (part.type !== "tool" || !SUBAGENT_TOOLS.has(part.tool)) continue;
        const state = part.state;
        const id = state?.metadata?.session_id ?? state?.metadata?.sessionId;
        if (!id || seen.has(String(id))) continue;
        const value = String(id);
        seen.add(value);
        const input = state?.input;
        const agent = String(
          part.subagent_type ?? input?.subagent_type ?? input?.category ?? part.tool
        );
        const prompt = String(input?.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
        children.push({
          title: String(input?.description || prompt || agent),
          value,
          description: `${agent} \xB7 ${value.slice(0, 24)}\u2026`
        });
      }
    }
  } catch {
  }
  return children;
}

// src/v2/credentials.ts
var BUN_SQLITE = "bun:sqlite";
function findCredentialDbPath(env = typeof process !== "undefined" ? process.env : {}, home = typeof process !== "undefined" ? process.env.HOME || process.env.USERPROFILE || "" : "") {
  if (env.OPENCODE_DB) return env.OPENCODE_DB;
  const base = env.XDG_DATA_HOME && env.XDG_DATA_HOME.length > 0 ? env.XDG_DATA_HOME : home ? `${home}/.local/share` : "";
  if (!base) return void 0;
  return `${base}/opencode/opencode.db`;
}
function parseCredentialValue(raw) {
  if (typeof raw !== "string" || raw.length === 0) return void 0;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object") return void 0;
    const hasToken = typeof value.access === "string" && value.access.length > 0 || typeof value.key === "string" && value.key.length > 0 || typeof value.token === "string" && value.token.length > 0;
    return hasToken ? value : void 0;
  } catch {
    return void 0;
  }
}
var db;
var dbReady;
function openDatabase() {
  if (dbReady) return dbReady;
  dbReady = (async () => {
    const path = findCredentialDbPath();
    if (!path) return;
    try {
      const mod = await import(BUN_SQLITE);
      const Database = mod?.Database;
      if (!Database) return;
      db = new Database(path, { readonly: true });
      try {
        db.query("pragma query_only = on").all();
      } catch {
      }
    } catch {
      db = void 0;
    }
  })();
  return dbReady;
}
function credentialsDbReady() {
  return openDatabase();
}
async function closeCredentialDatabase() {
  await dbReady;
  db?.close?.();
  db = void 0;
  dbReady = void 0;
}
function readDbCredential(integrationId) {
  if (!db || !integrationId) return void 0;
  try {
    const row = db.query(
      "SELECT value FROM credential WHERE integration_id = ? AND active IS NOT 0 ORDER BY time_updated DESC LIMIT 1"
    ).get(integrationId);
    return parseCredentialValue(row?.value);
  } catch {
    return void 0;
  }
}
function readAuthJsonCredential(providerID) {
  try {
    const loader = typeof process !== "undefined" ? process.getBuiltinModule : void 0;
    const fs = loader?.("node:fs");
    if (!fs) return void 0;
    const home = typeof process !== "undefined" ? process.env.HOME || process.env.USERPROFILE || "" : "";
    const dataHome = typeof process !== "undefined" ? process.env.XDG_DATA_HOME : void 0;
    const paths = [
      dataHome ? `${dataHome}/opencode/auth.json` : "",
      home ? `${home}/.local/share/opencode/auth.json` : ""
    ];
    for (const path of paths) {
      if (!path) continue;
      try {
        const auth = JSON.parse(fs.readFileSync(path, "utf8"));
        const entry = auth[providerID];
        if (entry && typeof entry === "object") return entry;
      } catch {
      }
    }
  } catch {
  }
  return void 0;
}
function credentialToken(value) {
  if (!value) return "";
  if (value.type === "oauth" && typeof value.access === "string") return value.access;
  if ((value.type === "api" || value.type === "key") && typeof value.key === "string")
    return value.key;
  if (value.type === "wellknown" && typeof value.token === "string") return value.token;
  return "";
}
function resolveCredentialToken(providerID) {
  return credentialToken(readDbCredential(providerID)) || credentialToken(readAuthJsonCredential(providerID));
}

// src/commands-shared.ts
var tr = (signals) => createT(() => signals.langCode());
var toggleTitle = (label, on) => `${visualPadEnd(label, 15)}[${on ? "ON" : "OFF"}]`;
function radioChoices(items, current, width) {
  return items.map((it) => ({
    title: `${visualPadEnd(it.label, width)}${current === it.id ? "\u2713" : ""}`,
    value: it.id
  }));
}
function currencyChoices() {
  return Object.entries(CURRENCIES).map(([code, sym]) => ({
    title: `${code}  (${sym})`,
    value: code
  }));
}
async function applyCurrency(api, signals, code) {
  const t = tr(signals);
  const sym = CURRENCIES[code] ?? "$";
  const rate = DEFAULT_RATES[code] ?? 1;
  signals.setBalanceCurrency(code);
  signals.setCurrencySymbol(sym);
  signals.setExchangeRate(rate);
  await api.kv.set(`${KV_PREFIX}.currency`, sym);
  await api.kv.set(`${KV_PREFIX}.rate`, rate);
  await api.kv.set(`${KV_PREFIX}.balance_currency`, code);
  return { message: t("currencySet", { v: code, s: sym, r: rate }) };
}
async function applyRate(api, signals, raw) {
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || !(n > 0)) return null;
  signals.setExchangeRate(n);
  await api.kv.set(`${KV_PREFIX}.rate`, n);
  return { message: tr(signals)("rateSet", { r: n }) };
}
async function applyPerfFilter(api, signals) {
  const enabled = await togglePreference(api, `${KV_PREFIX}.perf_model_filter`, {
    get: signals.perfModelFilter,
    set: signals.setPerfModelFilter
  });
  const t = tr(signals);
  return { message: t(enabled ? "perfFilterOn" : "perfFilterOff") };
}
function styleChoices(signals, current) {
  const t = tr(signals);
  return radioChoices(
    STYLES.map((s) => ({ id: s.id, label: t(s.labelKey) })),
    current,
    10
  );
}
async function applyStyle(api, signals, id) {
  const t = tr(signals);
  const hit = STYLES.find((s) => s.id === id);
  const style = hit ? hit.id : "default";
  signals.setStyle(style);
  await api.kv.set(`${KV_PREFIX}.style`, style);
  return { message: t("styleSet", { s: t(hit ? hit.labelKey : "styleDefault") }) };
}
function sectionChoices(signals) {
  const t = tr(signals);
  return Object.entries(sectionSettings(signals)).map(([value, setting]) => ({
    title: toggleTitle(t(setting.label), setting.get()),
    value
  }));
}
async function applySection(api, signals, id) {
  const setting = sectionSettings(signals)[id];
  if (!setting) return null;
  const enabled = await togglePreference(api, sectionKey(id), setting);
  const t = tr(signals);
  if (id === "border") {
    return { message: t(enabled ? "borderShown" : "borderHidden") };
  }
  return {
    message: t(enabled ? "sectionShown" : "sectionHidden", {
      s: t(setting.label)
    })
  };
}
function barItemChoices(signals) {
  const t = tr(signals);
  const settings = barItemSettings(signals);
  return BAR_ITEMS.map((it) => ({
    title: toggleTitle(t(it.labelKey), settings[it.id].get()),
    value: it.id
  }));
}
async function applyBarItem(api, signals, id) {
  const t = tr(signals);
  const enabled = await togglePreference(
    api,
    `${KV_PREFIX}.bar.${id}`,
    barItemSettings(signals)[id]
  );
  const item = BAR_ITEMS.find((i) => i.id === id);
  return {
    message: t(enabled ? "sectionShown" : "sectionHidden", {
      s: t(item ? item.labelKey : "barItemsTitle")
    })
  };
}
function tpsModeChoices(signals, current) {
  const t = tr(signals);
  return radioChoices(
    TPS_MODES.map((m) => ({ id: m.id, label: t(m.labelKey) })),
    current,
    16
  );
}
async function applyTpsMode(api, signals, id) {
  const t = tr(signals);
  const hit = TPS_MODES.find((m) => m.id === id);
  const mode = hit ? hit.id : "output";
  signals.setTpsMode(mode);
  await api.kv.set(`${KV_PREFIX}.tps_mode`, mode);
  return { message: t("tpsModeSet", { s: t(hit ? hit.labelKey : "tpsOutput") }) };
}
function restorePanelPrefs(api, signals) {
  void migrateLegacyKey(api).catch(
    (error) => console.error("[cache-panel] \u65E0\u6CD5\u8FC1\u79FB\u4F59\u989D\u5BC6\u94A5", error)
  );
  const symbol = api.kv.get(KV_PREFIX + ".currency");
  const rate = api.kv.get(KV_PREFIX + ".rate");
  const currency = api.kv.get(KV_PREFIX + ".balance_currency");
  if (typeof symbol === "string") signals.setCurrencySymbol(symbol);
  if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) signals.setExchangeRate(rate);
  if (typeof currency === "string" && (currency === "" || currency in CURRENCIES))
    signals.setBalanceCurrency(currency);
  for (const [id, setting] of Object.entries(sectionSettings(signals)))
    setting.set(api.kv.get(sectionKey(id), true) !== false);
  const savedLang = api.kv.get(`${KV_PREFIX}.lang`);
  if (savedLang && LANG_META.some((m) => m.code === savedLang))
    signals.setLangCode(savedLang);
  signals.setStyle(readDisplayStyle(api.kv));
  signals.setPerfModelFilter(api.kv.get(`${KV_PREFIX}.perf_model_filter`, true) !== false);
  const barItems = barItemSettings(signals);
  for (const it of BAR_ITEMS) barItems[it.id].set(readBarItem(api.kv, it.id));
  signals.setTpsMode(readTpsMode(api.kv));
  const provider = api.kv.get(`${KV_PREFIX}.balance.provider`);
  if (typeof provider === "string" && balanceProviders.some((p) => p.id === provider)) {
    signals.setBalanceProviderId(provider);
    signals.setBalanceUnsupported(false);
  }
  const auto = api.kv.get(`${KV_PREFIX}.balance.auto`);
  if (typeof auto === "boolean") signals.setAutoBalance(auto);
  signals.setBalanceRefresh(signals.balanceRefresh() + 1);
}
async function migrateLegacyKey(api) {
  const legacy = api.kv.get(`${KV_PREFIX}.ds_key`, "");
  if (!legacy) return;
  if (!api.kv.get(`${KV_PREFIX}.balance.deepseek.key`, ""))
    await api.kv.set(`${KV_PREFIX}.balance.deepseek.key`, legacy);
  await api.kv.set(`${KV_PREFIX}.ds_key`, "");
}
function langChoices(current) {
  return radioChoices(
    LANG_META.map((m) => ({ id: m.code, label: m.label })),
    current,
    9
  );
}
async function applyLang(api, signals, code) {
  signals.setLangCode(code);
  await api.kv.set(`${KV_PREFIX}.lang`, code);
  return { message: tr(signals)("langSwitched") };
}
function configToast(signals) {
  const t = tr(signals);
  const sym = signals.currencySymbol();
  const rate = signals.exchangeRate();
  const settings = sectionSettings(signals);
  const on = (k) => settings[k].get() ? "ON" : "OFF";
  return {
    title: t("panelConfigTitle"),
    message: t("panelConfigMsg", {
      c: sym,
      r: rate,
      d: on("detail"),
      m: on("model"),
      t: on("dist"),
      k: on("skills"),
      p: on("perf"),
      b: on("balance"),
      f: on("bottom"),
      s: on("sidebar")
    }),
    duration: 8e3
  };
}
function sectionKey(id) {
  return id === "border" ? `${KV_PREFIX}.border` : `${KV_PREFIX}.section.${id}`;
}
function sectionSettings(s) {
  return {
    sidebar: { label: "secSidebar", get: s.sectionSidebar, set: s.setSectionSidebar },
    detail: { label: "secDetail", get: s.sectionDetail, set: s.setSectionDetail },
    model: { label: "secModel", get: s.sectionModel, set: s.setSectionModel },
    dist: { label: "distTitle", get: s.sectionDist, set: s.setSectionDist },
    skills: { label: "secSkills", get: s.sectionSkills, set: s.setSectionSkills },
    perf: { label: "secPerf", get: s.sectionPerf, set: s.setSectionPerf },
    balance: { label: "secBalance", get: s.sectionBalance, set: s.setSectionBalance },
    bottom: { label: "secBottom", get: s.sectionBottom, set: s.setSectionBottom },
    border: { label: "secBorder", get: s.borderVisible, set: s.setBorderVisible }
  };
}
function barItemSettings(s) {
  return {
    hit: { get: s.barShowHit, set: s.setBarShowHit },
    tokens: { get: s.barShowTokens, set: s.setBarShowTokens },
    balance: { get: s.barShowBalance, set: s.setBarShowBalance },
    ttft: { get: s.barShowTtft, set: s.setBarShowTtft },
    speed: { get: s.barShowSpeed, set: s.setBarShowSpeed },
    lat: { get: s.barShowLat, set: s.setBarShowLat },
    tool: { get: s.barShowTool, set: s.setBarShowTool }
  };
}
async function notifySetting(message, show, signals) {
  try {
    const result = await message;
    if (result) show(result);
  } catch {
    show({ message: createT(() => signals?.langCode() ?? detectLang())("saveFailed") });
  }
}

// src/v2/commands.ts
function findOpencodeKeyV2(context, provider) {
  try {
    const provs = context.data.location.provider.list();
    const id = provider.id.toLowerCase();
    const hit = provs.find((p) => String(p.id ?? "").toLowerCase() === id) ?? provs.find(
      (p) => String(p.id ?? "").toLowerCase().startsWith(id)
    );
    if (hit) {
      const k = typeof hit.key === "string" ? hit.key : "";
      if (k) return k;
      const optionKey = typeof hit.options?.apiKey === "string" ? hit.options.apiKey : "";
      if (optionKey) return optionKey;
      if (hit.id) return resolveCredentialToken(hit.id);
    }
  } catch {
  }
  return resolveCredentialToken(provider.id);
}
function currentSessionID(context) {
  try {
    const rt = context.ui.router.current();
    if (rt?.type === "session" && rt.sessionID) return String(rt.sessionID);
  } catch {
  }
  return "";
}
function makeCommands(context, api, signals) {
  const t = () => createT(() => signals.langCode());
  const show = (msg) => notifySetting(msg, (value) => context.ui.toast.show(value), signals);
  const providerOptionTitle = (p, current) => {
    const hasManual = !!api.kv.get(`${KV_PREFIX}.balance.${p.id}.key`, "");
    const hasAuto = !hasManual && !!findOpencodeKeyV2(context, p);
    const mark = hasManual ? t()("keyUser") : hasAuto ? t()("keyOpenCode") : t()("keyNotSet");
    return p.name + mark + (current && p.id === current ? " *" : "");
  };
  const promptBalanceKey = async (provider) => {
    const current = api.kv.get(`${KV_PREFIX}.balance.${provider.id}.key`, "") ?? "";
    const val = await context.ui.dialog.prompt({
      title: provider.name,
      description: t()("balKeyPrompt", { p: provider.name }),
      placeholder: provider.keyPlaceholder ?? "sk-...",
      value: maskKey(current)
    });
    if (val === void 0) return;
    const input = val.trim();
    const key = input === "" ? "" : input.includes("*") ? current : input;
    await api.kv.set(`${KV_PREFIX}.balance.${provider.id}.key`, key);
    signals.setBalanceRefresh(signals.balanceRefresh() + 1);
    context.ui.toast.show({ message: key ? t()("keySaved") : t()("keyCleared") });
  };
  const commands = [
    // ── /cache-currency ──
    {
      id: "opencode-cache-and-tps.cache.currency",
      title: "Cache: Set Currency",
      description: "Change the currency unit for cost display",
      group: "Cache",
      palette: true,
      slash: { name: "cache-currency" },
      run: async () => {
        const opt = await context.ui.dialog.select({
          title: "Select Currency",
          options: currencyChoices()
        });
        if (!opt) return;
        await show(applyCurrency(api, signals, opt));
      }
    },
    // ── /cache-rate ──
    {
      id: "opencode-cache-and-tps.cache.rate",
      title: "Cache: Set Exchange Rate",
      description: "Set the exchange rate multiplier for the selected currency",
      group: "Cache",
      palette: true,
      slash: { name: "cache-rate" },
      run: async () => {
        const val = await context.ui.dialog.prompt({
          title: "Exchange Rate",
          description: "Enter the exchange rate from USD to your currency (e.g. 7.2 for CNY)",
          placeholder: "1.0",
          value: String(signals.exchangeRate())
        });
        if (val === void 0) return;
        const msg = applyRate(api, signals, val);
        await show(msg);
      }
    },
    // ── /cache-perf-filter ──
    {
      id: "opencode-cache-and-tps.cache.perffilter",
      title: "Cache: Toggle Perf Model Filter",
      description: "Filter performance stats (TTFT/TPS/latency) to the current session model",
      group: "Cache",
      palette: true,
      slash: { name: "cache-perf-filter" },
      run: () => show(applyPerfFilter(api, signals))
    },
    // ── /cache-style ──
    {
      id: "opencode-cache-and-tps.cache.style",
      title: "Cache: Set Display Style",
      description: "Set the display style for all info segments (default / dsh / minimal)",
      group: "Cache",
      palette: true,
      slash: { name: "cache-style" },
      run: async () => {
        const cur = signals.style();
        const opt = await context.ui.dialog.select({
          title: t()("styleTitle"),
          options: styleChoices(signals, cur)
        });
        if (!opt) return;
        await show(applyStyle(api, signals, opt));
      }
    },
    // ── /cache-bar ──
    {
      id: "opencode-cache-and-tps.cache.bar",
      title: "Cache: Toggle Status Bar Items",
      description: "Show or hide info segments (hit / tokens / balance / ttft / speed / latency / tool; live while streaming, exact when idle)",
      group: "Cache",
      palette: true,
      slash: { name: "cache-bar" },
      run: async () => {
        const opt = await context.ui.dialog.select({
          title: t()("barItemsTitle"),
          options: barItemChoices(signals)
        });
        if (!opt) return;
        await show(applyBarItem(api, signals, opt));
      }
    },
    // ── /cache-tps ──
    {
      id: "opencode-cache-and-tps.cache.tps",
      title: "Cache: Set Speed Calculation",
      description: "Exact TPS calc: output speed (decode only) or perceived speed (host footer, incl. first-token wait; v2 only), affecting bottom bar and sidebar",
      group: "Cache",
      palette: true,
      slash: { name: "cache-tps" },
      run: async () => {
        const opt = await context.ui.dialog.select({
          title: t()("tpsModeTitle"),
          options: tpsModeChoices(signals, signals.tpsMode())
        });
        if (!opt) return;
        await show(applyTpsMode(api, signals, opt));
      }
    },
    // ── /cache-section ──
    {
      id: "opencode-cache-and-tps.cache.section",
      title: "Cache: Toggle Section",
      description: "Show or hide a sidebar section",
      group: "Cache",
      palette: true,
      slash: { name: "cache-section" },
      run: async () => {
        const opt = await context.ui.dialog.select({
          title: t()("secToggle"),
          options: sectionChoices(signals)
        });
        if (!opt) return;
        await show(applySection(api, signals, opt));
      }
    },
    // ── /cache-config ──
    {
      id: "opencode-cache-and-tps.cache.config",
      title: "Cache: Show Config",
      description: "Display the current plugin configuration",
      group: "Cache",
      palette: true,
      slash: { name: "cache-config" },
      run: () => show(configToast(signals))
    },
    // ── /cache-lang ──
    {
      id: "opencode-cache-and-tps.cache.lang",
      title: "Cache: Switch Language",
      description: "Switch display language (Chinese / English / \u65E5\u672C\u8A9E / \uD55C\uAD6D\uC5B4)",
      group: "Cache",
      palette: true,
      slash: { name: "cache-lang" },
      run: async () => {
        const cur = signals.langCode();
        const opt = await context.ui.dialog.select({
          title: t()("langTitle"),
          options: langChoices(cur)
        });
        if (!opt) return;
        await show(applyLang(api, signals, opt));
      }
    },
    // ── /cache-balance ──
    {
      id: "opencode-cache-and-tps.cache.balance",
      title: "Cache: Switch Balance Provider",
      description: "\u5207\u6362\u4F59\u989D\u63D0\u4F9B\u5546 / \u81EA\u52A8\u5207\u6362\u5F53\u524D\u4F1A\u8BDD\u63D0\u4F9B\u5546 | Switch balance provider / auto-switch session provider",
      group: "Cache",
      palette: true,
      slash: { name: "cache-balance" },
      run: async () => {
        const current = signals.balanceProviderId();
        const auto = signals.autoBalance();
        const autoLabel = `${t()("autoSwitchOpt")} [${auto ? "ON" : "OFF"}]`;
        const opt = await context.ui.dialog.select({
          title: t()("balProvTitle"),
          options: [
            { title: autoLabel, value: "__auto__" },
            ...balanceProviders.map((p) => ({
              title: providerOptionTitle(p, current),
              value: p.id
            }))
          ]
        });
        if (!opt) return;
        if (opt === "__auto__") {
          const next = !auto;
          await api.kv.set(`${KV_PREFIX}.balance.auto`, next);
          signals.setAutoBalance(next);
          context.ui.toast.show({ message: next ? t()("autoSwitchOn") : t()("autoSwitchOff") });
        } else {
          const provider = getBalanceProvider(opt);
          await api.kv.set(`${KV_PREFIX}.balance.provider`, provider.id);
          await api.kv.set(`${KV_PREFIX}.balance.auto`, false);
          signals.setBalanceProviderId(provider.id);
          signals.setAutoBalance(false);
          signals.setBalanceUnsupported(false);
          signals.setBalanceRefresh(signals.balanceRefresh() + 1);
          const hasKey = !!api.kv.get(`${KV_PREFIX}.balance.${provider.id}.key`, "");
          if (!hasKey) await promptBalanceKey(provider);
          else context.ui.toast.show({ message: t()("providerManual", { p: provider.name }) });
        }
      }
    },
    // ── /cache-balance-key ──
    {
      id: "opencode-cache-and-tps.cache.balance.key",
      title: "Cache: Set Balance API Key",
      description: "Select a provider and set its API key for balance display",
      group: "Cache",
      palette: true,
      slash: { name: "cache-balance-key" },
      run: async () => {
        const opt = await context.ui.dialog.select({
          title: t()("balSelectTitle"),
          options: balanceProviders.map((p) => ({ title: providerOptionTitle(p), value: p.id }))
        });
        if (!opt) return;
        const provider = getBalanceProvider(opt);
        await api.kv.set(`${KV_PREFIX}.balance.provider`, provider.id);
        await api.kv.set(`${KV_PREFIX}.balance.auto`, false);
        signals.setBalanceProviderId(provider.id);
        signals.setBalanceUnsupported(false);
        signals.setAutoBalance(false);
        signals.setBalanceRefresh(signals.balanceRefresh() + 1);
        await promptBalanceKey(provider);
      }
    },
    // ── /cache-debug-skills ──
    {
      id: "opencode-cache-and-tps.cache.debug-skills",
      title: "Cache: Debug Skills Detection",
      description: "Dump all tool parts found in the current session for skill detection debugging",
      group: "Cache",
      palette: true,
      slash: { name: "cache-debug-skills" },
      run: () => {
        const sid = currentSessionID(context);
        if (!sid) {
          context.ui.toast.show({ message: t()("runInSession"), variant: "warning" });
          return;
        }
        const msgs = api.state.session.messages(sid);
        const byTool = {};
        const skillParts = [];
        for (const msg of msgs) {
          if (msg.role !== "assistant" && msg.role !== "skill") continue;
          for (const p of api.state.part(msg.id)) {
            if (p.type !== "tool") continue;
            const tool = String(p.tool ?? "?");
            byTool[tool] = (byTool[tool] ?? 0) + 1;
            if (tool === "skill") {
              skillParts.push(
                `state.metadata=${JSON.stringify(p.state?.metadata)} | state.title="${p.state?.title}" | output[:80]="${String(p.state?.output ?? "").slice(0, 80)}"`
              );
            }
          }
        }
        const summary = Object.entries(byTool).map(([k, v]) => `${k}: ${v}`).join(" | ");
        const extra = skillParts.length > 0 ? "\n\nSkill parts:\n" + skillParts.join("\n") : "\n\n\u26A0 No skill tool parts found \u2014 AI may be reading SKILL.md instead.";
        context.ui.toast.show({
          title: `Tool Summary (${Object.keys(byTool).length} types)`,
          message: summary + extra
        });
      }
    },
    // ── /cache-session ──
    {
      id: "opencode-cache-and-tps.cache.session",
      title: "Cache: Sub-Agent Stats",
      description: "View token cache statistics for a sub-agent by session ID",
      group: "Cache",
      palette: true,
      slash: { name: "cache-session" },
      run: async () => {
        const parentSid = currentSessionID(context);
        const unique = childSessionChoices(api, parentSid);
        if (unique.length > 0) {
          const currentSid = signals.overrideSessionId() ?? api.kv.get(`${KV_PREFIX}.session`, "");
          const options = unique.map((c, i) => ({
            title: `${i + 1}. ${c.title}`,
            value: c.value,
            description: c.description
          }));
          const backValue = "__main__";
          const backTitle = `\u2500 ${t()("backToMainTitle")}`;
          options.unshift({ title: backTitle, value: backValue, description: "" });
          options.push({ title: backTitle, value: backValue, description: "" });
          const currentIdx = currentSid ? options.findIndex((o) => o.value === currentSid) : -1;
          const opt = await context.ui.dialog.select({
            title: t()("subSelectTitle"),
            options,
            current: currentIdx >= 0 ? options[currentIdx].value : void 0
          });
          if (!opt) return;
          if (opt === backValue) {
            signals.setOverrideSessionId(void 0);
            await api.kv.set(`${KV_PREFIX}.session`, "");
            context.ui.toast.show({ message: t()("backToMain") });
          } else {
            signals.setOverrideSessionId(opt);
            await api.kv.set(`${KV_PREFIX}.session`, opt);
            context.ui.toast.show({
              message: t()("subAgentSwitched", { s: opt.slice(0, 24) + "\u2026" })
            });
          }
        } else {
          const val = await context.ui.dialog.prompt({
            title: signals.overrideSessionId() ? t()("subSwitchTitle") : t()("subViewTitle"),
            description: t()("subNoFound"),
            placeholder: "ses_...",
            value: signals.overrideSessionId() ?? api.kv.get(`${KV_PREFIX}.session`, "") ?? ""
          });
          if (val === void 0) return;
          const sid = val.trim();
          if (sid) {
            signals.setOverrideSessionId(sid);
            await api.kv.set(`${KV_PREFIX}.session`, sid);
            context.ui.toast.show({
              message: t()("subAgentSwitched", { s: sid.slice(0, 24) + "\u2026" })
            });
          }
        }
      }
    },
    // ── /cache-session-back ──
    {
      id: "opencode-cache-and-tps.cache.session.back",
      title: "Cache: Back to Main",
      description: "Return to main session stats",
      group: "Cache",
      palette: true,
      slash: { name: "cache-session-back" },
      run: async () => {
        signals.setOverrideSessionId(void 0);
        await api.kv.set(`${KV_PREFIX}.session`, "");
        context.ui.toast.show({ message: t()("backToMain") });
      }
    }
  ];
  return commands.map((command) => ({
    ...command,
    run: async (input, event) => {
      try {
        await command.run(input, event);
      } catch {
        context.ui.toast.show({ message: t()("commandFailed") });
      }
    }
  }));
}

// src/balance.ts
function syncAutoBalance(api, signals, sessionId) {
  if (!signals.autoBalance()) return;
  if (!sessionId) return;
  let pid = "";
  try {
    const msgs = api.state.session.messages(sessionId);
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role === "assistant" && m.providerID) {
        pid = m.providerID;
        break;
      }
    }
    if (!pid) pid = api.state.session.get(sessionId)?.model?.providerID ?? "";
  } catch {
  }
  if (!pid) return;
  const hit = matchBalanceProvider(pid);
  if (hit) {
    signals.setBalanceUnsupported(false);
    if (hit.id !== signals.balanceProviderId()) {
      signals.setBalanceProviderId(hit.id);
      signals.setBalanceRefresh(signals.balanceRefresh() + 1);
    }
  } else {
    signals.setBalanceUnsupported(true);
  }
}

// src/panel/signals.ts
import { createSignal as createSignal4 } from "solid-js";
var override = typeof process !== "undefined" ? process.env.CACHE_TUI_LANG : void 0;
var INIT_LANG = LANG_META.some((m) => m.code === override) ? override : detectLang();
function createPanelSignals() {
  const [currencySymbol, setCurrencySymbol] = createSignal4("$");
  const [exchangeRate, setExchangeRate] = createSignal4(1);
  const [langCode, setLangCode] = createSignal4(INIT_LANG);
  const [sectionDetail, setSectionDetail] = createSignal4(true);
  const [sectionModel, setSectionModel] = createSignal4(true);
  const [sectionDist, setSectionDist] = createSignal4(true);
  const [sectionSkills, setSectionSkills] = createSignal4(true);
  const [sectionPerf, setSectionPerf] = createSignal4(true);
  const [perfModelFilter, setPerfModelFilter] = createSignal4(true);
  const [style, setStyle] = createSignal4("default");
  const [sectionBalance, setSectionBalance] = createSignal4(true);
  const [sectionBottom, setSectionBottom] = createSignal4(true);
  const [sectionSidebar, setSectionSidebar] = createSignal4(true);
  const [barShowHit, setBarShowHit] = createSignal4(true);
  const [barShowTokens, setBarShowTokens] = createSignal4(false);
  const [barShowTtft, setBarShowTtft] = createSignal4(false);
  const [barShowSpeed, setBarShowSpeed] = createSignal4(true);
  const [barShowLat, setBarShowLat] = createSignal4(false);
  const [barShowTool, setBarShowTool] = createSignal4(true);
  const [barShowBalance, setBarShowBalance] = createSignal4(false);
  const [tpsMode, setTpsMode] = createSignal4("output");
  const [balanceRefresh, setBalanceRefresh] = createSignal4(0);
  const [balanceProviderId, setBalanceProviderId] = createSignal4("deepseek");
  const [autoBalance, setAutoBalance] = createSignal4(true);
  const [balanceUnsupported, setBalanceUnsupported] = createSignal4(false);
  const [balanceState, setBalanceState] = createSignal4({
    status: "idle",
    data: null,
    lastFetch: 0
  });
  const [balanceCurrency, setBalanceCurrency] = createSignal4("");
  const [borderVisible, setBorderVisible] = createSignal4(true);
  const [overrideSessionId, setOverrideSessionId] = createSignal4(void 0);
  const [sidebarVisible, setSidebarVisible] = createSignal4(false);
  return {
    currencySymbol,
    setCurrencySymbol,
    exchangeRate,
    setExchangeRate,
    langCode,
    setLangCode,
    sectionDetail,
    setSectionDetail,
    sectionModel,
    setSectionModel,
    sectionDist,
    setSectionDist,
    sectionSkills,
    setSectionSkills,
    sectionPerf,
    setSectionPerf,
    perfModelFilter,
    setPerfModelFilter,
    style,
    setStyle,
    sectionBalance,
    setSectionBalance,
    sectionBottom,
    setSectionBottom,
    sectionSidebar,
    setSectionSidebar,
    barShowHit,
    setBarShowHit,
    barShowTokens,
    setBarShowTokens,
    barShowTtft,
    setBarShowTtft,
    barShowSpeed,
    setBarShowSpeed,
    barShowLat,
    setBarShowLat,
    barShowTool,
    setBarShowTool,
    barShowBalance,
    setBarShowBalance,
    tpsMode,
    setTpsMode,
    balanceRefresh,
    setBalanceRefresh,
    balanceProviderId,
    setBalanceProviderId,
    autoBalance,
    setAutoBalance,
    balanceUnsupported,
    setBalanceUnsupported,
    balanceState,
    setBalanceState,
    balanceCurrency,
    setBalanceCurrency,
    borderVisible,
    setBorderVisible,
    overrideSessionId,
    setOverrideSessionId,
    sidebarVisible,
    setSidebarVisible
  };
}

// src/balance-controller.ts
var BALANCE_POLL_MS = 5 * 60 * 1e3;
function createBalanceController(api, signals, resolveKey) {
  let sequence = 0;
  let disposed = false;
  let controller;
  let timer;
  const cancel = () => {
    sequence++;
    controller?.abort();
    controller = void 0;
    clearTimeout(timer);
    timer = void 0;
  };
  const poll = async (force = false) => {
    cancel();
    const current = sequence;
    if (disposed) return;
    const provider = getBalanceProvider(signals.balanceProviderId());
    const set = signals.setBalanceState;
    const valid = () => !disposed && current === sequence;
    if (!api.kv.ready || signals.balanceUnsupported()) {
      set({ status: "idle", data: null, lastFetch: 0 });
      return;
    }
    let key = "";
    let timedOut = false;
    try {
      key = api.kv.get(`${KV_PREFIX}.balance.${provider.id}.key`, "") || (provider.id === "deepseek" ? api.kv.get(`${KV_PREFIX}.ds_key`, "") : "") || await resolveKey(provider);
      if (!valid()) return;
      if (!key) {
        set({ status: "idle", data: null, lastFetch: 0 });
        return;
      }
      const previous = signals.balanceState();
      const same = previous.providerID === provider.id && previous.key === key;
      if (!force && same && previous.status === "ok" && Date.now() - previous.lastFetch < BALANCE_POLL_MS)
        return;
      set({
        status: "loading",
        data: same ? previous.data : null,
        lastFetch: 0,
        providerID: provider.id,
        key
      });
      const request = new AbortController();
      controller = request;
      timer = setTimeout(() => {
        timedOut = true;
        request.abort();
      }, 1e4);
      const data = await provider.fetchBalance(key, request.signal);
      if (valid()) set({ status: "ok", data, lastFetch: Date.now(), providerID: provider.id, key });
    } catch (error) {
      if (valid())
        set({
          status: "error",
          data: null,
          lastFetch: 0,
          providerID: provider.id,
          key,
          error: timedOut ? "TIMEOUT" : error instanceof Error ? error.message : ""
        });
    } finally {
      if (valid()) {
        clearTimeout(timer);
        timer = void 0;
        controller = void 0;
      }
    }
  };
  return {
    poll,
    dispose: () => {
      disposed = true;
      cancel();
    }
  };
}

// src/v2/index.tsx
function RuntimeRoot(props) {
  const currentSid = () => props.signals.overrideSessionId() ?? currentSessionID(props.context);
  const restorePrefs = () => {
    try {
      restorePanelPrefs(props.api, props.signals);
    } catch {
    }
  };
  onMount3(restorePrefs);
  const balance = createBalanceController(props.api, props.signals, async (provider) => {
    await credentialsDbReady();
    return findOpencodeKeyV2(props.context, provider);
  });
  createEffect3(() => {
    props.signals.balanceRefresh();
    props.signals.balanceProviderId();
    props.signals.balanceUnsupported();
    untrack2(() => {
      void balance.poll(true);
    });
  });
  const balanceTimer = setInterval(() => {
    void balance.poll();
  }, BALANCE_POLL_MS);
  onCleanup3(() => {
    clearInterval(balanceTimer);
    balance.dispose();
  });
  createEffect3(() => {
    syncAutoBalance(props.api, props.signals, currentSid());
  });
  let lastMainSid = currentSessionID(props.context);
  createEffect3(() => {
    const main = currentSessionID(props.context);
    if (main !== lastMainSid) {
      lastMainSid = main;
      if (props.signals.overrideSessionId()) {
        props.signals.setOverrideSessionId(void 0);
        persistPreference(props.api, `${KV_PREFIX}.session`, "");
      }
    }
  });
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: makeCommands(props.context, props.api, props.signals)
  }));
  return null;
}
var index_default = {
  id: "opencode-cache-and-tps",
  setup(context) {
    const api = createPanelApi(context);
    const signals = createPanelSignals();
    const removeRuntime = context.ui.slot({
      append: "app",
      render: () => _$createComponent3(RuntimeRoot, {
        context,
        api,
        signals
      })
    });
    const removePanel = context.ui.slot({
      prepend: "sidebar.content",
      render: (props) => _$createComponent3(Show3, {
        get when() {
          return signals.sectionSidebar();
        },
        get children() {
          return _$createComponent3(TokenCachePanel, {
            get theme() {
              return mapTheme(context.theme);
            },
            api,
            get sessionId() {
              return String(props?.sessionID ?? "");
            },
            signals
          });
        }
      })
    });
    const removeStatus = context.ui.slot({
      append: "prompt.footer.status",
      render: (props) => _$createComponent3(StatusView, {
        context,
        api,
        signals,
        get sessionID() {
          return String(props?.sessionID ?? "");
        }
      })
    });
    return async () => {
      removeStatus();
      removePanel();
      removeRuntime();
      api.dispose();
      await closeCredentialDatabase();
    };
  }
};
export {
  index_default as default
};
