import { useState } from "react";
import { ArrowRight, Eye, EyeOff, Lock, Ticket, UserRound } from "lucide-react";
import { Modal } from "./board-host";
import { Brand } from "./brand";
import "./auth.css";

type AuthProps = {
  busy: boolean;
  error: string;
  invited: boolean;
  onClose: () => void;
  submit: (body: unknown, register: boolean) => void;
  demo?: boolean;
};

export function Auth({
  busy,
  error,
  invited,
  onClose,
  submit,
  demo = false,
}: AuthProps) {
  const [register, setRegister] = useState(false);
  const [visible, setVisible] = useState(false);
  const [validation, setValidation] = useState("");
  const [dismissedError, setDismissedError] = useState("");
  const message = validation || (error !== dismissedError && error);
  return (
    <Modal
      title={register ? "创建乐境账号" : "登录乐境"}
      className="jv-auth"
      onClose={onClose}
      initialFocus='input[name="name"]'
      headerActions={<Brand icon />}
      dismissible={!busy}
    >
      {invited && <p className="auth-invite">登录后将自动进入邀请的房间。</p>}
      {demo && <p className="auth-invite">离线演示，直接点击即可体验。</p>}
      <form
        className="login-form"
        autoComplete={demo ? "off" : "on"}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          const fields = new FormData(event.currentTarget);
          if (
            register &&
            fields.get("password") !== fields.get("passwordConfirm")
          ) {
            setValidation("两次输入的密码不一致，请重新输入。");
            return;
          }
          setValidation("");
          setDismissedError("");
          fields.delete("passwordConfirm");
          submit(Object.fromEntries(fields.entries()), register);
        }}
      >
        <label className="login-field">
          玩家昵称
          <span className="login-input">
            <UserRound />
            <input
              name="name"
              required
              autoComplete="username"
              minLength={2}
              maxLength={20}
              placeholder="输入昵称"
              readOnly={demo}
              defaultValue={demo ? "乐境玩家" : undefined}
            />
          </span>
        </label>
        <div className="login-field">
          <label htmlFor="auth-password">密码</label>
          <span className="login-input">
            <Lock />
            <input
              id="auth-password"
              name="password"
              type={visible ? "text" : "password"}
              required
              minLength={8}
              maxLength={72}
              autoComplete={register ? "new-password" : "current-password"}
              placeholder={register ? "至少 8 位" : "输入密码"}
              readOnly={demo}
              defaultValue={demo ? "joyverse-demo" : undefined}
            />
            <button
              className="auth-eye"
              type="button"
              aria-label={visible ? "隐藏密码" : "显示密码"}
              onClick={() => setVisible((value) => !value)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </div>
        {register && (
          <>
            <label className="login-field">
              确认密码
              <span className="login-input">
                <Lock />
                <input
                  name="passwordConfirm"
                  required
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  type={visible ? "text" : "password"}
                  placeholder="再次输入密码"
                  readOnly={demo}
                  defaultValue={demo ? "joyverse-demo" : undefined}
                />
              </span>
            </label>
            <label className="login-field">
              邀请码
              <span className="login-input">
                <Ticket />
                <input
                  name="invite"
                  required
                  autoComplete="off"
                  placeholder="输入邀请码"
                  readOnly={demo}
                  defaultValue={demo ? "DEMO" : undefined}
                />
              </span>
            </label>
          </>
        )}
        {message && <p role="alert">{message}</p>}
        <button type="submit" className="login-submit" disabled={busy}>
          {busy ? "请稍候…" : register ? "创建账号" : "登录"}
          <ArrowRight />
        </button>
      </form>
      <div className="auth-footer">
        <button
          type="button"
          data-register
          disabled={busy}
          onClick={() => {
            setVisible(false);
            setValidation("");
            setDismissedError(error);
            setRegister((value) => !value);
          }}
        >
          {register ? "返回登录" : "创建账号"}
        </button>
        <a href="/releases" data-release-entry>
          更新日志
        </a>
      </div>
    </Modal>
  );
}
