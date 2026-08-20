import ky from "ky";

const api = ky.create({
  prefix: "http://localhost:8000",
  timeout: 30_000,
});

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
  mode = 0
): Promise<ReviewResponse> {
  return api
    .post("api/review", { json: { card_id: cardId, rating, mode } })
    .json<ReviewResponse>();
}

// ===== 设置 =====

export interface Settings {
  theme: string;
  sentence_mode: boolean;
  push_spell: boolean;
  show_phonetic: boolean;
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

export const statsApi = {
  get: () => api.get("api/stats").json<StudyStats>(),
  recent: () =>
    api.get("api/stats/recent").json<{ items: RecentLearned[] }>(),
};

export async function getCurrentWordbook(): Promise<{ id: number; name: string }> {
  const books = await wordbooksApi.list();
  const current = books.find((b) => b.is_current);
  if (!current) throw new Error("No current wordbook");
  return { id: current.id, name: current.name };
}

export default api;