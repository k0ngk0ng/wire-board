(async () => {
  if (!window.joyverseDesktop) return;
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const find = (selector) => document.querySelector(selector);
  const checks = [];
  let connections = 0;
  const Socket = window.WebSocket;
  window.WebSocket = class extends Socket {
    constructor(...args) {
      super(...args);
      this.addEventListener("open", () => connections++);
    }
  };
  const report = async (step, extra = {}) => {
    const response = await fetch("/api/desktop-test", {
      method: "POST",
      body: JSON.stringify({
        step,
        checks,
        connections,
        visible: document.visibilityState,
        focused: document.hasFocus(),
        platform: navigator.userAgent,
        version: window.joyverseDesktop?.version,
        session: document.documentElement.dataset.joyverseSession,
        serviceWorker: !!navigator.serviceWorker?.controller,
        display: window.joyverseDesktop?.windowState,
        viewport: [
          innerWidth,
          innerHeight,
          outerWidth,
          outerHeight,
          screen.width,
          screen.height,
        ],
        ...extra,
      }),
    });
    return response.json();
  };
  const wait = async (label, read) => {
    for (let attempt = 0; attempt < 350; attempt++) {
      const result = await read();
      if (result) {
        checks.push(label);
        return result;
      }
      await delay(60);
    }
    throw Error(label);
  };
  const click = async (selector) => {
    const node = await wait(selector, () => find(selector + ":not(:disabled)"));
    node.click();
    await delay(130);
  };
  const button = async (label) => {
    const node = await wait(label, () =>
      [...document.querySelectorAll("button")].find(
        (b) =>
          b.getBoundingClientRect().width &&
          !b.disabled &&
          (b.textContent.trim() === label ||
            b.getAttribute("aria-label") === label),
      ),
    );
    node.click();
    await delay(150);
  };
  const state = async () => (await fetch("/api/state")).json();
  const checkHeader = async () => {
    const header = find(".jv-header");
    const panel = find(".jv-main");
    const side = find(".jv-side");
    await wait("长列表可滚动", () => panel.scrollHeight > panel.clientHeight);
    const rect = (node) => Math.round(node.getBoundingClientRect().top);
    const item = panel.querySelector("[data-game-card]");
    const before = [rect(header), rect(side), rect(item)];
    panel.scrollTop = panel.scrollHeight;
    await delay(300);
    const after = [rect(header), rect(side), rect(item)];
    if (
      before[0] !== after[0] ||
      before[1] !== after[1] ||
      before[2] <= after[2] ||
      window.scrollY !== 0
    )
      throw Error("固定页头或内容滚动不正确");
    await report("scrolled", { before, after, scroll: panel.scrollTop });
    await wait(
      "滚动证据",
      async () => (await report("check-stage")).stage === "captured",
    );
    panel.scrollTop = 0;
  };
  try {
    const { stage, player, updates, idleOnly, library, peer, invitation } =
      await report("launch");
    const switchToLibrary = async () => {
      await wait(
        "核对游戏库",
        () =>
          find('[data-purchase-game="gomoku"]') ||
          find('[data-view-library="gomoku"]') ||
          find('[data-library-game="gomoku"]'),
      );
      if (find('[data-purchase-game="gomoku"]'))
        await click('[data-purchase-game="gomoku"]');
      else if (find('[data-view-library="gomoku"]'))
        await click('[data-view-library="gomoku"]');
      await wait("打开游戏库", () => find('[data-library-game="gomoku"]'));
    };
    const installAndLaunch = async () => {
      await switchToLibrary();
      await wait(
        "核对版本",
        () =>
          find('[data-desktop-game-download="gomoku"]:not(:disabled)') ||
          find('[data-enter-game="gomoku"]'),
      );
      if (!find('[data-enter-game="gomoku"]'))
        await click('[data-desktop-game-download="gomoku"]');
      await wait("已保存游戏", () =>
        find('[data-desktop-game-ready="gomoku"]'),
      );
      await report("preloaded");
      await click('[data-enter-game="gomoku"]');
    };
    const fullscreen = async (expected) => {
      const size = await wait(expected ? "覆盖显示器" : "恢复普通窗口", () => {
        const info = window.joyverseDesktop.windowState;
        return info &&
          info.active === expected &&
          (!expected ||
            (info.width === info.screenWidth &&
              info.height === info.screenHeight)) &&
          info.menu
          ? info
          : null;
      });
      if (find("[data-fullscreen-enter],[data-fullscreen-toggle]"))
        throw Error("客户端仍有页面全屏按钮");
      await report(expected ? "display-full" : "display-window", {
        display: size,
      });
    };
    const toggle = () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F11",
          bubbles: true,
          cancelable: true,
        }),
      );
    const cells = () =>
      [...document.querySelectorAll("[data-gomoku-cell]")]
        .filter((node) => node.querySelector(".gomoku-stone"))
        .map((node) => Number(node.dataset.gomokuCell));
    const resultView = async () => {
      const room = (await state()).room;
      return {
        room: room.id,
        status: room.status,
        winner: find(".match-result-modal")
          .innerText.split("\n")
          .find((line) => line.includes("获胜")),
      };
    };
    if (invitation && window.joyverseDesktop.platform === "windows-x86_64") {
      if (!location.search) {
        await wait("访客商店", () => find(".joyverse"));
        const response = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "跨端棋手",
            password: "desktop-local",
            invite: "desktop-only",
          }),
        });
        if (!response.ok) throw Error("Windows 注册失败");
        location.assign("/?room=" + invitation);
        return;
      }
      await installAndLaunch();
      await wait("加入 Mac 房间", () => find(".waiting-layout"));
      await button("我准备好了");
      await wait("轮到 Windows", () => find(".turn-card.mine"));
      await click('[data-gomoku-cell="80"]');
      if (find("[data-gomoku-confirm]").disabled)
        await click('[data-gomoku-cell="80"]');
      await click("[data-gomoku-confirm]");
      await wait("接收 Mac 和 Windows 操作", () => cells().length === 2);
      const statusTop = Math.round(
        find(".turn-card").getBoundingClientRect().top,
      );
      const headerBottom = Math.round(
        find(".topbar").getBoundingClientRect().bottom,
      );
      if (statusTop < headerBottom)
        throw Error("顶栏遮挡回合提示 " + statusTop + " / " + headerBottom);
      await report("windows-played", {
        room: (await state()).room.id,
        index: 80,
        cells: cells(),
        statusTop,
        headerBottom,
      });
      await wait("Windows 端结算", () => find(".match-result-modal"));
      await report("windows-finished", await resultView());
      return;
    }
    if (
      library &&
      (stage === "user" ||
        stage === "reuse" ||
        stage === "delta" ||
        stage === "bump")
    ) {
      await wait("登录恢复", () => connections && find(".jv-profile"));
      if (location.hash !== "#game/gomoku") location.hash = "#game/gomoku";
      await switchToLibrary();
      if (stage === "bump") {
        await wait(
          "版本号更新且可直接复用",
          () =>
            find('[data-desktop-game-ready="gomoku"]') &&
            find("[data-game-version]")?.textContent.includes("1.2.3"),
        );
        await click('[data-nav="library"]');
        await button("已下载");
        await wait(
          "仅显示本机游戏",
          () =>
            document.querySelectorAll("[data-game-card]").length === 1 &&
            find('[data-game-card="gomoku"]'),
        );
        await click('[data-game-card="gomoku"]');
        await wait("确认可清理", () =>
          find('[data-desktop-game-ready="gomoku"]'),
        );
        await button("清理本地文件");
        await button("确认清理本地文件");
        await wait("本地文件已清理", () =>
          find('[data-desktop-game-download="gomoku"]:not(:disabled)'),
        );
        await report("bumped");
        return;
      }
      if (stage === "delta") {
        await wait("可用更新", () =>
          find('[data-desktop-game-download="gomoku"]')?.textContent.includes(
            "更新游戏",
          ),
        );
        await click('[data-desktop-game-download="gomoku"]');
        await wait("更新完成", () =>
          find('[data-desktop-game-ready="gomoku"]'),
        );
        await report("updated", {
          content: await (await fetch("/api/games/gomoku/content")).json(),
          versionLabel: find("[data-game-version]").textContent,
        });
        return;
      }
      if (stage === "user") {
        await click('[data-desktop-game-download="gomoku"]');
        await wait("已下载", () => find('[data-desktop-game-ready="gomoku"]'));
        await report("downloaded", {
          versionLabel: find("[data-game-version]").textContent,
        });
        for (const name of await caches.keys()) await caches.delete(name);
        await report("cleared", {
          content: await (await fetch("/api/games/gomoku/content")).json(),
        });
        return;
      }
      await wait("已下载游戏仍在本地", () =>
        find('[data-desktop-game-ready="gomoku"]'),
      );
      await click('[data-enter-game="gomoku"]');
      await click(".lobby-create");
      await wait("等待房间", () => find(".waiting-layout"));
      await wait(
        "运行模块",
        () => find("[data-add-bot]") && navigator.serviceWorker.controller,
      );
      const content = await (await fetch("/api/games/gomoku/content")).json();
      const verified = [];
      for (const file of content.files.filter((row) => row.owned)) {
        const response = await fetch(file.url, { cache: "no-store" });
        const sum = await crypto.subtle.digest(
          "SHA-256",
          await response.arrayBuffer(),
        );
        const hex = Array.from(new Uint8Array(sum), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
        if (!response.ok || hex !== file.sha256)
          throw Error("复用文件不一致 " + file.path);
        verified.push(file.path);
      }
      await report("reused", { verified });
      await button("离开房间");
      await click("[data-leave-confirm]");
      await wait(
        "大厅",
        () => document.documentElement.dataset.joyverseSession === "idle",
      );
      await report("vacant");
      return;
    }
    if (idleOnly && stage === "user") {
      await wait("session", () => connections && find(".jv-profile"));
      await wait(
        "idle update",
        () =>
          document.documentElement.dataset.joyverseSession === "idle" &&
          find("[data-desktop-update]"),
      );
      await report("safe-exit");
      return;
    }
    if (stage === "update" || stage === "rollback") {
      await wait(
        "idle",
        () => document.documentElement.dataset.joyverseSession === "idle",
      );
      if ((await state()).user.name !== player) throw Error("升级后会话丢失");
      await report(stage);
      if (stage === "update") {
        await wait("下一版已下载", () => find("[data-desktop-update]"));
        await report("bad-ready");
      }
      return;
    }
    if (stage === "restored") {
      await wait("reconnected", () => connections && find(".gomoku-board"));
      const current = await state();
      if (
        current.user.name !== player ||
        current.room.kind !== "gomoku" ||
        current.room.loading
      )
        throw Error("session lost");
      await wait("move retained", () => find(".gomoku-stone"));
      await report("restored", { room: current.room.id });
    } else {
      if (stage === "guest") {
        await wait("launcher", () => find(".joyverse"));
        await wait("游戏封面", () => find("[data-game-card]"));
        await checkHeader();
        if (!find('[data-nav="sdk"]') || !window.joyverseDesktop.openStudio)
          throw Error("缺少独立工作室主入口");
        if (find("[data-client-link],a[data-sdk-link],[data-sdk-distribution]"))
          throw Error("客户端重复展示分发入口");
        await report("store");
        if (updates && !idleOnly) {
          await click("[data-update-link]");
          await wait("已是最新版本", () =>
            find('[data-update-phase="current"]'),
          );
          if (
            !find("[data-client-version]")?.textContent.includes(
              window.joyverseDesktop.version,
            )
          )
            throw Error("版本未显示");
          const states = [];
          window.addEventListener("joyverse-update-state", (event) =>
            states.push(event.detail.phase),
          );
          await report("current");
          await wait(
            "新版本已发布",
            async () => (await report("check-stage")).stage === "manual",
          );
          await click("[data-check-client]");
          await wait("手动更新就绪", () => find('[data-update-phase="ready"]'));
          for (const phase of ["checking", "downloading", "ready"])
            if (!states.includes(phase)) throw Error("缺少状态 " + phase);
          await report("checked", { states });
          await click(".jv-header .jv-back");
        }
        if (updates) {
          await wait("自动下载完成", () => find("[data-desktop-update]"));
          await report("prepared");
        }
        const response = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: player,
            password: "desktop-local",
            invite: "desktop-only",
          }),
        });
        if (!response.ok) throw Error("registration " + response.status);
        await report("registered");
        location.replace("/#game/gomoku");
        location.reload();
        return;
      }
      await wait("connected", () => connections && find(".jv-profile"));
      await installAndLaunch();
      await click(".lobby-create");
      if (peer) {
        await wait("等待入座", () => find(".waiting-layout"));
        await report("invite", { room: (await state()).room.id });
      } else await click("[data-add-bot]");
      await wait("第二位玩家", () => find(".waiting-seat.filled:nth-child(2)"));
      if (peer)
        await wait(
          "确认对手已准备",
          async () => (await state()).room?.seats[1]?.ready,
        );
      await button("我准备好了");
      await button("开始游戏");
      await wait("board", () => find(".gomoku-board"));
      await report("board");
      let pollCount = 0;
      await wait("load_ready", async () => {
        if (++pollCount % 10 === 0)
          await report("loading", {
            text: find("[data-game-loading]")?.innerText.slice(-140),
          });
        return !(await state()).room.loading;
      });
      await wait(
        "match locked",
        () => document.documentElement.dataset.joyverseSession === "busy",
      );
      if (find("[data-desktop-update]")) throw Error("对局中显示安装提示");
      await fullscreen(true);
      await wait("自动全屏布局", () => find("[data-room-fullscreen]"));
      await delay(550);
      toggle();
      await fullscreen(false);
      await delay(600);
      toggle();
      await fullscreen(true);
      await report("fullscreen");
      await wait("your turn", () => find(".turn-card.mine"));
      const index = [112, 111, 113, 97, 127].find((n) =>
        find('[data-gomoku-cell="' + n + '"]')
          .getAttribute("aria-label")
          .includes("空点"),
      );
      const selector = '[data-gomoku-cell="' + index + '"]';
      await report("sealed");
      await click(selector);
      if (find("[data-gomoku-confirm]").disabled) await click(selector);
      await click("[data-gomoku-confirm]");
      await wait("stone", () => find(selector + " .gomoku-stone"));
      await delay(750);
      if (stage === "user" && peer)
        await wait("双方落子", () => cells().length >= 2);
      await report("played", {
        room: (await state()).room.id,
        index,
        cells: cells(),
      });
      return;
    }
    await fullscreen(true);
    await button("认输");
    await button("确认认输");
    await wait("result", () => find(".match-result-modal"));
    await fullscreen(false);
    await report("finished", await resultView());
    if (updates) {
      await wait(
        "退出结算",
        async () => (await report("check-stage")).stage === "leave",
      );
      await button("返回房间");
      await wait("等待房间", () => find(".waiting-layout"));
      await button("离开房间");
      await click("[data-leave-confirm]");
      await wait(
        "允许更新",
        () =>
          document.documentElement.dataset.joyverseSession === "idle" &&
          find("[data-desktop-update]"),
      );
      await report("safe-exit");
    }
  } catch (error) {
    await report("failure", {
      error: String(error),
      text: document.body?.innerText.slice(-600),
      serviceWorkerApi: !!navigator.serviceWorker,
    });
  }
})();
