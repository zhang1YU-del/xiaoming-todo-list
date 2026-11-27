import { useEffect, useMemo, useState, type CSSProperties } from "react";

/** 前端用到的任务最小字段。后端返回的字段更多，这里只取需要的。 */
interface Task {
  id: string;
  title: string;
  done: boolean;
  priority?: number;
  parentId?: string | null;
  dueAt?: string | null;
}

const WEEKDAY_SHORT = ["日", "一", "二", "三", "四", "五", "六"] as const;

/** 把日期格式化成 YYYY-MM-DD（本地时区），用于和 dueAt 做前缀匹配。 */
function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 把精确时刻的小时数映射到时段：上午 0–11、中午 12–13、下午 14–17、晚上 18–23。 */
function periodIndexOfHour(hour: number): number {
  if (hour < 12) return 0;
  if (hour < 14) return 1;
  if (hour < 18) return 2;
  return 3;
}

/**
 * 把 dueAt 转成用于「同优先级内」比较的三元组 [时段, 是否精确, 分钟数]。
 * - 模糊时段：isFuzzy=0、分钟=0，时段按 上午0 < 中午1 < 下午2 < 晚上3。
 * - 精确时刻：isFuzzy=1、分钟=当天分钟数，时段由小时推算。
 * - 没有时间（null 或只有日期）：统一给 [4, 0, 0]，排在同优先级最后。
 */
function timeParts(dueAt: string | null | undefined): [number, number, number] {
  if (dueAt == null) return [4, 0, 0];
  const time = dueAt.includes("T") ? dueAt.split("T")[1] : "";
  if (time === "") return [4, 0, 0];
  if (time === "上午") return [0, 0, 0];
  if (time === "中午") return [1, 0, 0];
  if (time === "下午") return [2, 0, 0];
  if (time === "晚上") return [3, 0, 0];
  const [hh, mm] = time.split(":").map(Number);
  const hour = Number.isFinite(hh) ? hh : 0;
  const minute = Number.isFinite(mm) ? mm : 0;
  return [periodIndexOfHour(hour), 1, hour * 60 + minute];
}

/** 比较两条根任务：第一层级按优先级倒序，第二层级按时间先后。 */
function compareRoots(a: Task, b: Task): number {
  const pa = a.priority ?? 1;
  const pb = b.priority ?? 1;
  if (pa !== pb) return pb - pa;
  const [ap, af, am] = timeParts(a.dueAt);
  const [bp, bf, bm] = timeParts(b.dueAt);
  if (ap !== bp) return ap - bp;
  if (af !== bf) return af - bf;
  return am - bm;
}

/** 从 dueAt 提取用于展示的时间：精确时刻显示 HH:MM，模糊时段显示「下午」等，没有则不显示。 */
function formatTime(dueAt: string | null | undefined): string {
  if (dueAt == null) return "";
  const time = dueAt.includes("T") ? dueAt.split("T")[1] : "";
  if (time === "") return "";
  if (time === "上午" || time === "中午" || time === "下午" || time === "晚上") return time;
  const [hh, mm] = time.split(":");
  if (hh === undefined || hh === "") return "";
  return `${hh.padStart(2, "0")}:${(mm ?? "").padStart(2, "0")}`;
}

// 设计令牌：主色蓝、完成绿、警示琥珀，0.5px 细边框 + 圆角，扁平无阴影无渐变。
const COLORS = {
  primary: "#185FA5",
  done: "#0F6E56",
  warn: "#BA7517",
  low: "#888888",
  text: "#1c2530",
  muted: "#8a93a8",
  border: "#dfe4ec",
};

/** 根据优先级返回标题颜色：高=琥珀、低=次级灰、中/缺省=默认。 */
function priorityColor(priority?: number): string {
  if (priority === 2) return COLORS.warn;
  if (priority === 0) return COLORS.low;
  return COLORS.text;
}

const styles: Record<string, CSSProperties> = {
  panel: {
    background: "#ffffff",
    border: `0.5px solid ${COLORS.border}`,
    borderRadius: 10,
    padding: 16,
  },
  dateBar: { display: "flex", gap: 6, marginBottom: 14 },
  day: {
    flex: 1,
    position: "relative",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 4,
    padding: "8px 2px",
    background: "#ffffff",
    border: `0.5px solid ${COLORS.border}`,
    borderRadius: 8,
    cursor: "pointer",
    color: COLORS.text,
  },
  daySelected: { background: COLORS.primary, borderColor: COLORS.primary, color: "#ffffff" },
  weekday: { fontSize: 12 },
  dayDate: { fontSize: 13, fontWeight: 600 },
  todayBadge: {
    position: "absolute",
    top: 4,
    right: 5,
    fontSize: 10,
    lineHeight: 1,
    padding: "2px 4px",
    borderRadius: 6,
    background: COLORS.primary,
    color: "#ffffff",
  },
  todayBadgeSelected: { background: "#ffffff", color: COLORS.primary },
  header: { fontSize: 14, fontWeight: 600, color: COLORS.text, marginBottom: 10 },
  list: { display: "flex", flexDirection: "column" },
  item: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "9px 10px",
    borderBottom: `0.5px solid ${COLORS.border}`,
  },
  childItem: { paddingLeft: 28 },
  checkbox: { width: 16, height: 16, accentColor: COLORS.done, cursor: "pointer", flexShrink: 0 },
  title: { fontSize: 13, color: COLORS.text, overflowWrap: "anywhere", flex: 1 },
  time: { fontSize: 12, color: COLORS.muted, flexShrink: 0 },
  titleDone: { textDecoration: "line-through", color: COLORS.muted },
  empty: { fontSize: 13, color: COLORS.muted, padding: "12px 4px" },
  error: { fontSize: 13, color: COLORS.warn, padding: "8px 0" },
};

