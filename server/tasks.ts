import { Router } from "express";
import { z } from "zod";
import type { TaskStore } from "./task-store.ts";

/*
 * 任务 API 的输入校验。规则要和 server/tools.ts 保持一致，
 * 保证「通过聊天建任务」和「直接调接口建任务」走的是同一套约束。
 */
const prioritySchema = z.number().int().min(0).max(2);

const createTaskSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  priority: prioritySchema.optional(),
  parentId: z.string().min(1).nullable().optional(),
  dueAt: z.string().min(1).nullable().optional(),
});

const updateTaskSchema = createTaskSchema
  .partial()
  .extend({ done: z.boolean().optional() })
  .refine((changes) => Object.keys(changes).length > 0);

const taskNotFound = { error: "找不到这条任务。" };

export function taskRouter(tasks: TaskStore) {
  const router = Router();

  router.get("/", (_req, res) => {
    res.json(tasks.list());
  });

  router.post("/", (req, res) => {
    const input = createTaskSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({
        error: "请提供 1 至 200 个字符的任务标题，priority 为 0 到 2 的整数。",
      });
    }
    const { title, priority, parentId, dueAt } = input.data;
    res.status(201).json(tasks.create(title, { priority, parentId, dueAt }));
  });

  router.patch("/:id", (req, res) => {
    const input = updateTaskSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({
        error: "请提供有效的 title、done、priority、parentId 或 dueAt 字段。",
      });
    }

    const updated = tasks.update(req.params.id, input.data);
    if (!updated) return res.status(404).json(taskNotFound);
    res.json(updated);
  });

  router.delete("/:id", (req, res) => {
    if (!tasks.remove(req.params.id)) return res.status(404).json(taskNotFound);
    res.sendStatus(204);
  });

  return router;
}
