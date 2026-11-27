/**
 * 小明的「工具箱」：把 TaskStore 的能力包装成模型可以调用的工具。
 *
 * 一个工具包含两部分：
 * 1. 定义（toolDefinitions）：告诉模型「有这个工具、叫什么、什么时候用、参数长什么样」。
 * 2. 执行器（executeTool）：模型决定调用后，真正去操作任务仓库的代码。
 *
 * 二期在 create_task / update_task 上新增了 priority、parentId、dueAt 三个参数，
 * 让模型能把「优先级 / 父子层级 / 到期时间」连同任务一起落盘。
 */

import type OpenAI from "openai";
import { z } from "zod";
import type { Task, TaskStore } from "./task-store.ts";

/*
 * ---------------------------------------------------------------------------
 * 参数校验
 *
 * 模型生成的参数不可信，必须像 HTTP 接口一样校验。
 * 标题规则、priority 范围都和 server/tasks.ts 完全一致，
 * 避免「聊天里能建出越界优先级，接口却建不出来」这种不一致。
 * ---------------------------------------------------------------------------
 */
const titleSchema = z.string().trim().min(1).max(200);
const prioritySchema = z.number().int().min(0).max(2);

/** create_task 的参数：标题必填，三个二期字段可选。 */
const createTaskArgs = z.strictObject({
  title: titleSchema,
  priority: prioritySchema.optional(),
  parentId: z.string().min(1).nullable().optional(),
  dueAt: z.string().min(1).nullable().optional(),
});

/**
 * update_task 的参数：id 必填，其余字段至少给一个。
 * 「至少给一个」用 refine 表达，防止模型发起一次什么都不改的空更新。
 */
const updateTaskArgs = z
  .strictObject({
    id: z.string().min(1),
    title: titleSchema.optional(),
    done: z.boolean().optional(),
    priority: prioritySchema.optional(),
    parentId: z.string().min(1).nullable().optional(),
    dueAt: z.string().min(1).nullable().optional(),
  })
  .refine(
    (args) =>
      args.title !== undefined ||
      args.done !== undefined ||
      args.priority !== undefined ||
      args.parentId !== undefined ||
      args.dueAt !== undefined,
    { message: "title、done、priority、parentId、dueAt 至少要提供一个" },
  );

/** delete_task 的参数：只认 id。 */
const deleteTaskArgs = z.strictObject({
  id: z.string().min(1),
});

/*
 * ---------------------------------------------------------------------------
 * 工具定义
 *
 * description 是这段代码里最关键的部分：
 * 模型完全靠它来判断「用户这句话该不该调这个工具、参数该怎么填」。
 * 所以要写清楚触发场景和字段含义，而不只是功能描述。
 * ---------------------------------------------------------------------------
 */
export const toolDefinitions: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "list_tasks",
      description:
        "列出用户当前的全部待办任务（包括已完成的）。当用户想看清单、问「有哪些任务」，或者需要按任务名称找到对应任务的 id 时使用。返回结果里每条任务带有 id、title、done、priority、parentId、dueAt 字段。",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_task",
      description:
        "为用户新建一条待办任务。用户说「记一下」「帮我记」「加一条」「别忘了」等表达时使用。如果一句话里有几件互相独立的事，请分多次调用，每件事单独建一条，不要合并成一条任务。",
      parameters: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description:
              "任务标题，简洁概括要做什么，1 至 200 个字符。不要带「帮我记一下」这类口头语。",
          },
          priority: {
            type: "integer",
            description:
              "优先级：0=低、1=中（默认）、2=高。用户说「最先/一定要/紧急」这类词时设为 2，「有空/不急」这类词时设为 0，没有明显语气时省略。",
          },
          parentId: {
            type: "string",
            description:
              "父任务 id。创建子任务时，填父任务的 id（来自 list_tasks 或刚创建的父任务的返回结果）；根任务省略不填。",
          },
          dueAt: {
            type: "string",
            description:
              "到期时间。用户明确说出具体时刻时用 ISO 8601（如 2026-11-28T15:00:00）；只说时段没说时刻时用「日期T时段」（如 2026-11-28T下午）；只说了日期时只写日期（如 2026-11-28）。用户没提时间就省略，绝不要凭空补一个具体时刻。",
          },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_task",
      description:
        "修改已有任务的标题、完成状态、优先级、父任务或到期时间。用户说某件事「做完了」「买好了」「搞定了」时，用 done=true 标记完成；用户明确要求改名时用 title。只修改用户明确提到的字段。需要先通过 list_tasks 拿到任务 id。",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "要修改的任务 id，来自 list_tasks 的返回结果。",
          },
          title: {
            type: "string",
            description: "新的任务标题，1 至 200 个字符。只有用户要求改名时才提供。",
          },
          done: {
            type: "boolean",
            description: "true 表示标记为已完成，false 表示改回未完成。",
          },
          priority: {
            type: "integer",
            description: "新的优先级：0=低、1=中、2=高。只有用户提到优先级时才提供。",
          },
          parentId: {
            type: "string",
            description: "新的父任务 id；传 null 表示解除父子关系，把子任务变回根任务。",
          },
          dueAt: {
            type: "string",
            description:
              "新的到期时间，格式同 create_task（ISO 8601 / 日期T时段 / 仅日期）；传 null 表示清除到期时间。",
          },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_task",
      description:
        "删除一条任务。用户说「删掉」「去掉」「不用了」并明确指向某条任务时使用。删除后不可恢复，所以必须先通过 list_tasks 找到任务 id，确认指的是哪一条。",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "要删除的任务 id，来自 list_tasks 的返回结果。",
          },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
];

