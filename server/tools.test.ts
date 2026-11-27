import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createJsonTaskStore } from "./task-store.ts";
import { executeTool } from "./tools.ts";

/** 每个用例独立的临时任务仓库，测完即删，不污染真实数据。 */
function createStore() {
  const dir = mkdtempSync(join(tmpdir(), "todo-agent-tools-"));
  const store = createJsonTaskStore(join(dir, "tasks.json"));
  return { store, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("create_task 支持优先级和到期时间，父任务为空时省略", () => {
  const { store, cleanup } = createStore();
  try {
    const result = executeTool(
      "create_task",
      JSON.stringify({ title: "订票", priority: 2, parentId: null, dueAt: "2026-11-28T15:00:00" }),
      store,
    );
    assert.match(result, /创建成功/);
    const [task] = store.list();
    assert.equal(task.priority, 2);
    assert.equal(task.dueAt, "2026-11-28T15:00:00");
    assert.equal(task.parentId, undefined);
  } finally {
    cleanup();
  }
});

test("create_task 用 parentId 建立父子关系", () => {
  const { store, cleanup } = createStore();
  try {
    const parent = store.create("准备出差");
    const result = executeTool(
      "create_task",
      JSON.stringify({ title: "订票", parentId: parent.id }),
      store,
    );
    assert.match(result, /创建成功/);
    const child = store.list().find((task) => task.title === "订票");
    assert.equal(child?.parentId, parent.id);
  } finally {
    cleanup();
  }
});

test("update_task 修改优先级和到期时间", () => {
  const { store, cleanup } = createStore();
  try {
    const task = store.create("写周报");
    const result = executeTool(
      "update_task",
      JSON.stringify({ id: task.id, priority: 2, dueAt: "2026-11-30T09:00:00" }),
      store,
    );
    assert.match(result, /更新成功/);
    const [updated] = store.list();
    assert.equal(updated.priority, 2);
    assert.equal(updated.dueAt, "2026-11-30T09:00:00");
  } finally {
    cleanup();
  }
});

test("create_task 拒绝越界的优先级", () => {
  const { store, cleanup } = createStore();
  try {
    const result = executeTool("create_task", JSON.stringify({ title: "x", priority: 9 }), store);
    assert.match(result, /创建失败/);
    assert.equal(store.list().length, 0);
  } finally {
    cleanup();
  }
});

test("list_tasks 为缺省字段补默认值，方便模型判断", () => {
  const { store, cleanup } = createStore();
  try {
    store.create("买牛奶");
    const result = executeTool("list_tasks", "{}", store);
    assert.match(result, /买牛奶/);
    assert.match(result, /"priority":1/);
    assert.match(result, /"parentId":null/);
    assert.match(result, /"dueAt":null/);
  } finally {
    cleanup();
  }
});
