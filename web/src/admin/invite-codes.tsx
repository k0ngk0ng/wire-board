import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Plus } from "lucide-react";
import { RefreshButton } from "../ui/refresh-button";
import "./invite-codes.css";

type Invite = {
  id: string;
  code: string;
  enabled: boolean;
  default: boolean;
  uses: number;
  createdAt: number;
};

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch("/api/admin/invites" + path, {
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "邀请码操作失败");
  return data;
}

export function InviteCodes() {
  const [invites, setInvites] = useState<Invite[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const generation = useRef(0);
  const pending = useRef(false);
  const refresh = useCallback(async () => {
    if (pending.current) return;
    const current = ++generation.current;
    try {
      const data = await request<{ invites: Invite[] }>("");
      if (current === generation.current) {
        setInvites(data.invites);
        setError("");
      }
    } catch (value) {
      if (current === generation.current)
        setError(value instanceof Error ? value.message : "无法读取邀请码");
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 5000);
    return () => {
      window.clearInterval(timer);
      generation.current++;
    };
  }, [refresh]);

  async function change(invite?: Invite) {
    if (pending.current) return;
    pending.current = true;
    const current = ++generation.current;
    setBusy(true);
    setError("");
    try {
      if (invite) {
        await request("/" + invite.id, {
          action: invite.enabled ? "disable" : "enable",
        });
        if (current === generation.current)
          setInvites((rows) =>
            rows?.map((row) =>
              row.id === invite.id ? { ...row, enabled: !invite.enabled } : row,
            ),
          );
      } else {
        const created = await request<Invite>("", {});
        if (current === generation.current)
          setInvites((rows) => [created, ...(rows ?? [])]);
      }
    } catch (value) {
      if (current === generation.current)
        setError(value instanceof Error ? value.message : "邀请码操作失败");
    } finally {
      pending.current = false;
      if (current === generation.current) setBusy(false);
    }
  }

  async function copy(invite: Invite) {
    try {
      await navigator.clipboard.writeText(invite.code);
      setCopied(invite.id);
    } catch {
      setError("复制失败，请选中邀请码复制。");
    }
  }

  return (
    <section className="admin-invites" aria-label="邀请码管理">
      <div className="admin-section-head">
        <h2>邀请码管理</h2>
        <div className="admin-invite-tools">
          <RefreshButton onRefresh={refresh} />
          <button
            type="button"
            className="primary"
            data-invite-generate
            disabled={busy || !invites}
            aria-busy={busy}
            onClick={() => {
              void change();
            }}
          >
            <Plus size={17} />
            生成邀请码
          </button>
        </div>
      </div>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {!invites ? (
        <p role="status">正在读取邀请码…</p>
      ) : (
        <div className="admin-invite-list">
          {invites.map((invite) => (
            <article
              className="admin-invite-card"
              key={invite.id}
              data-invite-id={invite.id}
              data-invite-default={invite.default ? "" : undefined}
            >
              <div className="admin-invite-value">
                <code>{invite.code}</code>
                <div className="admin-invite-meta">
                  {invite.default && (
                    <span className="admin-badge gray">默认邀请码</span>
                  )}
                  <span
                    className={`admin-badge ${invite.enabled ? "green" : "gray"}`}
                  >
                    {invite.enabled ? "使用中" : "已停用"}
                  </span>
                  <span>{invite.uses} 人注册</span>
                </div>
              </div>
              <div className="admin-invite-actions">
                <button
                  type="button"
                  className="outline"
                  data-invite-copy
                  onClick={() => {
                    void copy(invite);
                  }}
                >
                  {copied === invite.id ? (
                    <Check size={16} />
                  ) : (
                    <Copy size={16} />
                  )}
                  {copied === invite.id ? "已复制" : "复制"}
                </button>
                <button
                  type="button"
                  className="outline"
                  data-invite-toggle
                  disabled={busy}
                  onClick={() => {
                    void change(invite);
                  }}
                >
                  {invite.enabled ? "停用" : "启用"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