export function TaskListPanel() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(2);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  // 7 天日期数组：前天、昨天、今天（索引 2）、未来 4 天。
  const days = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today);
      d.setDate(today.getDate() + i - 2);
      return d;
    });
  }, []);
  const todayKey = toDateKey(days[2]);

  // 挂载时拉取全部任务。
  useEffect(() => {
    let cancelled = false;
    fetch("/api/tasks")
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then((data: Task[]) => {
        if (!cancelled) setTasks(data);
      })
      .catch(() => {
        if (!cancelled) setError("加载任务失败，请刷新页面重试。");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedDay = days[selectedIndex];
  const selectedKey = toDateKey(selectedDay);
  const dayTasks = useMemo(
    () =>
      tasks.filter((task) => {
        // 无到期时间的任务（dueAt 为 null / 缺失）默认归入「今天」的清单。
        if (task.dueAt == null) return selectedKey === todayKey;
        return task.dueAt.startsWith(selectedKey);
      }),
    [tasks, selectedKey, todayKey],
  );

  // 根任务按「优先级倒序 + 时间先后」排序；子任务始终紧跟父任务，不参与全局排序。
  const orderedTasks = useMemo(() => {
    const roots = dayTasks.filter((task) => task.parentId == null).sort(compareRoots);
    const childrenOf = (id: string) => dayTasks.filter((task) => task.parentId === id);
    const orphans = dayTasks.filter(
      (task) => task.parentId != null && !dayTasks.some((item) => item.id === task.parentId),
    );
    const result: Task[] = [];
    for (const root of roots) result.push(root, ...childrenOf(root.id));
    result.push(...orphans);
    return result;
  }, [dayTasks]);

  const doneCount = dayTasks.filter((task) => task.done).length;
  const headerText = `${selectedDay.getMonth() + 1}月${selectedDay.getDate()}日 星期${
    WEEKDAY_SHORT[selectedDay.getDay()]
  } (完成 ${doneCount} / ${dayTasks.length})`;

  // 勾选 / 取消：直接 PATCH 该任务，成功后用返回值更新本地状态。
  async function toggle(task: Task) {
    setPendingIds((prev) => new Set(prev).add(task.id));
    setError("");
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ done: !task.done }),
      });
      if (!res.ok) throw new Error();
      const updated: Task = await res.json();
      setTasks((list) => list.map((item) => (item.id === updated.id ? updated : item)));
    } catch {
      setError("操作失败，请稍后重试。");
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
    }
  }

  return (
    <div style={styles.panel}>
      <div style={styles.dateBar}>
        {days.map((day, i) => {
          const isToday = toDateKey(day) === todayKey;
          const selected = i === selectedIndex;
          return (
            <button
              key={toDateKey(day)}
              type="button"
              style={{ ...styles.day, ...(selected ? styles.daySelected : {}) }}
              onClick={() => setSelectedIndex(i)}
            >
              {isToday && (
                <span
                  style={{ ...styles.todayBadge, ...(selected ? styles.todayBadgeSelected : {}) }}
                >
                  今
                </span>
              )}
              <span style={styles.weekday}>周{WEEKDAY_SHORT[day.getDay()]}</span>
              <span style={styles.dayDate}>
                {day.getMonth() + 1}月{day.getDate()}日
              </span>
            </button>
          );
        })}
      </div>

      <div style={styles.header}>{headerText}</div>

      {error && <div style={styles.error}>{error}</div>}

      {orderedTasks.length === 0 ? (
        <div style={styles.empty}>这一天还没有任务。</div>
      ) : (
        <div style={styles.list}>
          {orderedTasks.map((task) => {
            const isChild = task.parentId != null;
            const timeText = formatTime(task.dueAt);
            return (
              <div key={task.id} style={{ ...styles.item, ...(isChild ? styles.childItem : {}) }}>
                <input
                  type="checkbox"
                  style={styles.checkbox}
                  checked={task.done}
                  disabled={pendingIds.has(task.id)}
                  onChange={() => void toggle(task)}
                  aria-label={`标记「${task.title}」为${task.done ? "未完成" : "已完成"}`}
                />
                <span
                  style={{
                    ...styles.title,
                    ...(task.done ? styles.titleDone : { color: priorityColor(task.priority) }),
                  }}
                >
                  {task.title}
                </span>
                {timeText && <span style={styles.time}>{timeText}</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
