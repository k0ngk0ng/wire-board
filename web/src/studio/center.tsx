import { useState, useEffect, useRef } from "react";
import {
  FilePlus2,
  Dices,
  Timer,
  CheckCircle2,
  Circle,
  X,
  Download,
  History,
} from "lucide-react";
import {
  addImage,
  checksum,
  drafts,
  download,
  editSpec,
  pack,
  unpack,
  type Project,
  type Receipt,
} from "./project";
import "./center.css";

export type Panel = "settings" | "versions" | "release";
export const starters = new Set(["blank", "turnbased", "realtime"]);
export function StarterMark({ source }: { source: string }) {
  const Icon =
    source === "blank" ? FilePlus2 : source === "turnbased" ? Dices : Timer;
  return (
    <span className="st-mark">
      <Icon />
    </span>
  );
}
type Snapshot = {
  id: string;
  version: string;
  digest: string;
  saved: number;
  bytes: Uint8Array;
};
async function historyFor(id: string, item?: Snapshot) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("joyverse-studio-snapshots", 1);
    open.onupgradeneeded = () =>
      open.result
        .createObjectStore("versions", { keyPath: ["id", "version"] })
        .createIndex("project", "id");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(Error("无法读取本机版本"));
  });
  try {
    return await new Promise<Snapshot[]>((resolve, reject) => {
      const tx = db.transaction("versions", item ? "readwrite" : "readonly");
      const store = tx.objectStore("versions");
      if (item) store.add(item);
      const rows = store.index("project").getAll(id);
      tx.oncomplete = () =>
        resolve((rows.result as Snapshot[]).sort((a, b) => b.saved - a.saved));
      tx.onabort = () =>
        reject(
          Error(
            tx.error?.name === "ConstraintError"
              ? "该版本已有快照，请提高版本号"
              : "无法保存，请检查本机存储空间",
          ),
        );
    });
  } finally {
    db.close();
  }
}
function issue(p: Project) {
  const m = p.spec;
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(m.id))
    return "作品 ID 需以小写字母开头，使用 2 至 31 位小写字母、数字或下划线";
  if (!/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(m.version))
    return "请填写三段版本号，例如 1.0.0";
  for (const [name, text, max] of [
    ["名称", m.title, 32],
    ["作品介绍", m.description, 220],
    ["玩法速查", m.guide, 1500],
  ] as const)
    if (!text?.trim() || Array.from(text).length > max)
      return name + "需要填写 1 至 " + max + " 字";
  if (
    !m.players?.length ||
    m.players.some(
      (n, i) =>
        !Number.isInteger(n) ||
        n < 1 ||
        n > (m.sourceOnly ? 10 : 8) ||
        (i > 0 && n <= m.players[i - 1]),
    )
  )
    return (
      "请按从小到大填写 1 至 " + (m.sourceOnly ? 10 : 8) + " 的人数，不可重复"
    );
  if (m.cover && (!m.artwork?.[m.cover] || !p.files[m.cover]))
    return "请选择工程中登记过的图片";
  return "";
}

