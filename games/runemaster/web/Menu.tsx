import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import "./menu.css";

export type MenuProps = {
  busy: boolean;
  canRestart: boolean;
  canSave: boolean;
  musicVolumeBasisPoints: number;
  effectVolumeBasisPoints: number;
  panelImage: string;
  buttonImage: string;
  rules: ReactNode;
  notice?: string;
  onContinue: () => void;
  onRestart: () => void | Promise<void>;
  onSave: () => void | Promise<void>;
  onMusicVolume: (volumeBasisPoints: number) => void;
  onEffectVolume: (volumeBasisPoints: number) => void;
};

type MenuPage = "main" | "restart" | "sound" | "rules";

export function Menu({ busy, canRestart, canSave, musicVolumeBasisPoints, effectVolumeBasisPoints, panelImage, buttonImage, rules, notice, onContinue, onRestart, onSave, onMusicVolume, onEffectVolume }: MenuProps) {
  const dialog = useRef<HTMLElement>(null);
  const [page, setPage] = useState<MenuPage>("main");
  const [failure, setFailure] = useState("");
  const musicPercent = Math.min(100, Math.max(0, Math.round(musicVolumeBasisPoints / 100)));
  const effectPercent = Math.min(100, Math.max(0, Math.round(effectVolumeBasisPoints / 100)));
  const buttonStyle: CSSProperties = buttonImage ? { backgroundImage: `url("${buttonImage}")` } : {};
  const visibleNotice = notice || failure;

  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[data-rm-menu-initial]")?.focus({ preventScroll: true });
  }, [page]);

  const selectPage = (next: MenuPage) => {
    setFailure("");
    setPage(next);
  };

  const invoke = async (action: () => void | Promise<void>) => {
    setFailure("");
    try {
      await action();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "操作未能完成，请重试");
    }
  };

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (page === "main") onContinue();
      else selectPage("main");
      return;
    }
    if (event.key !== "Tab" || !dialog.current) return;
    const controls = [...dialog.current.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex='0']")].filter(element => element.getClientRects().length > 0);
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || !last) return;
    if (!dialog.current.contains(document.activeElement) || event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const volume = (value: number, change: (volumeBasisPoints: number) => void) => {
    if (Number.isSafeInteger(value) && value >= 0 && value <= 100) change(value * 100);
  };

  return <div className="rm-menu-overlay" onKeyDown={key}>
    <section ref={dialog} className="rm-menu-dialog" role="dialog" aria-modal="true" aria-label="RuneMaster 游戏菜单" data-rm-menu-page={page} style={panelImage ? { backgroundImage: `url("${panelImage}")` } : undefined}>
      <h2>{page === "main" ? "RuneMaster" : page === "restart" ? "重新开始本局" : page === "sound" ? "声音设置" : "玩法速查"}</h2>
      {visibleNotice && <p className="rm-menu-notice" role="alert">{visibleNotice}</p>}
      {page === "main" && <div className="rm-menu-actions">
        <button type="button" className="rm-menu-action" style={buttonStyle} data-rm-menu-initial onClick={onContinue}>继续游戏</button>
        <button type="button" className="rm-menu-action" style={buttonStyle} disabled={busy || !canRestart} onClick={() => selectPage("restart")}>重新开始本局</button>
        <button type="button" className="rm-menu-action" style={buttonStyle} disabled={busy || !canSave} onClick={() => { void invoke(onSave); }}>保存并退出</button>
        <button type="button" className="rm-menu-action" style={buttonStyle} onClick={() => selectPage("sound")}>声音设置</button>
        <button type="button" className="rm-menu-action" style={buttonStyle} onClick={() => selectPage("rules")}>玩法速查</button>
      </div>}
      {page === "restart" && <>
        <p className="rm-menu-confirmation">当前分数和棋盘将清空，沿用本房间的目标与难度。</p>
        <div className="rm-menu-actions">
          <button type="button" className="rm-menu-action" style={buttonStyle} data-rm-menu-initial onClick={() => selectPage("main")}>取消</button>
          <button type="button" className="rm-menu-action" style={buttonStyle} disabled={busy || !canRestart} onClick={() => { void invoke(onRestart); }}>确认重新开始</button>
        </div>
      </>}
      {page === "sound" && <>
        <div className="rm-menu-volume-controls">
          <label className="rm-menu-volume"><span>音乐 <output>{musicPercent}%</output></span><input type="range" aria-label="音乐音量" min="0" max="100" step="1" value={musicPercent} onChange={event => volume(event.currentTarget.valueAsNumber, onMusicVolume)} /></label>
          <label className="rm-menu-volume"><span>音效 <output>{effectPercent}%</output></span><input type="range" aria-label="音效音量" min="0" max="100" step="1" value={effectPercent} onChange={event => volume(event.currentTarget.valueAsNumber, onEffectVolume)} /></label>
        </div>
        <button type="button" className="rm-menu-action" style={buttonStyle} data-rm-menu-initial onClick={() => selectPage("main")}>返回菜单</button>
      </>}
      {page === "rules" && <>
        <div className="rm-menu-rule-content" role="region" aria-label="玩法速查正文" tabIndex={0} data-rm-menu-initial>{rules}</div>
        <button type="button" className="rm-menu-action" style={buttonStyle} onClick={() => selectPage("main")}>返回菜单</button>
      </>}
    </section>
  </div>;
}
