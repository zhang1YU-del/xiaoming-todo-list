import { useEffect, useRef } from "react";
import type { ChatMessage } from "../shared/chat.ts";
import { TaskListPanel } from "./TaskListPanel.tsx";

const examplePrompts = ["提醒我买牛奶", "看看我的待办"];

// 把「~~已完成~~」渲染成灰色删除线，其余内容原样输出。
// 小明会用 ~~标题~~ 标记已完成任务，这里把它变成真正的删除线，让用户一眼分清。
function renderContent(content: string) {
  return content.split(/(~~[^~]+~~)/g).map((part, index) => {
    if (part.length > 4 && part.startsWith("~~") && part.endsWith("~~")) {
      return (
        <s key={index} className="done">
          {part.slice(2, -2)}
        </s>
      );
    }
    return part;
  });
}

interface ChatHistoryProps {
  messages: ChatMessage[];
  pending: boolean;
  onSelectPrompt: (prompt: string) => void;
}

export function ChatHistory({ messages, pending, onSelectPrompt }: ChatHistoryProps) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [messages, pending]);

  return (
    <div className="scroll" ref={viewport}>
      {messages.length === 0 ? (
        <section className="welcome">
          <img src="/logo.png" alt="" />
          <h1>小明智能体</h1>
          <p>今天有什么待办？</p>
          <div className="examples">
            {examplePrompts.map((prompt) => (
              <button key={prompt} onClick={() => onSelectPrompt(prompt)}>
                {prompt}
                <span aria-hidden="true">↗</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="thread" role="log" aria-label="对话记录" aria-live="polite">
          {messages.map((message, index) => {
            // 只要回复里包含触发标签就渲染面板，前面的废话直接隐藏，保证面板一定能出来。
            if (message.role === "assistant" && message.content.includes("[SHOW_TASK_PANEL]")) {
              return <TaskListPanel key={index} />;
            }
            return (
              <div key={index} className={`message ${message.role}`}>
                <small>{message.role === "user" ? "你" : "小明智能体"}</small>
                <div>{renderContent(message.content)}</div>
              </div>
            );
          })}
          {pending && <p role="status">正在回复…</p>}
        </div>
      )}
    </div>
  );
}
