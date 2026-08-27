import ky, { HTTPError } from "ky";

const api = ky.create({
  prefix: process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000",
  timeout: 30_000,
  credentials: "include",
});

/** 从 ky HTTPError 提取后端 detail 消息，取不到给通用文案。
 *  支持 FastAPI 的三种错误体：字符串 detail、校验错误数组 detail、非 JSON 响应。
 *  非 HTTPError（网络/CORS 失败）给出网络提示，避免无意义的"请求失败"。 */
export async function apiErrorMessage(e: unknown, fallback = "请求失败，请稍后重试"): Promise<string> {
  if (e instanceof HTTPError) {
    // ky 在构造 HTTPError 时已消费并预解析响应体到 e.data；
    // e.response.json() 此时会失败，必须读 e.data（见 ky 文档）。
    const data = e.data as { detail?: unknown } | string | undefined;
    const detail = typeof data === "object" && data !== null ? data.detail : undefined;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      // FastAPI 422 校验错误：[{loc:[...], msg, type}, ...]
      const msgs = detail
        .map((d: { msg?: string; loc?: (string | number)[] }) => {
          const field = d?.loc?.filter((x) => x !== "body").join(".") ?? "";
          return field ? `${field}: ${d?.msg ?? ""}` : (d?.msg ?? "");
        })
        .filter(Boolean);
      if (msgs.length) return msgs.join("；");
    }
    // 非 JSON 响应：data 可能是纯文本
    if (typeof data === "string" && data) return data;
    const res = e.response;
    if (res?.statusText) return `${res.status} ${res.statusText}`;
    return fallback;
  }
  if (e instanceof Error && /fetch|network|failed to/i.test(e.message)) {
    return "网络错误：无法连接后端服务，请确认 API 已启动";
  }
  return fallback;
}

// ===== 账号 =====

export interface AuthMe {
  is_guest: boolean;
  email: string | null;
  nickname: string | null;
}

export const authApi = {
  me: () => api.get("api/auth/me").json<AuthMe>(),
  register: (email: string, password: string) =>
    api.post("api/auth/register", { json: { email, password } }).json<{ message: string }>(),
  verify: (token: string) =>
    api.post("api/auth/verify", { json: { token } }).json<{ message: string }>(),
  login: (email: string, password: string) =>
    api.post("api/auth/login", { json: { email, password } }).json<{ message: string }>(),
  logout: () => api.post("api/auth/logout").json<{ message: string }>(),
  changePassword: (old_password: string, new_password: string) =>
    api.post("api/auth/password", { json: { old_password, new_password } }).json<{ message: string }>(),
  forgot: (email: string) =>
    api.post("api/auth/forgot", { json: { email } }).json<{ message: string }>(),
  reset: (token: string, new_password: string) =>
    api.post("api/auth/reset", { json: { token, new_password } }).json<{ message: string }>(),
};

// 类型定义
export interface Wordbook {
  id: number;
  user_id: number;
  name: string;
  is_builtin: boolean;
  is_current: boolean;
  created_at: string;
  word_count: number;
  filled_count: number;
  pending_count: number;
}

export interface Sense {
  pos: string;
  meanings: string[];
}

export interface Word {
  id: number;
  wordbook_id: number;
  position: number;
  headword: string;
  phonetic: string | null;
  definition_cn: string | null;
  definition_en: string | null;
  senses: Sense[] | null;
  example_en: string | null;
  example_cn: string | null;
  variants: Record<string, string> | null;
  filled: boolean;
}

export interface ImportProgress {
  task_id: string;
  status: "running" | "done" | "failed";
  total: number;
  done: number;
  filled: number;
  pending: number;
  error: string | null;
}

export interface PaginatedWords {
  items: Word[];
  total: number;
  page: number;
  page_size: number;
}

