import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AdminDashboard } from "../../src/admin";
import { Auth } from "../../src/ui/auth";
import type { User } from "../../src/types";
import "../../src/style.css";
import "../../src/ui/lobby-theme.css";
import "../../src/ui/platform.css";

function App() {
  const [user, setUser] = useState<User>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function refresh() {
    const response = await fetch("/api/state");
    setUser(response.ok ? (await response.json()).user : undefined);
  }
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <>
      {user ? (
        <>
          <button
            type="button"
            data-invite-logout
            onClick={async () => {
              await fetch("/api/logout", { method: "POST" });
              await refresh();
            }}
          >
            退出账号
          </button>
          {user.role === "superadmin" || user.role === "admin" ? (
            <AdminDashboard user={user} onBack={() => {}} onChange={refresh} />
          ) : (
            <p data-invite-player>{user.name}</p>
          )}
        </>
      ) : (
        <Auth
          busy={busy}
          error={error}
          invited={false}
          onClose={() => {}}
          submit={async (body, register) => {
            setBusy(true);
            setError("");
            try {
              const response = await fetch(
                register ? "/api/register" : "/api/login",
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
                },
              );
              const data = await response.json();
              if (!response.ok) throw new Error(data.error);
              await refresh();
            } catch (value) {
              setError(value instanceof Error ? value.message : "登录失败");
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
