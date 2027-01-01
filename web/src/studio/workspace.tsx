import { useEffect, useRef, useState } from "react";
import {
  FilePlus2,
  ImagePlus,
  Archive,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronRight,
  CodeXml,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  FolderUp,
  Gamepad2,
  HardDrive,
  History,
  Image,
  LoaderCircle,
  Play,
  RefreshCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { strToU8, strFromU8 } from "fflate";
import { StudioFrame } from "../game-api/studio-frame";
import { workspaceFileEditable } from "./file-policy";
import type { GameRoom } from "../game-api/module";
import type { ComponentType } from "react";
import {
  addImage,
  addSource,
  binary,
  checksum,
  download,
  drafts,
  safeText,
  type Portable,
  type Intent,
  type Kit,
  type Release,
  editSpec,
  pack,
  promptFor,
  response,
  unpack,
  type Entry,
  type Project,
  type Receipt,
  type Status,
  type Template,
} from "./project";
import "./workspace.css";
import { Center, StarterMark, starters, type Panel } from "./center";
import { Playtest, type Trial } from "./playtest";
import {
  FluencyReport,
  FailureEvidence,
  type FluencyMetrics,
} from "./fluency-report";

type Page =
  | "library"
  | "local"
  | "editor"
  | "prompt"
  | "records"
  | "preview"
  | "playtest";
const labels: Record<Status, string> = {
  editing: "待验证",
  checking: "隔离验证中",
  checked: "验证通过",
  submitting: "平台复验中",
  pending: "待审核",
  published: "已发布",
  failed: "未通过",
  rejected: "已退回",
};
const projectNote = (item: Template) => {
  if (!item.limitation) return "";
  if (item.source === "conquest")
    return "原工程的自动对局测试用时较长，当前无法完成验证。";
  if (item.source === "snooker")
    return "原工程的电脑玩家思考时间过长，当前无法完成验证。";
  if (item.source === "starfort")
    return "这款游戏需要在浏览器里保存数据，工作室暂不支持此功能。";
  return item.limitation;
};
const size = (n: number) =>
  n < 1048576 ? Math.ceil(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB";
const fmt = (s: string) => s.split("/").at(-1);
const media = /\.(?:png|webp|jpeg|jpg|wav|ogg|mp3|svg|gz)$/i;
const audio = /\.(?:wav|mp3|ogg)$/i;
function Asset({ data, name }: { data: Uint8Array; name: string }) {
  const [url, setURL] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(data)]));
    setURL(url);
    return () => URL.revokeObjectURL(url);
  }, [data]);
  return (
    <div className="st-asset">
      {audio.test(name) ? (
        <audio src={url} controls />
      ) : name.endsWith(".gz") ? (
        <Archive size={46} />
      ) : (
        <img src={url} alt={fmt(name)} />
      )}
      <span>
        {fmt(name)} · {size(data.length)}
      </span>
    </div>
  );
}
export default function Studio({
  user,
  login,
  art: Art,
  portable,
  release,
}: {
  user?: string;
  login: () => void;
  art: ComponentType<{ kind: string }>;
  portable?: Portable;
  release?: Release;
}) {
  const [page, go] = useState<Page>("library");
  const [panel, setPanel] = useState<Panel>();
  const [trial, setTrial] = useState<Trial>();
  const [joining, setJoining] = useState(false);
  const [code, setCode] = useState("");
  const [sizeChoice, setSizeChoice] = useState(0);
  const enterTest = (digest?: string) =>
    void perform("正在连接内测房间", async () => {
      const current = await response<Trial>(
        "playtest",
        digest
          ? { mode: "create", digest, players: sizeChoice }
          : { mode: "join", code: code.trim() },
      );
      setTrial(current);
      setJoining(false);
      setCode("");
      go("playtest");
    });
  const [list, setList] = useState<Template[]>(portable?.templates ?? []);
  const [pipeline, setPipeline] = useState(false);
  const [online, setOnline] = useState(false);
  const [staticRelease, setStaticRelease] = useState<Release>();
  const [kit, setKit] = useState<Kit>();
  const installers = useRef<HTMLDialogElement>(null);
  const [intent, choose] = useState<Intent>("develop");
  const [result, evidence] = useState<Record<string, unknown>>();
  const [diagnostic, diagnose] = useState("");
  const [local, setLocal] = useState<Project[]>([]);
  const [records, setRecords] = useState<Entry[]>([]);
  const [recordID, setRecordID] = useState("");
  const visibleRecords = records.filter(
    (row) => !recordID || row.project === recordID,
  );
  const remoteOnly = online
    ? records.filter(
        (r, i) =>
          r.author === user &&
          !local.some((p) => p.spec.id === r.project) &&
          records.findIndex(
            (v) => v.project === r.project && v.author === user,
          ) === i,
      )
    : [];
  const [project, setProject] = useState<Project>();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [error, showError] = useState("");
  const [goal, setGoal] = useState("");
  const [copied, copy] = useState(false);
  const [status, stage] = useState<Status>("editing");
  const [proof, certify] = useState<Receipt>();
  const [working, wait] = useState("");
  const [saveState, save] = useState("");
  const [room, play] = useState<GameRoom>();
  const [isAdmin, admin] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const artwork = useRef<HTMLInputElement>(null);
  const [creating, create] = useState(false);
  const [fileName, rename] = useState("");
  const active = useRef(0);
  const checked = useRef<Uint8Array | undefined>(undefined);
  const [progress, progressText] = useState("");
  const [entry, openEntry] = useState<Entry>();
  const [notes, note] = useState<Record<string, string>>({});
  const preview = entry ?? proof;
  const busy = !!working || status === "checking" || status === "submitting";
  const update = (p: Project) => {
    active.current++;
    setProject({ ...p, updated: Date.now() });
    certify(undefined);
    checked.current = undefined;
    stage("editing");
    evidence(undefined);
    diagnose("");
    showError("");
    save("正在保存");
  };
  const select = (p: Project) => {
    setSizeChoice(0);
    setPanel(undefined);
    update(p);
    create(false);
    rename("");
    go("editor");
    setGoal("");
    setQuery("");
    openEntry(undefined);
  };
  const perform = async (label: string, fn: () => Promise<void>) => {
    wait(label);
    showError("");
    try {
      await fn();
    } catch (e) {
      showError((e as Error).message);
    } finally {
      wait("");
    }
  };
  const refresh = async () => {
    if (portable) return;
    const data = await response<{
      templates: Template[];
      kit?: Kit;
      pipeline?: string;
      online: boolean;
      available?: string[];
    }>("templates");
    setOnline(data.online);
    setPipeline(data.pipeline === "github");
    if (!data.online && release) {
      const permitted = release.templates.filter(
        (row) =>
          starters.has(row.source) || data.available?.includes(row.source),
      );
      setList(permitted);
      setKit(
        permitted.length === release.templates.length ? release.kit : undefined,
      );
      setStaticRelease(release);
      return;
    }
    const matches =
      release &&
      release.distributed &&
      data.templates.length === release.templates.length &&
      release.templates.every((row) =>
        data.templates.some(
          (item) => item.source === row.source && item.digest === row.digest,
        ),
      );
    setStaticRelease(matches ? release : undefined);
    setList(data.templates);
    setKit(matches ? release?.kit : data.kit);
  };
  const getWindowsApp = () => {
    if (!staticRelease) return;
    const id = "windows-x86_64";
    const system = staticRelease.apps.platforms[id];
    installers.current?.close();
    void perform("正在下载并校验工作室", async () => {
      const bytes = await staticRelease.get(system);
      download("Joyverse-Studio-" + system.version + "-" + id + ".zip", bytes);
    });
  };
  const transfer = () => {
    if (!project || !portable) return;
    exportZip();
    if (portable.site)
      window.open(portable.site + "/#sdk", "_blank", "noopener,noreferrer");
  };
  useEffect(() => {
    void perform("正在读取开放工程", refresh);
  }, []);
  useEffect(() => {
    if (!project) return;
    const timer = setTimeout(() => {
      void drafts("put", project)
        .then(() => save("已保存到本机"))
        .catch(() => save("本机空间不足，请导出"));
    }, 280);
    return () => clearTimeout(timer);
  }, [project]);
  useEffect(() => {
    if (page === "local" && (online || pipeline) && user)
      void response<{ items: Entry[] }>("entries")
        .then((r) => setRecords(r.items))
        .catch((e) => showError(e.message));
    if (page === "local")
      void drafts("list")
        .then((rows) => setLocal(rows.sort((a, b) => b.updated - a.updated)))
        .catch((e) => showError(e.message));
  }, [page, online, pipeline, user]);
  const viewHistory = (id: string) =>
    void perform("正在读取记录", async () => {
      if (!user) {
        login();
        return;
      }
      const rows = await response<{
        items: Entry[];
        reviewer: boolean;
        jobs?: {
          project: string;
          title: string;
          author: string;
          digest: string;
          version: string;
          status: string;
          reason: string;
          evidence?: boolean;
          performance?: FluencyMetrics[];
        }[];
      }>("entries");
      setRecordID(id);
      admin(rows.reviewer);
      setRecords(
        rows.items.concat(
          (rows.jobs ?? [])
            .filter((row) => row.status === "failed")
            .map((row) => ({
              ...row,
              status: "failed" as const,
              identity: "",
              canReview: false,
              failurePerformance: row.performance,
            })),
        ),
      );
      go("records");
    });
  const showRecords = () => viewHistory("");
  const catalog = (row: Template, onlyDownload: boolean) =>
    void perform("核对 " + row.title + " 工程", async () => {
      const bytes = portable
        ? Uint8Array.from(atob(portable.archives[row.source]), (char) =>
            char.charCodeAt(0),
          )
        : staticRelease
          ? await staticRelease.get(row)
          : await binary("templates/" + row.source, row.digest);
      if ((await checksum(bytes)) !== row.digest)
        throw Error("工程摘要不一致，请重新下载工作室");
      if (onlyDownload) {
        download(row.title + "-" + row.version + ".zip", bytes);
        return;
      }
      const p = unpack(bytes);
      select(
        editSpec(p, {
          ...p.spec,
          id: p.spec.source + "_" + crypto.randomUUID().slice(0, 6),
          title: starters.has(p.spec.source)
            ? "未命名游戏"
            : p.spec.title + " · 创作版",
        }),
      );
    });
  const verify = async (submit = false) => {
    if (!project || busy || !online || project.spec.sourceOnly) return;
    if (!user) {
      login();
      return;
    }
    setSizeChoice(0);
    const token = active.current;
    const previous = proof;
    showError("");
    stage(submit ? "submitting" : "checking");
    progressText(
      submit
        ? "平台正在独立复验同一份 ZIP"
        : "正在运行隔离构建、对局和设备检查",
    );
    let digest = "";
    evidence(undefined);
    diagnose("");
    try {
      const raw = submit ? checked.current : pack(project);
      if (!raw) throw Error("请重新验证");
      digest = await checksum(raw);
      if (submit && previous?.digest !== digest)
        throw Error("工程已更改，请重新验证");
      const receipt = await response<Receipt>(
        submit ? "submit/" + digest : "check",
        raw,
      );
      if (receipt.digest !== digest) throw Error("服务器回传的工程摘要不一致");
      if (token !== active.current) return;
      checked.current = raw;
      certify(receipt);
      evidence({ passed: true, ...receipt });
      stage(receipt.status);
    } catch (e) {
      if (token === active.current) {
        const message = safeText((e as Error).message);
        const path =
          message.match(
            /(?:games\/[^/\s]+\/)?(?:web|server)\/[\w./-]+\.(?:go|tsx?|css)/,
          )?.[0] || project.selected;
        const code =
          message.match(
            /(?:project|bundle|build|device|sandbox|room|publish|host)\.[a-z]+/,
          )?.[0] ?? "studio.request";
        evidence({
          passed: false,
          digest,
          path,
          code,
          expected: "所有必测项均通过并匹配当前原包",
          diagnostic: message,
          retry: "修正后重新导入同一目录结构的 ZIP，点击验证工程",
        });
        diagnose(message);
        showError(message);
        stage("failed");
        certify(undefined);
        checked.current = undefined;
      }
    }
  };
  const pick = (file: string) => {
    if (project) setProject({ ...project, selected: file });
  };
  const start = (hash: string, mode = "start", action?: unknown) =>
    perform("同步试运行", async () => {
      const current = await response<GameRoom>("try/" + hash, {
        mode,
        action,
        version: room?.version,
      });
      play(current);
      go("preview");
    });
  const back = () => {
    if (page === "preview" && preview) {
      void response("try/" + preview.digest, { mode: "stop" }).catch(() => {});
      play(undefined);
    }
    copy(false);
    go(entry ? "records" : "editor");
    openEntry(undefined);
  };
  const review = (item: Entry, approve: boolean) =>
    void perform("保存审核结论", async () => {
      const reason = notes[item.digest] ?? "";
      if (!approve && !reason.trim()) {
        throw Error("请填写退回原因");
      }
      await response("review/" + item.digest, {
        digest: item.digest,
        approve,
        reason,
      });
      note({ ...notes, [item.digest]: "" });
      openEntry(undefined);
      const result = await response<{ items: Entry[] }>("entries");
      setRecords(result.items);
    });
  const navigation = (target: Page) => {
    if (page === "preview") back();
    setPanel(undefined);
    if (target === "records") {
      showRecords();
      return;
    }
    if (project && target === "local")
      void drafts("put", project)
        .then(() => go("local"))
        .catch(() => showError("保存失败，请先导出 ZIP"));
    else go(target);
    openEntry(undefined);
  };
  const filter = list.filter((row) =>
    (row.title + row.source)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const selected = project?.selected ?? "";
  const contents = project?.files[selected];
  const paths = Object.keys(project?.files ?? {})
    .filter((name) => name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => {
      const order = (name: string) =>
        name === "studio.json"
          ? 0
          : name.includes("/web/")
            ? 1
            : name.includes("/server/")
              ? 2
              : name.includes("/assets/")
                ? 4
                : 3;
      return order(a) - order(b) || a.localeCompare(b);
    });
  const realtime = project?.spec.source === "realtime";
  const canInvite =
    !realtime && online && project?.spec.players.some((n) => n >= 2);
  const original = list.find((item) => item.source === project?.spec.source);
  const limitation = original ? projectNote(original) : "";
  const prompt = project
    ? promptFor(project, goal, diagnostic, intent, limitation)
    : "";
  const exportZip = () => {
    if (project)
      download(
        project.spec.id + "-" + project.spec.version + ".zip",
        checked.current ?? pack(project),
      );
  };
  const alert = error && (
    <div className="st-error" role="alert">
      <pre>{error}</pre>
      <button aria-label="关闭错误" onClick={() => showError("")}>
        <X />
      </button>
    </div>
  );
  const fields =
    project &&
    (["title", "id", "version"] as const).map((field) => (
      <label key={field}>
        <span>
          {{ title: "作品名称", id: "作品 ID", version: "版本" }[field]}
        </span>
        <input
          data-spec={field}
          disabled={busy}
          value={project.spec[field]}
          onChange={(e) =>
            update(
              editSpec(project, { ...project.spec, [field]: e.target.value }),
            )
          }
        />
      </label>
    ));
  return (
    <div className="studio" data-sdk-distribution data-studio-state={status}>
      <input
        type="file"
        accept=".zip"
        hidden
        ref={input}
        data-import-project
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file)
            void perform("打开工程", async () => {
              if (file.size > 24 * 1024 * 1024) throw Error("工程超过 24 MB");
              select(unpack(new Uint8Array(await file.arrayBuffer())));
            });
        }}
      />
      {kit && staticRelease && (
        <dialog
          ref={installers}
          className="st-install"
          aria-labelledby="st-install-title"
        >
          <div className="st-head">
            <h2 id="st-install-title">下载工作室</h2>
            <button
              type="button"
              className="jv-secondary"
              onClick={() => installers.current?.close()}
              aria-label="关闭下载窗口"
            >
              <X />
            </button>
          </div>
          <p>
            v{staticRelease.apps.version} · 用自己的 AI
            编辑本地工程，在工作室里检查、试运行和打包。
          </p>
          {(["macos-aarch64", "windows-x86_64"] as const).map((id) => {
            const mac = id === "macos-aarch64";
            const app = staticRelease.apps.platforms[id];
            return (
              <article key={id}>
                <div className="st-head">
                  <strong>
                    {mac ? "macOS · Apple 芯片" : "Windows · x64"}
                  </strong>
                  {mac ? (
                    <a
                      className="jv-primary"
                      data-studio-os={id}
                      href={staticRelease.apps.platforms["macos-aarch64"].href}
                      download={
                        staticRelease.apps.platforms["macos-aarch64"].file
                      }
                      onClick={() => installers.current?.close()}
                    >
                      <Download />
                      DMG · {size(app.bytes)}
                    </a>
                  ) : (
                    <button
                      className="jv-primary"
                      data-studio-os={id}
                      disabled={busy}
                      onClick={getWindowsApp}
                    >
                      <Download />
                      ZIP · {size(app.bytes)}
                    </button>
                  )}
                </div>
                <p>
                  {mac
                    ? "macOS 13 及以上。打开 DMG，将 Joyverse Studio 拖入「应用程序」。"
                    : "解压整个文件夹，双击 Studio.exe。试运行游戏需要系统 WebView2。"}
                </p>
                <details className="st-kit">
                  <summary>校验信息</summary>
                  <code>SHA-256 {app.sha256}</code>
                  <code>Ed25519 {app.signature}</code>
                  <code>SPKI {kit.packageKey}</code>
                </details>
              </article>
            );
          })}
          <p>应用使用项目独立签名，系统可能提示开发者未验证。</p>
        </dialog>
      )}
      <div className="st-head">
        <div>
          <h1>工作室</h1>
          <span className="st-version">
            {portable ? "v" + portable.version : "游戏开发 · Go + React"}
          </span>
        </div>
        <div className="st-actions">
          {kit && staticRelease && (
            <button
              data-studio="download"
              className="jv-secondary"
              disabled={busy}
              onClick={() => installers.current?.showModal()}
            >
              <Download />
              下载工作室
            </button>
          )}
          {import.meta.env.DEV && kit && !staticRelease && (
            <button
              data-studio="portable"
              className="jv-secondary"
              disabled={busy}
              onClick={() =>
                void perform("正在导出网页副本", async () =>
                  download(
                    "Studio-Web.zip",
                    await binary("templates/kit.zip", kit.sha256),
                  ),
                )
              }
            >
              导出网页副本
            </button>
          )}
          <button
            data-studio="import"
            className="jv-primary"
            disabled={busy || page === "playtest"}
            onClick={() => input.current?.click()}
          >
            <FolderUp />
            导入工程
          </button>
        </div>
      </div>
      {page !== "playtest" && (
        <nav className="st-nav">
          <button
            disabled={busy}
            onClick={() => navigation("library")}
            aria-pressed={page === "library"}
          >
            <BookOpen />
            新建游戏
          </button>
          <button
            disabled={busy}
            onClick={() => navigation("local")}
            aria-pressed={page === "local"}
          >
            <HardDrive />
            我的游戏
          </button>
          {project && (
            <button
              disabled={busy}
              onClick={() => navigation("editor")}
              aria-pressed={["editor", "prompt", "preview"].includes(page)}
            >
              <CodeXml />
              编辑器
            </button>
          )}
          {(online || pipeline) && (
            <button
              data-studio="records"
              disabled={busy}
              onClick={() => navigation("records")}
              aria-pressed={page === "records"}
            >
              <History />
              提交与审核
            </button>
          )}
          {online && (
            <button
              data-studio="join-test"
              disabled={busy}
              onClick={() => (user ? setJoining(!joining) : login())}
            >
              <Gamepad2 />
              加入内测
            </button>
          )}
        </nav>
      )}
      {joining && page !== "playtest" && (
        <form
          className="st-join"
          onSubmit={(e) => {
            e.preventDefault();
            enterTest();
          }}
        >
          <input
            data-playtest-code
            aria-label="内测邀请码"
            placeholder="输入作者提供的内测邀请码"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={24}
          />
          <button
            className="jv-primary"
            data-studio="join-confirm"
            disabled={busy || !code.trim()}
          >
            加入
          </button>
          <button
            className="jv-secondary"
            type="button"
            onClick={() => setJoining(false)}
          >
            取消
          </button>
        </form>
      )}
      {page === "playtest" && trial && (
        <Playtest
          initial={trial}
          exit={(message) => {
            setTrial(undefined);
            go(project ? "editor" : "library");
            showError(message);
          }}
        />
      )}
      {page !== "editor" && alert}
      {page === "library" && (
        <div data-studio-home>
          <div className="st-starters">
            {list
              .filter((row) => starters.has(row.source))
              .map((row) => (
                <article data-template={row.source} key={row.source}>
                  <button disabled={busy} onClick={() => catalog(row, false)}>
                    <StarterMark source={row.source} />
                    <span>
                      <strong>{row.title}</strong>
                      <small>
                        {row.source === "blank"
                          ? "平台接口、AI 说明与测试骨架"
                          : row.source === "turnbased"
                            ? "可试运行 · 双人取石示例"
                            : "即时对战 · 在桌面工作室试运行"}
                      </small>
                    </span>
                    <ArrowRight />
                  </button>
                </article>
              ))}
          </div>
          <div className="st-toolbar">
            <div>
              <h2>从现有游戏开始</h2>
              <p>
                {portable
                  ? "工程可离线编辑，导出 ZIP 后可在工作室中继续开发。"
                  : "工程包含 Go 规则、React 界面、测试、素材和许可。"}
              </p>
            </div>
            <label className="st-search">
              <Search />
              <input
                type="search"
                placeholder="搜索游戏"
                aria-label="搜索公开工程"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          </div>
          {!portable && !online && (
            <p className="st-offline">
              {pipeline
                ? "在桌面工作室点击「提交审核」。平台复验通过后，可在这里查看审核记录。"
                : "在线验证与提交暂未开放。可在桌面工作室本机检查和试运行。"}
            </p>
          )}
          <div className="st-grid">
            {filter
              .filter((row) => !starters.has(row.source))
              .map((row) => (
                <article key={row.source} data-template={row.source}>
                  <button
                    className="st-cover"
                    disabled={busy}
                    onClick={() => catalog(row, false)}
                  >
                    <Art kind={row.source} />
                  </button>
                  <div className="st-info">
                    <h3>{row.title}</h3>
                    {row.limitation ? (
                      <details className="st-limits">
                        <summary>
                          {row.sourceOnly ? "源码工程" : "原版需适配"}
                        </summary>
                        <p>{projectNote(row)}</p>
                      </details>
                    ) : (
                      <p>
                        {online
                          ? "可验证并提交"
                          : pipeline
                            ? "支持桌面提交"
                            : "支持本机验收"}
                      </p>
                    )}
                    <p>
                      {row.files} 个文件 · {row.assets} 份素材 ·{" "}
                      {size(row.bytes)}
                    </p>
                    <div className="st-actions">
                      <button
                        disabled={busy}
                        className="jv-secondary"
                        onClick={() => catalog(row, false)}
                      >
                        创建副本 <ArrowRight />
                      </button>
                      <button
                        disabled={busy}
                        data-download
                        title={row.sourceOnly ? "下载源码工程" : "下载完整工程"}
                        aria-label={
                          "下载" +
                          row.title +
                          (row.sourceOnly ? "源码工程" : "完整工程")
                        }
                        onClick={() => catalog(row, true)}
                      >
                        <Download />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
          </div>
          {!filter.length && !busy && (
            <div className="st-empty">
              <FolderOpen size={38} />
              <h3>{list.length ? "没有匹配的工程" : "未获取到公开工程"}</h3>
              <button
                className="jv-secondary"
                onClick={() => {
                  setSearch("");
                  void perform("读取目录", refresh);
                }}
              >
                重新加载
              </button>
            </div>
          )}
        </div>
      )}
      {page === "local" && (
        <div>
          <div className="st-toolbar">
            <h2>我的游戏</h2>
            <button
              className="jv-primary"
              onClick={() => navigation("library")}
            >
              新建游戏
            </button>
          </div>
          {!local.length && !remoteOnly.length && (
            <div className="st-empty">
              <FolderOpen />
              <p>创建副本或导入 ZIP 后，编辑内容将保留在当前设备。</p>
            </div>
          )}
          {remoteOnly.map((item) => (
            <div className="st-row" key={item.digest}>
              <History />
              <div>
                <h3>{item.title}</h3>
                <p>
                  {item.project} · {item.version} · {labels[item.status]}
                </p>
              </div>
              <button
                className="jv-secondary"
                data-project-history={item.project}
                onClick={() => viewHistory(item.project)}
              >
                平台版本
              </button>
            </div>
          ))}
          {local.map((item) => (
            <div key={item.key} className="st-row">
              {starters.has(item.spec.source) ? (
                <StarterMark source={item.spec.source} />
              ) : (
                <Art kind={item.spec.source} />
              )}
              <div>
                <h3>{item.spec.title}</h3>
                <p>
                  {item.spec.version} ·{" "}
                  {new Date(item.updated).toLocaleString()} · {item.spec.id} ·
                  本机草稿
                </p>
              </div>
              {online &&
                records
                  .filter(
                    (r) => r.project === item.spec.id && r.author === user,
                  )
                  .slice(0, 1)
                  .map((r) => (
                    <button
                      className="jv-secondary"
                      key={r.digest}
                      data-project-history={r.project}
                      onClick={() => viewHistory(r.project)}
                    >
                      平台 {r.version} · {labels[r.status]}
                    </button>
                  ))}
              <button className="jv-secondary" onClick={() => select(item)}>
                打开
              </button>
              <button
                aria-label="删除草稿"
                onClick={async () => {
                  if (confirm("确认删除这份本机草稿？")) {
                    await drafts("delete", item);
                    if (item.key === project?.key) setProject(undefined);
                    setLocal(local.filter((p) => p.key !== item.key));
                  }
                }}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </div>
      )}
      {page === "editor" && project && (
        <div className="st-editor">
          <div className="st-toolbar st-spec">
            {fields}
            <div className="st-actions">
              <button
                className="jv-secondary"
                data-studio="prompt"
                disabled={busy}
                onClick={() => {
                  copy(false);
                  choose(diagnostic ? "fix" : "develop");
                  go("prompt");
                }}
              >
                <Sparkles />
                AI 提示词
              </button>
              <button
                className="jv-secondary"
                data-studio="export"
                disabled={busy}
                onClick={exportZip}
              >
                <Download />
                导出 ZIP
              </button>
            </div>
          </div>
          <div className="st-center-tabs">
            {(["settings", "versions", "release"] as const).map((name) => (
              <button
                key={name}
                className="jv-secondary"
                data-studio={name}
                disabled={busy}
                onClick={() => setPanel(name)}
              >
                {
                  {
                    settings: "基本配置",
                    versions: "版本管理",
                    release: "发布清单",
                  }[name]
                }
              </button>
            ))}
            {proof && canInvite && (
              <>
                {project.spec.players.filter((n) => n >= 2).length > 1 && (
                  <select
                    aria-label="内测人数"
                    value={
                      sizeChoice || project.spec.players.find((n) => n >= 2)
                    }
                    onChange={(e) => setSizeChoice(Number(e.target.value))}
                  >
                    {project.spec.players
                      .filter((n) => n >= 2)
                      .map((n) => (
                        <option key={n} value={n}>
                          {n} 人
                        </option>
                      ))}
                  </select>
                )}
                <button
                  className="jv-secondary"
                  disabled={busy}
                  data-studio="invite"
                  onClick={() => enterTest(proof.digest)}
                >
                  <Gamepad2 />
                  邀请内测
                </button>
              </>
            )}
          </div>
          {panel && (
            <Center
              project={project}
              panel={panel}
              online={online && !project.spec.sourceOnly}
              proof={proof}
              history={() => {
                setPanel(undefined);
                viewHistory(project.spec.id);
              }}
              state={labels[status]}
              limitation={limitation}
              close={() => setPanel(undefined)}
              update={(p) => {
                update(p);
                setPanel(undefined);
              }}
              restore={select}
              inspect={async () => {
                setPanel(undefined);
                await verify();
              }}
            />
          )}
          <div className="st-split">
            <aside className="st-files" data-creating={creating}>
              <div className="st-file-actions">
                <label className="st-search">
                  <Search />
                  <input
                    type="search"
                    placeholder="查找文件"
                    aria-label="查找文件"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <button
                  className="st-add"
                  type="button"
                  data-studio="new-file"
                  title="新建代码文件"
                  aria-label="新建代码文件"
                  disabled={busy}
                  onClick={() => {
                    create(!creating);
                    rename("");
                    showError("");
                  }}
                >
                  <FilePlus2 />
                </button>
                <button
                  className="st-add"
                  type="button"
                  title="添加图片"
                  aria-label="添加图片"
                  disabled={busy}
                  onClick={() => artwork.current?.click()}
                >
                  <ImagePlus />
                </button>
                <input
                  hidden
                  type="file"
                  accept=".png,.webp,.jpg,.jpeg"
                  data-artwork
                  ref={artwork}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (
                      !file ||
                      !confirm("请确认你有权将此图片按 MITNC-1.0 随工程分发。")
                    )
                      return;
                    void perform("登记图片", async () => {
                      const next = await addImage(project, file);
                      setQuery("");
                      update(next);
                    });
                  }}
                />
              </div>
              {creating && (
                <form
                  className="st-create"
                  onSubmit={(e) => {
                    e.preventDefault();
                    try {
                      update(addSource(project, fileName));
                      create(false);
                      setQuery("");
                      rename("");
                    } catch (error) {
                      showError((error as Error).message);
                    }
                  }}
                >
                  <input
                    autoFocus
                    data-file-name
                    aria-label="文件名"
                    placeholder="rules.go"
                    value={fileName}
                    onChange={(e) => rename(e.target.value)}
                  />
                  <button
                    data-studio="create-file"
                    disabled={busy || !fileName.trim()}
                  >
                    创建
                  </button>
                </form>
              )}
              <div className="st-paths">
                {paths.map((name, i) => {
                  const path = name.split("/").slice(0, -1).join("/");
                  const prev = paths[i - 1]?.split("/").slice(0, -1).join("/");
                  return (
                    <div key={name}>
                      {path && path !== prev && (
                        <small>
                          {path.startsWith("games/")
                            ? path.split("/").slice(2).join("/") || path
                            : path}
                        </small>
                      )}
                      <button
                        data-file={name}
                        aria-pressed={selected === name}
                        title={name}
                        onClick={() => pick(name)}
                      >
                        {audio.test(name) ? (
                          <Volume2 />
                        ) : media.test(name) ? (
                          <Image />
                        ) : (
                          <FileCode2 />
                        )}
                        <span>{fmt(name)}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </aside>
            <div className="st-source">
              <div>
                <span title={selected}>{selected}</span>
                <small>{saveState}</small>
              </div>
              {contents &&
                (media.test(selected) ? (
                  <Asset data={contents} name={selected} />
                ) : (
                  <textarea
                    data-code
                    key={selected}
                    aria-label="源码编辑"
                    wrap="off"
                    readOnly={
                      !workspaceFileEditable(selected, project.spec.source) ||
                      busy
                    }
                    spellCheck={false}
                    value={strFromU8(contents)}
                    onChange={(e) => {
                      const value = e.currentTarget.value;
                      const files = {
                        ...project.files,
                        [selected]: strToU8(value),
                      };
                      let spec = project.spec;
                      if (selected === "studio.json")
                        try {
                          const data = JSON.parse(value);
                          if (
                            typeof data.guide === "string" &&
                            typeof data.id === "string" &&
                            typeof data.version === "string" &&
                            typeof data.title === "string" &&
                            data.source === spec.source &&
                            Array.isArray(data.players) &&
                            data.players.every(Number.isInteger)
                          )
                            spec = data;
                        } catch {}
                      update({
                        ...project,
                        changed: [
                          ...new Set([...(project.changed ?? []), selected]),
                        ],
                        raw: undefined,
                        files,
                        spec,
                      });
                    }}
                  />
                ))}
            </div>
          </div>
          {!online || project.spec.sourceOnly ? (
            <div className="st-gate">
              <div>
                <h3>{project.spec.sourceOnly ? "源码工程" : "本机编辑"}</h3>
                <p>
                  {limitation ||
                    (portable
                      ? "导出 ZIP 后可在工作室中继续开发。"
                      : pipeline
                        ? "将网页草稿导入桌面工作室，在工程中点击「提交审核」。"
                        : "在线验证与提交暂未开放，请先导出 ZIP。")}
                </p>
              </div>
              {portable?.site && (
                <button className="jv-primary" onClick={transfer}>
                  <ArrowRight />
                  导出并打开工作室
                </button>
              )}
            </div>
          ) : (
            <div className="st-gate">
              <div>
                <h3>
                  {busy ? (
                    <LoaderCircle className="st-spin" />
                  ) : proof ? (
                    <CheckCheck />
                  ) : (
                    <ShieldCheck />
                  )}
                  {labels[status]}
                </h3>
                <p>
                  {busy
                    ? working || progress
                    : proof?.report
                      ? proof.report.checks.length +
                        " 项通过 · " +
                        proof.report.moves +
                        " 步对局 · " +
                        proof.digest.slice(0, 12)
                      : limitation ||
                        "验证时将完整 ZIP 发送到平台隔离构建，审核通过后才上架。"}
                </p>
              </div>
              <div className="st-actions">
                {result && (
                  <button
                    data-studio="report"
                    className="jv-secondary"
                    onClick={() =>
                      download(
                        project.spec.id + "-report.json",
                        strToU8(JSON.stringify(result, null, 2) + "\n"),
                        "application/json",
                      )
                    }
                  >
                    <Download />
                    报告
                  </button>
                )}
                {proof && realtime && <span>请在桌面工作室试运行</span>}
                {proof && !realtime && (
                  <button
                    className="jv-secondary"
                    disabled={busy}
                    data-studio="preview"
                    onClick={() => void start(proof.digest)}
                  >
                    <Play />
                    试运行
                  </button>
                )}
                <button
                  className="jv-secondary"
                  disabled={busy}
                  data-studio="check"
                  onClick={() => void verify()}
                >
                  <ShieldCheck />
                  {user ? "验证工程" : "登录验证"}
                </button>
                <button
                  className="jv-primary"
                  disabled={status !== "checked" || busy}
                  data-studio="submit"
                  onClick={() => void verify(true)}
                >
                  <Send />
                  提交审核
                </button>
              </div>
            </div>
          )}
          {alert}
          {proof?.report && (
            <details className="st-proof">
              <summary>验收明细</summary>
              <code>SHA-256 {proof.digest}</code>
              <FluencyReport {...proof.report} />
              <div>
                {proof.report.checks.map((key) => (
                  <span key={key}>
                    <Check />
                    {key}
                  </span>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
      {page === "prompt" && project && (
        <div className="st-prompt">
          <button data-studio="back-editor" onClick={back}>
            <ArrowLeft />
            编辑器
          </button>
          <div className="st-toolbar">
            <h2>生成 AI 提示词</h2>
            <button
              className="jv-primary"
              data-studio="copy"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(prompt);
                  copy(true);
                } catch {
                  const field =
                    document.querySelector<HTMLTextAreaElement>(
                      "[data-prompt]",
                    );
                  field?.select();
                  copy(document.execCommand("copy"));
                }
              }}
            >
              {copied ? <Check /> : <Copy />}
              {copied ? "已复制" : "复制提示词"}
            </button>
          </div>
          <div className="st-actions st-intents">
            {(["develop", "fix", "test"] as const).map((id) => (
              <button
                key={id}
                data-studio={"prompt-" + id}
                aria-pressed={intent === id}
                onClick={() => {
                  choose(id);
                  copy(false);
                }}
              >
                {{ develop: "实现需求", fix: "修复错误", test: "补充测试" }[id]}
              </button>
            ))}
          </div>
          <label>
            本次修改目标
            <textarea
              data-goal
              value={goal}
              onChange={(e) => {
                copy(false);
                setGoal(e.target.value);
              }}
              placeholder="例如：增加限时模式，保证重连后计时准确"
            />
          </label>
          <label>
            给你的 AI
            <textarea data-prompt readOnly value={prompt} />
          </label>
        </div>
      )}
      {page === "preview" && room && preview && (
        <div className="st-preview">
          <div className="st-toolbar">
            <button data-studio="back-editor" onClick={back}>
              <ArrowLeft />
              {entry ? "审核" : "编辑器"}
            </button>
            <h3>
              {room.status === "finished"
                ? "对局结束"
                : "玩家 " + (room.you + 1) + " · 第 " + room.version + " 步"}
            </h3>
            <div className="st-actions">
              <button
                className="jv-secondary"
                disabled={busy}
                onClick={() => void start(preview.digest)}
              >
                <RefreshCcw />
                重开
              </button>
              <button
                className="jv-secondary"
                disabled={busy || room.status === "finished"}
                onClick={() => void start(preview.digest, "bot")}
              >
                <Gamepad2 />
                电脑走一步
              </button>
            </div>
          </div>
          <StudioFrame
            digest={preview.digest}
            room={room}
            busy={busy}
            sound={false}
            clock={{ serverNow: Date.now(), receivedAt: performance.now() }}
            act={(action) => start(preview.digest, "action", action)}
          />
        </div>
      )}
      {page === "records" && (
        <div>
          <div className="st-toolbar">
            <h2>{recordID || (isAdmin ? "审核工作台" : "版本与审核")}</h2>
            {recordID && (
              <button className="jv-secondary" onClick={showRecords}>
                全部记录
              </button>
            )}
            <button onClick={() => viewHistory(recordID)}>
              <RefreshCcw />
              刷新
            </button>
          </div>
          {!visibleRecords.length && (
            <div className="st-empty">
              <Archive />
              <p>暂无记录</p>
            </div>
          )}
          {visibleRecords.map((item) => (
            <article
              key={item.digest}
              className="st-entry"
              data-digest={item.digest}
              data-status={item.status}
            >
              <div className="st-row">
                <div>
                  <h3>
                    {item.title} · {item.version}
                  </h3>
                  <p>
                    {item.author} · {item.project} · {item.digest.slice(0, 12)}
                  </p>
                </div>
                <span>{item.active ? "当前正式版" : labels[item.status]}</span>
                {item.status === "published" &&
                  !item.active &&
                  item.author === user && (
                    <button
                      className="jv-secondary"
                      data-studio="activate"
                      disabled={busy}
                      onClick={() => {
                        const current = records.find(
                          (r) => r.project === item.project && r.active,
                        );
                        if (
                          !current ||
                          !confirm(
                            "将 " +
                              item.title +
                              " 的正式版从 " +
                              current.version +
                              " 切换到 " +
                              item.version +
                              "？已开始的对局不受影响。",
                          )
                        )
                          return;
                        void perform("切换正式版", async () => {
                          await response("activate/" + item.digest, {
                            current: current.digest,
                          });
                          const r = await response<{ items: Entry[] }>(
                            "entries",
                          );
                          setRecords(r.items);
                        });
                      }}
                    >
                      切换为正式版
                    </button>
                  )}
                {item.author === user && item.status !== "failed" && (
                  <button
                    className="jv-secondary"
                    disabled={busy}
                    onClick={() =>
                      void perform("打开历史版本", async () =>
                        select(
                          unpack(
                            await binary("source/" + item.digest, item.digest),
                          ),
                        ),
                      )
                    }
                  >
                    打开副本
                  </button>
                )}
                {item.status !== "failed" && (
                  <button
                    className="jv-secondary"
                    disabled={busy}
                    onClick={() =>
                      void perform("读取原包", async () =>
                        download(
                          item.project + "-" + item.version + ".zip",
                          await binary("source/" + item.digest, item.digest),
                        ),
                      )
                    }
                  >
                    <Download />
                    原包
                  </button>
                )}
                {item.status !== "failed" &&
                  (item.report?.realtime ? (
                    <span>请在桌面工作室试运行</span>
                  ) : (
                    <button
                      className="jv-secondary"
                      disabled={busy}
                      onClick={() => {
                        openEntry(item);
                        void start(item.digest);
                      }}
                    >
                      <Play />
                      试运行
                    </button>
                  ))}
              </div>
              {item.reason && <p>{item.reason}</p>}
              {item.status === "failed" &&
                Boolean(item.evidence || item.failurePerformance?.length) && (
                  <FailureEvidence
                    digest={item.digest}
                    evidence={item.evidence}
                    performance={item.failurePerformance}
                  />
                )}
              {item.report && (
                <details className="st-proof">
                  <summary>
                    审核依据 · {item.report.checks.length} 项通过
                  </summary>
                  <code>SHA-256 {item.digest}</code>
                  <code>构建摘要 {item.report.identity}</code>
                  <FluencyReport {...item.report} />
                  <div>
                    {item.report.checks.map((check) => (
                      <span key={check}>
                        <Check />
                        {check}
                      </span>
                    ))}
                  </div>
                </details>
              )}
              {isAdmin && item.status === "pending" && item.canReview && (
                <div className="st-review">
                  <input
                    placeholder="审核意见"
                    aria-label="审核意见"
                    value={notes[item.digest] ?? ""}
                    onChange={(e) =>
                      note({ ...notes, [item.digest]: e.target.value })
                    }
                  />
                  <button
                    disabled={busy || !notes[item.digest]?.trim()}
                    onClick={() => review(item, false)}
                  >
                    退回
                  </button>
                  <button
                    data-approve
                    className="jv-primary"
                    disabled={busy}
                    onClick={() => review(item, true)}
                  >
                    通过并上架
                    <ChevronRight />
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      {working && (
        <div className="st-progress" role="status">
          <LoaderCircle className="st-spin" />
          {working}
        </div>
      )}
    </div>
  );
}