// API 函数
export const wordbooksApi = {
  list: () => api.get("api/wordbooks").json<Wordbook[]>(),
  create: (name: string) => api.post("api/wordbooks", { json: { name } }).json<Wordbook>(),
  update: (id: number, data: { name?: string; is_current?: boolean }) =>
    api.patch(`api/wordbooks/${id}`, { json: data }).json<Wordbook>(),
  delete: (id: number) => api.delete(`api/wordbooks/${id}`),
  words: (id: number, page = 1, page_size = 20) =>
    api.get(`api/wordbooks/${id}/words`, { searchParams: { page, page_size } }).json<PaginatedWords>(),
};

export const importApi = {
  upload: (file: File, wordbook_id: number) => {
    const form = new FormData();
    form.append("file", file);
    form.append("wordbook_id", String(wordbook_id));
    return api.post("api/import", { body: form }).json<{ task_id: string }>();
  },
  progress: (task_id: string) =>
    api.get(`api/import/${task_id}`).json<ImportProgress>(),
};

// ===== 学习/复习 (Study) =====

export interface FSRSInfo {
  difficulty: number;
  stability: number;
  reps: number;
  lapses: number;
  retrievability: number;
  state: number;
}

export interface FeedCard {
  card_id: number;
  word_id: number;
  headword: string;
  phonetic: string | null;
  definition_cn: string | null;
  senses: Sense[] | null;
  example_en: string | null;
  example_cn: string | null;
  variants: Record<string, string> | null;
  is_new: boolean;
  early_review: boolean;
  spell: boolean;
  fsrs: FSRSInfo;
}

export interface QueueInfo {
  due_remaining: number;
  new_remaining: number;
}

export interface FeedResponse {
  cards: FeedCard[];
  queue_info: QueueInfo;
}

export interface ReviewResponse {
  card_id: number;
  next_due: string;
  state: number;
}

export async function fetchFeed(
  bookId: number,
  excludeIds: number[],
  size = 10
): Promise<FeedResponse> {
  const params = new URLSearchParams({
    book_id: String(bookId),
    size: String(size),
  });
  if (excludeIds.length) params.set("exclude_ids", excludeIds.join(","));
  return api.get("api/feed", { searchParams: params }).json<FeedResponse>();
}

export async function postReview(
  cardId: number,
  rating: number,
  mode = 0,
  durationMs?: number
): Promise<ReviewResponse> {
  return api
    .post("api/review", {
      json: { card_id: cardId, rating, mode, duration_ms: durationMs },
    })
    .json<ReviewResponse>();
}

// ===== 设置 =====

export interface Settings {
  theme: string;
  sentence_mode: boolean;
  push_spell: boolean;
  show_phonetic: boolean;
  desired_retention: number;
  llm_available: boolean;
}

export const settingsApi = {
  get: () => api.get("api/settings").json<Settings>(),
  update: (data: Partial<Omit<Settings, "llm_available">>) =>
    api.put("api/settings", { json: data }).json<Settings>(),
};

// ===== 造句 =====

export interface SentenceEvaluation {
  sentence_id: number;
  grade: number | null;
  comment: string | null;
  translation: string | null;
}

export interface SentenceItem {
  id: number;
  word_id: number;
  headword: string;
  phonetic: string | null;
  sentence: string;
  grade: number | null;
  comment: string | null;
  translation: string | null;
  model: string | null;
  created_at: string;
}

export interface SentenceListResponse {
  items: SentenceItem[];
  total: number;
  has_more: boolean;
}

export type SentenceListParams = {
  wordbook_id?: number;
  /** 2=完美 1=合格 0=有误 "null"=未评级；不传则不过滤 */
  grade?: number | "null";
  search?: string;
  offset?: number;
  limit?: number;
};

export const sentencesApi = {
  evaluate: (wordId: number, sentence: string) =>
    api
      .post("api/sentences/evaluate", { json: { word_id: wordId, sentence } })
      .json<SentenceEvaluation>(),
  list: (params: SentenceListParams = {}) =>
    api.get("api/sentences", { searchParams: params }).json<SentenceListResponse>(),
  remove: (id: number) => api.delete(`api/sentences/${id}`),
};

