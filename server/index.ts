import { join } from "node:path";
import { createAgent } from "./agent.ts";
import { createApp } from "./app.ts";
import { createJsonTaskStore } from "./task-store.ts";

/*
 * 启动顺序是有讲究的：
 *
 * 1. 先创建任务仓库。它读写 data/tasks.json，服务重启后任务依然存在。
 * 2. 再把仓库注入智能体。小明的工具和服务端的任务接口操作的是「同一份数据」，
 *    所以聊天里改了什么，前端调 /api/tasks 立刻能看到，反之亦然。
 * 3. 最后把两者一起交给 createApp 组装成 Web 服务。
 *
 * 顺序不能反：createAgent 需要 tasks 作为参数，
 * 这就是之前说的「依赖注入问题」的解法——不再让 reply 和 tasks 各管各的。
 */
const tasks = createJsonTaskStore(join("data", "tasks.json"));
const reply = createAgent({ tasks });
const app = createApp({ reply, tasks });

const port = Number(process.env.PORT || 3000);
app.listen(port, "127.0.0.1", () => console.log(`小明智能体已启动：http://127.0.0.1:${port}`));
