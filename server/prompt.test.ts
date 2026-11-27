import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSystemPrompt } from "./prompt.ts";

test("系统提示词注入当天日期", () => {
  const prompt = buildSystemPrompt(new Date("2026-11-27T10:00:00"));
  assert.match(prompt, /2026年11月27日/);
});

test("系统提示词包含优先级、子任务和时间提取规则", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /priority/);
  assert.match(prompt, /parentId/);
  assert.match(prompt, /dueAt/);
  assert.match(prompt, /优先级/);
  assert.match(prompt, /子任务/);
});

test("系统提示词包含清单删除线排版规则", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /删除线/);
  assert.match(prompt, /~~/);
});

test("系统提示词包含错别字容错四步话术", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /看到您输入的/);
  assert.match(prompt, /推测您想说的是/);
  assert.match(prompt, /我先按照这个推测为您/);
  assert.match(prompt, /请给我明确的指令哦/);
});

test("系统提示词禁止时间幻觉，只存模糊时段而不补具体时刻", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /严禁幻觉/);
  assert.match(prompt, /绝对不要自行推算补一个时刻/);
  assert.match(prompt, /2026-11-28T下午/);
});

test("系统提示词包含任务重复提示与清单排序规则", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /任务重复提示/);
  assert.match(prompt, /清单排序/);
  assert.match(prompt, /上午 < 中午 < 下午 < 晚上/);
});

test("系统提示词要求隐藏中优先级标注", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /中优先级（默认）不要标注/);
});

test("系统提示词要求查看清单时只输出面板触发标签", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /\[SHOW_TASK_PANEL\]/);
  assert.match(prompt, /只输出一个隐藏标签/);
});

test("系统提示词包含多任务独立判级与子任务时间继承规则", () => {
  const prompt = buildSystemPrompt(new Date());
  assert.match(prompt, /不能忘记/);
  assert.match(prompt, /逐条独立判断/);
  assert.match(prompt, /继承父任务的 dueAt/);
});
