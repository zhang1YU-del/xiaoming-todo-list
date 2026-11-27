import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

/*
 * 二期新增三个可选字段，数据结构说明：
 * - priority：优先级，0=低、1=中（默认）、2=高。缺省视为 1。
 * - parentId：父任务 id，用于父子层级；根任务没有父任务，为 null 或缺失。
 * - dueAt：到期时间，ISO 8601 字符串（如 2026-11-28T15:00:00）；没有则为 null 或缺失。
 *
 * 三者都做成「可选」，是因为一期已经落盘的旧数据没有这些字段，
 * 用 looseObject + optional 才能同时兼容「新任务」和「老数据」。
 *
 * 读取时的校验只做「类型」校验，不做「取值范围」校验（比如 priority 是否 0-2）。
 * 取值范围在写入边界（HTTP 接口 / 工具层）统一校验，
 * 这样即便有人手改了 JSON，读出来也不会直接崩。
 */
const storedTask = z.looseObject({
  id: z.string(),
  title: z.string(),
  done: z.boolean(),
  priority: z.number().optional(),
  parentId: z.string().nullable().optional(),
  dueAt: z.string().nullable().optional(),
});
const taskList = z.array(storedTask);

/** 一条任务。三个二期字段都可选，缺失时由消费方按默认值处理。 */
export type Task = z.infer<typeof storedTask>;

/** update 允许修改的字段：title、done 加上二期的 priority、parentId、dueAt。 */
type TaskChanges = Partial<Pick<Task, "title" | "done" | "priority" | "parentId" | "dueAt">>;

/** 创建任务时除标题外可选的附加字段。 */
export interface NewTaskFields {
  priority?: number;
  parentId?: string | null;
  dueAt?: string | null;
}

export interface TaskStore {
  list(): Task[];
  create(title: string, fields?: NewTaskFields): Task;
  update(id: string, changes: TaskChanges): Task | undefined;
  remove(id: string): boolean;
}

export function createJsonTaskStore(filename: string): TaskStore {
  function list(): Task[] {
    if (!existsSync(filename)) return [];
    return taskList.parse(JSON.parse(readFileSync(filename, "utf8")));
  }

  // 同一服务进程内同步完成读写；替换文件前，原清单始终完整可读。
  function save(tasks: Task[]) {
    mkdirSync(dirname(filename), { recursive: true });
    const temporary = filename + ".tmp";
    writeFileSync(temporary, JSON.stringify(tasks, null, 2) + "\n");
    renameSync(temporary, filename);
  }

  return {
    list,

    create(title, fields = {}) {
      const task: Task = { id: randomUUID(), title, done: false };
      // 只在明确提供时才写入，避免 JSON 里出现一堆无意义的 null / 默认值。
      // parentId 和 dueAt 用宽松 != null 判断，把 null 和 undefined 都当作「没提供」。
      if (fields.priority !== undefined) task.priority = fields.priority;
      if (fields.parentId != null) task.parentId = fields.parentId;
      if (fields.dueAt != null) task.dueAt = fields.dueAt;
      save([...list(), task]);
      return task;
    },

    update(id, changes) {
      const tasks = list();
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;

      // Object.assign 直接覆盖；调用方负责保证 changes 里只有「确实要改」的字段。
      // 允许把 parentId / dueAt 设为 null，表示「解除父任务 / 清除到期时间」。
      Object.assign(task, changes);
      save(tasks);
      return task;
    },

    remove(id) {
      const tasks = list();
      const remaining = tasks.filter((task) => task.id !== id);
      if (remaining.length === tasks.length) return false;

      save(remaining);
      return true;
    },
  };
}
