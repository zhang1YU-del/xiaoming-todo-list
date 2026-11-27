/**
 * 小明的「大脑」：接收对话历史，调用 DeepSeek，根据模型的决定执行任务操作，最后返回一句回复。
 *
 * 整体思路是标准的 Function Calling 循环：
 *
 *   对话历史 ──► 调模型 ──► 模型要调工具？ ──是──► 执行工具 ──► 结果喂回模型 ──┐
 *                              │                                              │
 *                              否                                             │
 *                              ▼                                              │
 *                          返回给用户                                        └──► 循环
 *
 * 关键设计说明（面试时可能会问到）：
 * 1. 为什么是工厂函数而不是直接导出 reply？
 *    小明需要访问任务仓库，但任务仓库要到 index.ts 启动时才创建。
 *    用 createAgent({ tasks }) 把仓库「注入」进来，reply 通过闭包拿到它，
 *    server/app.ts 完全不用改，签名仍然是 reply(messages): Promise<string>。
 * 2. 为什么不走 HTTP 接口操作任务？
 *    agent 和任务 API 在同一个进程里，直接调 TaskStore 少一次网络往返，
 *    也避免自己请求自己。HTTP 接口继续留给前端和验收测试。
 * 3. 工具调用产生的中间消息为什么不返回给前端？
 *    前端的对话历史只保存「用户说了什么 / 小明回了什么」的纯文本。
 *    工具消息（含 id、JSON）只是这一次思考过程中的临时草稿，用完即弃。
 */

import type OpenAI from "openai";
import type { ChatMessage } from "../shared/chat.ts";
import { getModelClient, model } from "./model.ts";
import { buildSystemPrompt } from "./prompt.ts";
import type { TaskStore } from "./task-store.ts";
import { executeTool, toolDefinitions } from "./tools.ts";

export type { ChatMessage } from "../shared/chat.ts";

/** 智能体依赖的东西。目前只有任务仓库，二期如果要加「时钟」之类也从这里注入。 */
export interface AgentOptions {
  tasks: TaskStore;
}

/**
 * 工具调用的最大轮数上限。
 *
 * 正常情况下两三轮就够了（比如「牛奶买好了」= 查列表 + 标记完成 + 回话）。
 * 设上限是为了防止模型陷入死循环（反复查列表却拿不到想要的 id），
 * 那样会一直烧 API 费用且用户一直等不到回复。
 */
const MAX_TOOL_ROUNDS = 8;

/** 取模型客户端；没配置 API Key 时返回 undefined 而不是抛错，交给调用方降级。 */
function getClientOrUndefined(): OpenAI | undefined {
  try {
    return getModelClient();
  } catch {
    return undefined;
  }
}

const NO_API_KEY_REPLY =
  "小明还没有接入大模型（缺少 DEEPSEEK_API_KEY）。请先在项目根目录的 .env 里配置密钥并重启服务，再来找我吧。";

const MODEL_FAILED_REPLY = "抱歉，我这边调用大模型失败了，可能是网络或额度问题，请稍后再试一次。";

const TOO_MANY_ROUNDS_REPLY = "抱歉，这个问题我反复处理了好几轮也没搞定，你能换个说法再试一次吗？";

/**
 * 创建智能体。
 *
 * 返回的 reply 函数签名和 server/app.ts 期望的完全一致，
 * 所以 index.ts 里只需要把 createAgent 的结果传给 createApp 即可。
 */
export function createAgent({ tasks }: AgentOptions) {
  return async function reply(messages: ChatMessage[]): Promise<string> {
    // ---- 边界一：没有 API Key 时优雅降级 ----
    // README 承诺「不配密钥也能启动项目」，所以这里不能直接崩。
    const client = getClientOrUndefined();
    if (!client) return NO_API_KEY_REPLY;

    /*
     * 组装给模型的消息列表：
     * 第 0 条是系统提示词（角色设定 + 行为规则 + 今天的日期），
     * 后面依次是前端传上来的对话历史。
     *
     * 前端只会传 user / assistant 两种角色，
     * 这里显式分支而不是直接展开，是为了让类型收窄后能对上 SDK 的类型定义。
     */
    const conversation: OpenAI.ChatCompletionMessageParam[] = [
      { role: "system", content: buildSystemPrompt(new Date()) },
      ...messages.map((message): OpenAI.ChatCompletionMessageParam =>
        message.role === "user"
          ? { role: "user", content: message.content }
          : { role: "assistant", content: message.content },
      ),
    ];

    try {
      // ---- Function Calling 主循环 ----
      // round 从 0 开始，最多调用 MAX_TOOL_ROUNDS + 1 次模型。
      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        const completion = await client.chat.completions.create({
          model,
          messages: conversation,
          tools: toolDefinitions,
          // auto = 由模型自己决定这轮要不要调工具、调哪个。
          // 不设成 required，是因为闲聊和「你好」不该触发任何工具。
          tool_choice: "auto",
        });

        const message = completion.choices[0]?.message;
        if (!message) return MODEL_FAILED_REPLY;

        const toolCalls = message.tool_calls ?? [];

        // ---- 出口：模型没有要求调工具，说明它准备直接回话了 ----
        if (toolCalls.length === 0) {
          const text = message.content?.trim();
          // content 可能为 null 或空白（极少数情况下模型什么都没说），
          // 这时不能返回空字符串给前端，否则聊天界面会出现一条空气泡。
          return text && text.length > 0
            ? text
            : "抱歉，我没太理解你的意思，能换个说法再说一次吗？";
        }

        // ---- 边界二：达到轮数上限，停止继续调用，避免死循环 ----
        if (round === MAX_TOOL_ROUNDS) break;

        /*
         * 把模型的「我要调工具」这条消息原样放回对话。
         * 这一步不能省：下一次请求时，模型需要看到自己刚才发起的调用，
         * 才能把 tool 结果和对应的调用对上号（靠 tool_call_id）。
         */
        conversation.push({
          role: "assistant",
          content: message.content ?? "",
          tool_calls: toolCalls,
        });

        // 逐个执行工具，并把结果作为 role: "tool" 的消息追加回去。
        for (const toolCall of toolCalls) {
          /*
           * tool_calls 的类型是「函数调用 | 自定义调用」的联合类型。
           * 我们只定义函数型工具，所以这里判断一下 type，
           * 既做了类型收窄，也顺手兜住了意料之外的调用类型。
           */
          const isFunctionCall = toolCall.type === "function";
          const toolName = isFunctionCall ? toolCall.function.name : "";
          const toolArguments = isFunctionCall ? toolCall.function.arguments : "";

          // 执行器内部已经做了参数校验和错误兜底，返回的一定是给模型看的文本。
          const result =
            toolName === ""
              ? "未知的工具调用类型，本次操作未执行。"
              : executeTool(toolName, toolArguments, tasks);

          conversation.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: result,
          });
        }
        // 循环回到顶部：带着工具结果再问模型一次「现在该怎么回用户」。
      }

      // 只有轮数耗尽才会走到这里。
      return TOO_MANY_ROUNDS_REPLY;
    } catch (error) {
      /*
       * 边界三：模型调用本身失败（密钥错误、网络断开、额度用尽、超时等）。
       * express 也会兜住异常返回 500，但给用户看「服务暂时无法处理请求」
       * 不如给一句人话。同时往控制台打日志，方便开发者排查。
       */
      console.error("调用 DeepSeek 失败：", error);
      return MODEL_FAILED_REPLY;
    }
  };
}