/*
 * ---------------------------------------------------------------------------
 * 工具执行器
 * ---------------------------------------------------------------------------
 */

/**
 * 模型给的参数是一段 JSON 字符串。
 * 正常情况下一定是合法 JSON，但偶发空字符串或解析失败时不能把进程搞崩，
 * 所以统一在这里做防御，解析失败返回 undefined 由调用方给出友好错误。
 */
function parseArguments(rawArguments: string): unknown {
  const text = rawArguments.trim();
  if (text === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * 把任务转成给模型看的样子。
 * 一期只暴露 id/title/done，二期补齐 priority/parentId/dueAt，
 * 并对缺省字段补默认值（priority 缺省 1，parentId/dueAt 缺省 null），
 * 让模型始终看到结构一致的数据，方便它排序和判断父子关系。
 */
function toModelView(task: Task) {
  return {
    id: task.id,
    title: task.title,
    done: task.done,
    priority: task.priority ?? 1,
    parentId: task.parentId ?? null,
    dueAt: task.dueAt ?? null,
  };
}

/**
 * 执行一次工具调用，返回一段「给模型看的」纯文本结果。
 *
 * 返回文本而不是抛异常的原因：
 * 模型需要知道「为什么没成功」才能向用户解释清楚（比如「找不到这条任务」）。
 * 直接抛异常会被 agent 最外层吞掉，变成一句笼统的「出错了」。
 *
 * 注意：这里是同步的。TaskStore 本身就是同步读写本地文件，
 * 包装成 async 只会增加噪音。
 */
export function executeTool(name: string, rawArguments: string, tasks: TaskStore): string {
  const parsed = parseArguments(rawArguments);
  if (parsed === undefined) {
    return "工具参数不是合法的 JSON，本次操作未执行。请检查参数后重试。";
  }

  switch (name) {
    case "list_tasks": {
      const all = tasks.list();
      if (all.length === 0) return "用户当前没有任何任务。";
      return `用户当前共有 ${all.length} 条任务：\n${JSON.stringify(all.map(toModelView))}`;
    }

    case "create_task": {
      const args = createTaskArgs.safeParse(parsed);
      if (!args.success) {
        return "创建失败：任务标题去掉首尾空白后必须是 1 至 200 个字符，priority 是 0 到 2 的整数。";
      }
      const { title, priority, parentId, dueAt } = args.data;
      const task = tasks.create(title, { priority, parentId, dueAt });
      return `创建成功：${JSON.stringify(toModelView(task))}`;
    }

    case "update_task": {
      const args = updateTaskArgs.safeParse(parsed);
      if (!args.success) {
        return "更新失败：需要提供任务 id，并且 title、done、priority、parentId、dueAt 至少要提供一个。";
      }
      const { id, title, done, priority, parentId, dueAt } = args.data;

      // 先确认任务存在，不存在时给出明确提示，方便模型转告用户。
      const existing = tasks.list().find((task) => task.id === id);
      if (!existing) {
        return `找不到 id 为 "${id}" 的任务，请先调用 list_tasks 确认正确的任务 id。`;
      }

      // 只把「确实提供」的字段放进 changes，避免用 undefined 覆盖掉原值。
      const changes: {
        title?: string;
        done?: boolean;
        priority?: number;
        parentId?: string | null;
        dueAt?: string | null;
      } = {};
      if (title !== undefined) changes.title = title;
      if (done !== undefined) changes.done = done;
      if (priority !== undefined) changes.priority = priority;
      if (parentId !== undefined) changes.parentId = parentId;
      if (dueAt !== undefined) changes.dueAt = dueAt;

      const updated = tasks.update(id, changes);
      if (!updated) {
        return `更新失败：找不到 id 为 "${id}" 的任务。`;
      }
      return `更新成功：${JSON.stringify(toModelView(updated))}`;
    }

    case "delete_task": {
      const args = deleteTaskArgs.safeParse(parsed);
      if (!args.success) {
        return "删除失败：需要提供有效的任务 id。";
      }
      const { id } = args.data;

      // TaskStore.remove 只返回布尔值，所以先查一次标题，方便回话里带上名字。
      const target = tasks.list().find((task) => task.id === id);
      if (!target) {
        return `找不到 id 为 "${id}" 的任务，请先调用 list_tasks 确认正确的任务 id。`;
      }

      tasks.remove(id);
      return `删除成功：已删除任务「${target.title}」（id: ${id}）。`;
    }

    default:
      // 模型理论上不会调用不存在的工具，但防御一下，避免静默失败。
      return `未知的工具 "${name}"，本次操作未执行。`;
  }
}
