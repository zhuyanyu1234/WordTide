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

export interface Word {
  id: number;
  wordbook_id: number;
  position: number;
  headword: string;
  phonetic: string | null;
  definition_cn: string | null;
  definition_en: string | null;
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

export default api;