// ===== 数据洞察 =====

export interface Insights {
  heatmap: { date: string; count: number }[];
  trend: { date: string; reviews: number; new_words: number }[];
  duration: { d30_avg_ms: number | null; d30_median_ms: number | null; samples: number };
  hard_words: { headword: string; lapses: number; reps: number }[];
}

export const insightsApi = {
  get: () => api.get("api/stats/insights").json<Insights>(),
};

// ===== 快速浏览 (F-BROWSE) =====

export interface BrowseItem {
  id: number;
  wordbook_id: number;
  position: number;
  headword: string;
  phonetic: string | null;
  definition_cn: string | null;
  senses: Sense[] | null;
  example_en: string | null;
  example_cn: string | null;
  variants: Record<string, string> | null;
}

export interface BrowseResponse {
  items: BrowseItem[];
  next_cursor: number | null;
  has_more: boolean;
  total: number;
}

export const browseApi = {
  fetch: (bookId: number, cursor = 0, limit = 10) =>
    api
      .get("api/browse", { searchParams: { book_id: bookId, cursor, limit } })
      .json<BrowseResponse>(),
};

// ===== 拼写测试 (F-SPELL) =====

export interface SpellSessionItem {
  word_id: number;
  card_id: number | null;
  headword: string;
  phonetic: string | null;
  definition_cn: string | null;
  senses: Sense[] | null;
  example_en: string | null;
  example_cn: string | null;
  variants: Record<string, string> | null;
}

export interface SpellSessionResponse {
  items: SpellSessionItem[];
  total: number;
}

export interface SpellCheckResponse {
  correct: boolean;
  expected: string;
  accepted: string[];
}

export const spellApi = {
  session: (bookId: number, limit = 10) =>
    api
      .get("api/spell/session", { searchParams: { book_id: bookId, limit } })
      .json<SpellSessionResponse>(),
  check: (wordId: number, answer: string, writeback = false) =>
    api
      .post("api/spell/check", { json: { word_id: wordId, answer, writeback } })
      .json<SpellCheckResponse>(),
};

// ===== FSRS 优化 =====

export interface FsrsTierStatus {
  active: boolean;
  review_count: number;
  min_required: number;
  next_train_at_reviews: number;
  status: string;
  trained_at: string | null;
}

export interface FsrsStatus {
  personalized: boolean;
  tier: "personal" | "global" | "default";
  personal: FsrsTierStatus;
  global: FsrsTierStatus;
  recommended_retention: number | null;
  desired_retention: number;
}

export interface OptimizeResult {
  personal: { triggered: boolean; status: string; detail: string };
  global: { triggered: boolean; status: string; detail: string };
}

export const fsrsApi = {
  status: () => api.get("api/fsrs/status").json<FsrsStatus>(),
  optimize: () => api.post("api/fsrs/optimize").json<OptimizeResult>(),
};

// ===== 统计 =====

export interface StudyStats {
  total_reviews: number;
  successful_reviews: number;
  today_reviews: number;
  sentence_count: number;
  perfect_sentences: number;
}

export interface RecentLearned {
  headword: string;
  rating: number;
  created_at: string;
  has_sentence: boolean;
}

export interface TodayStats {
  book_id: number | null;
  book_name: string | null;
  today_new: number;
  today_reviews: number;
  due_now: number;
  streak_days: number;
  total_words: number;
  learned_words: number;
}

export const statsApi = {
  get: () => api.get("api/stats").json<StudyStats>(),
  recent: () =>
    api.get("api/stats/recent").json<{ items: RecentLearned[] }>(),
  today: () => api.get("api/stats/today").json<TodayStats>(),
};

export async function getCurrentWordbook(): Promise<{ id: number; name: string }> {
  const books = await wordbooksApi.list();
  const current = books.find((b) => b.is_current);
  if (!current) throw new Error("No current wordbook");
  return { id: current.id, name: current.name };
}

export default api;