type Props = {
  panel: Panel;
  project: Project;
  online: boolean;
  state: string;
  proof?: Receipt;
  limitation: string;
  update: (p: Project) => void;
  restore: (p: Project) => void;
  close: () => void;
  history: () => void;
  inspect: () => Promise<void>;
};
export function Center({
  project,
  panel,
  close,
  update,
  restore,
  online,
  state,
  proof,
  limitation,
  inspect,
  history,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, show] = useState("");
  const [draft, edit] = useState(project);
  const [players, changePlayers] = useState(project.spec.players.join(", "));
  const [versions, list] = useState<Snapshot[]>([]);
  const [pending, setPending] = useState(false);
  const [thumb, setThumb] = useState("");
  const spec = draft.spec;
  const templateCover =
    draft.files[
      "games/" +
        spec.source +
        "/assets/public/game-covers/" +
        spec.source +
        ".png"
    ];
  const picture = spec.cover ? draft.files[spec.cover] : templateCover;
  useEffect(() => {
    if (!picture) {
      setThumb("");
      return;
    }
    const url = URL.createObjectURL(new Blob([new Uint8Array(picture)]));
    setThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);
  useEffect(() => {
    dialog.current?.showModal();
    if (panel === "versions")
      void historyFor(project.spec.id)
        .then(list)
        .catch((e) => show(e.message));
  }, [panel, project.spec.id]);
  const run = async (fn: () => Promise<void>) => {
    if (pending) return;
    show("");
    setPending(true);
    try {
      await fn();
    } catch (e) {
      show((e as Error).message);
    } finally {
      setPending(false);
    }
  };
  const problem = issue(project);
  const change = (name: string, value: string) =>
    edit(editSpec(draft, { ...spec, [name]: value }));
  const save = () => {
    const counts = players
      .trim()
      .split(/[,，、\s]+/)
      .map(Number);
    const p = editSpec(draft, { ...spec, players: counts });
    const reason = issue(p);
    if (reason) return show(reason);
    update({ ...p, selected: project.selected });
  };
  const heading = {
    settings: "基本配置",
    versions: "版本管理",
    release: "发布清单",
  }[panel];
  const checked = !!proof?.report && proof.digest === proof.report.sha256;
  const checks = [
    ["作品配置", problem || spec.title + " · " + spec.version, !problem],
    [
      "宿主兼容性",
      limitation ||
        (spec.source === "realtime"
          ? "即时对战 · 接口 v"
          : "非即时对战 · 接口 v") + spec.api,
      !limitation,
    ],
    [
      "平台验证",
      checked
        ? "验证通过 · " + proof?.report?.checks.length + " 项检查"
        : online
          ? state
          : "构建节点未连接",
      checked,
    ],
    [
      "原包复验",
      proof?.report?.checks.includes("bundle.rebuild")
        ? "复验通过"
        : "提交审核时执行",
      !!proof?.report?.checks.includes("bundle.rebuild"),
    ],
    [
      "人工审核",
      proof?.status === "published"
        ? "已通过"
        : proof?.status === "pending"
          ? "待审核"
          : "尚未提交",
      proof?.status === "published",
    ],
  ] as const;
  return (
    <dialog
      ref={dialog}
      className="st-center"
      onCancel={close}
      aria-labelledby="st-center-title"
    >
      <div className="st-head">
        <h2 id="st-center-title">{heading}</h2>
        <button
          className="jv-secondary"
          data-studio="close-panel"
          aria-label="关闭面板"
          onClick={close}
        >
          <X />
        </button>
      </div>
      {panel === "settings" && (
        <form
          className="st-settings"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="st-cover-picker">
            {thumb ? (
              <img src={thumb} alt="当前封面" />
            ) : (
              <StarterMark source={spec.source} />
            )}
            <label>
              游戏封面
              <select
                data-spec="cover"
                value={spec.cover ?? ""}
                onChange={(e) => change("cover", e.target.value)}
              >
                <option value="">
                  {templateCover ? "沿用模板封面" : "默认封面"}
                </option>
                {Object.keys(spec.artwork ?? {}).map((path) => (
                  <option key={path} value={path}>
                    {path.split("/").at(-1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="jv-secondary">
              上传封面
              <input
                aria-label="上传封面"
                hidden
                type="file"
                accept=".jpg,.jpeg,.png,.webp"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (f && confirm("确认拥有这张图片的 MITNC-1.0 分发授权？"))
                    void run(async () => {
                      const p = await addImage(draft, f);
                      edit(editSpec(p, { ...p.spec, cover: p.selected }));
                    });
                }}
              />
            </label>
          </div>
          {(["title", "id", "version"] as const).map((name) => (
            <label key={name}>
              {{ title: "作品名称", id: "作品 ID", version: "版本" }[name]}
              <input
                required
                value={spec[name]}
                onChange={(e) => change(name, e.target.value)}
              />
            </label>
          ))}
          <label>
            支持人数
            <input
              data-spec="players"
              value={players}
              placeholder="例如 2, 4"
              onChange={(e) => changePlayers(e.target.value)}
            />
          </label>
          {(["description", "guide", "brief"] as const).map((name) => (
            <label key={name} className="st-wide">
              {
                {
                  description: "作品介绍",
                  guide: "玩法速查",
                  brief: "给 AI 的任务书",
                }[name]
              }
              <textarea
                data-spec={name}
                value={spec[name] ?? ""}
                rows={name === "brief" ? 4 : 2}
                placeholder={
                  name === "brief"
                    ? "写下玩法边界、禁止改动的文件和验收条件。随工程保存，不在商店公开。"
                    : undefined
                }
                maxLength={
                  name === "brief" ? 4000 : name === "guide" ? 1500 : 220
                }
                onChange={(e) => change(name, e.target.value)}
              />
            </label>
          ))}
          <div className="st-wide st-actions">
            <button
              type="submit"
              className="jv-primary"
              data-studio="save-settings"
              disabled={pending}
            >
              保存配置
            </button>
            <button className="jv-secondary" type="button" onClick={close}>
              取消
            </button>
          </div>
        </form>
      )}
      {panel === "versions" && (
        <>
          <div className="st-toolbar">
            <h3>
              {spec.title} · {spec.version}
            </h3>
            <button
              className="jv-primary"
              data-studio="snapshot"
              disabled={pending}
              onClick={() =>
                void run(async () => {
                  if (problem) throw Error(problem);
                  const bytes = pack(project);
                  const digest = await checksum(bytes);
                  const entry = {
                    id: spec.id,
                    version: spec.version,
                    digest,
                    bytes,
                    saved: Date.now(),
                  };
                  list(await historyFor(spec.id, entry));
                })
              }
            >
              <History />
              保存本机快照
            </button>
          </div>
          <p>快照只保存在本机。恢复会创建新草稿，并保留当前工程。</p>
          {online && (
            <button className="jv-secondary" onClick={history}>
              查看平台版本与审核
            </button>
          )}
          {versions.map((v) => (
            <div className="st-row" key={v.digest}>
              <div>
                <strong>{v.version}</strong>
                <p>
                  {new Date(v.saved).toLocaleString()} · {v.digest.slice(0, 12)}
                </p>
              </div>
              <button
                className="jv-secondary"
                disabled={pending}
                data-studio="restore"
                onClick={() =>
                  void run(async () => {
                    if ((await checksum(v.bytes)) !== v.digest)
                      throw Error("历史快照已损坏");
                    const p = unpack(v.bytes);
                    if (p.spec.id !== v.id || p.spec.version !== v.version)
                      throw Error("快照与当前作品不匹配");
                    await drafts("put", project);
                    restore(p);
                  })
                }
              >
                恢复为副本
              </button>
              <button
                aria-label="导出该版本"
                className="jv-secondary"
                onClick={() =>
                  download(spec.id + "-" + v.version + ".zip", v.bytes)
                }
              >
                <Download />
              </button>
            </div>
          ))}
        </>
      )}
      {panel === "release" && (
        <div data-checklist>
          {checks.map(([label, value, done]) => (
            <div key={label} className="st-row">
              <strong>
                {done ? <CheckCircle2 /> : <Circle />}
                {label}
              </strong>
              <span>{value}</span>
            </div>
          ))}
          {online && (
            <button className="jv-secondary" onClick={history}>
              查看审核记录
            </button>
          )}
          {online && !checked && (
            <button
              className="jv-primary"
              disabled={!!problem}
              onClick={() => void inspect()}
            >
              验证工程
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
