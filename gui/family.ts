import type { metric } from "../src/family.ts";
import type { ContextSnapshot } from "../src/snapshot-types.ts";

export interface Selection {
  server: string;
  directory: string;
  sessionId: string;
}

// Only retain fields used for routing and display. In particular, omit titles.
export interface DesktopSession {
  id: string;
  serverId: string;
  directory: string;
  parentId?: string;
  agent?: string;
  modelId?: string;
  providerId?: string;
  status?:
    | "busy"
    | "idle"
    | "error"
    | "waiting-question"
    | "waiting-permission";
  busy?: boolean;
}

const limit = 256;

function activity(session: DesktopSession) {
  switch (session.status) {
    case "waiting-permission":
      return "Permission needed";
    case "waiting-question":
      return "Question pending";
    case "error":
      return "Failed";
    case "busy":
      return "Running";
    default:
      return session.busy
        ? "Running"
        : session.busy === false || session.status === "idle"
          ? "Idle"
          : "Unknown";
  }
}

export interface Member {
  id: string;
  depth: number;
  agent?: string;
  model?: string;
  status: ReturnType<typeof activity>;
}

export interface FamilyReading extends Member {
  snapshot?: ContextSnapshot;
  usage: ReturnType<typeof metric>;
}

export function family(
  selection: Selection,
  sessions: readonly DesktopSession[],
) {
  const byId = new Map<string, DesktopSession>();
  for (const s of sessions) {
    if (
      s.id &&
      s.serverId === selection.server &&
      s.directory === selection.directory
    )
      byId.set(s.id, s);
  }
  const current = selection.sessionId;
  if (!byId.has(current))
    byId.set(current, {
      id: current,
      directory: selection.directory,
      serverId: selection.server,
    });
  const children = new Map<string, string[]>();
  for (const s of byId.values()) {
    if (!s.parentId) continue;
    const group = children.get(s.parentId) ?? [];
    group.push(s.id);
    children.set(s.parentId, group);
  }
  const ancestors = new Set<string>();
  let root = current;
  while (!ancestors.has(root)) {
    ancestors.add(root);
    const parent = byId.get(root)?.parentId;
    if (!parent || !byId.has(parent)) break;
    root = parent;
  }
  // Keep the selected path even when the family spans more than two RPC pages.
  const members: Member[] = [];
  const seen = new Set<string>();
  const stack = [{ id: root, depth: 0 }];
  while (stack.length) {
    const next = stack.pop();
    if (!next || seen.has(next.id)) continue;
    seen.add(next.id);
    const s = byId.get(next.id);
    if (!s) continue;
    const available = seen.has(current) ? limit : limit - 1;
    if (members.length < available) {
      members.push({
        ...next,
        ...(s.agent ? { agent: s.agent } : {}),
        ...(s.modelId
          ? { model: s.providerId ? s.providerId + "/" + s.modelId : s.modelId }
          : {}),
        status: activity(s),
      });
    }
    // Push the selected branch last so it is visited first.
    const group = children.get(next.id) ?? [];
    let selectedChild: string | undefined;
    for (const id of group.reverse()) {
      if (ancestors.has(id)) selectedChild = id;
      else stack.push({ id, depth: next.depth + 1 });
    }
    if (selectedChild) stack.push({ id: selectedChild, depth: next.depth + 1 });
  }
  return { members, omitted: seen.size - members.length };
}
