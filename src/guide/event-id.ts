/**
 * The id of an event, so that a hook delivered twice is answered once (ADR 31 decision 13). It is derived only from the
 * surface, the agent host's session id, the agent id when present, the event name and the tool-use id. An event without
 * a tool-use id uses its source and a hash of its payload instead. A stored ledger is keyed by these ids, so the form of
 * the hashed text must not change.
 */
import { createHash } from 'node:crypto';

export interface EventIdParts {
  readonly surface: string;
  readonly sessionId: string;
  readonly agentId?: string;
  readonly eventName: string;
  readonly toolUseId?: string;
  readonly source?: string;
  readonly payloadSha256?: string;
}

/** An empty string means the host gave nothing, so it is left out like a missing part. */
const present = (value: string | undefined): string | undefined => (value === '' ? undefined : value);

export function eventId(parts: EventIdParts): string {
  const toolUseId = present(parts.toolUseId);
  // JSON.stringify drops undefined members, so an absent part is absent from the hashed text.
  const canonical = JSON.stringify({
    surface: parts.surface,
    session_id: parts.sessionId,
    agent_id: present(parts.agentId),
    event_name: parts.eventName,
    ...(toolUseId === undefined
      ? { source: present(parts.source), payload_sha256: present(parts.payloadSha256) }
      : { tool_use_id: toolUseId }),
  });
  return `e_${createHash('sha256').update(canonical).digest('hex').slice(0, 32)}`;
}
